//! Internet access for agents: a web search, a page read as plain text, a Wikipedia summary.
//! Only public http(s) addresses are reached: every host is resolved first and the connection is pinned to the checked
//! address, so nothing a page says can make an agent call the local model server, the router or another local service.
//! Redirects are followed by hand, each hop checked the same way. Nothing is downloaded to disk and nothing is run.
use serde::Serialize;
use std::{net::{IpAddr, SocketAddr, ToSocketAddrs}, time::Duration};

const MAX_PAGE: usize = 3 * 1024 * 1024;
const MAX_TEXT: usize = 60_000;
const MAX_HOPS: usize = 5;
const PATIENCE: Duration = Duration::from_secs(25);
/// Search pages only answer to a browser-like client.
const BROWSER: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
/// Wikipedia asks automated clients to name themselves.
const CLIENT: &str = "EpiDesk/1.5 (application de bureau)";

#[derive(Debug, PartialEq, Serialize)]
pub struct Hit { pub title: String, pub url: String, pub snippet: String }
#[derive(Serialize)]
pub struct Page { url: String, title: String, text: String, truncated: bool }

pub fn public_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => { let o = v4.octets(); !(v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified() || v4.is_broadcast() || v4.is_multicast() || o[0] == 0 || o[0] >= 240 || (o[0] == 100 && o[1] & 0xC0 == 64) || (o[0] == 192 && o[1] == 0 && o[2] == 0)) }
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() { Some(v4) => public_address(IpAddr::V4(v4)), None => { let first = v6.segments()[0]; !(v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() || first & 0xfe00 == 0xfc00 || first & 0xffc0 == 0xfe80) } },
    }
}
/// An address an agent may fetch: http(s), no credentials, a real host name or a public IP.
pub fn check_url(address: &str) -> Result<url::Url, String> {
    if address.len() > 2048 { return Err("Adresse trop longue".into()); }
    let parsed = url::Url::parse(address.trim()).map_err(|_| "Adresse invalide : elle doit commencer par https://")?;
    if !matches!(parsed.scheme(), "https" | "http") || !parsed.username().is_empty() || parsed.password().is_some() { return Err("Seules les adresses http(s) sans identifiants sont acceptées".into()); }
    match parsed.host() {
        Some(url::Host::Domain(name)) if name.contains('.') && !name.ends_with(".local") && !name.ends_with(".internal") && !name.ends_with(".localhost") => Ok(parsed),
        Some(url::Host::Ipv4(ip)) if public_address(IpAddr::V4(ip)) => Ok(parsed),
        Some(url::Host::Ipv6(ip)) if public_address(IpAddr::V6(ip)) => Ok(parsed),
        _ => Err("Cette adresse n’est pas un site public".into()),
    }
}
/// The address to connect to, refused when the name leads to a local or private network.
async fn resolve(target: &url::Url) -> Result<SocketAddr, String> {
    let (host, port) = (target.host_str().unwrap_or_default().to_string(), target.port_or_known_default().unwrap_or(443));
    let found = tauri::async_runtime::spawn_blocking(move || (host.as_str(), port).to_socket_addrs().map(|list| list.collect::<Vec<_>>())).await.map_err(|_| "Recherche du site interrompue")?.map_err(|_| "Site introuvable. Vérifie l’adresse et la connexion.")?;
    if found.is_empty() { return Err("Site introuvable".into()); }
    if found.iter().any(|address| !public_address(address.ip())) { return Err("Cette adresse mène à un réseau local : refusée".into()); }
    Ok(found[0])
}

struct Fetched { url: url::Url, kind: String, bytes: Vec<u8>, truncated: bool }
async fn fetch(address: &str, form: Option<&[(&str, &str)]>, agent: &str, patience: Duration) -> Result<Fetched, String> {
    fetch_as(address, form, agent, patience, "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5").await
}
/// `accept` says what is wanted: a catalogue asked for a page answers with its documentation instead of its data.
async fn fetch_as(address: &str, form: Option<&[(&str, &str)]>, agent: &str, patience: Duration, accept: &str) -> Result<Fetched, String> {
    let mut target = check_url(address)?;
    for hop in 0..=MAX_HOPS {
        let pinned = resolve(&target).await?;
        let mut builder = reqwest::Client::builder().connect_timeout(patience.min(Duration::from_secs(10))).timeout(patience).redirect(reqwest::redirect::Policy::none()).user_agent(agent);
        if let Some(url::Host::Domain(name)) = target.host() { builder = builder.resolve(name, pinned); }
        let client = builder.build().map_err(|_| "Client réseau indisponible")?;
        let request = match form.filter(|_| hop == 0) { Some(fields) => client.post(target.clone()).form(fields), None => client.get(target.clone()) };
        let mut response = request.header("Accept", accept).header("Accept-Language", "fr-FR,fr;q=0.9,en;q=0.7").send().await
            .map_err(|error| if error.is_timeout() { "Le site a mis trop de temps à répondre" } else { "Connexion au site impossible" })?;
        let status = response.status();
        if status.is_redirection() {
            let next = response.headers().get(reqwest::header::LOCATION).and_then(|value| value.to_str().ok()).and_then(|location| target.join(location).ok()).ok_or("Redirection invalide")?;
            target = check_url(next.as_str())?;
            continue;
        }
        if !status.is_success() { return Err(match status.as_u16() { 404 | 410 => "Page introuvable (404)".into(), 401 | 403 => "Le site refuse l’accès à cette page".into(), 429 => "Le site limite les requêtes : réessaie plus tard".into(), code => format!("Le site a répondu par une erreur {code}") }); }
        let kind = response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|value| value.to_str().ok()).unwrap_or("").to_lowercase();
        let (mut bytes, mut truncated) = (Vec::new(), false);
        while let Some(chunk) = response.chunk().await.map_err(|_| "Lecture de la page interrompue")? {
            if bytes.len() + chunk.len() > MAX_PAGE { bytes.extend_from_slice(&chunk[..MAX_PAGE - bytes.len()]); truncated = true; break; }
            bytes.extend_from_slice(&chunk);
        }
        return Ok(Fetched { url: target, kind, bytes, truncated });
    }
    Err("Trop de redirections".into())
}

