//! Local model: `llama-server` (llama.cpp) is started the first time a message needs it, reused while it is warm,
//! and stopped after ten idle minutes or when EpiDesk closes. It only listens on 127.0.0.1.
//! EpiDesk never downloads programs: the engine is found on the computer or picked by the user. Model files (data) are
//! downloaded from a fixed Hugging Face repository, on request.
use crate::{account::{hide_window, locate}, chat::ChatEvent, data_dir};
use serde::Serialize;
use serde_json::Value;
use std::{fs, io::{Read, Seek, SeekFrom, Write}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::{Arc, Mutex}, time::{Duration, Instant}};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Notify;

const REPOSITORY: &str = "prism-ml/Ternary-Bonsai-2-9B-gguf";
/// Language-model files of that repository. Q2_0 runs on stock llama.cpp (b11556 or newer); the two others need the PrismML build.
const KNOWN_FILES: [&str; 3] = ["Ternary-Bonsai-2-9B-Q2_0.gguf", "Ternary-Bonsai-2-9B-PQ2_0.gguf", "Ternary-Bonsai-2-9B-PTQ1_0.gguf"];
const IDLE: Duration = Duration::from_secs(600);
const START_LIMIT: Duration = Duration::from_secs(300);
const CONTEXT_TOKENS: &str = "16384";
const SERVER: &str = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };

#[derive(Clone, Serialize)]
pub struct Download { name: String, received: u64, total: u64 }
#[derive(Default)]
struct State { child: Option<Child>, port: u16, model: String, ready: bool, last_used: Option<Instant>, active: usize, download: Option<Download>, stop_download: Option<Arc<Notify>>, version: Option<(PathBuf, String)> }
#[derive(Default)]
pub struct Local { state: Mutex<State>, starting: tokio::sync::Mutex<()> }
#[derive(Serialize)]
pub struct ModelFile { name: String, size: u64 }
#[derive(Serialize)]
pub struct LocalStatus { server: Option<String>, version: String, models: Vec<ModelFile>, running: Option<String>, download: Option<Download>, folder: String }

fn models_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("models");
    fs::create_dir_all(&dir).map_err(|_| "Impossible de créer le dossier des modèles")?;
    Ok(dir)
}
pub fn valid_model_file(name: &str) -> bool {
    name.len() <= 150 && name.len() > 5 && name.ends_with(".gguf") && !name.starts_with('.') && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}
fn is_server(path: &Path) -> bool { path.is_file() && path.file_stem().is_some_and(|stem| stem.to_string_lossy().eq_ignore_ascii_case("llama-server")) }
/// The real location of a program reached through a link (winget exposes its programs that way): the libraries of
/// llama.cpp sit next to the real file. Windows' `\\?\C:\…` form is shortened back to a plain path.
fn real_path(path: PathBuf) -> PathBuf {
    let Ok(real) = fs::canonicalize(&path) else { return path };
    let text = real.to_string_lossy();
    match text.strip_prefix(r"\\?\") { Some(plain) if plain.as_bytes().get(1) == Some(&b':') => PathBuf::from(plain), _ => real }
}
/// llama.cpp installed with `winget install ggml.llamacpp`, even when this process started before the PATH was updated.
#[cfg(windows)]
fn winget_server() -> Option<PathBuf> {
    let winget = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Microsoft").join("WinGet");
    let packages = fs::read_dir(winget.join("Packages")).into_iter().flatten().flatten()
        .filter(|entry| entry.file_name().to_string_lossy().to_lowercase().starts_with("ggml.llamacpp"))
        .flat_map(|entry| { let nested: Vec<PathBuf> = fs::read_dir(entry.path()).into_iter().flatten().flatten().map(|inner| inner.path().join(SERVER)).collect(); std::iter::once(entry.path().join(SERVER)).chain(nested) });
    packages.chain(std::iter::once(winget.join("Links").join(SERVER))).find(|path| is_server(path))
}
#[cfg(not(windows))]
fn winget_server() -> Option<PathBuf> { None }
/// Order: the file chosen by the user, a copy dropped in `<data>/runtime` (one folder level allowed), then the PATH and winget.
fn find_server(app: &tauri::AppHandle) -> Option<PathBuf> {
    let dir = data_dir(app).ok()?;
    let chosen = fs::read_to_string(dir.join("local-ai.json")).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| value.get("server").and_then(Value::as_str).map(PathBuf::from));
    if let Some(path) = chosen.filter(|path| is_server(path)) { return Some(path); }
    let runtime = dir.join("runtime");
    let nested = fs::read_dir(&runtime).into_iter().flatten().flatten().map(|entry| entry.path().join(SERVER));
    if let Some(path) = std::iter::once(runtime.join(SERVER)).chain(nested).find(|path| is_server(path)) { return Some(path); }
    locate("llama-server").filter(|path| is_server(path)).or_else(winget_server).map(real_path).filter(|path| is_server(path))
}
fn version_of(exe: &Path) -> String {
    let mut command = Command::new(exe);
    command.arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    hide_window(&mut command);
    let Ok(mut child) = command.spawn() else { return String::new() };
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(40)),
            _ => { let _ = child.kill(); let _ = child.wait(); return String::new(); }
        }
    }
    let mut text = String::new();
    if let Some(mut out) = child.stdout.take() { let _ = out.read_to_string(&mut text); }
    if let Some(mut err) = child.stderr.take() { let _ = err.read_to_string(&mut text); }
    text.lines().find_map(|line| line.trim().strip_prefix("version:")).map(|v| v.trim().chars().take(60).collect()).unwrap_or_default()
}

