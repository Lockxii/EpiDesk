//! Files an agent may reach through its tools: its own artifacts folder (Documents/EpiDesk) and the folders the user
//! linked to the workspace (project folders, extra folders of the agent). Every path is a root plus a relative path;
//! nothing outside the root can be reached, not even through `..` or a link. Text files only, with size limits.
//! These commands list, search, read, write, move and copy; a deleted item goes to the system's recycle bin, never erased.
use crate::{atomic_write, data_dir};
use serde::Serialize;
use std::{fs, io::Read, path::{Component, Path, PathBuf}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

const MAX_READ: usize = 200 * 1024;
const MAX_WRITE: usize = 400 * 1024;
const MAX_RESULTS: usize = 40;
const MAX_VISITED: usize = 30_000;
const MAX_DEPTH: usize = 12;
const HISTORY: usize = 60;
/// Folders that are never listed or searched: tooling output and version-control data.
const SKIPPED: [&str; 10] = [".git", "node_modules", "target", "dist", "build", ".venv", "venv", "__pycache__", ".idea", ".vs"];
/// File types an agent never writes: programs, launchers and system files that act when double-clicked.
/// Never written by an agent: programs, installers, shortcuts and the script types Windows runs on a double click.
const BLOCKED: [&str; 34] = ["exe", "dll", "msi", "msp", "lnk", "scr", "com", "pif", "cpl", "msc", "reg", "inf", "sys", "vbs", "vbe", "jse", "wsf", "wsh", "ws", "sct", "hta", "bat", "cmd", "ps1", "psm1", "scf", "url", "jar", "chm", "hlp", "gadget", "application", "desktop", "appimage"];
/// Opened with their default application from the chat: documents, images and source files that open in an editor or a viewer.
/// Anything else, such as .js, .py or .sh (which Windows or an installed interpreter may run when opened), is only shown in its folder.
const OPENABLE: [&str; 48] = ["md", "markdown", "txt", "pdf", "csv", "tsv", "json", "yaml", "yml", "toml", "xml", "log", "ini", "cfg", "conf", "c", "h", "cpp", "hpp", "cc", "cs", "rs", "go", "java", "kt", "swift", "ts", "tsx", "jsx", "css", "scss", "less", "sql", "tex", "html", "htm", "svg", "png", "jpg", "jpeg", "gif", "webp", "bmp", "lua", "asm", "s", "diff", "patch"];
pub fn opens_safely(path: &Path) -> bool { path.extension().map(|e| e.to_string_lossy().to_lowercase()).is_some_and(|e| OPENABLE.contains(&e.as_str())) }

#[derive(Serialize)]
pub struct Entry { name: String, dir: bool, size: u64 }
#[derive(Debug, PartialEq, Serialize)]
pub struct Found { root: String, path: String, line: Option<u32>, text: Option<String> }
#[derive(Serialize)]
pub struct ReadResult { content: String, truncated: bool, size: u64 }
#[derive(Serialize)]
pub struct WriteResult { created: bool, path: String }
#[derive(Serialize)]
pub struct EditResult { path: String }

fn plain(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") { Some(short) if short.as_bytes().get(1) == Some(&b':') => PathBuf::from(short), _ => path }
}
pub(crate) fn artifacts(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    // A development build (another identifier) keeps its artifacts apart from the real ones.
    let name = if app.config().identifier == "fr.epidesk.desktop" { "EpiDesk" } else { "EpiDesk (dev)" };
    let dir = app.path().document_dir().map_err(|_| "Dossier Documents indisponible")?.join(name);
    fs::create_dir_all(&dir).map_err(|_| "Impossible de créer le dossier des artefacts")?;
    fs::canonicalize(&dir).map(plain).map_err(|_| "Dossier des artefacts inaccessible".into())
}
/// A root must be a real folder that is neither a whole drive, nor the home folder or anything above it, nor a system
/// or application-data folder. The artifacts folder is always accepted.
pub fn root_allowed(root: &Path, home: Option<&Path>, artifacts: &Path, protected: &[PathBuf]) -> bool {
    if root == artifacts { return true; }
    if root.components().filter(|part| matches!(part, Component::Normal(_))).count() == 0 { return false; }
    if home.is_some_and(|home| home.starts_with(root)) { return false; }
    !protected.iter().any(|blocked| root.starts_with(blocked) || blocked.starts_with(root))
}
fn protected_folders(home: Option<&Path>) -> Vec<PathBuf> {
    let mut list: Vec<PathBuf> = ["WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "APPDATA", "LOCALAPPDATA"].iter().filter_map(|name| std::env::var_os(name)).map(PathBuf::from).collect();
    if cfg!(not(windows)) { list.extend(["/etc", "/usr", "/bin", "/sbin", "/lib", "/var", "/boot", "/sys", "/proc", "/dev", "/root"].map(PathBuf::from)); }
    if let Some(home) = home { list.extend([".ssh", ".gnupg", ".config", ".local", ".aws", "AppData"].map(|name| home.join(name))); }
    list.into_iter().filter_map(|path| fs::canonicalize(&path).ok().map(plain)).collect()
}
pub(crate) fn check_root(app: &tauri::AppHandle, root: &str) -> Result<PathBuf, String> {
    let given = Path::new(root);
    if root.len() > 1000 || !given.is_absolute() { return Err("Dossier invalide".into()); }
    let root = fs::canonicalize(given).map(plain).map_err(|_| "Dossier introuvable sur cet ordinateur")?;
    if !root.is_dir() { return Err("Ce chemin n’est pas un dossier".into()); }
    let home = app.path().home_dir().ok().and_then(|home| fs::canonicalize(home).ok()).map(plain);
    if root_allowed(&root, home.as_deref(), &artifacts(app)?, &protected_folders(home.as_deref())) { Ok(root) } else { Err("Ce dossier n’est pas accessible aux agents".into()) }
}
/// The path inside the root, refusing anything that would leave it. The target itself may not exist yet.
pub fn resolve(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let cleaned = relative.trim().replace('\\', "/");
    if cleaned.len() > 400 { return Err("Chemin trop long".into()); }
    let mut target = root.to_path_buf();
    for part in Path::new(cleaned.trim_matches('/')).components() {
        match part { Component::Normal(name) => target.push(name), Component::CurDir => (), _ => return Err("Chemin refusé : il doit rester dans le dossier".into()) }
    }
    // Links are followed by the system: check where the deepest existing part really is.
    let mut existing = target.as_path();
    while !existing.exists() { existing = existing.parent().ok_or("Chemin invalide")?; }
    let real = fs::canonicalize(existing).map(plain).map_err(|_| "Chemin inaccessible")?;
    if real.starts_with(root) { Ok(target) } else { Err("Chemin refusé : il sort du dossier".into()) }
}
fn skipped(name: &str) -> bool { name.starts_with('.') || SKIPPED.contains(&name.to_lowercase().as_str()) }
fn relative_to(root: &Path, path: &Path) -> String { path.strip_prefix(root).unwrap_or(path).to_string_lossy().replace('\\', "/") }
fn read_text(path: &Path, limit: usize) -> Result<(String, bool, u64), String> {
    let meta = fs::metadata(path).map_err(|_| "Fichier introuvable")?;
    if !meta.is_file() { return Err("Ce chemin n’est pas un fichier".into()); }
    let mut bytes = Vec::new();
    fs::File::open(path).map_err(|_| "Fichier illisible")?.take(limit as u64 + 4).read_to_end(&mut bytes).map_err(|_| "Fichier illisible")?;
    let truncated = bytes.len() > limit;
    bytes.truncate(limit);
    if bytes.contains(&0) { return Err("Ce fichier n’est pas un fichier texte".into()); }
    // A cut may fall in the middle of a character: drop the incomplete tail instead of refusing the file.
    let text = match String::from_utf8(bytes) { Ok(text) => text, Err(error) if truncated && error.utf8_error().valid_up_to() + 4 >= limit => { let valid = error.utf8_error().valid_up_to(); String::from_utf8_lossy(&error.as_bytes()[..valid]).into_owned() } Err(_) => return Err("Ce fichier n’est pas un fichier texte (UTF-8)".into()) };
    Ok((text, truncated, meta.len()))
}
/// Keeps the previous content of a file the agent is about to change, in the app's data folder.
fn keep_history(app: &tauri::AppHandle, path: &Path) {
    let Ok(dir) = data_dir(app).map(|dir| dir.join("file-history")) else { return };
    if fs::create_dir_all(&dir).is_err() { return; }
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let name: String = path.file_name().map(|n| n.to_string_lossy().chars().filter(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_')).take(80).collect()).unwrap_or_default();
    let _ = fs::copy(path, dir.join(format!("{stamp:015}-{name}")));
    let mut names: Vec<_> = fs::read_dir(&dir).into_iter().flatten().flatten().map(|entry| entry.path()).collect();
    names.sort();
    for old in names.iter().take(names.len().saturating_sub(HISTORY)) { let _ = fs::remove_file(old); }
}
fn check_writable(path: &Path, content: &str) -> Result<(), String> {
    if content.len() > MAX_WRITE { return Err("Contenu trop volumineux (400 Ko maximum)".into()); }
    let extension = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if BLOCKED.contains(&extension.as_str()) { return Err(format!("Les agents n’écrivent pas de fichiers .{extension}")); }
    if path.file_name().is_none() || path.is_dir() { return Err("Indique un nom de fichier".into()); }
    Ok(())
}

#[tauri::command]
pub fn agent_artifacts_dir(app: tauri::AppHandle) -> Result<String, String> { Ok(artifacts(&app)?.to_string_lossy().into_owned()) }

#[tauri::command]
pub async fn agent_list(app: tauri::AppHandle, root: String, relative: String) -> Result<Vec<Entry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = check_root(&app, &root)?;
        let folder = resolve(&root, &relative)?;
        if !folder.is_dir() { return Err("Dossier introuvable".into()); }
        let mut entries: Vec<Entry> = fs::read_dir(&folder).map_err(|_| "Dossier illisible")?.flatten().filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let meta = entry.metadata().ok()?;
            (!skipped(&name)).then_some(Entry { name, dir: meta.is_dir(), size: if meta.is_file() { meta.len() } else { 0 } })
        }).collect();
        entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        entries.truncate(300);
        Ok(entries)
    }).await.map_err(|_| "Lecture interrompue")?
}