/// Bytes to text: UTF-8 unless the page says it is Latin-1 / Windows-1252.
fn decode(bytes: &[u8], kind: &str) -> String {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]).to_lowercase();
    let latin = |text: &str| ["iso-8859-1", "iso-8859-15", "windows-1252", "latin1"].iter().any(|name| text.contains(&format!("charset={name}")) || text.contains(&format!("charset=\"{name}")) || text.contains(&format!("charset='{name}")));
    if (latin(kind) || (!kind.contains("charset=") && latin(&head))) && std::str::from_utf8(bytes).is_err() { bytes.iter().map(|&byte| byte as char).collect() } else { String::from_utf8_lossy(bytes).into_owned() }
}

pub fn decode_entities(text: &str) -> String {
    if !text.contains('&') { return text.to_string(); }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest[1..].find(|c: char| !(c.is_ascii_alphanumeric() || c == '#')).map(|index| index + 1).unwrap_or(rest.len());
        let name = &rest[1..end];
        let known = match name {
            "amp" => Some("&"), "lt" => Some("<"), "gt" => Some(">"), "quot" => Some("\""), "apos" => Some("'"), "nbsp" => Some(" "),
            "eacute" => Some("é"), "egrave" => Some("è"), "ecirc" => Some("ê"), "euml" => Some("ë"), "agrave" => Some("à"), "acirc" => Some("â"), "ccedil" => Some("ç"), "ocirc" => Some("ô"),
            "ucirc" => Some("û"), "ugrave" => Some("ù"), "icirc" => Some("î"), "iuml" => Some("ï"), "Eacute" => Some("É"), "Egrave" => Some("È"), "Agrave" => Some("À"), "Ccedil" => Some("Ç"), "oelig" => Some("œ"),
            "laquo" => Some("«"), "raquo" => Some("»"), "rsquo" => Some("’"), "lsquo" => Some("‘"), "ldquo" => Some("“"), "rdquo" => Some("”"), "hellip" => Some("…"), "mdash" => Some("—"), "ndash" => Some("–"),
            "euro" => Some("€"), "copy" => Some("©"), "deg" => Some("°"), "middot" => Some("·"), "bull" => Some("•"), "times" => Some("×"), "rarr" => Some("→"), "larr" => Some("←"),
            _ => None,
        };
        let number = name.strip_prefix('#').and_then(|digits| match digits.strip_prefix(['x', 'X']) { Some(hex) => u32::from_str_radix(hex, 16).ok(), None => digits.parse().ok() }).and_then(char::from_u32);
        let closed = rest[end..].starts_with(';');
        match (known, number) {
            (Some(value), _) if closed => { out.push_str(value); rest = &rest[end + 1..]; }
            (_, Some(value)) if closed => { out.push(if value == '\u{a0}' { ' ' } else { value }); rest = &rest[end + 1..]; }
            _ => { out.push('&'); rest = &rest[1..]; }
        }
    }
    out.push_str(rest);
    out
}

