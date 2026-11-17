//! A command line run for an agent, inside one of the folders it may reach. The interface only calls this after the
//! user allowed that exact command in the chat, and only for agents whose "commands" switch is on (off by default).
//! The command runs through the system shell, is stopped after two minutes or when the answer is stopped, and its
//! output comes back as text. Nothing is run in the background: the whole process tree is ended with the command.
use crate::{account::hide_window, agent_files::{check_root, resolve}};
use serde::Serialize;
use std::{collections::HashMap, io::Read, process::{Command, Stdio}, sync::{atomic::{AtomicUsize, Ordering}, Arc, Mutex}, time::{Duration, Instant}};

const TIMEOUT: Duration = Duration::from_secs(120);
const CAPTURED: usize = 1024 * 1024;
const HEAD: usize = 3_000;
const TAIL: usize = 12_000;

/// Process of the command each running request started, so stopping the answer stops the command.
#[derive(Default)]
pub struct Runs(Arc<Mutex<HashMap<String, u32>>>);
#[derive(Serialize)]
pub struct RunResult { code: Option<i32>, output: String, timed_out: bool, stopped: bool, seconds: f32 }

fn kill_tree(pid: u32) {
    #[cfg(windows)] { let mut command = Command::new("taskkill"); command.args(["/PID", &pid.to_string(), "/T", "/F"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()); hide_window(&mut command); let _ = command.status(); }
    #[cfg(not(windows))] { let _ = Command::new("kill").args(["-KILL", &format!("-{pid}")]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status(); }
}
fn shell(line: &str) -> Command {
    #[cfg(windows)] {
        use std::os::windows::process::CommandExt;
        let mut command = Command::new("cmd.exe");
        // Output in UTF-8, then the line exactly as written (cmd strips the outer quotes with /S).
        command.raw_arg(format!("/D /S /C \"chcp 65001>nul & {line}\""));
        command
    }
    #[cfg(not(windows))] {
        use std::os::unix::process::CommandExt;
        let mut command = Command::new("sh");
        command.arg("-c").arg(line).process_group(0);
        command
    }
}
/// What is given back to the model: everything when short, otherwise the beginning and the end (errors are usually at the end).
pub fn shorten(output: &str) -> String {
    let characters: Vec<char> = output.chars().collect();
    if characters.len() <= HEAD + TAIL { return output.to_string(); }
    format!("{}\n… ({} caractères non affichés) …\n{}", characters[..HEAD].iter().collect::<String>(), characters.len() - HEAD - TAIL, characters[characters.len() - TAIL..].iter().collect::<String>())
}
pub fn run_line(line: &str, folder: &std::path::Path, running: &Mutex<HashMap<String, u32>>, request: &str, timeout: Duration) -> Result<RunResult, String> {
    if line.trim().is_empty() || line.len() > 2000 || line.contains(['\0', '\r', '\n']) { return Err("Commande invalide : une seule ligne, 2000 caractères au plus".into()); }
    let mut command = shell(line.trim());
    command.current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    hide_window(&mut command);
    let started = Instant::now();
    let mut child = command.spawn().map_err(|_| "Impossible de lancer la commande")?;
    let pid = child.id();
    running.lock().map_err(|_| "Commandes indisponibles")?.insert(request.to_string(), pid);
    // Both streams feed one buffer, in the order they arrive.
    let (buffer, finished) = (Arc::new(Mutex::new(Vec::<u8>::new())), Arc::new(AtomicUsize::new(0)));
    let mut readers = 0;
    let mut pump = |mut stream: Box<dyn Read + Send>| {
        readers += 1;
        let (buffer, finished) = (buffer.clone(), finished.clone());
        std::thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            while let Ok(read) = stream.read(&mut chunk) { if read == 0 { break; } if let Ok(mut all) = buffer.lock() { if all.len() < CAPTURED { all.extend_from_slice(&chunk[..read]); } } }
            finished.fetch_add(1, Ordering::SeqCst);
        });
    };
    if let Some(stream) = child.stdout.take() { pump(Box::new(stream)); }
    if let Some(stream) = child.stderr.take() { pump(Box::new(stream)); }
    let (mut timed_out, mut stopped) = (false, false);
    let code = loop {
        match child.try_wait() { Ok(Some(status)) => break status.code(), Ok(None) => (), Err(_) => break None }
        let asked_to_stop = running.lock().map(|list| list.get(request) != Some(&pid)).unwrap_or(true);
        if asked_to_stop || started.elapsed() > timeout { stopped = asked_to_stop; timed_out = !asked_to_stop; kill_tree(pid); let _ = child.wait(); break None; }
        std::thread::sleep(Duration::from_millis(40));
    };
    if let Ok(mut list) = running.lock() { if list.get(request) == Some(&pid) { list.remove(request); } }
    // A program left behind could keep the pipes open: wait a little for the end of the output, not forever.
    let waited = Instant::now();
    while finished.load(Ordering::SeqCst) < readers && waited.elapsed() < Duration::from_millis(1500) { std::thread::sleep(Duration::from_millis(20)); }
    let output = buffer.lock().map(|all| String::from_utf8_lossy(&all).replace("\r\n", "\n")).unwrap_or_default();
    Ok(RunResult { code, output: shorten(output.trim_end()), timed_out, stopped, seconds: started.elapsed().as_secs_f32() })
}

