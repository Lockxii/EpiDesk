//! Streamed conversations: the answer reaches the interface piece by piece and can be stopped at any time.
use crate::{check_conversation, http_error, local, request, Agent, Message};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{Arc, Mutex}, time::Duration};
use tauri::ipc::Channel;
use tokio::sync::Notify;

const MAX_ANSWER: usize = 4 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ChatEvent { Status { text: String }, Delta { text: String } }
#[derive(Serialize)]
pub struct ChatOutcome { text: String, cancelled: bool }
/// One stop signal per running request, keyed by the identifier chosen by the interface.
#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, Arc<Notify>>>);

pub fn complete_answer(value: &Value, anthropic: bool) -> Option<String> {
    let answer = if anthropic {
        value.get("content").and_then(Value::as_array).map(|parts| parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"))
    } else { value.pointer("/choices/0/message/content").and_then(Value::as_str).map(String::from) };
    answer.filter(|s| !s.trim().is_empty())
}

#[derive(Debug, PartialEq)]
pub enum Piece { Text(String), Thinking, Done, Error(String), Nothing }
/// Reads one line of a server-sent event stream (OpenAI-compatible or Anthropic).
pub fn parse_line(line: &str, anthropic: bool) -> Piece {
    let Some(payload) = line.strip_prefix("data:").map(str::trim) else { return Piece::Nothing };
    if payload.is_empty() { return Piece::Nothing; }
    if payload == "[DONE]" { return Piece::Done; }
    let Ok(value) = serde_json::from_str::<Value>(payload) else { return Piece::Nothing };
    if let Some(error) = value.get("error") {
        let message = error.get("message").and_then(Value::as_str).or_else(|| error.as_str()).unwrap_or("Erreur du fournisseur");
        return Piece::Error(message.chars().take(300).collect());
    }
    if anthropic {
        return match value.get("type").and_then(Value::as_str) {
            Some("content_block_delta") => match value.pointer("/delta/text").and_then(Value::as_str) {
                Some(text) if !text.is_empty() => Piece::Text(text.into()),
                _ if value.pointer("/delta/thinking").is_some() => Piece::Thinking,
                _ => Piece::Nothing,
            },
            Some("message_stop") => Piece::Done,
            _ => Piece::Nothing,
        };
    }
    let delta = value.pointer("/choices/0/delta");
    match delta.and_then(|d| d.get("content")).and_then(Value::as_str) {
        Some(text) if !text.is_empty() => Piece::Text(text.into()),
        _ if delta.and_then(|d| d.get("reasoning_content")).and_then(Value::as_str).is_some_and(|text| !text.is_empty()) => Piece::Thinking,
        _ => Piece::Nothing,
    }
}

fn stream_client() -> Result<reqwest::Client, String> {
    // No overall deadline (a long answer may take minutes) but a stalled connection is dropped.
    reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|_| "Client réseau indisponible".into())
}

fn body(agent: &Agent, messages: Vec<Message>, local_model: bool) -> (&'static str, Value) {
    if agent.provider == "anthropic" {
        return ("messages", json!({"model":agent.model,"max_tokens":8192,"system":agent.system,"messages":messages,"stream":true}));
    }
    let mut input = Vec::with_capacity(messages.len() + 1);
    if !local_model || !agent.system.trim().is_empty() { input.push(Message { role: "system".into(), content: agent.system.clone() }); }
    input.extend(messages);
    let mut value = json!({"model":agent.model,"messages":input,"stream":true});
    if local_model {
        // Recommended sampling of the Bonsai / Qwen family, with or without the reasoning phase.
        let family = agent.model.to_lowercase();
        let extra = if family.contains("bonsai") || family.contains("qwen") {
            if agent.thinking { json!({"temperature":1.0,"top_p":0.95,"top_k":20,"min_p":0.0,"presence_penalty":1.0,"max_tokens":12288}) }
            else { json!({"temperature":0.7,"top_p":0.8,"top_k":20,"min_p":0.0,"presence_penalty":1.5,"max_tokens":4096}) }
        } else { json!({"max_tokens": if agent.thinking { 12288 } else { 4096 }}) };
        if let (Some(target), Some(source)) = (value.as_object_mut(), extra.as_object()) { for (key, item) in source { target.insert(key.clone(), item.clone()); } }
        value["chat_template_kwargs"] = json!({"enable_thinking": agent.thinking});
    }
    ("chat/completions", value)
}

type Emit<'a> = &'a (dyn Fn(ChatEvent) + Send + Sync);