/// Files whose name contains the query, or (with `content`) the first line of each text file that contains it.
pub fn search(roots: &[PathBuf], query: &str, content: bool, deadline: Duration) -> Vec<Found> {
    let needle = query.trim().to_lowercase();
    let (mut found, mut visited, started) = (Vec::new(), 0usize, Instant::now());
    if needle.is_empty() { return found; }
    for root in roots {
        let mut stack = vec![(root.clone(), 0usize)];
        while let Some((folder, depth)) = stack.pop() {
            for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
                visited += 1;
                if found.len() >= MAX_RESULTS || visited > MAX_VISITED || started.elapsed() > deadline { return found; }
                let Ok(name) = entry.file_name().into_string() else { continue };
                let Ok(kind) = entry.file_type() else { continue };
                if skipped(&name) || kind.is_symlink() { continue; }
                let path = entry.path();
                if kind.is_dir() { if depth < MAX_DEPTH { stack.push((path, depth + 1)); } continue; }
                let item = |line, text| Found { root: root.to_string_lossy().into_owned(), path: relative_to(root, &path), line, text };
                if !content { if name.to_lowercase().contains(&needle) { found.push(item(None, None)); } continue; }
                if entry.metadata().map(|meta| meta.len() > 512 * 1024).unwrap_or(true) { continue; }
                let Ok((text, _, _)) = read_text(&path, 512 * 1024) else { continue };
                if let Some((number, line)) = text.lines().enumerate().find(|(_, line)| line.to_lowercase().contains(&needle)) { found.push(item(Some(number as u32 + 1), Some(line.trim().chars().take(200).collect()))); }
            }
        }
    }
    found
}

