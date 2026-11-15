#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use atomicwrites::{AtomicFile, OverwriteBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::PathBuf, sync::Mutex, time::{Duration, SystemTime, UNIX_EPOCH}};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const MAX_DATA: usize = 64 * 1024 * 1024;
struct Storage(Mutex<()>);

fn data_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|_| "Dossier de données indisponible")?;
    fs::create_dir_all(&dir).map_err(|_| "Impossible de créer le dossier de données")?;
    Ok(dir.join("workspace.json"))
}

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

fn atomic_write(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    AtomicFile::new(path, OverwriteBehavior::AllowOverwrite).write(|f| {
        f.write_all(bytes)?;
        f.sync_all()
    }).map_err(|_| "Écriture impossible. Vérifie les droits et l’espace disque.".into())
}

#[tauri::command]
fn load_workspace(app: tauri::AppHandle, storage: tauri::State<Storage>) -> Result<Option<Value>, String> {
    let _guard = storage.0.lock().map_err(|_| "Stockage occupé")?;
    let path = data_path(&app)?;
    if !path.exists() { return Ok(None); }
    let data = fs::read_to_string(&path).map_err(|_| "Impossible de lire les données locales")?;
    validate_data(&data).map(Some)
}

#[tauri::command]
fn save_workspace(app: tauri::AppHandle, storage: tauri::State<Storage>, data: String) -> Result<(), String> {
    validate_data(&data)?;
    let _guard = storage.0.lock().map_err(|_| "Stockage occupé")?;
    let path = data_path(&app)?;
    if path.exists() {
        let old = fs::read(&path).map_err(|_| "Lecture de la sauvegarde précédente impossible")?;
        atomic_write(&path.with_extension("previous.json"), &old)?;
    }
    atomic_write(&path, data.as_bytes())
}

#[tauri::command]
async fn export_workspace(app: tauri::AppHandle, data: String) -> Result<bool, String> {
    validate_data(&data)?;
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

fn attachments_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = data_path(app)?.parent().ok_or("Dossier de données indisponible")?.join("attachments");
    fs::create_dir_all(&dir).map_err(|_| "Impossible de créer le dossier des pièces jointes")?;
    Ok(dir)
}
fn check_stored(stored: &str) -> Result<(), String> {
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

#[derive(Clone, Deserialize)]
struct Agent { id: String, provider: String, endpoint: String, model: String, system: String }
#[derive(Clone, Serialize, Deserialize)]
struct Message { role: String, content: String }

fn endpoint(agent: &Agent, suffix: &str) -> Result<url::Url, String> {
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

async fn request(agent: &Agent, method: reqwest::Method, suffix: &str) -> Result<reqwest::RequestBuilder, String> {
    let url = endpoint(agent, suffix)?;
    let agent_copy = agent.clone();
    let key = tauri::async_runtime::spawn_blocking(move || match credential(&agent_copy)?.get_password() {
        Ok(k) => Ok(k),
        Err(keyring::Error::NoEntry) if matches!(agent_copy.provider.as_str(), "ollama" | "compatible") => Ok(String::new()),
        Err(keyring::Error::NoEntry) => Err("Ajoute ta clé API dans la configuration de cet agent".to_string()),
        Err(_) if matches!(agent_copy.provider.as_str(), "ollama" | "compatible") => Ok(String::new()),
        Err(_) => Err("Coffre système verrouillé ou indisponible".to_string()),
    }).await.map_err(|_| "Lecture du coffre interrompue")??;
    let mut req = client()?.request(method, url);
    if agent.provider == "anthropic" { req = req.header("x-api-key", key).header("anthropic-version", "2023-06-01"); }
    else if !key.is_empty() { req = req.bearer_auth(key); }
    Ok(req)
}

async fn response_json(req: reqwest::RequestBuilder) -> Result<Value, String> {
    let mut response = req.send().await.map_err(|e| if e.is_timeout() { "Le serveur a mis trop de temps à répondre" } else { "Connexion impossible. Vérifie le serveur et ta connexion." })?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 | 403 => "Accès refusé : vérifie la clé API et les droits du modèle".into(),
            429 => "Quota ou limite de requêtes atteint. Réessaie plus tard.".into(),
            404 => "Modèle ou adresse API introuvable".into(),
            code => format!("Le fournisseur a renvoyé une erreur HTTP {code}"),
        });
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Réponse interrompue")? {
        if bytes.len() + chunk.len() > 4 * 1024 * 1024 { return Err("Réponse trop volumineuse".into()); }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "Le serveur n’a pas renvoyé du JSON valide".into())
}

#[tauri::command]
async fn agent_models(agent: Agent) -> Result<Vec<String>, String> {
    let value = response_json(request(&agent, reqwest::Method::GET, "models").await?).await?;
    let mut models: Vec<String> = value.get("data").and_then(Value::as_array).ok_or("Liste de modèles invalide")?.iter().filter_map(|v| v.get("id").and_then(Value::as_str).map(String::from)).collect();
    models.sort(); models.truncate(500); Ok(models)
}

#[tauri::command]
async fn agent_chat(agent: Agent, messages: Vec<Message>) -> Result<String, String> {
    if agent.model.trim().is_empty() { return Err("Choisis un modèle dans la configuration".into()); }
    if messages.is_empty() || messages.len() > 100 || agent.system.len() > 20_000 || messages.iter().any(|m| !matches!(m.role.as_str(), "user" | "assistant") || m.content.len() > 100_000) {
        return Err("Conversation trop longue ou invalide. Ouvre une nouvelle conversation.".into());
    }
    let anthropic = agent.provider == "anthropic";
    let (suffix, body) = if anthropic {
        ("messages", json!({"model":agent.model,"max_tokens":4096,"system":agent.system,"messages":messages}))
    } else {
        let mut input = vec![Message { role: "system".into(), content: agent.system.clone() }];
        input.extend(messages);
        ("chat/completions", json!({"model":agent.model,"messages":input,"stream":false}))
    };
    let value = response_json(request(&agent, reqwest::Method::POST, suffix).await?.json(&body)).await?;
    let answer = if anthropic {
        value.get("content").and_then(Value::as_array).map(|parts| parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"))
    } else { value.pointer("/choices/0/message/content").and_then(Value::as_str).map(String::from) };
    answer.filter(|s| !s.trim().is_empty()).ok_or("Le modèle n’a renvoyé aucun texte. Essaie un modèle de conversation.".into())
}

mod activity;
mod account;

fn main() {
    tauri::Builder::default().manage(Storage(Mutex::new(())))
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") { let _ = window.unminimize(); let _ = window.show(); let _ = window.set_focus(); }
        }))
        .plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![load_workspace, save_workspace, export_workspace, import_workspace, export_calendar, pick_directory, open_directory, open_link, add_attachments, open_attachment, remove_attachment, export_attachment, set_agent_key, agent_key_status, delete_agent_key, agent_models, agent_chat, activity::activity_capability, activity::sample_activity, account::account_status, account::account_login, account::account_chat])
        .run(tauri::generate_context!()).expect("EpiDesk n’a pas pu démarrer");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    fn agent(url: &str) -> Agent { Agent { id: "test".into(), provider: "compatible".into(), endpoint: url.into(), model: "test".into(), system: String::new() } }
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
        let value = tauri::async_runtime::block_on(agent_chat(agent(&address), vec![Message { role:"user".into(),content:"Salut".into() }])).unwrap();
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
