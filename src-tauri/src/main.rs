#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use atomicwrites::{AtomicFile, OverwriteBehavior};
use serde::{de::IgnoredAny, Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::{Path, PathBuf}, sync::Mutex, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const MAX_DATA: usize = 64 * 1024 * 1024;
/// A safety copy of the previous state is taken at most this often, not on every save.
const BACKUP_EVERY: Duration = Duration::from_secs(600);
/// Number of dated daily copies kept in `backups/`.
const BACKUP_DAYS: usize = 10;
/// Guards the workspace files and remembers when the last safety copy was taken.
struct Storage(Mutex<Option<Instant>>);

pub(crate) fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|_| "Dossier de données indisponible")?;
    fs::create_dir_all(&dir).map_err(|_| "Impossible de créer le dossier de données")?;
    Ok(dir)
}
fn data_path(app: &tauri::AppHandle) -> Result<PathBuf, String> { Ok(data_dir(app)?.join("workspace.json")) }

fn validate_data(data: &str) -> Result<Value, String> {
    if data.len() > MAX_DATA { return Err("Sauvegarde trop volumineuse (64 Mo maximum)".into()); }
    let value: Value = serde_json::from_str(data).map_err(|_| "Fichier JSON illisible")?;
    if value.get("version").and_then(Value::as_u64) != Some(1) { return Err("Version de sauvegarde non prise en charge".into()); }
    for name in ["projects", "tickets", "notes", "events", "agents", "sessions", "conversations", "resources"] {
        if !value.get(name).is_some_and(Value::is_array) { return Err(format!("Sauvegarde incomplète : {name}")); }
    }
    if !value.get("profile").is_some_and(Value::is_object) || !value.get("settings").is_some_and(Value::is_object) {
        return Err("Profil ou paramètres manquants".into());
    }
    Ok(value)
}

/// Accepts any JSON object and throws its content away while reading it.
struct AnyObject;
impl<'de> Deserialize<'de> for AnyObject {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Visitor;
        impl<'de> serde::de::Visitor<'de> for Visitor {
            type Value = AnyObject;
            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result { formatter.write_str("un objet") }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<AnyObject, A::Error> {
                while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
                Ok(AnyObject)
            }
        }
        deserializer.deserialize_map(Visitor)
    }
}
#[allow(dead_code)]
#[derive(Deserialize)]
struct WorkspaceShape {
    version: u64, projects: Vec<IgnoredAny>, tickets: Vec<IgnoredAny>, notes: Vec<IgnoredAny>, events: Vec<IgnoredAny>, agents: Vec<IgnoredAny>,
    sessions: Vec<IgnoredAny>, conversations: Vec<IgnoredAny>, resources: Vec<IgnoredAny>, profile: AnyObject, settings: AnyObject,
}
/// Same guarantees as `validate_data` (complete, well-formed JSON of version 1) without building the whole tree in memory:
/// used on every save and on every start.
fn check_data(data: &str) -> Result<(), String> {
    if data.len() > MAX_DATA { return Err("Sauvegarde trop volumineuse (64 Mo maximum)".into()); }
    let shape: WorkspaceShape = serde_json::from_str(data).map_err(|_| "Sauvegarde illisible ou incomplète")?;
    if shape.version != 1 { return Err("Version de sauvegarde non prise en charge".into()); }
    Ok(())
}

pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    AtomicFile::new(path, OverwriteBehavior::AllowOverwrite).write(|f| {
        f.write_all(bytes)?;
        f.sync_all()
    }).map_err(|_| "Écriture impossible. Vérifie les droits et l’espace disque.".into())
}