const DROPPED: [&str; 11] = ["script", "style", "noscript", "svg", "template", "iframe", "nav", "footer", "aside", "form", "button"];
/// Tags that start a paragraph of their own (a blank line around them), and tags that only start a new line.
const PARAGRAPHS: [&str; 15] = ["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote", "pre", "hr", "figure", "dl"];
const LINES: [&str; 13] = ["div", "li", "tr", "section", "article", "header", "main", "dd", "dt", "figcaption", "br", "caption", "address"];
/// Stands for one space of indentation inside <pre> until the lines are cleaned.
const INDENT: char = '\u{e000}';
/// The readable text of an HTML page and its title. Scripts, styles, menus and footers are left out; headings and list
/// items keep a mark. When the page has an article or a main part that carries most of its text, only that part is kept.
pub fn html_to_text(html: &str) -> (String, String) {
    let lower = html.to_ascii_lowercase();
    let title = lower.find("<title").and_then(|at| lower[at..].find('>').map(|close| at + close + 1)).and_then(|start| lower[start..].find("</title").map(|end| clean_line(&decode_entities(&html[start..start + end])))).unwrap_or_default();
    let whole = strip(html, &lower, 0, html.len());
    let region = ["<article", "<main"].iter().find_map(|open| {
        let start = lower.find(open)?;
        let end = lower.rfind(&format!("</{}", &open[1..])).filter(|end| *end > start)?;
        let text = strip(html, &lower, start, end);
        (text.len() >= 800 && text.len() * 3 >= whole.len()).then_some(text)
    });
    (title, region.unwrap_or(whole))
}
fn clean_line(text: &str) -> String { text.split_whitespace().collect::<Vec<_>>().join(" ") }
/// Text between two tags. Line breaks of the source are plain spaces, except inside <pre>, where indentation is kept too.
fn push_text(out: &mut String, piece: &str, pre: bool) {
    if !pre { out.push_str(&piece.replace(['\n', '\r'], " ")); return; }
    for (index, line) in piece.replace('\r', "").split('\n').enumerate() {
        if index > 0 { out.push('\n'); }
        let body = line.trim_start_matches([' ', '\t']);
        for c in line[..line.len() - body.len()].chars() { for _ in 0..if c == '\t' { 4 } else { 1 } { out.push(INDENT); } }
        out.push_str(body);
    }
}
fn strip(html: &str, lower: &str, from: usize, to: usize) -> String {
    let (mut out, mut at, mut pre) = (String::new(), from, false);
    // Everything before <body> is metadata.
    if from == 0 { if let Some(body) = lower.find("<body") { at = body; } }
    while at < to {
        let Some(open) = html[at..to].find('<').map(|index| at + index) else { push_text(&mut out, &html[at..to], pre); break };
        push_text(&mut out, &html[at..open], pre);
        if lower[open..].starts_with("<!--") { at = lower[open..].find("-->").map(|end| open + end + 3).unwrap_or(to); continue; }
        let Some(close) = html[open..].find('>').map(|index| open + index) else { break };
        let inside = &lower[open + 1..close];
        let closing = inside.starts_with('/');
        let name: String = inside.trim_start_matches('/').chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
        let name = name.as_str();
        at = close + 1;
        if !closing && DROPPED.contains(&name) {
            // Skip to the matching end tag (nested same-name tags are rare in these parts).
            at = lower[at..].find(&format!("</{name}")).and_then(|end| lower[at + end..].find('>').map(|tail| at + end + tail + 1)).unwrap_or(to);
            continue;
        }
        if name == "pre" { pre = !closing; }
        if PARAGRAPHS.contains(&name) { out.push_str("\n\n"); } else if LINES.contains(&name) && !closing { out.push('\n'); } else if matches!(name, "td" | "th") { out.push(' '); }
        if !closing { match name { "li" => out.push_str("- "), "h1" => out.push_str("# "), "h2" => out.push_str("## "), "h3" | "h4" | "h5" | "h6" => out.push_str("### "), _ => () } }
    }
    let text = decode_entities(&out);
    let mut lines: Vec<String> = Vec::new();
    for line in text.lines().map(clean_line) {
        if matches!(line.as_str(), "" | "-" | "#" | "##" | "###") { if lines.last().is_some_and(|last| !last.is_empty()) { lines.push(String::new()); } } else { lines.push(line); }
    }
    lines.join("\n").replace(INDENT, " ").trim().to_string()
}

fn attribute(tag: &str, name: &str) -> Option<String> {
    let at = tag.find(&format!("{name}="))? + name.len() + 1;
    let quote = tag[at..].chars().next().filter(|c| *c == '"' || *c == '\'')?;
    let end = tag[at + 1..].find(quote)?;
    Some(decode_entities(&tag[at + 1..at + 1 + end]))
}
fn plain(fragment: &str) -> String {
    let (mut out, mut inside) = (String::new(), false);
    for c in fragment.chars() { match c { '<' => inside = true, '>' => { inside = false; out.push(' '); } c if !inside => out.push(c), _ => () } }
    clean_line(&decode_entities(&out))
}
/// Results of DuckDuckGo's script-free page: a link marked `result-link` (through a redirect that carries the real address), then its summary.
pub fn parse_duckduckgo(html: &str) -> Vec<Hit> {
    let mut hits = Vec::new();
    let marks: Vec<usize> = html.match_indices("result-link").map(|(at, _)| at).collect();
    for (index, &mark) in marks.iter().enumerate() {
        let Some(open) = html[..mark].rfind("<a ") else { continue };
        let Some(close) = html[mark..].find('>').map(|at| mark + at) else { continue };
        let Some(end) = html[close..].find("</a>").map(|at| close + at) else { continue };
        let Some(href) = attribute(&html[open..close], "href") else { continue };
        let address = if href.starts_with("//") { format!("https:{href}") } else { href };
        let Ok(parsed) = url::Url::parse(&address) else { continue };
        let real = if parsed.host_str().is_some_and(|host| host.ends_with("duckduckgo.com")) { parsed.query_pairs().find(|(key, _)| key == "uddg").map(|(_, value)| value.into_owned()) } else { Some(address.clone()) };
        // Sponsored links have no real address in the redirect.
        let Some(real) = real.filter(|value| check_url(value).is_ok()) else { continue };
        let limit = marks.get(index + 1).copied().unwrap_or(html.len());
        let snippet = html[end..limit].find("result-snippet").and_then(|at| html[end + at..limit].find('>').map(|tail| end + at + tail + 1)).map(|start| plain(&html[start..html[start..limit].find("</td>").map(|stop| start + stop).unwrap_or(limit)])).unwrap_or_default();
        let title = plain(&html[close + 1..end]);
        if !title.is_empty() && !hits.iter().any(|hit: &Hit| hit.url == real) { hits.push(Hit { title, url: real, snippet: snippet.chars().take(320).collect() }); }
    }
    hits
}
/// Results of Brave's page: one block per result marked `data-type="web"`, with the address, a title and a summary.
pub fn parse_brave(html: &str) -> Vec<Hit> {
    let mut hits = Vec::new();
    let marks: Vec<usize> = html.match_indices("data-type=\"web\"").map(|(at, _)| at).collect();
    for (index, &mark) in marks.iter().enumerate() {
        let block = &html[mark..marks.get(index + 1).copied().unwrap_or(html.len())];
        let Some(open) = block.find("<a ") else { continue };
        let Some(close) = block[open..].find('>').map(|at| open + at) else { continue };
        let Some(real) = attribute(&block[open..close], "href").filter(|value| check_url(value).is_ok()) else { continue };
        let inside = |class: &str| block.find(class).and_then(|at| block[at..].find('>').map(|tail| at + tail + 1)).map(|start| plain(&block[start..block[start..].find("</div>").map(|stop| start + stop).unwrap_or(block.len())]));
        let title = inside("search-snippet-title").unwrap_or_default();
        let snippet = inside("class=\"content ").unwrap_or_default();
        if !title.is_empty() && !hits.iter().any(|hit: &Hit| hit.url == real) { hits.push(Hit { title, url: real, snippet: snippet.chars().take(320).collect() }); }
    }
    hits
}