#[tauri::command]
pub async fn local_status(app: tauri::AppHandle) -> Result<LocalStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = models_dir(&app)?;
        let mut models: Vec<ModelFile> = fs::read_dir(&folder).into_iter().flatten().flatten().filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let meta = entry.metadata().ok()?;
            (meta.is_file() && valid_model_file(&name) && !name.to_lowercase().contains("mmproj")).then_some(ModelFile { name, size: meta.len() })
        }).collect();
        models.sort_by(|a, b| a.name.cmp(&b.name));
        let server = find_server(&app);
        let local = app.state::<Local>();
        let cached = local.state.lock().map_err(|_| "État local indisponible")?.version.clone();
        let version = match (&server, cached) {
            (Some(path), Some((known, version))) if *path == known => version,
            (Some(path), _) => { let version = version_of(path); if let Ok(mut state) = local.state.lock() { state.version = Some((path.clone(), version.clone())); } version }
            (None, _) => String::new(),
        };
        let mut state = local.state.lock().map_err(|_| "État local indisponible")?;
        let alive = state.child.as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None)));
        Ok(LocalStatus { server: server.map(|path| path.to_string_lossy().into_owned()), version, models, running: (alive && state.ready).then(|| state.model.clone()), download: state.download.clone(), folder: folder.to_string_lossy().into_owned() })
    }).await.map_err(|_| "Vérification interrompue")?
}

#[tauri::command]
pub async fn local_choose_server(app: tauri::AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app.dialog().file().set_title("Choisir llama-server").blocking_pick_file() else { return Ok(None) };
        let path = chosen.into_path().map_err(|_| "Fichier invalide")?;
        if !is_server(&path) { return Err(format!("Choisis le fichier {SERVER} de llama.cpp")); }
        let text = serde_json::to_string(&serde_json::json!({ "server": path.to_string_lossy() })).map_err(|_| "Configuration invalide")?;
        crate::atomic_write(&data_dir(&app)?.join("local-ai.json"), text.as_bytes())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|_| "Sélection interrompue")?
}

#[tauri::command]
pub fn local_open_models(app: tauri::AppHandle) -> Result<(), String> {
    app.opener().open_path(models_dir(&app)?.to_string_lossy().to_string(), None::<&str>).map_err(|_| "Impossible d’ouvrir le dossier".into())
}

#[tauri::command]
pub async fn local_delete_model(app: tauri::AppHandle, name: String) -> Result<(), String> {
    if !valid_model_file(&name) { return Err("Modèle invalide".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let loaded = app.state::<Local>().state.lock().map(|state| state.model == name).unwrap_or(false);
        if loaded { stop(&app); }
        match fs::remove_file(models_dir(&app)?.join(&name)) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("Suppression du modèle impossible".into()),
        }
    }).await.map_err(|_| "Suppression interrompue")?
}