/// Civil date (UTC) of a Unix timestamp, without a date crate.
fn utc_date(seconds: u64) -> String {
    let z = (seconds / 86_400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z.rem_euclid(146_097);
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}
fn unix_now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }
fn is_daily_backup(name: &str) -> bool {
    name.len() == 25 && name.starts_with("workspace-") && name.ends_with(".json")
        && name[10..20].chars().enumerate().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() })
}
fn daily_backups(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir).into_iter().flatten().flatten()
        .filter_map(|entry| entry.file_name().into_string().ok()).filter(|name| is_daily_backup(name)).collect();
    names.sort();
    names
}
/// Best effort: `workspace.previous.json` holds the state from before this session (or from 10 minutes ago),
/// and `backups/workspace-YYYY-MM-DD.json` the state at the first save of each day.
fn rotate_backups(path: &Path, last: &mut Option<Instant>) {
    if last.is_some_and(|at| at.elapsed() < BACKUP_EVERY) || !path.is_file() { return; }
    let temp = path.with_extension("previous.tmp");
    if fs::copy(path, &temp).is_ok() && fs::rename(&temp, path.with_extension("previous.json")).is_err() { let _ = fs::remove_file(&temp); }
    if let Some(dir) = path.parent().map(|parent| parent.join("backups")) {
        if fs::create_dir_all(&dir).is_ok() {
            let today = dir.join(format!("workspace-{}.json", utc_date(unix_now())));
            if !today.exists() { let _ = fs::copy(path, &today); }
            let names = daily_backups(&dir);
            for name in names.iter().take(names.len().saturating_sub(BACKUP_DAYS)) { let _ = fs::remove_file(dir.join(name)); }
        }
    }
    *last = Some(Instant::now());
}

// File work never runs on the window thread: the interface stays responsive while the disk is busy.
#[tauri::command]
async fn load_workspace(app: tauri::AppHandle) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let storage = app.state::<Storage>();
        let _guard = storage.0.lock().map_err(|_| "Stockage occupé")?;
        let path = data_path(&app)?;
        if !path.exists() { return Ok(tauri::ipc::Response::new("null".to_string())); }
        let data = fs::read_to_string(&path).map_err(|_| "Impossible de lire les données locales")?;
        check_data(&data)?;
        Ok(tauri::ipc::Response::new(data))
    }).await.map_err(|_| "Lecture interrompue")?
}

#[tauri::command]
async fn save_workspace(app: tauri::AppHandle, data: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        check_data(&data)?;
        let storage = app.state::<Storage>();
        let mut last_backup = storage.0.lock().map_err(|_| "Stockage occupé")?;
        let path = data_path(&app)?;
        rotate_backups(&path, &mut last_backup);
        atomic_write(&path, data.as_bytes())
    }).await.map_err(|_| "Sauvegarde interrompue")?
}

#[derive(Serialize)]
struct Backup { name: String, size: u64, modified: u64 }
#[tauri::command]
async fn list_backups(app: tauri::AppHandle) -> Result<Vec<Backup>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir(&app)?;
        let describe = |path: PathBuf, name: String| fs::metadata(&path).ok().filter(|meta| meta.is_file()).map(|meta| Backup {
            name, size: meta.len(), modified: meta.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0),
        });
        let mut found: Vec<Backup> = daily_backups(&dir.join("backups")).into_iter().rev().filter_map(|name| describe(dir.join("backups").join(&name), name)).collect();
        found.extend(describe(dir.join("workspace.previous.json"), "workspace.previous.json".into()));
        Ok(found)
    }).await.map_err(|_| "Lecture interrompue")?
}
#[tauri::command]
async fn read_backup(app: tauri::AppHandle, name: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir(&app)?;
        let path = if name == "workspace.previous.json" { dir.join(&name) } else if is_daily_backup(&name) { dir.join("backups").join(&name) } else { return Err("Sauvegarde inconnue".into()) };
        validate_data(&fs::read_to_string(path).map_err(|_| "Sauvegarde illisible")?)
    }).await.map_err(|_| "Lecture interrompue")?
}

#[tauri::command]
async fn export_workspace(app: tauri::AppHandle, data: String) -> Result<bool, String> {
    check_data(&data)?;
    tauri::async_runtime::spawn_blocking(move || {
        let chosen = app.dialog().file().add_filter("Sauvegarde EpiDesk", &["json"]).set_file_name("EpiDesk-sauvegarde.json").blocking_save_file();
        let Some(chosen) = chosen else { return Ok(false) };
        let path = chosen.into_path().map_err(|_| "Destination invalide")?;
        atomic_write(&path, data.as_bytes())?;
        Ok(true)
    }).await.map_err(|_| "Export interrompu")?
}