#[tauri::command]
pub async fn agent_run(app: tauri::AppHandle, runs: tauri::State<'_, Runs>, root: String, relative: String, command: String, request: String) -> Result<RunResult, String> {
    if request.is_empty() || request.len() > 100 { return Err("Requête invalide".into()); }
    let running = runs.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = resolve(&check_root(&app, &root)?, &relative)?;
        if !folder.is_dir() { return Err("Dossier introuvable".into()); }
        run_line(&command, &folder, &running, &request, TIMEOUT)
    }).await.map_err(|_| "Commande interrompue")?
}

/// Stops the command a request is running, if any.
#[tauri::command]
pub fn agent_run_stop(runs: tauri::State<'_, Runs>, request: String) {
    let pid = runs.0.lock().ok().and_then(|mut list| list.remove(&request));
    if let Some(pid) = pid { kill_tree(pid); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn runs_a_line_in_its_folder_and_returns_output_and_exit_code() {
        let folder = std::env::temp_dir();
        let running = Mutex::new(HashMap::new());
        let done = run_line("echo bonjour && echo erreur 1>&2", &folder, &running, "r1", Duration::from_secs(20)).unwrap();
        assert_eq!(done.code, Some(0));
        assert!(done.output.contains("bonjour") && done.output.contains("erreur") && !done.timed_out && !done.stopped, "{}", done.output);
        let failed = run_line("exit 3", &folder, &running, "r2", Duration::from_secs(20)).unwrap();
        assert_eq!(failed.code, Some(3));
        assert!(running.lock().unwrap().is_empty());
        for bad in ["", "   ", "echo a\necho b"] { assert!(run_line(bad, &folder, &running, "r3", Duration::from_secs(5)).is_err()); }
        assert!(run_line(&"x".repeat(2001), &folder, &running, "r3", Duration::from_secs(5)).is_err());
    }
    #[test] fn a_command_that_lasts_too_long_is_ended() {
        let running = Mutex::new(HashMap::new());
        let line = if cfg!(windows) { "ping -n 30 127.0.0.1" } else { "sleep 30" };
        let started = Instant::now();
        let done = run_line(line, &std::env::temp_dir(), &running, "r", Duration::from_millis(600)).unwrap();
        assert!(done.timed_out && done.code.is_none() && started.elapsed() < Duration::from_secs(10));
    }
    #[test] fn long_output_keeps_its_beginning_and_its_end() {
        let text = format!("début{}fin", "x".repeat(40_000));
        let short = shorten(&text);
        assert!(short.starts_with("début") && short.ends_with("fin") && short.contains("caractères non affichés") && short.chars().count() < 16_000);
        assert_eq!(shorten("court"), "court");
    }
}