/// Sends the prepared request and forwards the answer as it arrives. Stopping keeps the text already received.
async fn run(builder: reqwest::RequestBuilder, payload: &Value, anthropic: bool, emit: Emit<'_>, cancel: &Notify) -> Result<ChatOutcome, String> {
    let stopped = |text: String| Ok(ChatOutcome { text, cancelled: true });
    emit(ChatEvent::Status { text: "Envoi…".into() });
    let mut response = tokio::select! {
        sent = builder.json(payload).send() => sent.map_err(|e| if e.is_timeout() { "Le serveur a mis trop de temps à répondre" } else { "Connexion impossible. Vérifie le serveur et ta connexion." })?,
        _ = cancel.notified() => return stopped(String::new()),
    };
    if !response.status().is_success() { return Err(http_error(response.status().as_u16())); }
    let streamed = response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("text/event-stream"));
    let (mut buffer, mut answer, mut thinking, mut finished) = (Vec::<u8>::new(), String::new(), false, false);
    while !finished {
        let chunk = tokio::select! { chunk = response.chunk() => chunk, _ = cancel.notified() => return stopped(answer) };
        let Some(bytes) = chunk.map_err(|_| if answer.is_empty() { "Réponse interrompue" } else { "Réponse interrompue avant la fin" })? else { break };
        if buffer.len() + answer.len() + bytes.len() > MAX_ANSWER { return Err("Réponse trop volumineuse".into()); }
        buffer.extend_from_slice(&bytes);
        if !streamed { continue; }
        while let Some(end) = buffer.iter().position(|&byte| byte == b'\n') {
            let line: Vec<u8> = buffer.drain(..=end).collect();
            match parse_line(String::from_utf8_lossy(&line).trim_end(), anthropic) {
                Piece::Text(text) => { answer.push_str(&text); emit(ChatEvent::Delta { text }); }
                Piece::Thinking if !thinking => { thinking = true; emit(ChatEvent::Status { text: "Réflexion…".into() }); }
                Piece::Error(message) => return Err(message),
                Piece::Done => { finished = true; break; }
                Piece::Thinking | Piece::Nothing => (),
            }
        }
    }
    if !streamed {
        // The server ignored `stream`: one complete JSON answer.
        let value: Value = serde_json::from_slice(&buffer).map_err(|_| "Le serveur n’a pas renvoyé du JSON valide")?;
        answer = complete_answer(&value, anthropic).unwrap_or_default();
        if !answer.is_empty() { emit(ChatEvent::Delta { text: answer.clone() }); }
    }
    if answer.trim().is_empty() { return Err("Le modèle n’a renvoyé aucun texte. Essaie un modèle de conversation.".into()); }
    Ok(ChatOutcome { text: answer, cancelled: false })
}

pub async fn stream(app: &tauri::AppHandle, agent: &Agent, messages: Vec<Message>, emit: Emit<'_>, cancel: &Notify) -> Result<ChatOutcome, String> {
    check_conversation(agent, &messages)?;
    let local_model = agent.provider == "local";
    if agent.model.trim().is_empty() { return Err(if local_model { "Choisis un modèle local dans la configuration de l’agent".into() } else { "Choisis un modèle dans la configuration".into() }); }
    let http = stream_client()?;
    let (suffix, payload) = body(agent, messages, local_model);
    if !local_model { return run(request(&http, agent, reqwest::Method::POST, suffix).await?, &payload, agent.provider == "anthropic", emit, cancel).await; }
    // Local model: start (or reuse) llama-server first; the server stays loaded while a request is running.
    let port = tokio::select! { port = local::ensure_server(app, agent.model.trim(), emit) => port?, _ = cancel.notified() => return Ok(ChatOutcome { text: String::new(), cancelled: true }) };
    let _busy = local::busy(app);
    run(http.post(format!("http://127.0.0.1:{port}/v1/{suffix}")), &payload, false, emit, cancel).await
}

#[tauri::command]
pub async fn agent_chat_stream(app: tauri::AppHandle, requests: tauri::State<'_, Requests>, agent: Agent, messages: Vec<Message>, request: String, on_event: Channel<ChatEvent>) -> Result<ChatOutcome, String> {
    if request.is_empty() || request.len() > 100 { return Err("Requête invalide".into()); }
    let cancel = Arc::new(Notify::new());
    requests.0.lock().map_err(|_| "Requêtes indisponibles")?.insert(request.clone(), cancel.clone());
    let emit = move |event: ChatEvent| { let _ = on_event.send(event); };
    let result = stream(&app, &agent, messages, &emit, &cancel).await;
    if let Ok(mut running) = requests.0.lock() { running.remove(&request); }
    result
}