#[tauri::command]
pub async fn agent_find(app: tauri::AppHandle, roots: Vec<String>, query: String, content: bool) -> Result<Vec<Found>, String> {
    if query.len() > 200 || roots.len() > 40 { return Err("Recherche invalide".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let roots: Vec<PathBuf> = roots.iter().filter_map(|root| check_root(&app, root).ok()).collect();
        Ok(search(&roots, &query, content, Duration::from_secs(4)))
    }).await.map_err(|_| "Recherche interrompue")?
}

#[tauri::command]
pub async fn agent_read(app: tauri::AppHandle, root: String, relative: String) -> Result<ReadResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (content, truncated, size) = read_text(&resolve(&check_root(&app, &root)?, &relative)?, MAX_READ)?;
        Ok(ReadResult { content, truncated, size })
    }).await.map_err(|_| "Lecture interrompue")?
}

#[tauri::command]
pub async fn agent_write(app: tauri::AppHandle, root: String, relative: String, content: String) -> Result<WriteResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = check_root(&app, &root)?;
        let path = resolve(&root, &relative)?;
        check_writable(&path, &content)?;
        let created = !path.exists();
        if created { if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|_| "Impossible de créer le dossier")?; } } else { keep_history(&app, &path); }
        // Checked again now that the folders exist: nothing on the way may lead outside the root.
        resolve(&root, &relative)?;
        atomic_write(&path, content.as_bytes())?;
        Ok(WriteResult { created, path: path.to_string_lossy().into_owned() })
    }).await.map_err(|_| "Écriture interrompue")?
}

