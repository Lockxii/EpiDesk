//! Streamed conversations: the answer reaches the interface piece by piece and can be stopped at any time.
//! With tools, a request may end with tool calls instead of text: the interface runs them and asks again.
use crate::{check_conversation, http_error, local, request, Agent, Message};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::{BTreeMap, HashMap}, sync::{Arc, Mutex}, time::Duration};
use tauri::ipc::Channel;
use tokio::sync::Notify;

const MAX_ANSWER: usize = 4 * 1024 * 1024;
const MAX_TOOLS: usize = 64 * 1024;

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ChatEvent { Status { text: String }, Delta { text: String }, Thinking { text: String }, /// A tool call is being written: its name, and how much of its arguments so far.
    Tool { name: String, size: usize } }
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct ToolCall { pub id: String, pub name: String, pub arguments: String }
#[derive(Serialize)]
pub struct ChatOutcome { text: String, cancelled: bool, tool_calls: Vec<ToolCall> }
/// One stop signal per running request, keyed by the identifier chosen by the interface.
#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, Arc<Notify>>>);

pub fn complete_answer(value: &Value, anthropic: bool) -> Option<String> {
    let answer = if anthropic {
        value.get("content").and_then(Value::as_array).map(|parts| parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"))
    } else { value.pointer("/choices/0/message/content").and_then(Value::as_str).map(String::from) };
    answer.filter(|s| !s.trim().is_empty())
}
fn complete_tool_calls(value: &Value) -> Vec<ToolCall> {
    value.pointer("/choices/0/message/tool_calls").and_then(Value::as_array).map(|calls| calls.iter().filter_map(|call| {
        let function = call.get("function")?;
        Some(ToolCall { id: call.get("id").and_then(Value::as_str).unwrap_or_default().into(), name: function.get("name")?.as_str()?.into(), arguments: function.get("arguments").map(|a| a.as_str().map(String::from).unwrap_or_else(|| a.to_string())).unwrap_or_default() })
    }).collect()).unwrap_or_default()
}

#[derive(Debug, PartialEq)]
pub enum Piece { Text(String), Reasoning(String), Tool { index: u64, id: Option<String>, name: Option<String>, arguments: Option<String> }, Done, Error(String), Nothing }
/// Reads one line of a server-sent event stream (OpenAI-compatible or Anthropic). A line carries at most one kind of piece,
/// except tool calls, which may come several at once: only the first is returned here, the others through `tool_pieces`.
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
                _ => match value.pointer("/delta/thinking").and_then(Value::as_str) { Some(text) if !text.is_empty() => Piece::Reasoning(text.into()), _ => Piece::Nothing },
            },
            Some("message_stop") => Piece::Done,
            _ => Piece::Nothing,
        };
    }
    let delta = value.pointer("/choices/0/delta");
    if let Some(text) = delta.and_then(|d| d.get("content")).and_then(Value::as_str).filter(|text| !text.is_empty()) { return Piece::Text(text.into()); }
    if let Some(text) = delta.and_then(|d| d.get("reasoning_content")).and_then(Value::as_str).filter(|text| !text.is_empty()) { return Piece::Reasoning(text.into()); }
    tool_pieces(&value).into_iter().next().unwrap_or(Piece::Nothing)
}
/// Every tool-call fragment of a stream line: the name and identifier come first, then the arguments in pieces.
pub fn tool_pieces(value: &Value) -> Vec<Piece> {
    value.pointer("/choices/0/delta/tool_calls").and_then(Value::as_array).map(|calls| calls.iter().map(|call| Piece::Tool {
        index: call.get("index").and_then(Value::as_u64).unwrap_or(0),
        id: call.get("id").and_then(Value::as_str).map(String::from),
        name: call.pointer("/function/name").and_then(Value::as_str).map(String::from),
        arguments: call.pointer("/function/arguments").and_then(Value::as_str).map(String::from),
    }).collect()).unwrap_or_default()
}

fn stream_client() -> Result<reqwest::Client, String> {
    // No overall deadline (a long answer may take minutes) but a stalled connection is dropped.
    reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|_| "Client réseau indisponible".into())
}