#[tauri::command]
async fn import_workspace(app: tauri::AppHandle) -> Result<Option<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let chosen = app.dialog().file().add_filter("Sauvegarde EpiDesk", &["json"]).blocking_pick_file();
        let Some(chosen) = chosen else { return Ok(None) };
        let path = chosen.into_path().map_err(|_| "Fichier invalide")?;
        if fs::metadata(&path).map_err(|_| "Fichier inaccessible")?.len() > MAX_DATA as u64 { return Err("Fichier trop volumineux".into()); }
        let data = fs::read_to_string(path).map_err(|_| "Fichier illisible")?;
        validate_data(&data).map(Some)
    }).await.map_err(|_| "Import interrompu")?
}

#[tauri::command]
async fn pick_directory(app: tauri::AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().blocking_pick_folder().map(|f| f.into_path().map(|p| p.to_string_lossy().into_owned()).map_err(|_| "Dossier invalide".into())).transpose()
    }).await.map_err(|_| "Sélection interrompue")?
}

#[tauri::command]
async fn export_calendar(app: tauri::AppHandle, content: String) -> Result<bool, String> {
    if content.len() > 4 * 1024 * 1024 || !content.starts_with("BEGIN:VCALENDAR") { return Err("Calendrier invalide".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let chosen = app.dialog().file().add_filter("Calendrier iCalendar", &["ics"]).set_file_name("EpiDesk-calendrier.ics").blocking_save_file();
        let Some(chosen) = chosen else { return Ok(false) };
        let path = chosen.into_path().map_err(|_| "Destination invalide")?;
        atomic_write(&path, content.as_bytes())?;
        Ok(true)
    }).await.map_err(|_| "Export interrompu")?
}

#[tauri::command]
fn open_directory(app: tauri::AppHandle, path: String) -> Result<(), String> {
    if path.starts_with("\\\\") || path.starts_with("//") { return Err("Choisis un dossier local".into()); }
    let path = fs::canonicalize(path).map_err(|_| "Dossier introuvable sur cet ordinateur")?;
    if !path.is_dir() { return Err("Ce chemin n’est pas un dossier".into()); }
    app.opener().open_path(path.to_string_lossy().to_string(), None::<&str>).map_err(|_| "Impossible d’ouvrir le dossier".into())
}

// Ticket attachments are copied next to workspace.json so the JSON stays small and fast to save.
const MAX_ATTACHMENT: u64 = 100 * 1024 * 1024;
#[derive(Serialize)]
struct StoredAttachment { name: String, size: u64, stored: String }

pub(crate) fn attachments_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("attachments");
    fs::create_dir_all(&dir).map_err(|_| "Impossible de créer le dossier des pièces jointes")?;
    Ok(dir)
}
pub(crate) fn check_stored(stored: &str) -> Result<(), String> {
    let valid = !stored.is_empty() && stored.len() <= 200 && !stored.starts_with('.') && !stored.contains("..")
        && stored.chars().all(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '));
    if valid { Ok(()) } else { Err("Pièce jointe invalide".into()) }
}
fn stored_name(original: &str, salt: u128) -> String {
    let clean: String = original.chars().filter(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ')).take(80).collect();
    let clean = clean.trim().trim_start_matches('.').replace("..", ".");
    let mut hasher = Sha256::new();
    hasher.update(original.as_bytes());
    hasher.update(salt.to_le_bytes());
    let hash = format!("{:x}", hasher.finalize());
    format!("{}-{}", &hash[..16], if clean.is_empty() { "fichier" } else { clean.as_str() })
}

#[tauri::command]
async fn add_attachments(app: tauri::AppHandle) -> Result<Vec<StoredAttachment>, String> {
    let dir = attachments_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(files) = app.dialog().file().set_title("Joindre des fichiers").blocking_pick_files() else { return Ok(vec![]) };
        let mut added = Vec::new();
        for (index, file) in files.into_iter().take(10).enumerate() {
            let path = file.into_path().map_err(|_| "Fichier invalide")?;
            let meta = fs::metadata(&path).map_err(|_| "Fichier illisible")?;
            if !meta.is_file() { continue; }
            if meta.len() > MAX_ATTACHMENT { return Err("100 Mo maximum par fichier".into()); }
            let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "fichier".into());
            let salt = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0) + index as u128;
            let stored = stored_name(&name, salt);
            fs::copy(&path, dir.join(&stored)).map_err(|_| "Copie du fichier impossible")?;
            added.push(StoredAttachment { name, size: meta.len(), stored });
        }
        Ok(added)
    }).await.map_err(|_| "Ajout interrompu")?
}