#[tauri::command]
pub async fn web_search(query: String) -> Result<Vec<Hit>, String> {
    let query = query.trim().to_string();
    if query.is_empty() || query.len() > 300 { return Err("Recherche invalide".into()); }
    // DuckDuckGo's script-free page first. It drops a connection now and then: a few quick tries before another engine.
    let (mut hits, mut failure) = (Vec::new(), String::new());
    for attempt in 0..3u64 {
        match duckduckgo(&query).await { Ok(found) => { hits = found; if !hits.is_empty() { break; } } Err(error) => failure = error }
        tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
    }
    if hits.is_empty() {
        hits = brave(&query).await.map_err(|error| format!("Recherche impossible pour le moment ({}). Réessaie dans un instant.", if failure.is_empty() { error } else { failure }))?;
    }
    hits.truncate(8);
    Ok(hits)
}
async fn duckduckgo(query: &str) -> Result<Vec<Hit>, String> {
    let page = fetch("https://lite.duckduckgo.com/lite/", Some(&[("q", query), ("kl", "fr-fr")]), BROWSER, Duration::from_secs(8)).await?;
    Ok(parse_duckduckgo(&decode(&page.bytes, &page.kind)))
}
async fn brave(query: &str) -> Result<Vec<Hit>, String> {
    let address = url::Url::parse_with_params("https://search.brave.com/search", &[("q", query), ("source", "web")]).map_err(|_| "Recherche invalide")?;
    let page = fetch(address.as_str(), None, BROWSER, Duration::from_secs(15)).await?;
    Ok(parse_brave(&decode(&page.bytes, &page.kind)))
}

#[tauri::command]
pub async fn web_read(url: String) -> Result<Page, String> {
    let page = fetch(&url, None, BROWSER, PATIENCE).await?;
    let kind = page.kind.split(';').next().unwrap_or("").trim().to_string();
    let html = kind.contains("html") || kind.is_empty() && page.bytes.iter().take(400).any(|&byte| byte == b'<');
    if !html && !(kind.starts_with("text/") || kind.contains("json") || kind.contains("xml") || kind.contains("javascript") || kind.contains("yaml")) { return Err(format!("Ce lien n’est pas une page de texte ({})", if kind.is_empty() { "type inconnu" } else { &kind })); }
    if page.bytes.contains(&0) { return Err("Ce lien n’est pas une page de texte".into()); }
    let raw = decode(&page.bytes, &page.kind);
    let (title, text) = if html { html_to_text(&raw) } else { (String::new(), raw) };
    let truncated = page.truncated || text.chars().count() > MAX_TEXT;
    Ok(Page { url: page.url.to_string(), title: title.chars().take(200).collect(), text: text.chars().take(MAX_TEXT).collect(), truncated })
}

#[derive(Serialize)]
pub struct Article { title: String, url: String, extract: String }
#[tauri::command]
pub async fn web_wikipedia(query: String, lang: Option<String>) -> Result<Vec<Article>, String> {
    let query = query.trim().to_string();
    if query.is_empty() || query.len() > 200 { return Err("Recherche invalide".into()); }
    let lang = lang.filter(|code| matches!(code.as_str(), "fr" | "en" | "es" | "de" | "it")).unwrap_or_else(|| "fr".into());
    let address = url::Url::parse_with_params(&format!("https://{lang}.wikipedia.org/w/api.php"), &[("action", "query"), ("format", "json"), ("generator", "search"), ("gsrsearch", query.as_str()), ("gsrlimit", "3"), ("prop", "extracts|info"), ("exintro", "1"), ("explaintext", "1"), ("exlimit", "3"), ("inprop", "url"), ("redirects", "1")]).map_err(|_| "Recherche invalide")?;
    let page = fetch(address.as_str(), None, CLIENT, PATIENCE).await?;
    let value: serde_json::Value = serde_json::from_slice(&page.bytes).map_err(|_| "Réponse de Wikipédia illisible")?;
    let mut found: Vec<(i64, Article)> = value.pointer("/query/pages").and_then(|pages| pages.as_object()).map(|pages| pages.values().filter_map(|item| Some((item.get("index").and_then(|index| index.as_i64()).unwrap_or(99), Article {
        title: item.get("title")?.as_str()?.to_string(), url: item.get("fullurl").and_then(|url| url.as_str()).unwrap_or_default().to_string(),
        extract: item.get("extract").and_then(|text| text.as_str()).unwrap_or_default().chars().take(3500).collect() }))).collect()).unwrap_or_default();
    found.sort_by_key(|(index, _)| *index);
    Ok(found.into_iter().map(|(_, article)| article).collect())
}