/// Replaces one exact passage of a file. The passage must appear exactly once, so the change is never ambiguous.
pub fn replace_once(text: &str, find: &str, replace: &str) -> Result<String, String> {
    if find.is_empty() { return Err("Indique le passage à remplacer".into()); }
    match text.matches(find).count() {
        0 => Err("Passage introuvable dans le fichier : relis-le et recopie le passage exact".into()),
        1 => Ok(text.replacen(find, replace, 1)),
        count => Err(format!("Ce passage apparaît {count} fois : donne un extrait plus long pour désigner un seul endroit")),
    }
}

#[tauri::command]
pub async fn agent_edit(app: tauri::AppHandle, root: String, relative: String, find: String, replace: String) -> Result<EditResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve(&check_root(&app, &root)?, &relative)?;
        let (text, truncated, _) = read_text(&path, MAX_WRITE)?;
        if truncated { return Err("Fichier trop volumineux pour être modifié (400 Ko maximum)".into()); }
        let updated = replace_once(&text, &find, &replace)?;
        check_writable(&path, &updated)?;
        keep_history(&app, &path);
        atomic_write(&path, updated.as_bytes())?;
        Ok(EditResult { path: path.to_string_lossy().into_owned() })
    }).await.map_err(|_| "Modification interrompue")?
}

#[tauri::command]
pub async fn agent_append(app: tauri::AppHandle, root: String, relative: String, content: String) -> Result<WriteResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = check_root(&app, &root)?;
        let path = resolve(&root, &relative)?;
        let created = !path.exists();
        let mut text = if created { String::new() } else { let (text, truncated, _) = read_text(&path, MAX_WRITE)?; if truncated { return Err("Fichier trop volumineux pour être complété (400 Ko maximum)".into()); } text };
        if !text.is_empty() && !text.ends_with('\n') { text.push('\n'); }
        text.push_str(&content);
        if !text.ends_with('\n') { text.push('\n'); }
        check_writable(&path, &text)?;
        if created { if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|_| "Impossible de créer le dossier")?; } resolve(&root, &relative)?; } else { keep_history(&app, &path); }
        atomic_write(&path, text.as_bytes())?;
        Ok(WriteResult { created, path: path.to_string_lossy().into_owned() })
    }).await.map_err(|_| "Écriture interrompue")?
}

#[tauri::command]
pub async fn agent_mkdir(app: tauri::AppHandle, root: String, relative: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = check_root(&app, &root)?;
        let path = resolve(&root, &relative)?;
        if path.is_dir() { return Ok(false); }
        if path.exists() { return Err("Un fichier porte déjà ce nom".into()); }
        fs::create_dir_all(&path).map_err(|_| "Impossible de créer le dossier")?;
        resolve(&root, &relative)?;
        Ok(true)
    }).await.map_err(|_| "Création interrompue")?
}

/// Where a moved or copied item lands: a new name that is not a program, inside a folder that exists or can be created.
fn destination(app: &tauri::AppHandle, root: &str, relative: &str) -> Result<PathBuf, String> {
    let root = check_root(app, root)?;
    let path = resolve(&root, relative)?;
    if path == root { return Err("Indique un nom dans le dossier de destination".into()); }
    if path.exists() { return Err("Un fichier ou un dossier porte déjà ce nom à l’arrivée : rien n’a été remplacé".into()); }
    check_writable(&path, "")?;
    if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|_| "Impossible de créer le dossier de destination")?; }
    resolve(&root, relative)
}
fn source(app: &tauri::AppHandle, root: &str, relative: &str) -> Result<PathBuf, String> {
    let root = check_root(app, root)?;
    let path = resolve(&root, relative)?;
    if path == root { return Err("Le dossier lui-même ne peut pas être déplacé ni supprimé".into()); }
    // A link is never followed out of the folder: `resolve` checked where it really points.
    if !path.exists() { return Err("Fichier ou dossier introuvable".into()); }
    Ok(path)
}

