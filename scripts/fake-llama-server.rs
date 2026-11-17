//! Test stand-in for llama-server: same command line, /health and a streamed /v1/chat/completions.
//! Used only to exercise EpiDesk's process management and tool loop without downloading a model.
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
        // With tools, scripted scenarios chosen by a word of the last user message; the stage is the number of
        // tool results received since that message.
        let body = text.find("\r\n\r\n").map(|at| &text[at + 4..]).unwrap_or("");
        // Keys arrive in alphabetical order: the text of a message comes before its role.
        let user = body.rfind("\"role\":\"user\"").unwrap_or(0);
        let turn = &body[user..];
        let results = turn.matches("\"role\":\"tool\"").count();
        let asked = body[body[..user].rfind("{\"content\":").unwrap_or(0)..user].to_lowercase();
        // The first tool on offer: with a required call, it is the only one, the one the user asked for.
        let offered = body.rfind("\"tools\":[").and_then(|at| body[at..].find("\"name\":\"").map(|name| at + name + 8)).map(|start| body[start..].chars().take_while(|c| *c != '"').collect::<String>()).unwrap_or_default();
        let script: Option<(&str, Vec<(&str, &str)>, &str)> = if body.contains("\"tools\":[") && asked.contains("heure exacte") {
            Some(match results {
                0 => ("", vec![(offered.as_str(), "{}")], ""),
                _ => ("", vec![], "Voilà l’heure donnée par l’outil."),
            })
        } else if body.contains("\"tools\":[") && asked.contains("portfolio") {
            Some(match results {
                0 => ("L’utilisateur veut un projet et un ticket. Je crée le projet, puis le ticket dedans.", vec![("create_project", r#"{"name":"Portfolio","description":"Site personnel","tags":["React"]}"#), ("create_ticket", r#"{"title":"Faire la maquette","project":"Portfolio","priority":"Haute","checklist":["Accueil","Contact"]}"#)], ""),
                2 => ("", vec![("create_artifact", r#"{"name":"plan.md"}"#)], ""),
                _ => ("", vec![], "Le projet **Portfolio**, son ticket et le plan sont créés."),
            })
        } else if body.contains("\"tools\":[") && asked.contains("main.c") {
            Some(match results {
                0 => ("", vec![("read_file", r#"{"path":"Mini shell/main.c"}"#)], ""),
                1 => ("", vec![("edit_file", r#"{"path":"Mini shell/main.c","find":"return 0;","replace":"return 1;"}"#)], ""),
                _ => ("", vec![], if turn.contains("Refusé par l’utilisateur") { "Je n’ai rien modifié." } else { "C’est modifié : le programme renvoie 1." }),
            })
        } else if body.contains("\"tools\":[") && asked.contains("internet") {
            // A search, then a page whose address nobody gave: the app asks the user before reading it.
            Some(match results {
                0 => ("", vec![("web_search", r#"{"query":"rust ownership"}"#)], ""),
                1 => ("", vec![("read_page", r#"{"url":"https://example.com/"}"#)], ""),
                _ => ("", vec![], if turn.contains("Example Domain") { "La page parle d’un domaine d’exemple." } else if turn.contains("Refusé par l’utilisateur") { "Je n’ai pas ouvert la page." } else { "Je n’ai pas pu lire la page." }),
            })
        } else if body.contains("\"tools\":[") && asked.contains("supprime") {
            Some(match results {
                0 => ("", vec![("delete_item", r#"{"type":"ticket","name":"Faire la maquette"}"#)], ""),
                _ => ("", vec![], if turn.contains("Refusé par l’utilisateur") { "Je n’ai rien supprimé." } else { "Le ticket est supprimé." }),
            })
        } else if body.contains("\"tools\":[") && asked.contains("focus") {
            Some(match results {
                0 => ("", vec![("start_focus", r#"{"minutes":15,"project":"Portfolio"}"#), ("open_page", r#"{"page":"focus"}"#)], ""),
                _ => ("", vec![], "Le minuteur tourne."),
            })
        } else if body.contains("\"tools\":[") && asked.contains("commande") {
            Some(match results {
                0 => ("", vec![("run_command", r#"{"command":"echo bonjour","folder":"Mini shell"}"#)], ""),
                _ => ("", vec![], if turn.contains("code 0") && turn.contains("bonjour") { "La commande a affiché bonjour." } else { "La commande n’a pas été lancée." }),
            })
        } else if body.contains("\"tools\":[") && asked.contains("range") {
            Some(match results {
                0 => ("", vec![("move_file", r#"{"from":"Mini shell/main.c","to":"Mini shell/src/main.c"}"#)], ""),
                1 => ("", vec![("delete_file", r#"{"path":"Mini shell/vieux.txt"}"#)], ""),
                _ => ("", vec![], "C’est rangé."),
            })
        } else if body.contains("\"tools\":[") && asked.contains("planifie") {
            // Plan mode: a checklist the user will tick, with a reminder.
            Some(match results {
                0 => ("", vec![("create_checklist", r#"{"title":"Rendre le site","steps":["Maquette","Intégration","Mise en ligne"],"remind_date":"demain","remind_time":"18:00"}"#)], ""),
                _ => ("", vec![], if turn.contains("créée et affichée") { "Voici le plan en trois étapes." } else { "Je n’ai pas pu préparer le plan." }),
            })
        } else if body.contains("\"tools\":[") && asked.contains("rappelle") {
            Some(match results {
                0 => ("", vec![("create_reminder", r#"{"title":"Rendre le site","date":"demain","time":"18h"}"#)], ""),
                _ => ("", vec![], "Le rappel est programmé."),
            })
        } else if body.contains("\"tools\":[") && asked.contains("fiche") {
            // A card and a chart shown in the answer, then a document laid out as a PDF.
            Some(match results {
                0 => ("", vec![("show_card", r#"{"title":"Le pipe","text":"Un tube relie deux processus.","items":["pipe() crée deux descripteurs","dup2() les branche"],"kind":"définition"}"#), ("show_chart", r#"{"title":"Notes","type":"barres","labels":["C","Web"],"values":[3.2,2.8],"unit":"/4"}"#)], ""),
                2 => ("", vec![("create_pdf", r#"{"name":"fiche-pipe.pdf","title":"Le pipe"}"#)], ""),
                _ => ("", vec![], "La fiche, le graphique et le PDF sont prêts."),
            })
        } else if body.contains("\"tools\":[") && asked.contains("illustre") {
            Some(match results {
                0 => ("", vec![("find_image", r#"{"query":"rocket launch"}"#)], ""),
                _ => ("", vec![], if turn.contains("affichée à l’utilisateur") { "Voici une image." } else { "Je n’ai pas trouvé d’image." }),
            })
        } else if body.contains("\"tools\":[") { None }
        else if turn.contains("Écris maintenant le contenu complet du document") { Some(("", vec![], "```markdown\n# Le pipe\n\nUn tube relie la sortie d’un processus à l’entrée d’un autre.\n\n- pipe() crée deux descripteurs\n- dup2() les branche\n\n| Appel | Rôle |\n| --- | --- |\n| pipe | créer |\n| dup2 | brancher |\n```\n")) }
        // A file was announced: its content is asked without tools, and comes as a plain answer in a markdown fence.
        else if turn.contains("Écris maintenant le contenu complet du fichier") { Some(("", vec![], "Voici le plan :\n\n```markdown\n# Plan du portfolio\n\n- Maquette\n- Intégration\n```\n")) }
        else { None };
        if let Some((reasoning, calls, answer)) = script {
            for part in reasoning.split_inclusive(' ') { if !chunk(&mut stream, &format!("{{\"reasoning_content\":{}}}", json_string(part))) { return; } std::thread::sleep(Duration::from_millis(60)); }
            for (index, (name, arguments)) in calls.iter().enumerate() {
                if !chunk(&mut stream, &format!("{{\"tool_calls\":[{{\"index\":{index},\"id\":\"call_{results}_{index}\",\"type\":\"function\",\"function\":{{\"name\":\"{name}\",\"arguments\":\"\"}}}}]}}")) { return; }
                // Arguments arrive in fragments, like the real server sends them.
                let characters: Vec<char> = arguments.chars().collect();
                for part in characters.chunks(9) { if !chunk(&mut stream, &format!("{{\"tool_calls\":[{{\"index\":{index},\"function\":{{\"arguments\":{}}}}}]}}", json_string(&part.iter().collect::<String>()))) { return; } std::thread::sleep(Duration::from_millis(15)); }
            }
            for part in answer.split_inclusive(' ') { if !chunk(&mut stream, &format!("{{\"content\":{}}}", json_string(part))) { return; } std::thread::sleep(Duration::from_millis(60)); }
            let _ = stream.write_all(format!("data: {{\"choices\":[{{\"delta\":{{}},\"finish_reason\":\"{}\"}}]}}\n\ndata: [DONE]\n\n", if calls.is_empty() { "stop" } else { "tool_calls" }).as_bytes());
            return;
        }
        let pieces = ["## Réponse ", "du **faux** ", "moteur\n\n", "- premier ", "point\n", "- second ", "point\n\n", "```c\n", "int x = 1;\n", "```\n\n", "Fin de la ", "réponse."];
        for piece in pieces {
            if !chunk(&mut stream, &format!("{{\"content\":{}}}", json_string(piece))) { return; }
            std::thread::sleep(Duration::from_millis(220));
        }
        let _ = stream.write_all(b"data: [DONE]\n\n");
        return;
    }
    let _ = write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
}

/// One streamed event carrying a delta.
fn chunk(stream: &mut TcpStream, delta: &str) -> bool {
    let payload = format!("data: {{\"choices\":[{{\"delta\":{delta}}}]}}\n\n");
    stream.write_all(payload.as_bytes()).is_ok() && stream.flush().is_ok()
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