fn body(agent: &Agent, messages: Vec<Message>, local_model: bool, tools: Option<&Value>) -> (&'static str, Value) {
    if agent.provider == "anthropic" {
        let plain: Vec<Value> = messages.iter().map(|message| json!({"role": message.role, "content": message.content})).collect();
        return ("messages", json!({"model":agent.model,"max_tokens":8192,"system":agent.system,"messages":plain,"stream":true}));
    }
    let mut input = Vec::with_capacity(messages.len() + 1);
    if !local_model || !agent.system.trim().is_empty() { input.push(Message::text("system", agent.system.clone())); }
    input.extend(messages);
    let mut value = json!({"model":agent.model,"messages":input,"stream":true});
    if let Some(tools) = tools.filter(|tools| tools.as_array().is_some_and(|list| !list.is_empty())) { value["tools"] = tools.clone(); }
    let level = effort(agent);
    if local_model {
        // Recommended sampling of the Bonsai / Qwen family, with or without the reasoning phase.
        let (family, thinking) = (agent.model.to_lowercase(), level != "off");
        let extra = if family.contains("bonsai") || family.contains("qwen") {
            if thinking { json!({"temperature":1.0,"top_p":0.95,"top_k":20,"min_p":0.0,"presence_penalty":1.0,"max_tokens":12288}) }
            else { json!({"temperature":0.7,"top_p":0.8,"top_k":20,"min_p":0.0,"presence_penalty":1.5,"max_tokens":8192}) }
        } else { json!({"max_tokens": if thinking { 12288 } else { 4096 }}) };
        if let (Some(target), Some(source)) = (value.as_object_mut(), extra.as_object()) { for (key, item) in source { target.insert(key.clone(), item.clone()); } }
        value["chat_template_kwargs"] = json!({"enable_thinking": thinking});
        // llama-server ends the reasoning once this many tokens are spent, then the answer follows. "max" has no limit.
        if let Some(budget) = thinking_budget(level) { value["thinking_budget_tokens"] = json!(budget); }
    } else if matches!(level, "low" | "medium" | "high" | "max") && agent.effort.is_some() {
        // OpenAI-compatible servers: only when a level was chosen; left out, the provider keeps its own default.
        value["reasoning_effort"] = json!(if level == "max" { "high" } else { level });
    }
    ("chat/completions", value)
}
/// The reasoning level of a request. Agents saved before levels existed only say whether they reason at all.
pub fn effort(agent: &Agent) -> &str {
    match agent.effort.as_deref() { Some(level @ ("off" | "low" | "medium" | "high" | "max")) => level, _ => if agent.thinking { "high" } else { "off" } }
}
/// Tokens the local model may spend reasoning (measured on Bonsai: about three characters of reasoning per token).
pub fn thinking_budget(level: &str) -> Option<u32> {
    match level { "low" => Some(300), "medium" => Some(1200), "high" => Some(3500), _ => None }
}

type Emit<'a> = &'a (dyn Fn(ChatEvent) + Send + Sync);