/// Moves or renames a file or a folder. Nothing is ever replaced.
#[tauri::command]
pub async fn agent_move(app: tauri::AppHandle, root: String, relative: String, to_root: String, to_relative: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let from = source(&app, &root, &relative)?;
        let to = destination(&app, &to_root, &to_relative)?;
        if to.starts_with(&from) { return Err("Un dossier ne peut pas être déplacé dans lui-même".into()); }
        if fs::rename(&from, &to).is_err() {
            // Another drive: a file is copied then removed; a folder stays where it is.
            if !from.is_file() { return Err("Ce dossier ne peut pas être déplacé vers un autre disque".into()); }
            fs::copy(&from, &to).map_err(|_| "Déplacement impossible")?;
            fs::remove_file(&from).map_err(|_| "Le fichier a été copié, mais l’original n’a pas pu être retiré")?;
        }
        Ok(to.to_string_lossy().into_owned())
    }).await.map_err(|_| "Déplacement interrompu")?
}

#[tauri::command]
pub async fn agent_copy(app: tauri::AppHandle, root: String, relative: String, to_root: String, to_relative: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let from = source(&app, &root, &relative)?;
        if !from.is_file() { return Err("Seuls les fichiers peuvent être copiés".into()); }
        if fs::metadata(&from).map(|meta| meta.len() > 200 * 1024 * 1024).unwrap_or(true) { return Err("Fichier trop volumineux pour être copié (200 Mo maximum)".into()); }
        let to = destination(&app, &to_root, &to_relative)?;
        fs::copy(&from, &to).map_err(|_| "Copie impossible")?;
        Ok(to.to_string_lossy().into_owned())
    }).await.map_err(|_| "Copie interrompue")?
}

/// Sends a file or a folder to the system's recycle bin, where it can be restored. Nothing is erased for good.
#[cfg(windows)]
pub fn recycle(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[repr(C)]
    #[allow(non_snake_case)]
    struct Operation { hwnd: *mut std::ffi::c_void, wFunc: u32, pFrom: *const u16, pTo: *const u16, fFlags: u16, fAnyOperationsAborted: i32, hNameMappings: *mut std::ffi::c_void, lpszProgressTitle: *const u16 }
    #[link(name = "shell32")]
    extern "system" { fn SHFileOperationW(operation: *mut Operation) -> i32; }
    // Delete, keeping the item restorable; no dialog, except a warning if it could not go to the bin.
    const DELETE: u32 = 3;
    const FLAGS: u16 = 0x0040 | 0x0010 | 0x0004 | 0x0400 | 0x4000;
    // The list of paths ends with two zeros.
    let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
    let mut operation = Operation { hwnd: std::ptr::null_mut(), wFunc: DELETE, pFrom: from.as_ptr(), pTo: std::ptr::null(), fFlags: FLAGS, fAnyOperationsAborted: 0, hNameMappings: std::ptr::null_mut(), lpszProgressTitle: std::ptr::null() };
    // SAFETY: the structure matches the 64-bit layout of SHFILEOPSTRUCTW and `from` outlives the call.
    let code = unsafe { SHFileOperationW(&mut operation) };
    if code != 0 || operation.fAnyOperationsAborted != 0 || path.exists() { return Err("La mise à la corbeille a échoué".into()); }
    Ok(())
}
/// Freedesktop trash: the item moves to the user's Trash folder with a note saying where it came from.
#[cfg(not(windows))]
pub fn recycle(path: &Path) -> Result<(), String> {
    let base = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share"))).ok_or("Corbeille introuvable")?.join("Trash");
    let (files, info) = (base.join("files"), base.join("info"));
    fs::create_dir_all(&files).and_then(|_| fs::create_dir_all(&info)).map_err(|_| "Corbeille inaccessible")?;
    let name = path.file_name().ok_or("Chemin invalide")?.to_string_lossy().into_owned();
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let kept = if files.join(&name).exists() { format!("{stamp}-{name}") } else { name };
    let escaped: String = path.to_string_lossy().bytes().map(|byte| if byte.is_ascii_alphanumeric() || b"/-_.~".contains(&byte) { (byte as char).to_string() } else { format!("%{byte:02X}") }).collect();
    fs::write(info.join(format!("{kept}.trashinfo")), format!("[Trash Info]\nPath={escaped}\nDeletionDate={}\n", utc_stamp(stamp))).map_err(|_| "Corbeille inaccessible")?;
    fs::rename(path, files.join(&kept)).map_err(|_| { let _ = fs::remove_file(info.join(format!("{kept}.trashinfo"))); "La mise à la corbeille a échoué (autre disque ?)".to_string() })
}
/// Seconds since 1970 as AAAA-MM-JJThh:mm:ss (UTC), for the trash note.
#[cfg_attr(windows, allow(dead_code))]
pub fn utc_stamp(seconds: u64) -> String {
    let (days, rest) = ((seconds / 86_400) as i64 + 719_468, seconds % 86_400);
    let (era, day_of_era) = (days.div_euclid(146_097), days.rem_euclid(146_097));
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * day_of_year + 2) / 153;
    let (day, month) = (day_of_year - (153 * shifted + 2) / 5 + 1, if shifted < 10 { shifted + 3 } else { shifted - 9 });
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}", rest / 3600, rest % 3600 / 60, rest % 60)
}