/// An image found on a catalogue of freely licensed works: where to get it, where it comes from, under which licence.
#[derive(Debug, PartialEq, Serialize)]
pub struct ImageHit { pub title: String, pub url: String, pub page: String, pub license: String, pub creator: String }

/// Results of Openverse (Creative Commons and public-domain images): the catalogue's own reduced copy is what gets fetched.
pub fn parse_openverse(value: &serde_json::Value) -> Vec<ImageHit> {
    let text = |item: &serde_json::Value, key: &str| item.get(key).and_then(|v| v.as_str()).unwrap_or_default().trim().to_string();
    value.get("results").and_then(|list| list.as_array()).map(|list| list.iter().filter_map(|item| {
        // The reduced copy is given with the parameters of the search ("?format=json"): the image itself is at the address without them.
        let url = Some(text(item, "thumbnail")).map(|url| url.split('?').next().unwrap_or_default().to_string()).filter(|url| !url.is_empty()).unwrap_or_else(|| text(item, "url"));
        check_url(&url).ok()?;
        let license = format!("CC {} {}", text(item, "license").to_uppercase(), text(item, "license_version")).trim().replace("CC CC0", "CC0").replace("CC PDM", "domaine public");
        Some(ImageHit { title: text(item, "title").chars().take(160).collect(), url, page: text(item, "foreign_landing_url"), license, creator: text(item, "creator").chars().take(80).collect() })
    }).collect()).unwrap_or_default()
}
/// Results of Wikimedia Commons: a 640-pixel rendition of each file, with the licence and the author given by its page.
pub fn parse_commons(value: &serde_json::Value) -> Vec<ImageHit> {
    let mut found: Vec<(i64, ImageHit)> = value.pointer("/query/pages").and_then(|pages| pages.as_object()).map(|pages| pages.values().filter_map(|item| {
        let info = item.pointer("/imageinfo/0")?;
        let url = info.get("thumburl").and_then(|v| v.as_str())?.to_string();
        if !info.get("mime").and_then(|v| v.as_str()).is_some_and(|mime| matches!(mime, "image/jpeg" | "image/png" | "image/webp" | "image/gif")) { return None; }
        check_url(&url).ok()?;
        let meta = |key: &str| info.pointer(&format!("/extmetadata/{key}/value")).and_then(|v| v.as_str()).map(plain).unwrap_or_default();
        let title = item.get("title").and_then(|v| v.as_str()).unwrap_or_default().trim_start_matches("File:");
        let title = title.rsplit_once('.').map(|(name, _)| name).unwrap_or(title);
        Some((item.get("index").and_then(|v| v.as_i64()).unwrap_or(99), ImageHit { title: title.chars().take(160).collect(), url, page: info.get("descriptionurl").and_then(|v| v.as_str()).unwrap_or_default().to_string(), license: meta("LicenseShortName"), creator: meta("Artist").chars().take(80).collect() }))
    }).collect()).unwrap_or_default();
    found.sort_by_key(|(index, _)| *index);
    found.into_iter().map(|(_, hit)| hit).collect()
}
/// What kind of image these bytes are, from their first bytes (never from the address or what the server says).
pub fn image_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) { Some("jpg") }
    else if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) { Some("png") }
    else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") { Some("gif") }
    else if bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" { Some("webp") }
    else { None }
}
/// A file name made of the plain letters and digits of a text: "Fusée au décollage !" becomes "fusee-au-decollage".
pub fn slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.trim().to_lowercase().chars() {
        let plain = match c { 'à' | 'â' | 'ä' => 'a', 'é' | 'è' | 'ê' | 'ë' => 'e', 'î' | 'ï' => 'i', 'ô' | 'ö' => 'o', 'ù' | 'û' | 'ü' => 'u', 'ç' => 'c', other => other };
        if plain.is_ascii_alphanumeric() { out.push(plain); } else if !out.ends_with('-') && !out.is_empty() { out.push('-'); }
        if out.len() >= 40 { break; }
    }
    let out = out.trim_matches('-').to_string();
    if out.is_empty() { "image".into() } else { out }
}