#[tauri::command]
pub async fn local_download(app: tauri::AppHandle, file: String) -> Result<(), String> {
    if !KNOWN_FILES.contains(&file.as_str()) { return Err("Modèle inconnu".into()); }
    let stop_signal = Arc::new(Notify::new());
    {
        let local = app.state::<Local>();
        let mut state = local.state.lock().map_err(|_| "État local indisponible")?;
        if state.download.is_some() { return Err("Un téléchargement est déjà en cours".into()); }
        state.download = Some(Download { name: file.clone(), received: 0, total: 0 });
        state.stop_download = Some(stop_signal.clone());
    }
    let result = download(&app, &file, &stop_signal).await;
    if let Ok(mut state) = app.state::<Local>().state.lock() { state.download = None; state.stop_download = None; }
    result
}
#[tauri::command]
pub fn local_cancel_download(app: tauri::AppHandle) {
    if let Ok(state) = app.state::<Local>().state.lock() { if let Some(signal) = &state.stop_download { signal.notify_one(); } }
}
/// Resumable: an interrupted download leaves `<file>.part`, continued with a Range request next time.
async fn download(app: &tauri::AppHandle, file: &str, stop_signal: &Notify) -> Result<(), String> {
    let dir = models_dir(app)?;
    let (part, target) = (dir.join(format!("{file}.part")), dir.join(file));
    if target.is_file() { return Ok(()); }
    let existing = fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(60)).https_only(true)
        .redirect(reqwest::redirect::Policy::limited(5)).build().map_err(|_| "Client réseau indisponible")?;
    let mut request = client.get(format!("https://huggingface.co/{REPOSITORY}/resolve/main/{file}"));
    if existing > 0 { request = request.header(reqwest::header::RANGE, format!("bytes={existing}-")); }
    let mut response = tokio::select! {
        sent = request.send() => sent.map_err(|_| "Téléchargement impossible. Vérifie ta connexion.")?,
        _ = stop_signal.notified() => return Err("Téléchargement annulé".into()),
    };
    let status = response.status().as_u16();
    if status == 416 { let _ = fs::remove_file(&part); return Err("Reprise impossible : relance le téléchargement.".into()); }
    if !response.status().is_success() { return Err(format!("Téléchargement refusé (HTTP {status})")); }
    let resumed = status == 206;
    let mut received = if resumed { existing } else { 0 };
    let total = response.content_length().map(|length| length + received).unwrap_or(0);
    let mut output = fs::OpenOptions::new().create(true).write(true).truncate(!resumed).open(&part).map_err(|_| "Écriture du modèle impossible")?;
    output.seek(SeekFrom::Start(received)).map_err(|_| "Écriture du modèle impossible")?;
    let progress = |received: u64| { if let Ok(mut state) = app.state::<Local>().state.lock() { state.download = Some(Download { name: file.to_string(), received, total }); } };
    progress(received);
    loop {
        let chunk = tokio::select! { chunk = response.chunk() => chunk, _ = stop_signal.notified() => { let _ = output.sync_all(); return Err("Téléchargement interrompu : il reprendra où il s’est arrêté.".into()); } };
        let Some(bytes) = chunk.map_err(|_| "Connexion interrompue : relance pour reprendre.")? else { break };
        output.write_all(&bytes).map_err(|_| "Écriture impossible : vérifie l’espace disque.")?;
        received += bytes.len() as u64;
        progress(received);
    }
    output.sync_all().map_err(|_| "Écriture impossible : vérifie l’espace disque.")?;
    drop(output);
    if total > 0 && received != total { return Err("Téléchargement incomplet : relance pour reprendre.".into()); }
    let mut magic = [0u8; 4];
    if fs::File::open(&part).and_then(|mut source| source.read_exact(&mut magic)).is_err() || &magic != b"GGUF" {
        let _ = fs::remove_file(&part);
        return Err("Le fichier reçu n’est pas un modèle GGUF.".into());
    }
    fs::rename(&part, &target).map_err(|_| "Impossible de finaliser le modèle".into())
}

/// Keeps the server alive while a request is running, and restarts the idle clock when it ends.
pub struct Busy(tauri::AppHandle);
pub fn busy(app: &tauri::AppHandle) -> Busy {
    if let Ok(mut state) = app.state::<Local>().state.lock() { state.active += 1; }
    Busy(app.clone())
}
impl Drop for Busy {
    fn drop(&mut self) { if let Ok(mut state) = self.0.state::<Local>().state.lock() { state.active = state.active.saturating_sub(1); state.last_used = Some(Instant::now()); } }
}