#[tauri::command]
pub async fn agent_delete(app: tauri::AppHandle, root: String, relative: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || recycle(&source(&app, &root, &relative)?)).await.map_err(|_| "Suppression interrompue")?
}

/// An image of a reachable folder as an address the interface can show (a `data:` address: the window loads nothing from the disk by itself).
/// Bitmaps are recognised by their bytes; an SVG is only ever shown as an image, where nothing it contains can run.
#[tauri::command]
pub async fn agent_image(app: tauri::AppHandle, root: String, relative: String) -> Result<String, String> {
    use base64::Engine;
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve(&check_root(&app, &root)?, &relative)?;
        let meta = fs::metadata(&path).map_err(|_| "Image introuvable")?;
        if !meta.is_file() || meta.len() > 8 * 1024 * 1024 { return Err("Image introuvable ou trop volumineuse (8 Mo maximum)".into()); }
        let bytes = fs::read(&path).map_err(|_| "Image illisible")?;
        let svg = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("svg")) && std::str::from_utf8(&bytes).is_ok_and(|text| text.contains("<svg"));
        let mime = if svg { "image/svg+xml" } else { match crate::web::image_kind(&bytes) { Some("jpg") => "image/jpeg", Some("png") => "image/png", Some("gif") => "image/gif", Some("webp") => "image/webp", _ => return Err("Ce fichier n’est pas une image".into()) } };
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
    }).await.map_err(|_| "Lecture interrompue")?
}

/// Writes a PDF made by the interface. Only PDF files, recognised by their first bytes: no other binary file is ever written for an agent.
#[tauri::command]
pub async fn agent_write_bytes(app: tauri::AppHandle, root: String, relative: String, data: String) -> Result<WriteResult, String> {
    use base64::Engine;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|_| "Contenu illisible")?;
        if bytes.len() > 8 * 1024 * 1024 { return Err("Document trop volumineux (8 Mo maximum)".into()); }
        let root = check_root(&app, &root)?;
        let path = resolve(&root, &relative)?;
        if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) || !bytes.starts_with(b"%PDF-") { return Err("Seuls des documents PDF peuvent être écrits ainsi".into()); }
        if path.is_dir() { return Err("Indique un nom de fichier".into()); }
        let created = !path.exists();
        if created { if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|_| "Impossible de créer le dossier")?; } } else { keep_history(&app, &path); }
        resolve(&root, &relative)?;
        atomic_write(&path, &bytes)?;
        Ok(WriteResult { created, path: path.to_string_lossy().into_owned() })
    }).await.map_err(|_| "Écriture interrompue")?
}