#[tauri::command]
pub async fn web_images(query: String) -> Result<Vec<ImageHit>, String> {
    let query = query.trim().to_string();
    if query.is_empty() || query.len() > 200 { return Err("Recherche invalide".into()); }
    // Openverse first; Wikimedia Commons when it does not answer or finds nothing. The format is part of the address: asked through a
    // header only, the same address may come back from a cache as the documentation page somebody else was served.
    let openverse = url::Url::parse_with_params("https://api.openverse.org/v1/images/", &[("q", query.as_str()), ("page_size", "6"), ("format", "json")]).map_err(|_| "Recherche invalide")?;
    let mut hits = match fetch_as(openverse.as_str(), None, CLIENT, Duration::from_secs(12), "application/json").await { Ok(page) => serde_json::from_slice(&page.bytes).map(|value| parse_openverse(&value)).unwrap_or_default(), Err(_) => Vec::new() };
    if hits.is_empty() {
        let search = format!("{query} filetype:bitmap");
        let commons = url::Url::parse_with_params("https://commons.wikimedia.org/w/api.php", &[("action", "query"), ("format", "json"), ("generator", "search"), ("gsrnamespace", "6"), ("gsrsearch", search.as_str()), ("gsrlimit", "6"), ("prop", "imageinfo"), ("iiprop", "url|mime|extmetadata"), ("iiurlwidth", "640"), ("iiextmetadatafilter", "LicenseShortName|Artist")]).map_err(|_| "Recherche invalide")?;
        let page = fetch_as(commons.as_str(), None, CLIENT, Duration::from_secs(15), "application/json").await.map_err(|error| format!("Recherche d’images impossible pour le moment ({error})."))?;
        hits = serde_json::from_slice(&page.bytes).map(|value| parse_commons(&value)).unwrap_or_default();
    }
    hits.truncate(6);
    Ok(hits)
}

/// The bytes of an image on the web, and its kind. Images made on request by a generator take longer than files that already exist.
pub(crate) async fn download_image(address: &str) -> Result<(Vec<u8>, &'static str), String> {
    let slow = url::Url::parse(address).ok().and_then(|url| url.host_str().map(|host| host.ends_with("pollinations.ai"))).unwrap_or(false);
    let page = fetch_as(address, None, CLIENT, Duration::from_secs(if slow { 90 } else { 25 }), "*/*").await?;
    if page.truncated { return Err("Image trop volumineuse (3 Mo maximum)".into()); }
    let kind = image_kind(&page.bytes).ok_or("Ce lien n’est pas une image (JPEG, PNG, WebP ou GIF)")?;
    Ok((page.bytes, kind))
}