#[tauri::command]
fn open_attachment(app: tauri::AppHandle, stored: String) -> Result<(), String> {
    check_stored(&stored)?;
    let path = attachments_dir(&app)?.join(&stored);
    if !path.is_file() { return Err("Fichier introuvable sur cet ordinateur".into()); }
    app.opener().open_path(path.to_string_lossy().to_string(), None::<&str>).map_err(|_| "Impossible d’ouvrir le fichier".into())
}

#[tauri::command]
fn remove_attachment(app: tauri::AppHandle, stored: String) -> Result<(), String> {
    check_stored(&stored)?;
    match fs::remove_file(attachments_dir(&app)?.join(&stored)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("Suppression du fichier impossible".into()),
    }
}

#[tauri::command]
async fn export_attachment(app: tauri::AppHandle, stored: String, name: String) -> Result<bool, String> {
    check_stored(&stored)?;
    let source = attachments_dir(&app)?.join(&stored);
    if !source.is_file() { return Err("Fichier introuvable sur cet ordinateur".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app.dialog().file().set_file_name(&name).blocking_save_file() else { return Ok(false) };
        let path = chosen.into_path().map_err(|_| "Destination invalide")?;
        fs::copy(&source, &path).map_err(|_| "Copie impossible")?;
        Ok(true)
    }).await.map_err(|_| "Export interrompu")?
}

#[tauri::command]
fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|_| "Lien invalide")?;
    if !matches!(parsed.scheme(), "https" | "http") || parsed.host_str().is_none() || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Seuls les liens web HTTP(S) sont autorisés".into());
    }
    app.opener().open_url(parsed.as_str(), None::<&str>).map_err(|_| "Impossible d’ouvrir ce lien".into())
}

#[tauri::command]
fn notify(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    let short = |text: String, max: usize| text.chars().take(max).collect::<String>();
    app.notification().builder().title(short(title, 120)).body(short(body, 300)).show().map_err(|_| "Notification indisponible".into())
}

#[derive(Clone, Deserialize)]
pub(crate) struct Agent {
    pub(crate) id: String, pub(crate) provider: String, pub(crate) endpoint: String, pub(crate) model: String, pub(crate) system: String,
    #[serde(default)] pub(crate) thinking: bool,
    /// How much the model reasons before answering: off, low, medium, high or max. Absent: `thinking` decides (local) or the provider's default.
    #[serde(default)] pub(crate) effort: Option<String>,
}
/// A conversation message. Tool use adds two shapes: an assistant message carrying `tool_calls`, and a `tool` message
/// answering one of them through `tool_call_id`.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Message {
    pub(crate) role: String,
    #[serde(default)] pub(crate) content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub(crate) tool_calls: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub(crate) tool_call_id: Option<String>,
}
impl Message {
    pub(crate) fn text(role: &str, content: String) -> Self { Message { role: role.into(), content, tool_calls: None, tool_call_id: None } }
}