fn free_port() -> Result<u16, String> {
    std::net::TcpListener::bind("127.0.0.1:0").and_then(|listener| listener.local_addr()).map(|address| address.port()).map_err(|_| "Aucun port local disponible".into())
}
pub fn server_arguments(model: &Path, port: u16, flash_attention: bool) -> Vec<String> {
    let mut arguments = vec!["-m".into(), model.to_string_lossy().into_owned(), "--host".into(), "127.0.0.1".into(), "--port".into(), port.to_string(), "-ngl".into(), "99".into(), "-c".into(), CONTEXT_TOKENS.into()];
    if flash_attention { arguments.extend(["-fa".to_string(), "on".to_string()]); }
    arguments
}
fn spawn_server(exe: &Path, model: &Path, port: u16, flash_attention: bool, log: &Path) -> Result<Child, String> {
    let output = fs::File::create(log).map_err(|_| "Journal du modèle local indisponible")?;
    let errors = output.try_clone().map_err(|_| "Journal du modèle local indisponible")?;
    let mut command = Command::new(exe);
    command.args(server_arguments(model, port, flash_attention)).stdin(Stdio::null()).stdout(output).stderr(errors);
    // The libraries shipped with llama.cpp sit next to the program.
    if let Some(folder) = exe.parent() { command.current_dir(folder); }
    hide_window(&mut command);
    let child = command.spawn().map_err(|_| "Impossible de lancer llama-server")?;
    job::attach(&child);
    Ok(child)
}
fn log_tail(log: &Path) -> String {
    let text = fs::read(log).map(|bytes| String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(4000)..]).into_owned()).unwrap_or_default();
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    lines[lines.len().saturating_sub(3)..].join(" · ").chars().take(400).collect()
}
enum StartError { Exited(String), Failed(String) }
async fn wait_ready(app: &tauri::AppHandle, port: u16, log: &Path) -> Result<(), StartError> {
    let http = reqwest::Client::builder().timeout(Duration::from_secs(3)).build().map_err(|_| StartError::Failed("Client réseau indisponible".into()))?;
    let started = Instant::now();
    loop {
        {
            let local = app.state::<Local>();
            let mut state = local.state.lock().map_err(|_| StartError::Failed("État local indisponible".into()))?;
            match state.child.as_mut().map(|child| child.try_wait()) {
                Some(Ok(None)) => (),
                Some(_) => { state.child = None; let detail = log_tail(log); return Err(StartError::Exited(if detail.is_empty() { "llama-server s’est arrêté au démarrage.".into() } else { format!("llama-server s’est arrêté : {detail}") })); }
                None => return Err(StartError::Failed("Modèle local arrêté".into())),
            }
        }
        if http.get(format!("http://127.0.0.1:{port}/health")).send().await.is_ok_and(|response| response.status().is_success()) { return Ok(()); }
        if started.elapsed() > START_LIMIT { return Err(StartError::Failed("Le modèle local met trop de temps à démarrer.".into())); }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
}

/// Port of a ready server for this model, starting one if needed. Cancelling the caller leaves the load running for the next request.
pub async fn ensure_server(app: &tauri::AppHandle, model: &str, emit: &(dyn Fn(ChatEvent) + Send + Sync)) -> Result<u16, String> {
    if !valid_model_file(model) { return Err("Modèle local invalide".into()); }
    let local = app.state::<Local>();
    let _starting = local.starting.lock().await;
    let log = data_dir(app)?.join("local-ai.log");
    let reuse = {
        let mut state = local.state.lock().map_err(|_| "État local indisponible")?;
        let alive = state.child.as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None)));
        (alive && state.model == model).then_some((state.port, state.ready))
    };
    let mark_ready = || { if let Ok(mut state) = local.state.lock() { state.ready = true; state.last_used = Some(Instant::now()); } };
    if let Some((port, ready)) = reuse {
        if !ready {
            emit(ChatEvent::Status { text: "Chargement du modèle…".into() });
            if let Err(StartError::Exited(error) | StartError::Failed(error)) = wait_ready(app, port, &log).await { stop(app); return Err(error); }
        }
        mark_ready();
        return Ok(port);
    }
    stop(app);
    let exe = find_server(app).ok_or("Moteur local introuvable : installe llama.cpp, ou choisis llama-server dans la configuration de l’agent.")?;
    let path = models_dir(app)?.join(model);
    if !path.is_file() { return Err("Ce modèle n’est pas sur cet ordinateur : télécharge-le depuis la configuration de l’agent.".into()); }
    emit(ChatEvent::Status { text: "Démarrage du modèle…".into() });
    let mut failure = String::new();
    // Recent builds take `-fa on`; if the program refuses its arguments, try once more without it.
    for flash_attention in [true, false] {
        let port = free_port()?;
        let child = spawn_server(&exe, &path, port, flash_attention, &log)?;
        { let mut state = local.state.lock().map_err(|_| "État local indisponible")?; state.child = Some(child); state.port = port; state.model = model.to_string(); state.ready = false; state.last_used = Some(Instant::now()); }
        match wait_ready(app, port, &log).await {
            Ok(()) => { mark_ready(); return Ok(port); }
            Err(StartError::Exited(error)) => { stop(app); failure = error; }
            Err(StartError::Failed(error)) => { stop(app); return Err(error); }
        }
    }
    Err(failure)
}