#[tauri::command]
/// Opens a file (or shows it in its folder). Returns false when a file that could run on open was shown in its folder instead.
pub fn agent_open(app: tauri::AppHandle, root: String, relative: String, reveal: bool) -> Result<bool, String> {
    let path = resolve(&check_root(&app, &root)?, &relative)?;
    if !path.exists() { return Err("Fichier introuvable sur cet ordinateur".into()); }
    let direct = path.is_dir() || opens_safely(&path);
    if path.is_file() && (reveal || !direct) { app.opener().reveal_item_in_dir(&path).map_err(|_| "Impossible d’afficher le fichier")?; return Ok(reveal); }
    app.opener().open_path(path.to_string_lossy().to_string(), None::<&str>).map_err(|_| "Impossible d’ouvrir le fichier")?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("epidesk-agent-files-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir); fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(&dir).map(plain).unwrap()
    }
    #[test] fn only_documents_and_sources_open_directly() {
        for name in ["plan.md", "page.HTML", "main.c", "notes.txt", "schema.svg"] { assert!(opens_safely(Path::new(name)), "{name}"); }
        // Scripts that an interpreter or Windows Script Host would run are shown in their folder instead.
        for name in ["script.js", "run.py", "install.sh", "Makefile", "outil.rb", "macro.hta"] { assert!(!opens_safely(Path::new(name)), "{name}"); }
        assert!(check_writable(Path::new("script.js"), "x").is_ok());
        for name in ["piege.hta", "raccourci.url", "lancer.WSF", "outil.jar"] { assert!(check_writable(Path::new(name), "x").is_err(), "{name}"); }
    }
    #[test] fn paths_cannot_leave_the_root() {
        let root = folder("resolve");
        fs::create_dir_all(root.join("src")).unwrap(); fs::write(root.join("src").join("main.c"), "int main;").unwrap();
        assert_eq!(resolve(&root, "src/main.c").unwrap(), root.join("src").join("main.c"));
        assert_eq!(resolve(&root, "src\\nouveau\\fichier.c").unwrap(), root.join("src").join("nouveau").join("fichier.c"));
        assert_eq!(resolve(&root, "").unwrap(), root);
        for bad in ["../secret.txt", "src/../../secret.txt", "..", "src/../..", if cfg!(windows) { "C:\\Windows\\win.ini" } else { "src/../../../etc/passwd" }] { assert!(resolve(&root, bad).is_err(), "{bad}"); }
        // A leading slash or a network-style prefix is read as "from the root of this folder", never as an absolute path.
        for inside in ["/etc/passwd", "\\\\serveur\\partage\\x", "./src/main.c"] { assert!(resolve(&root, inside).unwrap().starts_with(&root), "{inside}"); }
        assert_eq!(resolve(&root, "/etc/passwd").unwrap(), root.join("etc").join("passwd"));
        fs::remove_dir_all(root).unwrap();
    }
    #[test] fn only_ordinary_folders_can_be_roots() {
        let (home, artifacts) = (PathBuf::from(if cfg!(windows) { r"C:\Users\alex" } else { "/home/alex" }), PathBuf::from(if cfg!(windows) { r"C:\Users\alex\Documents\EpiDesk" } else { "/home/alex/Documents/EpiDesk" }));
        let protected = vec![home.join("AppData"), PathBuf::from(if cfg!(windows) { r"C:\Windows" } else { "/etc" })];
        let check = |path: &str| root_allowed(Path::new(path), Some(&home), &artifacts, &protected);
        if cfg!(windows) {
            assert!(check(r"C:\Users\alex\Documents\EpiDesk") && check(r"C:\Users\alex\projets\minishell") && check(r"D:\code"));
            for bad in [r"C:\", r"C:\Users", r"C:\Users\alex", r"C:\Windows\System32", r"C:\Users\alex\AppData\Roaming\x"] { assert!(!check(bad), "{bad}"); }
        } else {
            assert!(check("/home/alex/Documents/EpiDesk") && check("/home/alex/projets/minishell"));
            for bad in ["/", "/home", "/home/alex", "/etc/ssh", "/home/alex/AppData/x"] { assert!(!check(bad), "{bad}"); }
        }
    }
    #[test] fn finds_by_name_and_by_content_skipping_tooling_folders() {
        let root = folder("search");
        for dir in ["src", "node_modules/lib", ".git"] { fs::create_dir_all(root.join(dir)).unwrap(); }
        fs::write(root.join("src").join("parser.c"), "#include <stdio.h>\nint parse_line(char *s);\n").unwrap();
        fs::write(root.join("src").join("main.c"), "int main(void) { return parse_line(0); }\n").unwrap();
        fs::write(root.join("node_modules").join("lib").join("parser.js"), "parse_line").unwrap();
        fs::write(root.join(".git").join("parser"), "parse_line").unwrap();
        fs::write(root.join("image.bin"), [0u8, 159, 146, 150]).unwrap();
        let names = search(&[root.clone()], "PARSER", false, Duration::from_secs(5));
        assert_eq!(names.iter().map(|found| found.path.as_str()).collect::<Vec<_>>(), ["src/parser.c"]);
        let mut lines = search(&[root.clone()], "parse_line", true, Duration::from_secs(5));
        lines.sort_by(|a, b| a.path.cmp(&b.path));
        assert_eq!(lines.iter().map(|found| (found.path.as_str(), found.line)).collect::<Vec<_>>(), [("src/main.c", Some(1)), ("src/parser.c", Some(2))]);
        assert_eq!(lines[1].text.as_deref(), Some("int parse_line(char *s);"));
        assert!(search(&[root.clone()], "  ", false, Duration::from_secs(5)).is_empty());
        fs::remove_dir_all(root).unwrap();
    }
    #[test] fn reads_text_only_and_edits_one_exact_passage() {
        let root = folder("read");
        fs::write(root.join("notes.md"), "été\n".repeat(10)).unwrap(); fs::write(root.join("image.png"), [137u8, 80, 78, 71, 0, 0]).unwrap();
        let (text, truncated, size) = read_text(&root.join("notes.md"), 1000).unwrap();
        assert!(text.starts_with("été\n") && !truncated && size == 60);
        let (cut, truncated, _) = read_text(&root.join("notes.md"), 8).unwrap();
        assert!(truncated && cut.starts_with("été") && cut.len() <= 8);
        assert!(read_text(&root.join("image.png"), 1000).is_err() && read_text(&root, 1000).is_err());
        assert_eq!(replace_once("a = 1;\nb = 2;\n", "b = 2;", "b = 3;").unwrap(), "a = 1;\nb = 3;\n");
        assert!(replace_once("x x", "x", "y").unwrap_err().contains("2 fois"));
        assert!(replace_once("abc", "zzz", "y").is_err() && replace_once("abc", "", "y").is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test] fn stamps_are_utc_dates() {
        assert_eq!(utc_stamp(0), "1970-01-01T00:00:00");
        assert_eq!(utc_stamp(951_782_400), "2000-02-29T00:00:00");
        assert_eq!(utc_stamp(1_767_225_599), "2025-12-31T23:59:59");
        assert_eq!(utc_stamp(1_767_225_600), "2026-01-01T00:00:00");
    }
    /// Puts a real (tiny, clearly named) file in the system's recycle bin: `cargo test recycle -- --ignored`.
    #[test] #[ignore = "met un vrai fichier dans la corbeille du système"] fn a_deleted_file_goes_to_the_recycle_bin() {
        let root = folder("recycle");
        let file = root.join("epidesk-essai-corbeille.txt");
        fs::write(&file, "Fichier d’essai d’EpiDesk : peut être supprimé.").unwrap();
        fs::create_dir_all(root.join("epidesk-essai-dossier")).unwrap();
        fs::write(root.join("epidesk-essai-dossier").join("a.txt"), "x").unwrap();
        recycle(&file).unwrap();
        recycle(&root.join("epidesk-essai-dossier")).unwrap();
        assert!(!file.exists() && !root.join("epidesk-essai-dossier").exists());
        assert!(recycle(&root.join("absent.txt")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test] fn refuses_programs_and_oversized_content() {
        assert!(check_writable(Path::new("plan.md"), "ok").is_ok() && check_writable(Path::new("src/main.c"), "ok").is_ok() && check_writable(Path::new("build.sh"), "ok").is_ok());
        for bad in ["outil.exe", "script.PS1", "lance.bat", "raccourci.lnk"] { assert!(check_writable(Path::new(bad), "x").is_err(), "{bad}"); }
        assert!(check_writable(Path::new("gros.txt"), &"x".repeat(MAX_WRITE + 1)).is_err());
    }
}