pub(crate) fn endpoint(agent: &Agent, suffix: &str) -> Result<url::Url, String> {
    if agent.id.is_empty() || agent.id.len() > 100 || agent.endpoint.len() > 2048 { return Err("Configuration invalide".into()); }
    let mut url = url::Url::parse(&agent.endpoint).map_err(|_| "Adresse API invalide")?;
    let local = match url.host() {
        Some(url::Host::Domain("localhost")) => true,
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        _ => false,
    };
    if url.scheme() != "https" && !(url.scheme() == "http" && local) { return Err("HTTPS requis, sauf pour un serveur local".into()); }
    if !url.username().is_empty() || url.password().is_some() || url.host_str().is_none() || url.query().is_some() || url.fragment().is_some() {
        return Err("Adresse API invalide : retire identifiants, paramètres et fragments".into());
    }
    match agent.provider.as_str() {
        "openai" if url.host_str() != Some("api.openai.com") => return Err("Utilise le connecteur Compatible pour un autre serveur".into()),
        "anthropic" if url.host_str() != Some("api.anthropic.com") => return Err("Adresse Claude non reconnue".into()),
        "gemini" if url.host_str() != Some("generativelanguage.googleapis.com") => return Err("Adresse Gemini non reconnue".into()),
        "openai" | "anthropic" | "gemini" | "ollama" | "compatible" => (),
        _ => return Err("Fournisseur non pris en charge".into()),
    }
    url.set_path(&format!("{}/{}", url.path().trim_end_matches('/'), suffix));
    Ok(url)
}

fn credential(agent: &Agent) -> Result<keyring::Entry, String> {
    endpoint(agent, "models")?;
    let binding = format!("{}:{}", agent.provider, agent.endpoint.trim_end_matches('/'));
    let digest = Sha256::digest(binding.as_bytes());
    keyring::Entry::new("fr.epidesk.desktop", &format!("{}:{:x}", agent.id, digest)).map_err(|_| "Coffre de clés indisponible".into())
}

#[tauri::command]
async fn set_agent_key(agent: Agent, key: String) -> Result<(), String> {
    if key.len() > 4096 || key.trim().is_empty() { return Err("Clé invalide".into()); }
    tauri::async_runtime::spawn_blocking(move || credential(&agent)?.set_password(key.trim()).map_err(|_| "Impossible d’enregistrer la clé dans le coffre système. Sous Kubuntu, active KWallet/Secret Service.".into())).await.map_err(|_| "Coffre indisponible")?
}

#[tauri::command]
async fn agent_key_status(agent: Agent) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || match credential(&agent)?.get_password() {
        Ok(_) => Ok(true), Err(keyring::Error::NoEntry) => Ok(false), Err(_) => Err("Déverrouille le coffre système pour accéder aux clés".into())
    }).await.map_err(|_| "Coffre indisponible")?
}

#[tauri::command]
async fn delete_agent_key(agent: Agent) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || match credential(&agent)?.delete_credential() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()), Err(_) => Err("Impossible de retirer la clé".into())
    }).await.map_err(|_| "Coffre indisponible")?
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().timeout(Duration::from_secs(120)).connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|_| "Client réseau indisponible".into())
}

/// Adds the agent's key (read from the system vault) to a request built by `http`.
pub(crate) async fn request(http: &reqwest::Client, agent: &Agent, method: reqwest::Method, suffix: &str) -> Result<reqwest::RequestBuilder, String> {
    let url = endpoint(agent, suffix)?;
    let agent_copy = agent.clone();
    let key = tauri::async_runtime::spawn_blocking(move || match credential(&agent_copy)?.get_password() {
        Ok(k) => Ok(k),
        Err(keyring::Error::NoEntry) if matches!(agent_copy.provider.as_str(), "ollama" | "compatible") => Ok(String::new()),
        Err(keyring::Error::NoEntry) => Err("Ajoute ta clé API dans la configuration de cet agent".to_string()),
        Err(_) if matches!(agent_copy.provider.as_str(), "ollama" | "compatible") => Ok(String::new()),
        Err(_) => Err("Coffre système verrouillé ou indisponible".to_string()),
    }).await.map_err(|_| "Lecture du coffre interrompue")??;
    let mut req = http.request(method, url);
    if agent.provider == "anthropic" { req = req.header("x-api-key", key).header("anthropic-version", "2023-06-01"); }
    else if !key.is_empty() { req = req.bearer_auth(key); }
    Ok(req)
}

pub(crate) fn http_error(status: u16) -> String {
    match status {
        401 | 403 => "Accès refusé : vérifie la clé API et les droits du modèle".into(),
        429 => "Quota ou limite de requêtes atteint. Réessaie plus tard.".into(),
        404 => "Modèle ou adresse API introuvable".into(),
        code => format!("Le fournisseur a renvoyé une erreur HTTP {code}"),
    }
}