#[derive(Serialize)]
pub struct SavedImage { root: String, path: String, size: usize }
/// Fetches an image and keeps it in the Images folder of the agents' documents, under a name made from `name`; nothing is replaced.
#[tauri::command]
pub async fn web_image_save(app: tauri::AppHandle, url: String, name: String) -> Result<SavedImage, String> {
    let (bytes, kind) = download_image(&url).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::agent_files::artifacts(&app)?;
        let folder = root.join("Images");
        std::fs::create_dir_all(&folder).map_err(|_| "Impossible de créer le dossier des images")?;
        let stem = slug(&name);
        let mut file = format!("{stem}.{kind}");
        let mut index = 2;
        while folder.join(&file).exists() && index < 500 { file = format!("{stem}-{index}.{kind}"); index += 1; }
        std::fs::write(folder.join(&file), &bytes).map_err(|_| "Impossible d’enregistrer l’image")?;
        Ok(SavedImage { root: root.to_string_lossy().into_owned(), path: format!("Images/{file}"), size: bytes.len() })
    }).await.map_err(|_| "Enregistrement interrompu")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn only_public_addresses_are_reached() {
        for good in ["https://doc.rust-lang.org/book/", "http://example.com:8080/a?b=c", "https://8.8.8.8/", "https://[2606:4700:4700::1111]/"] { assert!(check_url(good).is_ok(), "{good}"); }
        for bad in ["ftp://example.com/x", "file:///C:/Windows/win.ini", "https://user:pass@example.com/", "http://localhost:8080/", "http://127.0.0.1:8123/v1/chat/completions", "http://192.168.1.1/", "http://10.0.0.5/", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "http://[fd00::1]/", "http://routeur/", "http://nas.local/", "javascript:alert(1)", "https://0.0.0.0/", "http://100.64.1.1/"] { assert!(check_url(bad).is_err(), "{bad}"); }
        assert!(!public_address("::ffff:127.0.0.1".parse().unwrap()) && !public_address("172.16.4.4".parse().unwrap()) && public_address("93.184.216.34".parse().unwrap()));
    }
    #[test] fn reads_the_text_of_a_page() {
        let html = "<!doctype html><html><head><title>Les &laquo; pipes &raquo; en C</title><style>p{color:red}</style><script>var x = '<p>non</p>';</script></head><body><nav><a href=\"/\">Accueil</a><a href=\"/x\">Menu</a></nav><!-- note --><h1>Les pipes</h1><p>Un <b>pipe</b> relie deux&nbsp;processus&#x202f;: l&#39;un &eacute;crit,\n   l&rsquo;autre lit.</p><ul><li>pipe()</li><li>dup2()</li></ul><pre>int fd[2];</pre><footer>Mentions l&eacute;gales</footer></body></html>";
        let (title, text) = html_to_text(html);
        assert_eq!(title, "Les « pipes » en C");
        assert_eq!(text, "# Les pipes\n\nUn pipe relie deux processus : l'un écrit, l’autre lit.\n\n- pipe()\n- dup2()\n\nint fd[2];");
        // A long article wins over the menus and side columns around it.
        let article = format!("<body><div>Colonne de liens {}</div><article><h2>Titre</h2><p>{}</p></article><div>Pied</div></body>", "lien ".repeat(40), "Phrase utile. ".repeat(80));
        let (_, text) = html_to_text(&article);
        assert!(text.starts_with("## Titre") && !text.contains("Colonne") && !text.contains("Pied"));
        assert_eq!(decode_entities("a &amp; b &lt;c&gt; &inconnu; &#233; &#x1F600; R&D"), "a & b <c> &inconnu; é 😀 R&D");
        assert_eq!(decode(&[b'c', b'a', 0xE9], "text/html; charset=iso-8859-1"), "caé");
        assert_eq!(decode("été".as_bytes(), "text/html; charset=utf-8"), "été");
    }
    #[test] fn reads_search_results() {
        let duck = "<table><tr><td>1.&nbsp;</td><td><a rel=\"nofollow\" href=\"//duckduckgo.com/l/?uddg=https%3A%2F%2Fdoc.rust%2Dlang.org%2Fbook%2Fch04.html&amp;rut=abc\" class='result-link'>What is <b>Ownership</b>? - The Rust Book</a></td></tr><tr><td>&nbsp;</td><td class='result-snippet'>\n Ownership is Rust&#x27;s most <b>unique</b> feature.\n</td></tr>\
            <tr><td><a rel=\"nofollow\" href=\"https://duckduckgo.com/y.js?ad_domain=pub.example\" class='result-link'>Publicité</a></td></tr><tr><td class='result-snippet'>Achetez</td></tr>\
            <tr><td><a rel=\"nofollow\" href=\"//duckduckgo.com/l/?uddg=http%3A%2F%2F127.0.0.1%3A8080%2F&amp;rut=x\" class='result-link'>Local</a></td></tr>\
            <tr><td><a rel=\"nofollow\" href=\"//duckduckgo.com/l/?uddg=https%3A%2F%2Ffr.wikipedia.org%2Fwiki%2FRust&amp;rut=def\" class='result-link'>Rust — Wikipédia</a></td></tr></table>";
        assert_eq!(parse_duckduckgo(duck), vec![
            Hit { title: "What is Ownership ? - The Rust Book".into(), url: "https://doc.rust-lang.org/book/ch04.html".into(), snippet: "Ownership is Rust's most unique feature.".into() },
            Hit { title: "Rust — Wikipédia".into(), url: "https://fr.wikipedia.org/wiki/Rust".into(), snippet: String::new() }]);
        let brave = "<div class=\"snippet svelte-x\" data-pos=\"0\" data-type=\"web\" data-keynav=\"true\"><div class=\"result-content\"><a href=\"https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html\" target=\"_self\" class=\"svelte-y l1\"><div class=\"site-name-wrapper\"><img src=\"https://imgs.search.brave.com/x\" alt=\"\"/><div class=\"desktop-small-semibold\">The Rust Programming Language</div></div><!----> <div class=\"title search-snippet-title line-clamp-1 svelte-y\" title=\"What is Ownership?\">What is Ownership? - The Rust Book</div></a><!----> <!--[0--><div class=\"generic-snippet\"><div class=\"content desktop-default-regular t-primary\"><!--[-1--><!--]--> <!---->Ownership is <strong>a set of rules</strong> that govern memory&nbsp;...<!----></div></div></div></div>\
            <div class=\"snippet\" data-pos=\"1\" data-type=\"web\"><a href=\"http://192.168.1.1/admin\"><div class=\"title search-snippet-title\">Routeur</div></a></div>\
            <div class=\"snippet\" data-pos=\"2\" data-type=\"web\"><a href=\"https://exemple.org/\"><div class=\"title search-snippet-title\">Sans résumé</div></a></div>";
        assert_eq!(parse_brave(brave), vec![Hit { title: "What is Ownership? - The Rust Book".into(), url: "https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html".into(), snippet: "Ownership is a set of rules that govern memory ...".into() }, Hit { title: "Sans résumé".into(), url: "https://exemple.org/".into(), snippet: String::new() }]);
        assert!(parse_duckduckgo("<html>rien</html>").is_empty() && parse_brave("<html>rien</html>").is_empty());
    }
    #[test] fn reads_image_catalogues_and_recognises_images_by_their_bytes() {
        let openverse = serde_json::json!({"result_count": 2, "results": [
            {"title": "Rocket Launch", "url": "https://live.staticflickr.com/1/a_b.jpg", "thumbnail": "https://api.openverse.org/v1/images/abc/thumb/?format=json", "foreign_landing_url": "https://www.flickr.com/photos/x/1", "license": "by", "license_version": "2.0", "creator": "NASA Goddard"},
            {"title": "Domaine public", "url": "https://example.org/b.png", "foreign_landing_url": "https://example.org/b", "license": "cc0", "license_version": "1.0", "creator": ""},
            {"title": "Locale", "url": "http://127.0.0.1/c.png", "license": "by", "license_version": "4.0"}]});
        assert_eq!(parse_openverse(&openverse), vec![
            ImageHit { title: "Rocket Launch".into(), url: "https://api.openverse.org/v1/images/abc/thumb/".into(), page: "https://www.flickr.com/photos/x/1".into(), license: "CC BY 2.0".into(), creator: "NASA Goddard".into() },
            ImageHit { title: "Domaine public".into(), url: "https://example.org/b.png".into(), page: "https://example.org/b".into(), license: "CC0 1.0".into(), creator: String::new() }]);
        let commons = serde_json::json!({"query": {"pages": {
            "20": {"index": 2, "title": "File:Schéma.svg", "imageinfo": [{"thumburl": "https://upload.wikimedia.org/x/640px-Schema.svg.png", "mime": "image/svg+xml", "descriptionurl": "https://commons.wikimedia.org/wiki/File:Schema.svg"}]},
            "10": {"index": 1, "title": "File:Space Shuttle Columbia launching.jpg", "imageinfo": [{"thumburl": "https://upload.wikimedia.org/x/640px-Columbia.jpg", "mime": "image/jpeg", "descriptionurl": "https://commons.wikimedia.org/wiki/File:Columbia.jpg", "extmetadata": {"LicenseShortName": {"value": "Public domain"}, "Artist": {"value": "<a href=\"//x\">NASA</a>"}}}]}}}});
        assert_eq!(parse_commons(&commons), vec![ImageHit { title: "Space Shuttle Columbia launching".into(), url: "https://upload.wikimedia.org/x/640px-Columbia.jpg".into(), page: "https://commons.wikimedia.org/wiki/File:Columbia.jpg".into(), license: "Public domain".into(), creator: "NASA".into() }]);
        assert!(parse_openverse(&serde_json::json!({})).is_empty() && parse_commons(&serde_json::json!({"query": {}})).is_empty());
        assert_eq!(image_kind(&[0xff, 0xd8, 0xff, 0xe1, 0, 0]), Some("jpg"));
        assert_eq!(image_kind(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0]), Some("png"));
        assert_eq!(image_kind(b"GIF89a..."), Some("gif"));
        assert_eq!(image_kind(b"RIFF\x10\x00\x00\x00WEBPVP8 "), Some("webp"));
        // A page, a script or an SVG served as an "image" is refused.
        for bad in [&b"<!doctype html>"[..], b"<svg onload=x>", b"MZ\x90\x00", b"%PDF-1.4", b""] { assert_eq!(image_kind(bad), None); }
        assert_eq!(slug("Fusée au décollage !"), "fusee-au-decollage");
        assert_eq!(slug("../../évasion\\x.exe"), "evasion-x-exe");
        assert_eq!(slug("   "), "image");
        assert!(slug(&"a".repeat(200)).len() <= 40);
    }
    /// Against the real internet (a generic query): `cargo test live -- --ignored --nocapture`.
    #[test] #[ignore = "réseau réel"] fn live_search_page_and_encyclopedia() {

        for (name, found) in [("DuckDuckGo", tauri::async_runtime::block_on(duckduckgo("rust ownership"))), ("recherche de l’app", tauri::async_runtime::block_on(web_search("comment fonctionne un pipe unix".into())))] {
            let hits = found.unwrap_or_else(|error| panic!("{name} : {error}"));
            println!("{name} : {} résultats", hits.len());
            for hit in hits.iter().take(3) { println!("  {} — {}\n    {}", hit.title, hit.url, hit.snippet.chars().take(90).collect::<String>()); }
            assert!(hits.len() >= 3, "{name}");
        }
        // The second engine limits requests quickly: its answer is shown, not required.
        match tauri::async_runtime::block_on(brave("rust ownership")) { Ok(hits) => println!("Brave : {} résultats, premier : {:?}", hits.len(), hits.first().map(|hit| &hit.url)), Err(error) => println!("Brave : {error}") }
        let page = tauri::async_runtime::block_on(web_read("https://example.com/".into())).unwrap();
        assert!(page.title == "Example Domain" && page.text.contains("documentation examples") && !page.text.contains("<p>") && !page.truncated);
        let doc = tauri::async_runtime::block_on(web_read("https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html".into())).unwrap();
        println!("page : « {} », {} caractères\n  {}", doc.title, doc.text.chars().count(), doc.text.chars().take(260).collect::<String>().replace('\n', " ⏎ "));
        assert!(doc.text.contains("ownership") && !doc.text.contains("<script") && doc.text.chars().count() > 3000);
        let wiki = tauri::async_runtime::block_on(web_wikipedia("tube shell unix".into(), None)).unwrap();
        println!("Wikipédia : {} — {}", wiki[0].title, wiki[0].extract.chars().take(140).collect::<String>());
        assert!(wiki[0].url.contains("fr.wikipedia.org") && !wiki[0].extract.is_empty());
        // Images: a search on the free catalogues, the first result fetched, and an image made on request.
        let images = tauri::async_runtime::block_on(web_images("rocket launch".into())).unwrap();
        println!("images : {} — {} | {} | {} | {}", images.len(), images[0].title, images[0].license, images[0].creator, images[0].url);
        assert!(!images.is_empty());
        let (bytes, kind) = tauri::async_runtime::block_on(download_image(&images[0].url)).unwrap();
        println!("image téléchargée : {} octets, {kind}", bytes.len());
        assert!(bytes.len() > 2000);
        match tauri::async_runtime::block_on(download_image("https://image.pollinations.ai/prompt/flat%20illustration%20of%20a%20paper%20plane%2C%20blue?width=512&height=320&nologo=true&seed=3")) { Ok((bytes, kind)) => println!("image générée : {} octets, {kind}", bytes.len()), Err(error) => println!("image générée : {error}") }
        assert!(tauri::async_runtime::block_on(download_image("https://example.com/")).is_err());
        // Redirections towards a local address are refused, like the address itself.
        assert!(tauri::async_runtime::block_on(web_read("http://127.0.0.1:1/".into())).is_err());
    }
}