pub fn stop(app: &tauri::AppHandle) {
    let child = app.state::<Local>().state.lock().ok().and_then(|mut state| { state.ready = false; state.child.take() });
    if let Some(mut child) = child { let _ = child.kill(); let _ = child.wait(); }
}
#[tauri::command]
pub async fn local_stop(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || stop(&app)).await.map_err(|_| "Arrêt interrompu".into())
}
/// Frees the memory of an unused model.
pub fn watch_idle(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let idle = app.state::<Local>().state.lock().map(|state| state.child.is_some() && state.active == 0 && state.last_used.is_some_and(|at| at.elapsed() > IDLE)).unwrap_or(false);
            if idle { stop(&app); }
        }
    });
}

/// Windows: a job object closes the model server with EpiDesk, even if EpiDesk is killed.
#[cfg(windows)]
mod job {
    use std::{ffi::c_void, os::windows::io::AsRawHandle, process::Child};
    #[repr(C)]
    pub struct BasicLimits { per_process_user_time: i64, per_job_user_time: i64, limit_flags: u32, minimum_working_set: usize, maximum_working_set: usize, active_process_limit: u32, affinity: usize, priority_class: u32, scheduling_class: u32 }
    #[repr(C)]
    pub struct ExtendedLimits { basic: BasicLimits, io_counters: [u64; 6], process_memory_limit: usize, job_memory_limit: usize, peak_process_memory: usize, peak_job_memory: usize }
    const EXTENDED_LIMIT_INFORMATION: i32 = 9;
    const KILL_ON_JOB_CLOSE: u32 = 0x2000;
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(attributes: *mut c_void, name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(job: *mut c_void, class: i32, information: *mut c_void, length: u32) -> i32;
        fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
    }
    pub fn attach(child: &Child) {
        // The job handle is deliberately never closed: Windows closes it, and with it the job, when EpiDesk ends.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
            if job.is_null() { return; }
            let mut limits: ExtendedLimits = std::mem::zeroed();
            limits.basic.limit_flags = KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, &mut limits as *mut ExtendedLimits as *mut c_void, std::mem::size_of::<ExtendedLimits>() as u32) != 0 {
                AssignProcessToJobObject(job, child.as_raw_handle() as *mut c_void);
            }
        }
    }
}
#[cfg(not(windows))]
mod job { pub fn attach(_child: &std::process::Child) {} }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn model_names_stay_inside_the_models_folder() {
        for good in KNOWN_FILES { assert!(valid_model_file(good)); }
        for bad in ["", ".gguf", "a.bin", "../x.gguf", "a/b.gguf", "a\\b.gguf", ".hidden.gguf", "x y.gguf", "é.gguf"] { assert!(!valid_model_file(bad), "{bad}"); }
    }
    #[test] fn server_only_listens_locally() {
        let arguments = server_arguments(Path::new("m.gguf"), 4242, true);
        assert_eq!(&arguments[..6], ["-m", "m.gguf", "--host", "127.0.0.1", "--port", "4242"]);
        assert!(arguments.ends_with(&["-fa".to_string(), "on".to_string()]));
        assert!(!server_arguments(Path::new("m.gguf"), 1, false).contains(&"-fa".to_string()));
    }
    #[test] fn recognises_the_engine_by_name() {
        let dir = std::env::temp_dir().join(format!("epidesk-local-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir); fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(SERVER), "x").unwrap(); fs::write(dir.join("other.exe"), "x").unwrap();
        assert!(is_server(&dir.join(SERVER)) && !is_server(&dir.join("other.exe")) && !is_server(&dir.join("missing")));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test] fn links_resolve_to_the_real_program_with_a_plain_path() {
        let dir = std::env::temp_dir().join(format!("epidesk-real-path-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir); fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("sub").join(SERVER), "x").unwrap();
        let resolved = real_path(dir.join("sub").join("..").join("sub").join(SERVER));
        let text = resolved.to_string_lossy().into_owned();
        assert!(is_server(&resolved) && !text.starts_with(r"\\?\") && !text.contains(".."), "{text}");
        assert_eq!(real_path(dir.join("missing")), dir.join("missing"));
        fs::remove_dir_all(dir).unwrap();
    }
    #[cfg(windows)]
    #[test] fn job_structure_matches_the_windows_layout() { assert_eq!(std::mem::size_of::<job::ExtendedLimits>(), 144); }
}