async fn response_json(req: reqwest::RequestBuilder) -> Result<Value, String> {
    let mut response = req.send().await.map_err(|e| if e.is_timeout() { "Le serveur a mis trop de temps à répondre" } else { "Connexion impossible. Vérifie le serveur et ta connexion." })?;
    if !response.status().is_success() { return Err(http_error(response.status().as_u16())); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Réponse interrompue")? {
        if bytes.len() + chunk.len() > 4 * 1024 * 1024 { return Err("Réponse trop volumineuse".into()); }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "Le serveur n’a pas renvoyé du JSON valide".into())
}

#[tauri::command]
async fn agent_models(agent: Agent) -> Result<Vec<String>, String> {
    let value = response_json(request(&client()?, &agent, reqwest::Method::GET, "models").await?).await?;
    let mut models: Vec<String> = value.get("data").and_then(Value::as_array).ok_or("Liste de modèles invalide")?.iter().filter_map(|v| v.get("id").and_then(Value::as_str).map(String::from)).collect();
    models.sort(); models.truncate(500); Ok(models)
}

pub(crate) fn check_conversation(agent: &Agent, messages: &[Message]) -> Result<(), String> {
    // A turn with tools adds an assistant message and one result per tool call: more messages than a plain conversation.
    let valid = |m: &Message| matches!(m.role.as_str(), "user" | "assistant" | "tool") && m.content.len() <= 100_000
        && m.tool_calls.as_ref().is_none_or(|calls| m.role == "assistant" && calls.is_array() && calls.to_string().len() <= 400_000)
        && m.tool_call_id.as_ref().is_none_or(|id| m.role == "tool" && id.len() <= 200);
    if messages.is_empty() || messages.len() > 400 || agent.system.len() > 20_000 || !messages.iter().all(valid) {
        return Err("Conversation trop longue ou invalide. Ouvre une nouvelle conversation.".into());
    }
    Ok(())
}

/// Complete answer in one response. The interface uses `chat::agent_chat_stream`; this stays for servers without streaming.
#[tauri::command]
async fn agent_chat(agent: Agent, messages: Vec<Message>) -> Result<String, String> {
    if agent.model.trim().is_empty() { return Err("Choisis un modèle dans la configuration".into()); }
    check_conversation(&agent, &messages)?;
    let anthropic = agent.provider == "anthropic";
    let (suffix, body) = if anthropic {
        ("messages", json!({"model":agent.model,"max_tokens":4096,"system":agent.system,"messages":messages}))
    } else {
        let mut input = vec![Message::text("system", agent.system.clone())];
        input.extend(messages);
        ("chat/completions", json!({"model":agent.model,"messages":input,"stream":false}))
    };
    let value = response_json(request(&client()?, &agent, reqwest::Method::POST, suffix).await?.json(&body)).await?;
    chat::complete_answer(&value, anthropic).ok_or("Le modèle n’a renvoyé aucun texte. Essaie un modèle de conversation.".into())
}

mod activity;
mod account;
mod agent_files;
mod agent_run;
mod chat;
mod files;
mod focus_widget;
mod local;
mod web;

