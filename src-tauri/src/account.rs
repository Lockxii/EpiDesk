// Agents connected with the user's own subscription, through the official command-line tools:
// Codex (ChatGPT account), Claude Code (Claude account) and Gemini CLI (Google account).
// EpiDesk never sees passwords or tokens: each tool handles its own sign-in.
// Prompts go through stdin (never the command line), tools run in an empty temporary folder
// with file and shell tools disabled or sandboxed read-only.
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const TIMEOUT: Duration = Duration::from_secs(180);
const MAX_PROMPT: usize = 400_000;
// Variables that would redirect a tool to an API key or another server instead of the signed-in account.
const API_VARIABLES: [&str; 9] = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "OPENAI_API_KEY", "OPENAI_BASE_URL", "GEMINI_API_KEY", "GOOGLE_API_KEY"];

#[derive(Serialize)]
pub struct AccountStatus { installed: bool, tool: String, version: String, logged_in: Option<bool>, detail: String }

fn tool_name(provider: &str) -> Result<&'static str, String> {
    match provider { "openai" => Ok("codex"), "anthropic" => Ok("claude"), "gemini" => Ok("gemini"), _ => Err("Connexion par compte indisponible pour ce fournisseur".into()) }
}
pub fn valid_model(model: &str) -> bool {
    model.len() <= 100 && !model.starts_with('-') && model.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':' | '/'))
}

pub(crate) fn locate(name: &str) -> Option<PathBuf> {
    #[cfg(windows)] let finder = "where.exe";
    #[cfg(not(windows))] let finder = "which";
    let mut command = Command::new(finder);
    command.arg(name).stdin(Stdio::null()).stderr(Stdio::null());
    hide_window(&mut command);
    let output = command.output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let mut found: Vec<PathBuf> = text.lines().map(|l| PathBuf::from(l.trim())).filter(|p| p.is_file()).collect();
    // Prefer a real executable over npm's .cmd shim when both exist.
    found.sort_by_key(|p| p.extension().map(|e| !e.eq_ignore_ascii_case("exe")).unwrap_or(true));
    found.into_iter().next()
}

pub(crate) fn hide_window(_command: &mut Command) {
    #[cfg(windows)] { use std::os::windows::process::CommandExt; _command.creation_flags(0x0800_0000); }
}

fn base_command(exe: &Path, cwd: Option<&Path>) -> Command {
    let mut command = Command::new(exe);
    for variable in API_VARIABLES { command.env_remove(variable); }
    if let Some(dir) = cwd { command.current_dir(dir); }
    hide_window(&mut command);
    command
}

fn run(mut command: Command, input: &str) -> Result<(bool, String, String), String> {
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|_| "Impossible de lancer l’outil de connexion")?;
    if let Some(mut stdin) = child.stdin.take() { let _ = stdin.write_all(input.as_bytes()); }
    let mut stdout = child.stdout.take().ok_or("Sortie indisponible")?;
    let mut stderr = child.stderr.take().ok_or("Sortie indisponible")?;
    let out = std::thread::spawn(move || { let mut text = String::new(); let _ = stdout.read_to_string(&mut text); text });
    let err = std::thread::spawn(move || { let mut text = String::new(); let _ = stderr.read_to_string(&mut text); text });
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|_| "Outil interrompu")? { break status; }
        if started.elapsed() > TIMEOUT { let _ = child.kill(); let _ = child.wait(); return Err("Pas de réponse après 3 minutes".into()); }
        std::thread::sleep(Duration::from_millis(120));
    };
    Ok((status.success(), out.join().unwrap_or_default(), err.join().unwrap_or_default()))
}

fn short_error(text: &str) -> String {
    let line = text.lines().map(str::trim).filter(|l| !l.is_empty()).last().unwrap_or("Erreur inconnue");
    line.chars().take(300).collect()
}

fn scratch_dir() -> Result<PathBuf, String> {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("epidesk-agent-{nanos}"));
    std::fs::create_dir_all(&dir).map_err(|_| "Dossier temporaire indisponible")?;
    Ok(dir)
}