const CUT_DOCUMENT: &str = "Le document était trop long : sa rédaction a été coupée avant la fin. Demande-le plus court, ou en plusieurs parties.";
const TOO_LONG: &str = "La conversation est devenue trop longue pour ce modèle. Ouvre une nouvelle discussion.";
/// What a failed request means for the user, from the server's own explanation when it gives one.
pub fn failure(status: u16, detail: &str) -> String {
    if detail.contains("Failed to parse tool call") { CUT_DOCUMENT.into() } else if detail.contains("context size") || detail.contains("context length") || detail.contains("context_length") { TOO_LONG.into() } else { http_error(status) }
}
/// Sends the prepared request and forwards the answer as it arrives. Stopping keeps the text already received.
async fn run(builder: reqwest::RequestBuilder, payload: &Value, anthropic: bool, emit: Emit<'_>, cancel: &Notify) -> Result<ChatOutcome, String> {
    let stopped = |text: String| Ok(ChatOutcome { text, cancelled: true, tool_calls: Vec::new() });
    emit(ChatEvent::Status { text: "Envoi…".into() });
    let mut response = tokio::select! {
        sent = builder.json(payload).send() => sent.map_err(|e| if e.is_timeout() { "Le serveur a mis trop de temps à répondre" } else { "Connexion impossible. Vérifie le serveur et ta connexion." })?,
        _ = cancel.notified() => return stopped(String::new()),
    };
    if !response.status().is_success() {
        let status = response.status().as_u16();
        // llama-server answers 500 when a tool call was cut before its end: the document being written reached the length limit.
        let detail = response.text().await.unwrap_or_default();
        return Err(failure(status, &detail));
    }
    let streamed = response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("text/event-stream"));
    let (mut buffer, mut answer, mut finished) = (Vec::<u8>::new(), String::new(), false);
    let mut calls: BTreeMap<u64, ToolCall> = BTreeMap::new();
    while !finished {
        let chunk = tokio::select! { chunk = response.chunk() => chunk, _ = cancel.notified() => return stopped(answer) };
        let Some(bytes) = chunk.map_err(|_| if answer.is_empty() { "Réponse interrompue" } else { "Réponse interrompue avant la fin" })? else { break };
        if buffer.len() + answer.len() + bytes.len() > MAX_ANSWER { return Err("Réponse trop volumineuse".into()); }
        buffer.extend_from_slice(&bytes);
        if !streamed { continue; }
        while let Some(end) = buffer.iter().position(|&byte| byte == b'\n') {
            let line: Vec<u8> = buffer.drain(..=end).collect();
            let text = String::from_utf8_lossy(&line);
            let mut pieces = vec![parse_line(text.trim_end(), anthropic)];
            // A line may open several tool calls at once.
            if matches!(pieces[0], Piece::Tool { .. }) { if let Some(value) = text.trim_end().strip_prefix("data:").and_then(|payload| serde_json::from_str::<Value>(payload.trim()).ok()) { pieces = tool_pieces(&value); } }
            for piece in pieces {
                match piece {
                    Piece::Text(text) => { answer.push_str(&text); emit(ChatEvent::Delta { text }); }
                    Piece::Reasoning(text) => emit(ChatEvent::Thinking { text }),
                    Piece::Tool { index, id, name, arguments } => {
                        let call = calls.entry(index).or_default();
                        if let Some(id) = id { call.id = id; }
                        if let Some(name) = name { call.name.push_str(&name); emit(ChatEvent::Tool { name: call.name.clone(), size: call.arguments.len() }); }
                        // A long document takes a while to write: say how far it is, every few hundred characters.
                        if let Some(arguments) = arguments { let before = call.arguments.len(); call.arguments.push_str(&arguments); if call.arguments.len() / 300 != before / 300 { emit(ChatEvent::Tool { name: call.name.clone(), size: call.arguments.len() }); } }
                        if call.arguments.len() > MAX_ANSWER { return Err("Réponse trop volumineuse".into()); }
                    }
                    Piece::Error(message) => return Err(if message.contains("Failed to parse tool call") || message.contains("context size") { failure(500, &message) } else { message }),
                    Piece::Done => finished = true,
                    Piece::Nothing => (),
                }
            }
            if finished { break; }
        }
    }
    let mut tool_calls: Vec<ToolCall> = calls.into_values().filter(|call| !call.name.is_empty()).collect();
    if !streamed {
        // The server ignored `stream`: one complete JSON answer.
        let value: Value = serde_json::from_slice(&buffer).map_err(|_| "Le serveur n’a pas renvoyé du JSON valide")?;
        answer = complete_answer(&value, anthropic).unwrap_or_default();
        tool_calls = complete_tool_calls(&value);
        if !answer.is_empty() { emit(ChatEvent::Delta { text: answer.clone() }); }
    }
    if answer.trim().is_empty() && tool_calls.is_empty() { return Err("Le modèle n’a renvoyé aucun texte. Essaie un modèle de conversation.".into()); }
    Ok(ChatOutcome { text: answer, cancelled: false, tool_calls })
}

/// The model must answer with a tool call: used when the user asked for a tool, which is then the only one offered.
/// llama-server takes "required" but not the name of one function, hence the single-tool list.
pub fn require_tool(payload: &mut Value) {
    if payload.get("tools").and_then(Value::as_array).is_some_and(|list| !list.is_empty()) { payload["tool_choice"] = json!("required"); }
}

