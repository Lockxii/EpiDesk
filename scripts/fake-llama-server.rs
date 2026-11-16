//! Test stand-in for llama-server: same command line, /health and a streamed /v1/chat/completions.
//! Used only to exercise EpiDesk's process management without downloading a model.
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

fn respond(mut stream: TcpStream, started: Instant, log: std::path::PathBuf) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut bytes = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        let read = stream.read(&mut buffer).unwrap_or(0);
        bytes.extend_from_slice(&buffer[..read]);
        let text = String::from_utf8_lossy(&bytes);
        if let Some(end) = text.find("\r\n\r\n") {
            let length = text[..end].lines().find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length:").and_then(|value| value.trim().parse::<usize>().ok())).unwrap_or(0);
            if bytes.len() >= end + 4 + length { break; }
        }
        if read == 0 { break; }
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let first = text.lines().next().unwrap_or("").to_string();
    if first.starts_with("GET /health") {
        // The model "loads" for a moment, like the real server.
        let (status, body) = if started.elapsed() < Duration::from_millis(1500) { ("503 Service Unavailable", r#"{"error":{"message":"Loading model"}}"#) } else { ("200 OK", r#"{"status":"ok"}"#) };
        let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        return;
    }
    if first.starts_with("POST /v1/chat/completions") {
        if let Some(at) = text.find("\r\n\r\n") { let _ = std::fs::OpenOptions::new().create(true).append(true).open(&log).and_then(|mut file| writeln!(file, "{}", &text[at + 4..])); }
        let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n");
        let pieces = ["## Réponse ", "du **faux** ", "moteur\n\n", "- premier ", "point\n", "- second ", "point\n\n", "```c\n", "int x = 1;\n", "```\n\n", "Fin de la ", "réponse."];
        for piece in pieces {
            let payload = format!("data: {{\"choices\":[{{\"delta\":{{\"content\":{}}}}}]}}\n\n", json_string(piece));
            if stream.write_all(payload.as_bytes()).is_err() || stream.flush().is_err() { return; }
            std::thread::sleep(Duration::from_millis(220));
        }
        let _ = stream.write_all(b"data: [DONE]\n\n");
        return;
    }
    let _ = write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
}

fn json_string(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() { match c { '"' => out.push_str("\\\""), '\\' => out.push_str("\\\\"), '\n' => out.push_str("\\n"), c => out.push(c) } }
    out.push('"');
    out
}

fn main() {
    let arguments: Vec<String> = std::env::args().collect();
    if arguments.iter().any(|argument| argument == "--version") { eprintln!("version: 9999 (faux moteur de test)"); return; }
    let value = |name: &str| arguments.iter().position(|argument| argument == name).and_then(|index| arguments.get(index + 1)).cloned();
    let host = value("--host").unwrap_or_else(|| "127.0.0.1".into());
    let port = value("--port").unwrap_or_else(|| "8080".into());
    let log = std::env::current_exe().unwrap().with_file_name("requests.log");
    let _ = std::fs::write(std::env::current_exe().unwrap().with_file_name("arguments.log"), arguments.join("\n"));
    println!("fake llama-server listening on {host}:{port}, model {:?}", value("-m"));
    let listener = TcpListener::bind(format!("{host}:{port}")).expect("bind");
    let started = Instant::now();
    for stream in listener.incoming().flatten() { let log = log.clone(); std::thread::spawn(move || respond(stream, started, log)); }
}