#[tauri::command]
pub async fn account_status(provider: String) -> Result<AccountStatus, String> {
    let tool = tool_name(&provider)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(exe) = locate(tool) else { return Ok(AccountStatus { installed: false, tool: tool.into(), version: String::new(), logged_in: None, detail: String::new() }) };
        let version = run({ let mut c = base_command(&exe, None); c.arg("--version"); c }, "").map(|(_, out, _)| out.trim().chars().take(80).collect()).unwrap_or_default();
        let (logged_in, detail) = match tool {
            "codex" => match run({ let mut c = base_command(&exe, None); c.args(["login", "status"]); c }, "") {
                Ok((_, out, err)) => { let text = format!("{out}{err}"); (Some(text.contains("Logged in")), short_error(&text)) }
                Err(e) => (None, e),
            },
            "claude" => match run({ let mut c = base_command(&exe, None); c.args(["auth", "status"]); c }, "") {
                Ok((_, out, _)) => match serde_json::from_str::<serde_json::Value>(&out) {
                    Ok(json) => (json.get("loggedIn").and_then(|v| v.as_bool()), json.get("authMethod").and_then(|v| v.as_str()).unwrap_or("").to_string()),
                    Err(_) => (None, short_error(&out)),
                },
                Err(e) => (None, e),
            },
            _ => {
                let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
                (home.map(|h| h.join(".gemini").join("oauth_creds.json").is_file()), String::new())
            }
        };
        Ok(AccountStatus { installed: true, tool: tool.into(), version, logged_in, detail })
    }).await.map_err(|_| "Vérification interrompue")?
}

#[tauri::command]
pub fn account_login(provider: String) -> Result<(), String> {
    let tool = tool_name(&provider)?;
    let exe = locate(tool).ok_or("Outil introuvable : installe-le d’abord")?;
    let args: &[&str] = match tool { "codex" => &["login"], "claude" => &["auth", "login"], _ => &[] };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut command = Command::new(&exe);
        for variable in API_VARIABLES { command.env_remove(variable); }
        command.args(args).creation_flags(0x0000_0010).spawn().map_err(|_| "Impossible d’ouvrir la fenêtre de connexion")?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        for terminal in [["x-terminal-emulator", "-e"], ["konsole", "-e"], ["gnome-terminal", "--"], ["xterm", "-e"]] {
            let mut command = Command::new(terminal[0]);
            for variable in API_VARIABLES { command.env_remove(variable); }
            if command.arg(terminal[1]).arg(&exe).args(args).spawn().is_ok() { return Ok(()); }
        }
        Err("Aucun terminal trouvé : lance la connexion depuis un terminal".into())
    }
}

#[tauri::command]
pub async fn account_chat(provider: String, model: String, prompt: String) -> Result<String, String> {
    let tool = tool_name(&provider)?;
    if !valid_model(model.trim()) { return Err("Identifiant de modèle invalide".into()); }
    if prompt.trim().is_empty() || prompt.len() > MAX_PROMPT { return Err("Message vide ou trop long".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let exe = locate(tool).ok_or("Outil introuvable : installe-le depuis la configuration de l’agent")?;
        let dir = scratch_dir()?;
        let model = model.trim().to_string();
        let answer_file = dir.join("reponse.txt");
        let mut command = base_command(&exe, Some(&dir));
        match tool {
            "codex" => { command.args(["exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "--color", "never", "-o"]).arg(&answer_file); if !model.is_empty() { command.arg(format!("--model={model}")); } command.arg("-"); }
            "claude" => { command.args(["-p", "--output-format", "text", "--tools", "", "--no-session-persistence"]); if !model.is_empty() { command.arg(format!("--model={model}")); } }
            _ => { if !model.is_empty() { command.arg(format!("--model={model}")); } command.args(["-p", "Réponds au message ci-dessus."]); }
        }
        let result = run(command, &prompt);
        let saved = std::fs::read_to_string(&answer_file).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        let (ok, out, err) = result?;
        let answer = if saved.trim().is_empty() { out.trim().to_string() } else { saved.trim().to_string() };
        if !ok || answer.is_empty() {
            let reason = short_error(if err.trim().is_empty() { &out } else { &err });
            return Err(format!("{reason} — vérifie la connexion du compte dans la configuration de l’agent."));
        }
        Ok(answer.chars().take(100_000).collect())
    }).await.map_err(|_| "Réponse interrompue")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn only_known_providers_use_accounts() {
        assert_eq!(tool_name("openai").unwrap(), "codex");
        assert_eq!(tool_name("anthropic").unwrap(), "claude");
        assert_eq!(tool_name("gemini").unwrap(), "gemini");
        assert!(tool_name("ollama").is_err() && tool_name("compatible").is_err());
    }
    #[test] fn model_names_cannot_inject_arguments() {
        for good in ["", "gpt-5", "claude-sonnet-4-5", "gemini-2.5-pro", "openai/o3:latest"] { assert!(valid_model(good)); }
        for bad in ["-x", "--dangerously-skip-permissions", "a b", "x;rm", "--dangerously-skip-permissions x", "m&calc", "\"q\""] { assert!(!valid_model(bad)); }
    }
}