pub async fn stream(app: &tauri::AppHandle, agent: &Agent, messages: Vec<Message>, tools: Option<&Value>, required: bool, emit: Emit<'_>, cancel: &Notify) -> Result<ChatOutcome, String> {
    check_conversation(agent, &messages)?;
    if tools.is_some_and(|tools| tools.to_string().len() > MAX_TOOLS) { return Err("Liste d’outils trop volumineuse".into()); }
    let local_model = agent.provider == "local";
    if agent.model.trim().is_empty() { return Err(if local_model { "Choisis un modèle local dans la configuration de l’agent".into() } else { "Choisis un modèle dans la configuration".into() }); }
    let http = stream_client()?;
    let (suffix, mut payload) = body(agent, messages, local_model, tools);
    if required { require_tool(&mut payload); }
    if !local_model { return run(request(&http, agent, reqwest::Method::POST, suffix).await?, &payload, agent.provider == "anthropic", emit, cancel).await; }
    // Local model: start (or reuse) llama-server first; the server stays loaded while a request is running.
    let port = tokio::select! { port = local::ensure_server(app, agent.model.trim(), emit) => port?, _ = cancel.notified() => return Ok(ChatOutcome { text: String::new(), cancelled: true, tool_calls: Vec::new() }) };
    let _busy = local::busy(app);
    run(http.post(format!("http://127.0.0.1:{port}/v1/{suffix}")), &payload, false, emit, cancel).await
}

