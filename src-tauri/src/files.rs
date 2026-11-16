//! Files kept next to workspace.json: images of the notes, orphan clean-up, text exports and calendar import.
use crate::{atomic_write, attachments_dir, check_stored, data_dir};
use base64::Engine;
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, path::{Path, PathBuf}, time::{Duration, SystemTime}};
use tauri_plugin_dialog::DialogExt;

/// A decoded note image never exceeds this size (the editor compresses to about 0.5 MB).
const MAX_MEDIA: usize = 2 * 1024 * 1024;
/// Files nothing references wait this long in the bin before being erased: restoring a recent backup finds them again.
const BIN_DELAY: Duration = Duration::from_secs(30 * 24 * 3600);

fn media_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("media");
    fs::create_dir_all(&dir).map_err(|_| "Impossible de créer le dossier des images")?;
    Ok(dir)
}
/// Media names are the first 32 hexadecimal characters of the content hash, plus the image extension.
pub fn check_media(name: &str) -> bool {
    let Some((stem, extension)) = name.split_once('.') else { return false };
    stem.len() == 32 && stem.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')) && matches!(extension, "png" | "jpg" | "webp")
}
fn split_data_url(data: &str) -> Result<(&'static str, &str), String> {
    for (prefix, extension) in [("data:image/webp;base64,", "webp"), ("data:image/png;base64,", "png"), ("data:image/jpeg;base64,", "jpg")] {
        if let Some(encoded) = data.strip_prefix(prefix) { return Ok((extension, encoded)); }
    }
    Err("Image non prise en charge".into())
}
fn media_name(extension: &str, bytes: &[u8]) -> String { format!("{}.{extension}", &format!("{:x}", Sha256::digest(bytes))[..32]) }

#[tauri::command]
pub async fn save_media(app: tauri::AppHandle, data: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (extension, encoded) = split_data_url(&data)?;
        if encoded.len() > MAX_MEDIA * 4 / 3 + 4 { return Err("Image trop volumineuse".into()); }
        let bytes = base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|_| "Image illisible")?;
        let name = media_name(extension, &bytes);
        let path = media_dir(&app)?.join(&name);
        // Same content, same name: an image pasted twice is stored once.
        if !path.is_file() { atomic_write(&path, &bytes)?; }
        Ok(name)
    }).await.map_err(|_| "Enregistrement interrompu")?
}

/// The image as a data URL, to put it back inside an exported workspace.
#[tauri::command]
pub async fn read_media(app: tauri::AppHandle, name: String) -> Result<String, String> {
    if !check_media(&name) { return Err("Image invalide".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = fs::read(media_dir(&app)?.join(&name)).map_err(|_| "Image introuvable")?;
        if bytes.len() > MAX_MEDIA { return Err("Image trop volumineuse".into()); }
        let mime = match name.rsplit('.').next() { Some("png") => "image/png", Some("jpg") => "image/jpeg", _ => "image/webp" };
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    }).await.map_err(|_| "Lecture interrompue")?
}

#[tauri::command]
pub fn media_folder(app: tauri::AppHandle) -> Result<String, String> { Ok(media_dir(&app)?.to_string_lossy().into_owned()) }

fn touch(path: &Path) { if let Ok(file) = fs::OpenOptions::new().write(true).open(path) { let _ = file.set_modified(SystemTime::now()); } }
/// Moves the files nothing references to `<folder>/.bin`, brings back those referenced again, and erases what has waited long enough.
/// Returns the number of files erased for good.
pub fn sweep(folder: &Path, keep: &HashSet<String>, valid: impl Fn(&str) -> bool, delay: Duration) -> usize {
    let bin = folder.join(".bin");
    if fs::create_dir_all(&bin).is_err() { return 0; }
    for name in keep { if valid(name) && !folder.join(name).exists() && bin.join(name).is_file() { let _ = fs::rename(bin.join(name), folder.join(name)); } }
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let Ok(name) = entry.file_name().into_string() else { continue };
        if !entry.path().is_file() || !valid(&name) || keep.contains(&name) { continue; }
        if fs::rename(entry.path(), bin.join(&name)).is_ok() { touch(&bin.join(&name)); }
    }
    let mut erased = 0;
    for entry in fs::read_dir(&bin).into_iter().flatten().flatten() {
        let old = entry.metadata().ok().and_then(|meta| meta.modified().ok()).and_then(|at| at.elapsed().ok()).is_some_and(|age| age >= delay);
        if old && entry.path().is_file() && fs::remove_file(entry.path()).is_ok() { erased += 1; }
    }
    erased
}