#[tauri::command]
pub fn cancel_chat(requests: tauri::State<'_, Requests>, request: String) {
    if let Ok(running) = requests.0.lock() { if let Some(cancel) = running.get(&request) { cancel.notify_one(); } }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    #[test] fn reads_openai_and_anthropic_stream_lines() {
        assert_eq!(parse_line(r#"data: {"choices":[{"delta":{"content":"Bon"}}]}"#, false), Piece::Text("Bon".into()));
        assert_eq!(parse_line(r#"data: {"choices":[{"delta":{"role":"assistant","content":null}}]}"#, false), Piece::Nothing);
        assert_eq!(parse_line(r#"data: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}"#, false), Piece::Thinking);
        assert_eq!(parse_line("data: [DONE]", false), Piece::Done);
        assert_eq!(parse_line(": keep-alive", false), Piece::Nothing);
        assert_eq!(parse_line("event: message_start", true), Piece::Nothing);
        assert_eq!(parse_line(r#"data: {"error":{"message":"modèle absent"}}"#, false), Piece::Error("modèle absent".into()));
        assert_eq!(parse_line(r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"jour"}}"#, true), Piece::Text("jour".into()));
        assert_eq!(parse_line(r#"data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"…"}}"#, true), Piece::Thinking);
        assert_eq!(parse_line(r#"data: {"type":"message_stop"}"#, true), Piece::Done);
        assert_eq!(parse_line("data: {not json", false), Piece::Nothing);
    }
    #[test] fn local_models_get_their_sampling_and_no_empty_system_message() {
        let mut agent = Agent { id: "a".into(), provider: "local".into(), endpoint: "http://127.0.0.1".into(), model: "Ternary-Bonsai-2-9B-Q2_0.gguf".into(), system: " ".into(), thinking: false };
        let (suffix, value) = body(&agent, vec![Message { role: "user".into(), content: "Salut".into() }], true);
        assert_eq!(suffix, "chat/completions");
        assert_eq!(value["messages"].as_array().unwrap().len(), 1);
        assert_eq!(value["chat_template_kwargs"]["enable_thinking"], false);
        assert_eq!(value["presence_penalty"], 1.5);
        agent.thinking = true;
        assert_eq!(body(&agent, vec![], true).1["temperature"], 1.0);
        agent.provider = "anthropic".into();
        assert_eq!(body(&agent, vec![], false).0, "messages");
    }
    /// Sends the given chunks as a server-sent event stream, then closes the connection.
    fn sse_server(chunks: Vec<&'static str>, pause: Duration) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/v1", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut seen = Vec::new();
            loop { let mut buf = [0u8; 4096]; let n = socket.read(&mut buf).unwrap_or(0); seen.extend_from_slice(&buf[..n]); let text = String::from_utf8_lossy(&seen); if n == 0 || text.contains("\r\n\r\n") && text.ends_with('}') { break; } }
            let _ = write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
            for chunk in chunks { if socket.write_all(chunk.as_bytes()).is_err() || socket.flush().is_err() { break; } std::thread::sleep(pause); }
        });
        address
    }
    async fn send(address: &str, emit: Emit<'_>, cancel: &Notify) -> Result<ChatOutcome, String> {
        let agent = Agent { id: "test".into(), provider: "compatible".into(), endpoint: address.into(), model: "test".into(), system: String::new(), thinking: false };
        let (suffix, payload) = body(&agent, vec![Message { role: "user".into(), content: "Salut".into() }], false);
        run(request(&stream_client()?, &agent, reqwest::Method::POST, suffix).await?, &payload, false, emit, cancel).await
    }
    #[test] fn streams_pieces_in_order_even_when_lines_are_split() {
        let address = sse_server(vec!["data: {\"choices\":[{\"delta\":{\"content\":\"Bon\"}}]}\n\ndata: {\"choi", "ces\":[{\"delta\":{\"content\":\"jour é\"}}]}\n\n", "data: [DONE]\n\n"], Duration::from_millis(20));
        let pieces = Arc::new(Mutex::new(Vec::new())); let sink = pieces.clone();
        let emit = move |event: ChatEvent| { if let ChatEvent::Delta { text } = event { sink.lock().unwrap().push(text); } };
        let outcome = tauri::async_runtime::block_on(send(&address, &emit, &Notify::new())).unwrap();
        assert_eq!(outcome.text, "Bonjour é"); assert!(!outcome.cancelled);
        assert_eq!(*pieces.lock().unwrap(), vec!["Bon".to_string(), "jour é".to_string()]);
    }
    #[test] fn stopping_keeps_what_was_already_written() {
        let address = sse_server(vec!["data: {\"choices\":[{\"delta\":{\"content\":\"Début\"}}]}\n\n", "data: {\"choices\":[{\"delta\":{\"content\":\" suite\"}}]}\n\n", "data: [DONE]\n\n"], Duration::from_millis(400));
        let cancel = Arc::new(Notify::new()); let trigger = cancel.clone();
        let emit = move |event: ChatEvent| { if let ChatEvent::Delta { .. } = event { trigger.notify_one(); } };
        let outcome = tauri::async_runtime::block_on(send(&address, &emit, &cancel)).unwrap();
        assert!(outcome.cancelled); assert_eq!(outcome.text, "Début");
    }
}