#[tauri::command]
pub async fn agent_chat_stream(app: tauri::AppHandle, requests: tauri::State<'_, Requests>, agent: Agent, messages: Vec<Message>, request: String, tools: Option<Value>, tool_choice: Option<String>, on_event: Channel<ChatEvent>) -> Result<ChatOutcome, String> {
    if request.is_empty() || request.len() > 100 { return Err("Requête invalide".into()); }
    let cancel = Arc::new(Notify::new());
    requests.0.lock().map_err(|_| "Requêtes indisponibles")?.insert(request.clone(), cancel.clone());
    let emit = move |event: ChatEvent| { let _ = on_event.send(event); };
    let result = stream(&app, &agent, messages, tools.as_ref(), tool_choice.as_deref() == Some("required"), &emit, &cancel).await;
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
        assert_eq!(parse_line(r#"data: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}"#, false), Piece::Reasoning("hmm".into()));
        assert_eq!(parse_line("data: [DONE]", false), Piece::Done);
        assert_eq!(parse_line(": keep-alive", false), Piece::Nothing);
        assert_eq!(parse_line("event: message_start", true), Piece::Nothing);
        assert_eq!(parse_line(r#"data: {"error":{"message":"modèle absent"}}"#, false), Piece::Error("modèle absent".into()));
        assert_eq!(parse_line(r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"jour"}}"#, true), Piece::Text("jour".into()));
        assert_eq!(parse_line(r#"data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"…"}}"#, true), Piece::Reasoning("…".into()));
        assert_eq!(parse_line(r#"data: {"type":"message_stop"}"#, true), Piece::Done);
        assert_eq!(parse_line("data: {not json", false), Piece::Nothing);
    }
    #[test] fn a_tool_can_be_required_only_when_tools_are_offered() {
        let agent = Agent { id: "a".into(), provider: "local".into(), endpoint: "http://127.0.0.1".into(), model: "Ternary-Bonsai-2-9B-Q2_0.gguf".into(), system: String::new(), thinking: false, effort: None };
        let tools = json!([{"type":"function","function":{"name":"get_time","parameters":{"type":"object"}}}]);
        let mut with = body(&agent, vec![], true, Some(&tools)).1;
        require_tool(&mut with);
        assert_eq!(with["tool_choice"], "required");
        assert_eq!(with["tools"].as_array().unwrap().len(), 1);
        let mut without = body(&agent, vec![], true, None).1;
        require_tool(&mut without);
        assert!(without.get("tool_choice").is_none());
    }
    #[test] fn explains_a_refused_request() {
        assert_eq!(failure(500, r#"{"error":{"message":"Failed to parse tool call arguments"}}"#), CUT_DOCUMENT);
        assert_eq!(failure(400, r#"{"error":{"code":400,"message":"the request exceeds the available context size, try increasing it","type":"exceed_context_size_error"}}"#), TOO_LONG);
        assert_eq!(failure(400, r#"{"error":{"message":"This model's maximum context length is 8192 tokens"}}"#), TOO_LONG);
        assert_eq!(failure(401, ""), http_error(401));
    }
    #[test] fn reads_tool_call_fragments() {
        assert_eq!(parse_line(r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"abc","type":"function","function":{"name":"create_project","arguments":"{"}}]}}]}"#, false),
            Piece::Tool { index: 0, id: Some("abc".into()), name: Some("create_project".into()), arguments: Some("{".into()) });
        assert_eq!(parse_line(r#"data: {"choices":[{"delta":{"tool_calls":[{"index":1,"function":{"arguments":"\"name\":"}}]}}]}"#, false),
            Piece::Tool { index: 1, id: None, name: None, arguments: Some("\"name\":".into()) });
        let complete = json!({"choices":[{"message":{"content":null,"tool_calls":[{"id":"x","function":{"name":"read_file","arguments":"{\"path\":\"a\"}"}}]}}]});
        assert_eq!(complete_tool_calls(&complete), vec![ToolCall { id: "x".into(), name: "read_file".into(), arguments: "{\"path\":\"a\"}".into() }]);
    }
    #[test] fn local_models_get_their_sampling_tools_and_no_empty_system_message() {
        let mut agent = Agent { id: "a".into(), provider: "local".into(), endpoint: "http://127.0.0.1".into(), model: "Ternary-Bonsai-2-9B-Q2_0.gguf".into(), system: " ".into(), thinking: false, effort: None };
        let tools = json!([{"type":"function","function":{"name":"create_project","parameters":{"type":"object"}}}]);
        let history = vec![Message::text("user", "Salut".into()), Message { role: "assistant".into(), content: String::new(), tool_calls: Some(json!([{"id":"c1","type":"function","function":{"name":"create_project","arguments":"{}"}}])), tool_call_id: None }, Message { role: "tool".into(), content: "ok".into(), tool_calls: None, tool_call_id: Some("c1".into()) }];
        let (suffix, value) = body(&agent, history, true, Some(&tools));
        assert_eq!(suffix, "chat/completions");
        assert_eq!(value["messages"].as_array().unwrap().len(), 3);
        assert_eq!(value["messages"][1]["tool_calls"][0]["function"]["name"], "create_project");
        assert_eq!(value["messages"][2]["tool_call_id"], "c1");
        assert!(value["messages"][0].get("tool_calls").is_none());
        assert_eq!(value["tools"][0]["function"]["name"], "create_project");
        assert_eq!(value["chat_template_kwargs"]["enable_thinking"], false);
        assert_eq!(value["presence_penalty"], 1.5);
        assert!(body(&agent, vec![], true, Some(&json!([]))).1.get("tools").is_none());
        assert!(value.get("thinking_budget_tokens").is_none() && value.get("reasoning_effort").is_none());
        // An agent saved before levels existed reasons at the "high" level when its switch is on.
        agent.thinking = true;
        let old = body(&agent, vec![], true, None).1;
        assert_eq!(old["temperature"], 1.0); assert_eq!(old["chat_template_kwargs"]["enable_thinking"], true); assert_eq!(old["thinking_budget_tokens"], 3500);
        for (level, budget) in [("low", Some(300)), ("medium", Some(1200)), ("high", Some(3500)), ("max", None)] {
            agent.effort = Some(level.into());
            let value = body(&agent, vec![], true, None).1;
            assert_eq!(value["chat_template_kwargs"]["enable_thinking"], true, "{level}");
            assert_eq!(value.get("thinking_budget_tokens").and_then(Value::as_u64), budget, "{level}");
        }
        // The chosen level wins over the old switch.
        agent.effort = Some("off".into());
        assert_eq!(body(&agent, vec![], true, None).1["chat_template_kwargs"]["enable_thinking"], false);
        // Online servers get a level only when one was chosen, and never the local model's settings.
        agent.provider = "openai".into(); agent.effort = None;
        let online = body(&agent, vec![], false, None).1;
        assert!(online.get("reasoning_effort").is_none() && online.get("chat_template_kwargs").is_none());
        for (level, sent) in [("low", "low"), ("high", "high"), ("max", "high")] { agent.effort = Some(level.into()); assert_eq!(body(&agent, vec![], false, None).1["reasoning_effort"], sent); }
        agent.effort = Some("off".into());
        assert!(body(&agent, vec![], false, None).1.get("reasoning_effort").is_none());
        agent.provider = "anthropic".into();
        assert_eq!(body(&agent, vec![], false, None).0, "messages");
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
        let agent = Agent { id: "test".into(), provider: "compatible".into(), endpoint: address.into(), model: "test".into(), system: String::new(), thinking: false, effort: None };
        let (suffix, payload) = body(&agent, vec![Message::text("user", "Salut".into())], false, None);
        run(request(&stream_client()?, &agent, reqwest::Method::POST, suffix).await?, &payload, false, emit, cancel).await
    }
    #[test] fn streams_pieces_in_order_even_when_lines_are_split() {
        let address = sse_server(vec!["data: {\"choices\":[{\"delta\":{\"content\":\"Bon\"}}]}\n\ndata: {\"choi", "ces\":[{\"delta\":{\"content\":\"jour é\"}}]}\n\n", "data: [DONE]\n\n"], Duration::from_millis(20));
        let pieces = Arc::new(Mutex::new(Vec::new())); let sink = pieces.clone();
        let emit = move |event: ChatEvent| { if let ChatEvent::Delta { text } = event { sink.lock().unwrap().push(text); } };
        let outcome = tauri::async_runtime::block_on(send(&address, &emit, &Notify::new())).unwrap();
        assert_eq!(outcome.text, "Bonjour é"); assert!(!outcome.cancelled && outcome.tool_calls.is_empty());
        assert_eq!(*pieces.lock().unwrap(), vec!["Bon".to_string(), "jour é".to_string()]);
    }
    #[test] fn collects_reasoning_then_tool_calls_without_any_text() {
        let address = sse_server(vec![
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"Il veut un projet.\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"c1\",\"type\":\"function\",\"function\":{\"name\":\"create_project\",\"arguments\":\"{\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\"name\\\":\\\"Portfolio\\\"}\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":1,\"id\":\"c2\",\"function\":{\"name\":\"create_ticket\",\"arguments\":\"{\\\"title\\\":\\\"Thème\\\"}\"}}]}}]}\n\ndata: {\"choices\":[{\"finish_reason\":\"tool_calls\",\"delta\":{}}]}\n\ndata: [DONE]\n\n",
        ], Duration::from_millis(15));
        let thoughts = Arc::new(Mutex::new(String::new())); let sink = thoughts.clone();
        let emit = move |event: ChatEvent| { if let ChatEvent::Thinking { text } = event { sink.lock().unwrap().push_str(&text); } };
        let outcome = tauri::async_runtime::block_on(send(&address, &emit, &Notify::new())).unwrap();
        assert_eq!(outcome.text, "");
        assert_eq!(outcome.tool_calls, vec![ToolCall { id: "c1".into(), name: "create_project".into(), arguments: "{\"name\":\"Portfolio\"}".into() }, ToolCall { id: "c2".into(), name: "create_ticket".into(), arguments: "{\"title\":\"Thème\"}".into() }]);
        assert_eq!(*thoughts.lock().unwrap(), "Il veut un projet.");
    }
    #[test] fn stopping_keeps_what_was_already_written() {
        let address = sse_server(vec!["data: {\"choices\":[{\"delta\":{\"content\":\"Début\"}}]}\n\n", "data: {\"choices\":[{\"delta\":{\"content\":\" suite\"}}]}\n\n", "data: [DONE]\n\n"], Duration::from_millis(400));
        let cancel = Arc::new(Notify::new()); let trigger = cancel.clone();
        let emit = move |event: ChatEvent| { if let ChatEvent::Delta { .. } = event { trigger.notify_one(); } };
        let outcome = tauri::async_runtime::block_on(send(&address, &emit, &cancel)).unwrap();
        assert!(outcome.cancelled); assert_eq!(outcome.text, "Début");
    }
}