/// Called once after the workspace is loaded, with every image and attachment it still references.
#[tauri::command]
pub async fn clean_files(app: tauri::AppHandle, media: Vec<String>, attachments: Vec<String>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let erased = sweep(&media_dir(&app)?, &media.into_iter().collect(), check_media, BIN_DELAY)
            + sweep(&attachments_dir(&app)?, &attachments.into_iter().collect(), |name| check_stored(name).is_ok(), BIN_DELAY);
        Ok(erased)
    }).await.map_err(|_| "Nettoyage interrompu")?
}

#[tauri::command]
pub async fn export_text(app: tauri::AppHandle, name: String, extension: String, content: String) -> Result<bool, String> {
    let label = match extension.as_str() { "md" => "Markdown", "txt" => "Texte", "html" => "Page HTML", _ => return Err("Format non pris en charge".into()) };
    if content.len() > 16 * 1024 * 1024 { return Err("Document trop volumineux".into()); }
    let clean: String = name.chars().filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') && !c.is_control()).take(80).collect();
    let file = format!("{}.{extension}", if clean.trim().is_empty() { "EpiDesk" } else { clean.trim() });
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app.dialog().file().add_filter(label, &[extension.as_str()]).set_file_name(&file).blocking_save_file() else { return Ok(false) };
        atomic_write(&chosen.into_path().map_err(|_| "Destination invalide")?, content.as_bytes())?;
        Ok(true)
    }).await.map_err(|_| "Export interrompu")?
}

#[tauri::command]
pub async fn import_calendar(app: tauri::AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app.dialog().file().add_filter("Calendrier iCalendar", &["ics"]).blocking_pick_file() else { return Ok(None) };
        let path = chosen.into_path().map_err(|_| "Fichier invalide")?;
        if fs::metadata(&path).map_err(|_| "Fichier inaccessible")?.len() > 4 * 1024 * 1024 { return Err("Calendrier trop volumineux (4 Mo maximum)".into()); }
        let content = fs::read_to_string(path).map_err(|_| "Calendrier illisible")?;
        if !content.trim_start_matches('\u{feff}').trim_start().starts_with("BEGIN:VCALENDAR") { return Err("Ce fichier n’est pas un calendrier iCalendar".into()); }
        Ok(Some(content))
    }).await.map_err(|_| "Import interrompu")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn media_names_are_content_hashes() {
        let name = media_name("webp", b"image");
        assert!(check_media(&name) && name.ends_with(".webp") && name.len() == 37);
        assert_eq!(name, media_name("webp", b"image"));
        assert_ne!(name, media_name("webp", b"autre"));
        for bad in ["", "abc.webp", "../x.webp", &name.replace(".webp", ".exe"), &name.to_uppercase(), &format!("{name}/x"), &format!("{}..webp", &name[..31])] { assert!(!check_media(bad), "{bad}"); }
        assert_eq!(split_data_url("data:image/png;base64,AAAA").unwrap(), ("png", "AAAA"));
        assert!(split_data_url("data:image/svg+xml;base64,AAAA").is_err() && split_data_url("https://example.com/a.png").is_err());
    }
    #[test] fn sweep_bins_orphans_restores_references_and_erases_after_the_delay() {
        let dir = std::env::temp_dir().join(format!("epidesk-sweep-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir); fs::create_dir_all(&dir).unwrap();
        let (kept, orphan) = (media_name("webp", b"kept"), media_name("webp", b"orphan"));
        for name in [&kept, &orphan] { fs::write(dir.join(name), "x").unwrap(); }
        fs::write(dir.join("notes.txt"), "not a media file").unwrap();
        let keep: HashSet<String> = [kept.clone()].into();
        assert_eq!(sweep(&dir, &keep, check_media, BIN_DELAY), 0);
        assert!(dir.join(&kept).is_file() && dir.join("notes.txt").is_file());
        assert!(!dir.join(&orphan).exists() && dir.join(".bin").join(&orphan).is_file(), "orphans wait in the bin");
        // Referenced again (a backup was restored): the file comes back.
        let both: HashSet<String> = [kept.clone(), orphan.clone()].into();
        sweep(&dir, &both, check_media, BIN_DELAY);
        assert!(dir.join(&orphan).is_file());
        // Unreferenced and past the delay: erased for good.
        sweep(&dir, &keep, check_media, BIN_DELAY);
        assert_eq!(sweep(&dir, &keep, check_media, Duration::ZERO), 1);
        assert!(!dir.join(".bin").join(&orphan).exists() && dir.join(&kept).is_file());
        fs::remove_dir_all(dir).unwrap();
    }
}