fn main() {
    let app = tauri::Builder::default().manage(Storage(Mutex::new(None))).manage(chat::Requests::default()).manage(agent_run::Runs::default()).manage(local::Local::default())
        .manage(focus_widget::WidgetPlacement::default())
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") { let _ = window.unminimize(); let _ = window.show(); let _ = window.set_focus(); }
        }))
        .plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_opener::init()).plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_window_state::Builder::default().with_denylist(&[focus_widget::LABEL]).build())
        .on_window_event(focus_widget::on_window_event)
        .setup(|app| { local::watch_idle(app.handle().clone()); Ok(()) })
        .invoke_handler(|invoke| {
            if invoke.message.webview_ref().label() == focus_widget::LABEL && !focus_widget::allowed_command(invoke.message.command()) {
                invoke.resolver.reject("Cette action n’est pas disponible dans le widget de focus.");
                return true;
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![load_workspace, save_workspace, list_backups, read_backup, export_workspace, import_workspace, export_calendar, pick_directory, open_directory, open_link, notify,
            add_attachments, open_attachment, remove_attachment, export_attachment, set_agent_key, agent_key_status, delete_agent_key, agent_models, agent_chat,
            chat::agent_chat_stream, chat::cancel_chat, files::save_media, files::read_media, files::media_folder, files::clean_files, files::export_text, files::import_calendar,
            agent_files::agent_artifacts_dir, agent_files::agent_list, agent_files::agent_find, agent_files::agent_read, agent_files::agent_write, agent_files::agent_edit, agent_files::agent_open,
            agent_files::agent_append, agent_files::agent_mkdir, agent_files::agent_move, agent_files::agent_copy, agent_files::agent_delete, agent_run::agent_run, agent_run::agent_run_stop,
            web::web_search, web::web_read, web::web_wikipedia, web::web_images, web::web_image_save, agent_files::agent_image, agent_files::agent_write_bytes,
            local::local_status, local::local_choose_server, local::local_download, local::local_cancel_download, local::local_delete_model, local::local_open_models, local::local_stop,
            activity::activity_capability, activity::sample_activity, activity::wait_activity_poll, activity::app_icons, account::account_status, account::account_login, account::account_chat,
            focus_widget::open_focus_widget, focus_widget::show_focus_widget, focus_widget::close_focus_widget, focus_widget::resize_focus_widget, focus_widget::drag_focus_widget];
            handler(invoke)
        })
        .build(tauri::generate_context!()).expect("EpiDesk n’a pas pu démarrer");
    // The local model server never outlives the app.
    app.run(|handle, event| { if let tauri::RunEvent::Exit = event { local::stop(handle); } });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    fn agent(url: &str) -> Agent { Agent { id: "test".into(), provider: "compatible".into(), endpoint: url.into(), model: "test".into(), system: String::new(), thinking: false, effort: None } }
    #[test] fn rejects_remote_http_and_credentials() {
        for url in ["http://example.com/v1", "https://user:pass@example.com", "file:///etc/passwd", "https://example.com/?key=secret"] { assert!(endpoint(&agent(url), "models").is_err()); }
    }
    #[test] fn permits_tls_and_loopback() {
        for url in ["https://example.com/v1", "http://localhost:11434/v1", "http://127.0.0.1:1234/v1", "http://[::1]:11434/v1"] { assert!(endpoint(&agent(url), "models").is_ok()); }
    }
    #[test] fn builds_path_without_losing_base() { assert_eq!(endpoint(&agent("http://localhost:11434/v1/"), "models").unwrap().as_str(), "http://localhost:11434/v1/models"); }
    #[test] fn attachment_names_stay_inside_the_folder() {
        let stored = stored_name("../../secret/rapport final.pdf", 7);
        assert!(check_stored(&stored).is_ok());
        assert!(!stored.contains('/') && !stored.contains('\\') && !stored.contains(".."));
        assert!(stored.ends_with("rapport final.pdf") || stored.ends_with("secretrapport final.pdf"));
        for bad in ["", "../x", "a/b", "a\\b", ".hidden", "x..y"] { assert!(check_stored(bad).is_err()); }
        assert_ne!(stored_name("a.txt", 1), stored_name("a.txt", 2));
    }
    #[test] fn rejects_invalid_backups() { assert!(validate_data("{}").is_err()); assert!(validate_data("not json").is_err()); }
    const MINIMAL: &str = r#"{"version":1,"projects":[],"tickets":[{"id":"a","nested":{"x":[1,2]}}],"notes":[],"events":[],"agents":[],"sessions":[],"conversations":[],"resources":[],"profile":{"name":"x"},"settings":{},"extra":true}"#;
    #[test] fn light_check_matches_the_full_validation() {
        assert!(check_data(MINIMAL).is_ok() && validate_data(MINIMAL).is_ok());
        for bad in ["{}", "not json", r#"{"version":2}"#, &MINIMAL.replace("\"profile\":{\"name\":\"x\"}", "\"profile\":[]"), &MINIMAL.replace("\"notes\":[]", "\"notes\":{}"), &MINIMAL.replace("\"version\":1", "\"version\":3"), &MINIMAL[..MINIMAL.len() - 1]] {
            assert!(check_data(bad).is_err(), "{bad}");
        }
    }
    #[test] fn dates_and_backup_names() {
        assert_eq!(utc_date(0), "1970-01-01");
        assert_eq!(utc_date(951_782_400), "2000-02-29");
        assert_eq!(utc_date(1_794_787_200), "2026-11-16");
        assert!(is_daily_backup("workspace-2026-11-16.json"));
        for bad in ["workspace-2026-11-16.jsonx", "workspace-../../x.json", "workspace-20261116aa.json", "workspace.json", "../workspace-2026-11-16.json"] { assert!(!is_daily_backup(bad), "{bad}"); }
    }
    #[test] fn backups_rotate_once_per_window_and_keep_ten_days() {
        let dir = std::env::temp_dir().join(format!("epidesk-backup-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir); fs::create_dir_all(dir.join("backups")).unwrap();
        for day in 1..=12 { fs::write(dir.join("backups").join(format!("workspace-2020-01-{day:02}.json")), "{}").unwrap(); }
        let path = dir.join("workspace.json"); fs::write(&path, "first").unwrap();
        let mut last = None;
        rotate_backups(&path, &mut last);
        assert!(last.is_some());
        assert_eq!(fs::read_to_string(dir.join("workspace.previous.json")).unwrap(), "first");
        let kept = daily_backups(&dir.join("backups"));
        assert_eq!(kept.len(), BACKUP_DAYS);
        assert!(!kept.contains(&"workspace-2020-01-01.json".to_string()) && kept.last().unwrap().contains(&utc_date(unix_now())));
        fs::write(&path, "second").unwrap();
        rotate_backups(&path, &mut last);
        assert_eq!(fs::read_to_string(dir.join("workspace.previous.json")).unwrap(), "first", "no second copy inside the window");
        fs::remove_dir_all(dir).unwrap();
    }
    fn mock_server(body: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/v1", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut bytes = Vec::new();
            loop {
                let mut buf = [0u8; 4096]; let n = socket.read(&mut buf).unwrap(); bytes.extend_from_slice(&buf[..n]);
                let value = String::from_utf8_lossy(&bytes);
                if let Some(end) = value.find("\r\n\r\n") {
                    let length = value[..end].lines().find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length:").and_then(|v|v.trim().parse::<usize>().ok())).unwrap_or(0);
                    if bytes.len() >= end + 4 + length { break; }
                }
                if n == 0 { break; }
            }
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
            String::from_utf8(bytes).unwrap()
        });
        (address, handle)
    }
    #[test] fn chat_roundtrip_and_model_listing() {
        let (address, server) = mock_server(r#"{"choices":[{"message":{"content":"Bonjour depuis le serveur de test"}}]}"#);
        let value = tauri::async_runtime::block_on(agent_chat(agent(&address), vec![Message::text("user", "Salut".into())])).unwrap();
        assert_eq!(value,"Bonjour depuis le serveur de test");
        let request = server.join().unwrap();assert!(request.starts_with("POST /v1/chat/completions"));assert!(request.contains("Salut"));assert!(!request.contains("Authorization:"));
        let (address, server) = mock_server(r#"{"data":[{"id":"zeta"},{"id":"alpha"}]}"#);
        assert_eq!(tauri::async_runtime::block_on(agent_models(agent(&address))).unwrap(),vec!["alpha","zeta"]);
        assert!(server.join().unwrap().starts_with("GET /v1/models"));
    }
    #[test] fn atomic_storage_preserves_complete_json() {
        let path = std::env::temp_dir().join(format!("epidesk-atomic-test-{}.json", std::process::id()));
        atomic_write(&path, br#"{"version":1}"#).unwrap();atomic_write(&path, br#"{"version":2}"#).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), r#"{"version":2}"#);fs::remove_file(path).unwrap();
    }
}
