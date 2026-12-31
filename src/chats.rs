//! Chats that are already on this computer: the ones Claude Code keeps, and the ones brought in from
//! Claude's own data export. Both are turned into the same small message format for the interface.
use crate::notes::clamp;
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize, de::{DeserializeSeed, SeqAccess, Visitor}};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

/// Longest piece of text shown for one block of an answer, and for the output of a tool.
const MAX_BLOCK: usize = 200_000;
const MAX_OUTPUT: usize = 12_000;
/// Long chats are shown from their end; Claude itself still knows all of it.
const MAX_LINES: usize = 600;
/// Largest picture that is shown, as it is stored (base64), and how much all pictures of one opened chat may take up.
const MAX_PICTURE: usize = 7 << 20;
const MAX_PICTURES: usize = 32 << 20;
const MAX_LISTED: usize = 400;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Chat {
    pub id: String,
    pub title: String,
    /// The folder Claude worked in; empty for chats from claude.ai.
    pub folder: String,
    /// Last change, in milliseconds since 1970.
    pub at: u64,
}

/// Ids become file names, so nothing but a plain UUID is accepted.
pub fn valid_uuid(id: &str) -> bool {
    id.len() == 36 && id.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

fn cut(text: &str, max: usize) -> String {
    let mut s = text.to_string();
    if s.len() > max {
        clamp(&mut s, max);
        s.push_str("\n… (shortened)");
    }
    s
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

/// The first line of a prompt, without the notes that programs add to it.
fn headline(text: &str) -> Option<String> {
    let mut text = text.trim();
    if let Some(goal) = text.strip_prefix("<team_turn").or_else(|| text.strip_prefix("<team_start")).and_then(|t| t.split_once("goal=\"")).and_then(|t| t.1.split_once('"')) {
        return Some(format!("Team: {}", goal.0));
    }
    // An earlier chat that was handed over comes before the person's own words.
    if text.starts_with("<earlier_chat") {
        text = text.split_once("</earlier_chat>")?.1.trim();
    }
    // Said to a whole live team.
    if let Some(word) = text.strip_prefix("<team_word") {
        text = word.split_once('>')?.1.split("</team_word>").next()?.trim();
    }
    if text.is_empty() || text.starts_with('<') || text.starts_with("[Request interrupted") {
        return None;
    }
    let mut line = text.lines().next()?.trim().to_string();
    clamp(&mut line, 90);
    Some(line)
}

/// What a person typed in one stored line, if it is such a line.
fn prompt_of(line: &Value) -> Option<String> {
    if line["type"] != "user" || line["isMeta"] == true || line["isSidechain"] == true || line["isCompactSummary"] == true {
        return None;
    }
    match &line["message"]["content"] {
        Value::String(s) => Some(s.clone()),
        Value::Array(blocks) => blocks.iter().filter(|b| b["type"] == "text").find_map(|b| b["text"].as_str()).map(String::from),
        _ => None,
    }
}

// --- Claude Code's own chats ------------------------------------------------------------------

fn session_files(config: &Path) -> Vec<(PathBuf, u64)> {
    let mut files = Vec::new();
    for folder in fs::read_dir(config.join("projects")).into_iter().flatten().flatten() {
        for file in fs::read_dir(folder.path()).into_iter().flatten().flatten() {
            let path = file.path();
            let named = path.file_stem().and_then(|s| s.to_str()).is_some_and(valid_uuid);
            if named && path.extension().is_some_and(|e| e == "jsonl") {
                let at = file.metadata().ok().and_then(|m| m.modified().ok()).map_or(0, millis);
                files.push((path, at));
            }
        }
    }
    files.sort_by_key(|f| std::cmp::Reverse(f.1));
    files
}

/// Where Claude Code stores this chat, if it has been saved yet.
pub fn find(config: &Path, id: &str) -> Option<PathBuf> {
    session_files(config).into_iter().map(|f| f.0).find(|p| p.file_stem().and_then(|s| s.to_str()) == Some(id))
}

/// Title and folder of one stored chat. `None` for chats in which nothing was asked.
fn describe(path: &Path, at: u64) -> Option<Chat> {
    let (mut named, mut summary, mut first, mut folder) = (None, None, None, String::new());
    for line in BufReader::new(fs::File::open(path).ok()?).lines() {
        let Ok(line) = line else { break };
        // Most lines are long and hold none of this; parsing all of them would take seconds.
        let wanted = line.contains("itle\"") || line.contains("\"summary\"") || (first.is_none() && line.contains("\"type\":\"user\""));
        if !wanted {
            continue;
        }
        let Ok(line) = serde_json::from_str::<Value>(&line) else { continue };
        if folder.is_empty() {
            folder = line["cwd"].as_str().unwrap_or_default().to_string();
        }
        match line["type"].as_str() {
            Some("custom-title") => named = line["customTitle"].as_str().map(String::from).or(named),
            Some("ai-title") => summary = line["aiTitle"].as_str().map(String::from).or(summary),
            Some("summary") => summary = summary.or(line["summary"].as_str().map(String::from)),
            Some("user") if first.is_none() => first = prompt_of(&line).and_then(|t| headline(&t)),
            _ => {}
        }
    }
    let first = first?;
    let title = named.or(summary).filter(|t| !t.trim().is_empty()).unwrap_or(first);
    Some(Chat { id: path.file_stem()?.to_str()?.to_string(), title, folder, at })
}

/// Remembers what was read before, so only changed files are opened again.
#[derive(Default)]
pub struct Index(BTreeMap<PathBuf, (u64, Option<Chat>)>);

impl Index {
    /// All chats stored by Claude Code in this configuration folder, newest first.
    pub fn sessions(&mut self, config: &Path) -> Vec<Chat> {
        let files = session_files(config);
        files.into_iter().take(MAX_LISTED).filter_map(|(path, at)| match self.0.get(&path) {
            Some((seen, chat)) if *seen == at => chat.clone(),
            _ => {
                let chat = describe(&path, at);
                self.0.insert(path, (at, chat.clone()));
                chat
            }
        }).collect()
    }
}

/// The messages of one stored chat, ready to be shown.
pub fn session(config: &Path, id: &str) -> Option<Vec<Value>> {
    read(&find(config, id)?, false)
}

fn read(path: &Path, helper: bool) -> Option<Vec<Value>> {
    let lines = BufReader::new(fs::File::open(path).ok()?).lines().map_while(Result::ok)
        .filter(|l| l.contains("\"type\":\"user\"") || l.contains("\"type\":\"assistant\"") || l.contains("\"type\":\"queued_command\""))
        .filter_map(|l| serde_json::from_str::<Value>(&l).ok())
        .filter_map(spoken)
        .filter(|l| l["isMeta"] != true && (l["isSidechain"] == true) == helper)
        .filter_map(slim)
        .collect::<Vec<_>>();
    let skip = lines.len().saturating_sub(MAX_LINES);
    let mut lines: Vec<_> = lines.into_iter().skip(skip).collect();
    // The newest pictures are the ones that somebody looks for.
    let mut left = MAX_PICTURES;
    for b in lines.iter_mut().rev().filter_map(|l| l["content"].as_array_mut()).flatten() {
        let size = b["src"].as_str().map_or(0, str::len) + b["pictures"].as_array().map_or(0, |p| p.iter().filter_map(Value::as_str).map(str::len).sum());
        if size > left {
            b.as_object_mut()?.retain(|k, _| k != "src" && k != "pictures");
        } else {
            left -= size;
        }
    }
    Some(lines)
}

/// A picture inside a message, ready to be shown.
fn picture(b: &Value) -> Option<String> {
    let (kind, data) = (b["source"]["media_type"].as_str()?, b["source"]["data"].as_str()?);
    let known = matches!(kind, "image/png" | "image/jpeg" | "image/gif" | "image/webp");
    (known && b["source"]["type"] == "base64" && data.len() <= MAX_PICTURE).then(|| format!("data:{kind};base64,{data}"))
}

/// How Claude Code marks a message that did not come from the person.
const NOT_TYPED: &str = "[MESSAGE FROM NON-USER SOURCE - NOT USER INPUT]\n";

/// Brings the messages of a live team into the form of all others: what teammates wrote is marked as not typed,
/// and what came in while Claude was at work is stored as an attachment.
fn spoken(mut line: Value) -> Option<Value> {
    if line["type"] == "attachment" {
        let note = line["attachment"].take();
        if note["type"] != "queued_command" || note["commandMode"] != "prompt" {
            return None;
        }
        line["type"] = json!("user");
        line["isMeta"] = note["isMeta"].clone();
        line["message"] = json!({ "role": "user", "content": note["prompt"] });
    }
    if line["type"] == "user" && line["isMeta"] == true {
        let text = match &line["message"]["content"] {
            Value::Array(blocks) => blocks.first()?["text"].as_str()?,
            other => other.as_str()?,
        };
        let text = text.strip_prefix(NOT_TYPED).unwrap_or(text);
        if text.starts_with("<team_message ") || text.starts_with("<team_note>") {
            line["message"]["content"] = json!(text);
            line["isMeta"] = json!(false);
        }
    }
    Some(line)
}

/// A helper that Claude sent off in a chat, with a chat of its own.
#[derive(Debug, PartialEq, Serialize)]
pub struct Helper {
    pub id: String,
    /// The step in the main chat, or in another helper's chat, that started it.
    pub tool: String,
    pub title: String,
    pub kind: String,
    pub done: bool,
    pub at: u64,
}

/// Helper ids become file names too.
fn valid_helper(id: &str) -> bool {
    (1..=80).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn helper_dir(config: &Path, chat: &str) -> Option<PathBuf> {
    Some(find(config, chat)?.with_extension("").join("subagents"))
}

/// The helpers of one stored chat, in the order they were started.
pub fn helpers(config: &Path, chat: &str) -> Vec<Helper> {
    let mut list: Vec<Helper> = helper_dir(config, chat).and_then(|d| fs::read_dir(d).ok()).into_iter().flatten().flatten().filter_map(|file| {
        let id = file.file_name().to_str()?.strip_prefix("agent-")?.strip_suffix(".meta.json")?.to_string();
        let meta: Value = serde_json::from_slice(&fs::read(file.path()).ok()?).ok()?;
        let text = |key: &str| meta[key].as_str().unwrap_or_default().to_string();
        // The first line says when it began; the time of the file is when it ended.
        let mut line = String::new();
        BufReader::new(fs::File::open(file.path().with_file_name(format!("agent-{id}.jsonl"))).ok()?).read_line(&mut line).ok()?;
        let at = serde_json::from_str::<Value>(&line).ok().and_then(|l| l["timestamp"].as_str().and_then(parse_time)).unwrap_or(0);
        valid_helper(&id).then(|| Helper { tool: text("toolUseId"), title: text("description"), kind: text("agentType"), done: meta["finished"] != false && meta["stoppedByUser"] != true, id, at })
    }).collect();
    list.sort_by(|a, b| (a.at, &a.id).cmp(&(b.at, &b.id)));
    list
}

/// The messages of one helper, ready to be shown.
pub fn helper(config: &Path, chat: &str, id: &str) -> Option<Vec<Value>> {
    if !valid_helper(id) {
        return None;
    }
    read(&helper_dir(config, chat)?.join(format!("agent-{id}.jsonl")), true)
}

/// Cuts one line from Claude Code down to what the interface shows. Lines it has no use for are dropped.
pub fn slim(mut line: Value) -> Option<Value> {
    let kind = line["type"].as_str()?.to_string();
    match kind.as_str() {
        "assistant" | "user" => {
            let content = match line["message"]["content"].take() {
                Value::String(text) => json!([{ "type": "text", "text": text }]),
                other => other,
            };
            let blocks: Vec<Value> = content.as_array()?.iter().filter_map(block).collect();
            if blocks.is_empty() {
                return None;
            }
            Some(json!({
                "type": kind, "content": blocks, "parent": line["parent_tool_use_id"], "error": line["error"],
                "summary": line["isCompactSummary"] == true, "replay": line["isReplay"] == true,
                "id": line["message"]["id"], "at": line["timestamp"],
            }))
        }
        "stream_event" => {
            let event = &line["event"];
            let keep = matches!(event["type"].as_str(), Some("content_block_start" | "content_block_delta" | "message_stop"));
            (keep && line["parent_tool_use_id"].is_null()).then(|| json!({ "type": kind, "event": event }))
        }
        "system" => {
            // The start message lists every tool and skill; the interface asks for those separately.
            for long in ["tools", "mcp_servers", "slash_commands", "terminal_slash_commands", "skills", "agents", "plugins"] {
                line.as_object_mut()?.remove(long);
            }
            Some(line)
        }
        "result" => {
            for long in ["modelUsage", "model_usage_since_last_result", "usage", "subagent_stats"] {
                line.as_object_mut()?.remove(long);
            }
            Some(line)
        }
        "control_request" | "control_response" | "control_cancel_request" | "rate_limit_event" => Some(line),
        _ => None,
    }
}

fn block(b: &Value) -> Option<Value> {
    Some(match b["type"].as_str()? {
        "text" => json!({ "type": "text", "text": cut(b["text"].as_str()?, MAX_BLOCK) }),
        "tool_use" => json!({ "type": "tool_use", "id": b["id"], "name": b["name"], "input": shorten(b["input"].clone()) }),
        "tool_result" => {
            let text = match &b["content"] {
                Value::String(s) => s.clone(),
                Value::Array(parts) => parts.iter().filter_map(|p| match p["type"].as_str() {
                    Some("text") => p["text"].as_str().map(String::from),
                    Some("image") => Some("(picture)".into()),
                    _ => None,
                }).collect::<Vec<_>>().join("\n"),
                _ => String::new(),
            };
            let mut result = json!({ "type": "tool_result", "id": b["tool_use_id"], "error": b["is_error"] == true, "text": cut(&text, MAX_OUTPUT) });
            let pictures: Vec<_> = b["content"].as_array().into_iter().flatten().filter(|p| p["type"] == "image").filter_map(picture).take(8).collect();
            if !pictures.is_empty() {
                result["pictures"] = json!(pictures);
            }
            result
        }
        "image" => match picture(b) {
            Some(src) => json!({ "type": "image", "src": src }),
            None => json!({ "type": "image" }),
        },
        _ => return None,
    })
}

/// Shortens the texts inside a tool's input, for example the content of a file being written.
fn shorten(value: Value) -> Value {
    match value {
        Value::String(s) => Value::String(cut(&s, MAX_OUTPUT)),
        Value::Array(a) => Value::Array(a.into_iter().map(shorten).collect()),
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, shorten(v))).collect()),
        other => other,
    }
}

// --- Claude's data export ---------------------------------------------------------------------

/// Brings the chats of an export (the ZIP, or a JSON file from it) into `into`. Returns how many.
pub fn import(file: &Path, into: &Path) -> Result<usize> {
    fs::create_dir_all(into)?;
    let mut index: BTreeMap<String, Chat> = imported(into).into_iter().map(|c| (c.id.clone(), c)).collect();
    let mut count = 0;
    let mut keep = |conversation: Value| -> Result<()> {
        if let Some((chat, messages)) = convert(&conversation) {
            fs::write(into.join(format!("{}.json", chat.id)), serde_json::to_vec(&messages)?)?;
            index.insert(chat.id.clone(), chat);
            count += 1;
        }
        Ok(())
    };
    let input = fs::File::open(file).context("the file could not be opened")?;
    if file.extension().is_some_and(|e| e.eq_ignore_ascii_case("json")) {
        each(BufReader::new(input), &mut keep).context("the file is not an export from Claude")?;
    } else {
        let mut zip = zip::ZipArchive::new(BufReader::new(input)).context("the file is not a ZIP file")?;
        for i in 0..zip.len() {
            let entry = zip.by_index(i)?;
            let name = entry.name()?.to_ascii_lowercase();
            if name.ends_with(".json") && name.contains("conversation") {
                each(BufReader::new(entry), &mut keep).context("the export could not be read completely")?;
            }
        }
    }
    let mut list: Vec<Chat> = index.into_values().collect();
    list.sort_by_key(|c| std::cmp::Reverse(c.at));
    fs::write(into.join("index.json"), serde_json::to_vec(&list)?)?;
    if count == 0 {
        bail!("there are no chats in that file");
    }
    Ok(count)
}

/// A copy of someone's chats from Claude, found among the downloads.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Export {
    pub path: PathBuf,
    pub at: u64,
    /// Whose chats these are, if the export says so. Never leaves this computer.
    pub email: String,
}

/// Looks for exports from Claude in a folder. Only new ZIP files are opened, and only their table of contents
/// and the short list of users in them are read.
#[derive(Default)]
pub struct Finder(BTreeMap<PathBuf, (u64, Option<Export>)>);

impl Finder {
    pub fn exports(&mut self, folder: &Path) -> Vec<Export> {
        const LOOK_BACK: u64 = 60 * 86_400_000;
        let since = millis(SystemTime::now()).saturating_sub(LOOK_BACK);
        let mut files: Vec<(PathBuf, u64)> = fs::read_dir(folder).into_iter().flatten().flatten().filter_map(|f| {
            let path = f.path();
            let at = f.metadata().ok().filter(|m| m.is_file())?.modified().ok().map(millis)?;
            (at > since && path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip"))).then_some((path, at))
        }).collect();
        files.sort_by_key(|f| std::cmp::Reverse(f.1));
        files.truncate(40);
        files.into_iter().filter_map(|(path, at)| match self.0.get(&path) {
            Some((seen, found)) if *seen == at => found.clone(),
            _ => {
                let found = look(&path, at);
                self.0.insert(path, (at, found.clone()));
                found
            }
        }).collect()
    }
}

fn look(path: &Path, at: u64) -> Option<Export> {
    let mut zip = zip::ZipArchive::new(BufReader::new(fs::File::open(path).ok()?)).ok()?;
    let (mut chats, mut users) = (false, None);
    for i in 0..zip.len().min(400) {
        let entry = zip.by_index_raw(i).ok()?;
        let name = entry.name().ok()?.to_ascii_lowercase();
        let file = name.rsplit(['/', '\\']).next().unwrap_or_default();
        chats |= file.starts_with("conversations") && file.ends_with(".json");
        if file == "users.json" {
            users = Some(i);
        }
    }
    // Both together are what Claude's export has; a ZIP with only one of them may be something else.
    let users = users.filter(|_| chats)?;
    let mut text = String::new();
    zip.by_index(users).ok()?.take(200_000).read_to_string(&mut text).ok()?;
    let list: Value = serde_json::from_str(&text).ok()?;
    let email = list[0]["email_address"].as_str().unwrap_or_default().to_string();
    Some(Export { path: path.to_path_buf(), at, email })
}

/// Calls `keep` for every conversation. Exports can be huge, so only one is in memory at a time.
fn each(input: impl Read, keep: &mut dyn FnMut(Value) -> Result<()>) -> Result<()> {
    struct Each<'a>(&'a mut dyn FnMut(Value) -> Result<()>);
    impl<'de> DeserializeSeed<'de> for Each<'_> {
        type Value = ();
        fn deserialize<D: serde::Deserializer<'de>>(self, d: D) -> Result<(), D::Error> {
            d.deserialize_any(self)
        }
    }
    impl<'de> Visitor<'de> for Each<'_> {
        type Value = ();
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("a list of conversations")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<(), A::Error> {
            while let Some(v) = seq.next_element::<Value>()? {
                (self.0)(v).map_err(serde::de::Error::custom)?;
            }
            Ok(())
        }
        fn visit_map<A: serde::de::MapAccess<'de>>(self, map: A) -> Result<(), A::Error> {
            let one = Value::deserialize(serde::de::value::MapAccessDeserializer::new(map))?;
            (self.0)(one).map_err(serde::de::Error::custom)
        }
    }
    let mut json = serde_json::Deserializer::from_reader(input);
    Each(keep).deserialize(&mut json)?;
    Ok(())
}

fn convert(c: &Value) -> Option<(Chat, Vec<Value>)> {
    let id = c["uuid"].as_str().filter(|id| valid_uuid(id))?.to_ascii_lowercase();
    let mut first = None;
    let messages: Vec<Value> = c["chat_messages"].as_array()?.iter().filter_map(|m| {
        let kind = if m["sender"] == "assistant" { "assistant" } else { "user" };
        let mut blocks: Vec<Value> = m["content"].as_array().into_iter().flatten().filter_map(block).filter(|b| b["type"] != "tool_result").collect();
        if !blocks.iter().any(|b| b["type"] == "text") {
            if let Some(text) = m["text"].as_str().filter(|t| !t.trim().is_empty()) {
                blocks.push(json!({ "type": "text", "text": cut(text, MAX_BLOCK) }));
            }
        }
        for list in ["attachments", "files"] {
            for name in m[list].as_array().into_iter().flatten().filter_map(|f| f["file_name"].as_str()) {
                blocks.push(json!({ "type": "file", "name": name }));
            }
        }
        if first.is_none() && kind == "user" {
            first = blocks.iter().find_map(|b| b["text"].as_str()).and_then(headline);
        }
        (!blocks.is_empty()).then(|| json!({ "type": kind, "content": blocks, "at": m["created_at"] }))
    }).collect();
    if messages.is_empty() {
        return None;
    }
    let title = c["name"].as_str().filter(|n| !n.trim().is_empty()).map(String::from).or(first).unwrap_or_else(|| "Untitled chat".into());
    let at = ["updated_at", "created_at"].iter().find_map(|k| c[*k].as_str().and_then(parse_time)).unwrap_or(0);
    Some((Chat { id, title, folder: String::new(), at }, messages))
}

/// Reads "2026-01-15T09:30:00.123456+00:00". Exports are always in UTC.
fn parse_time(text: &str) -> Option<u64> {
    let mut n = text.split(|c: char| !c.is_ascii_digit()).map(|p| p.parse::<i64>().ok());
    let mut next = || n.next().flatten();
    let (y, m, d) = (next()?, next()?, next()?);
    let (h, min, s) = (next().unwrap_or(0), next().unwrap_or(0), next().unwrap_or(0));
    if !(1970..=9999).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    // Days since 1970 in the Gregorian calendar, counting years from March.
    let (y, m) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + d - 1 - 719_468;
    u64::try_from((days * 86_400 + h * 3600 + min * 60 + s) * 1000).ok()
}

/// The list of chats that were brought in, newest first.
pub fn imported(dir: &Path) -> Vec<Chat> {
    fs::read(dir.join("index.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn imported_chat(dir: &Path, id: &str) -> Option<Vec<Value>> {
    if !valid_uuid(id) {
        return None;
    }
    serde_json::from_slice(&fs::read(dir.join(format!("{id}.json"))).ok()?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    const A: &str = "11111111-1111-4111-8111-111111111111";
    const B: &str = "22222222-2222-4222-8222-222222222222";

    fn dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("claudesync-chats-{}", rand::random::<u64>()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn lists_and_reads_stored_chats() {
        let config = dir();
        let project = config.join("projects").join("C--work");
        fs::create_dir_all(&project).unwrap();
        let lines = [
            json!({ "type": "queue-operation", "content": "hello" }),
            json!({ "type": "user", "isMeta": true, "cwd": "C:\\work", "message": { "role": "user", "content": "<caveat>" } }),
            json!({ "type": "user", "cwd": "C:\\work", "message": { "role": "user", "content": "<earlier_chat title=\"x\">\nold\n</earlier_chat>\n\nFix the title\nplease" } }),
            json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "thinking", "thinking": "hm" }] } }),
            json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "t1", "name": "Write", "input": { "content": "x".repeat(MAX_OUTPUT * 2) } }] } }),
            json!({ "type": "user", "toolUseResult": "big", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t1", "is_error": true, "content": [{ "type": "text", "text": "no" }, { "type": "image" }] }] } }),
            json!({ "type": "assistant", "isSidechain": true, "message": { "content": [{ "type": "text", "text": "helper" }] } }),
        ];
        let mut f = fs::File::create(project.join(format!("{A}.jsonl"))).unwrap();
        for l in &lines { writeln!(f, "{l}").unwrap(); }
        writeln!(f, "{{broken").unwrap();
        // Windows may write down the time of the last change only later, while the file is still open.
        f.set_modified(SystemTime::now()).unwrap();
        fs::write(project.join(format!("{B}.jsonl")), "{\"type\":\"last-prompt\"}\n").unwrap();
        fs::write(project.join("notes.jsonl"), "{}").unwrap();

        let mut index = Index::default();
        let list = index.sessions(&config);
        assert_eq!(list.len(), 1, "empty chats and other files are not listed");
        assert_eq!((list[0].id.as_str(), list[0].title.as_str(), list[0].folder.as_str()), (A, "Fix the title", "C:\\work"));
        assert_eq!(index.sessions(&config), list, "the remembered list is the same");
        let messages = session(&config, A).unwrap();
        let kinds: Vec<_> = messages.iter().map(|m| m["content"][0]["type"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["text", "tool_use", "tool_result"]);
        assert!(messages[1]["content"][0]["input"]["content"].as_str().unwrap().len() < MAX_OUTPUT + 40);
        assert_eq!(messages[2]["content"][0]["text"], "no\n(picture)");
        assert!(session(&config, B).unwrap().is_empty() && find(&config, "../x").is_none());

        writeln!(f, "{}", json!({ "type": "ai-title", "aiTitle": "A better name" })).unwrap();
        f.set_modified(SystemTime::now() + std::time::Duration::from_secs(5)).unwrap();
        assert_eq!(index.sessions(&config)[0].title, "A better name", "a changed file is read again");
        fs::remove_dir_all(config).unwrap();
    }

    #[test]
    fn a_team_reads_like_a_chat() {
        let config = dir();
        let project = config.join("projects").join("C--work");
        fs::create_dir_all(&project).unwrap();
        let letter = |text: &str| format!("{NOT_TYPED}<team_message from=\"Work\">\n{text}\n</team_message>");
        let mid = |mode: &str, meta: bool, text: &str| json!({ "type": "attachment", "attachment": { "type": "queued_command", "commandMode": mode, "isMeta": meta, "prompt": text } });
        let lines = [
            json!({ "type": "user", "cwd": "C:\\work", "message": { "role": "user", "content": "<team_start goal=\"Build it\" as=\"lead\">\nx\n</team_start>" } }),
            json!({ "type": "attachment", "attachment": { "type": "date", "date": "2026-01-01" } }),
            json!({ "type": "user", "isMeta": true, "message": { "role": "user", "content": letter("one") } }),
            mid("prompt", true, "<team_message from=\"Work\">\ntwo\n</team_message>"),
            mid("prompt", false, "And make it blue"),
            mid("prompt", true, "something else that nobody typed"),
            mid("task-notification", false, "<task-notification>x</task-notification>"),
            json!({ "type": "user", "isMeta": true, "message": { "role": "user", "content": format!("{NOT_TYPED}a program") } }),
        ];
        let mut f = fs::File::create(project.join(format!("{A}.jsonl"))).unwrap();
        for l in &lines { writeln!(f, "{l}").unwrap(); }
        let messages = session(&config, A).unwrap();
        let texts: Vec<_> = messages.iter().map(|m| m["content"][0]["text"].as_str().unwrap()).collect();
        assert_eq!(texts.len(), 4, "{texts:?}");
        assert!(texts[1].starts_with("<team_message") && texts[1].contains("one") && texts[2].contains("two") && texts[3] == "And make it blue");
        assert_eq!(Index::default().sessions(&config)[0].title, "Team: Build it");
        fs::remove_dir_all(config).unwrap();
    }

    #[test]
    fn imports_an_export() {
        let into = dir();
        let export = json!([
            { "uuid": A, "name": "Trip", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-15T09:30:00.123456+00:00", "chat_messages": [
                { "sender": "human", "text": "", "content": [{ "type": "text", "text": "Where to?" }], "attachments": [{ "file_name": "map.txt" }], "files": [], "created_at": "2026-01-15T09:29:00Z" },
                { "sender": "assistant", "text": "Lisbon", "content": [{ "type": "thinking", "thinking": "…" }, { "type": "text", "text": "Lisbon" }] },
                { "sender": "human", "text": "", "content": [] }] },
            { "uuid": B, "name": "", "created_at": "2026-02-01T00:00:00Z", "chat_messages": [{ "sender": "human", "text": "Only the old field\nmore" }] },
            { "uuid": "33333333-3333-4333-8333-333333333333", "name": "Empty", "chat_messages": [] },
            { "uuid": "../../evil", "name": "Bad", "chat_messages": [{ "sender": "human", "text": "x" }] },
        ]);
        let zip = into.join("data.zip");
        let mut w = zip::ZipWriter::new(fs::File::create(&zip).unwrap());
        for (name, body) in [("users.json", "[{}]".to_string()), ("conversations.json", export.to_string())] {
            w.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(body.as_bytes()).unwrap();
        }
        w.finish().unwrap();

        assert_eq!(import(&zip, &into).unwrap(), 2);
        assert_eq!(import(&zip, &into).unwrap(), 2, "bringing it in twice changes nothing");
        let list = imported(&into);
        assert_eq!(list.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(), ["Only the old field", "Trip"]);
        assert_eq!(list[1].at, 1_768_469_400_000);
        let chat = imported_chat(&into, A).unwrap();
        assert_eq!(chat.len(), 2);
        assert_eq!(chat[0]["content"], json!([{ "type": "text", "text": "Where to?" }, { "type": "file", "name": "map.txt" }]));
        assert_eq!(chat[1]["content"].as_array().unwrap().len(), 1);
        assert!(imported_chat(&into, "index").is_none());

        let json = into.join("conversations.json");
        fs::write(&json, export[1].to_string()).unwrap();
        assert_eq!(import(&json, &into).unwrap(), 1, "a single chat works too");
        fs::write(&json, "[]").unwrap();
        assert!(import(&json, &into).is_err());
        fs::write(&json, "hello").unwrap();
        assert!(import(&json, &into).is_err());
        assert_eq!(imported(&into).len(), 2, "a bad file never loses what is there");
        fs::remove_dir_all(into).unwrap();
    }

    #[test]
    fn live_lines_are_trimmed() {
        let start = slim(json!({ "type": "system", "subtype": "init", "tools": ["a"], "session_id": A })).unwrap();
        assert!(start.get("tools").is_none() && start["session_id"] == A);
        assert!(slim(json!({ "type": "stream_event", "parent_tool_use_id": "t", "event": { "type": "content_block_delta" } })).is_none());
        assert!(slim(json!({ "type": "something-new" })).is_none());
        let user = slim(json!({ "type": "user", "tool_use_result": { "stdout": "big" }, "message": { "content": "hi" } })).unwrap();
        assert!(user.get("tool_use_result").is_none());
        assert_eq!(headline("<team_start goal=\"Build it\" as=\"lead\">\nx").as_deref(), Some("Team: Build it"));
        assert_eq!(headline("<team_word to=\"everyone\">\nUse blue\n</team_word>").as_deref(), Some("Use blue"));
        assert_eq!(headline("<team_turn round=\"1\" rounds=\"2\" from=\"\" goal=\"Build it\">\nx").as_deref(), Some("Team: Build it"));
        assert_eq!(user["content"][0]["text"], "hi");
        // Pictures come along if they are pictures, and not too large.
        let picture = |kind: &str, data: String| json!({ "type": "image", "source": { "type": "base64", "media_type": kind, "data": data } });
        let shown = slim(json!({ "type": "user", "message": { "content": [picture("image/png", "AAAA".into()), picture("text/html", "AAAA".into()), picture("image/png", "A".repeat(MAX_PICTURE + 1)),
            { "type": "tool_result", "tool_use_id": "t", "content": [picture("image/jpeg", "BBBB".into()), { "type": "text", "text": "ok" }] }] } })).unwrap();
        assert_eq!(shown["content"][0]["src"], "data:image/png;base64,AAAA");
        assert!(shown["content"][1].get("src").is_none() && shown["content"][2].get("src").is_none());
        assert_eq!((&shown["content"][3]["pictures"], &shown["content"][3]["text"]), (&json!(["data:image/jpeg;base64,BBBB"]), &json!("(picture)\nok")));
    }

    #[test]
    fn helpers_have_chats_of_their_own() {
        let config = std::env::temp_dir().join(format!("claudesync-helpers-{}", std::process::id()));
        let project = config.join("projects").join("C--work");
        let dir = project.join(A).join("subagents");
        fs::create_dir_all(&dir).unwrap();
        fs::write(project.join(format!("{A}.jsonl")), "{\"type\":\"user\",\"message\":{\"content\":\"hi\"}}\n").unwrap();
        let line = |second: u32, who: &str, text: &str| json!({ "type": who, "isSidechain": true, "timestamp": format!("2026-12-31T00:22:{second}.000Z"), "message": { "content": [{ "type": "text", "text": text }] } }).to_string();
        for (id, title, second) in [("b2", "Second", 40), ("a9", "Third", 41), ("c1", "First", 39)] {
            fs::write(dir.join(format!("agent-{id}.jsonl")), format!("{}\n{}\n", line(second, "user", "Do it"), line(59, "assistant", title))).unwrap();
            fs::write(dir.join(format!("agent-{id}.meta.json")), json!({ "agentType": "Explore", "description": title, "toolUseId": format!("toolu_{id}"), "finished": id != "a9" }).to_string()).unwrap();
        }
        let list = helpers(&config, A);
        assert_eq!(list.iter().map(|h| h.title.as_str()).collect::<Vec<_>>(), ["First", "Second", "Third"]);
        assert!(list[0].done && !list[2].done && list[1].tool == "toolu_b2" && list[1].kind == "Explore");
        let messages = helper(&config, A, "c1").unwrap();
        assert_eq!((messages.len(), messages[1]["content"][0]["text"].as_str()), (2, Some("First")));
        assert!(helper(&config, A, "../c1").is_none() && helper(&config, B, "c1").is_none());
        // The main chat stays free of them.
        assert_eq!(session(&config, A).unwrap().len(), 1);
        fs::remove_dir_all(config).unwrap();
    }

    #[test]
    fn finds_exports_among_the_downloads() {
        let dir = std::env::temp_dir().join(format!("claudesync-downloads-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let pack = |name: &str, files: &[(&str, &str)]| {
            let mut zip = zip::ZipWriter::new(fs::File::create(dir.join(name)).unwrap());
            for (file, text) in files {
                zip.start_file(*file, zip::write::SimpleFileOptions::default()).unwrap();
                zip.write_all(text.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        };
        pack("data-1.zip", &[("conversations.json", "[]"), ("users.json", "[{\"email_address\":\"sam@example.com\"}]")]);
        pack("photos.zip", &[("a.txt", "x"), ("conversations.json", "[]")]);
        fs::write(dir.join("broken.zip"), "no zip").unwrap();
        fs::write(dir.join("notes.txt"), "x").unwrap();
        let mut finder = Finder::default();
        let found = finder.exports(&dir);
        assert_eq!(found.len(), 1);
        assert!(found[0].path.ends_with("data-1.zip") && found[0].email == "sam@example.com");
        assert_eq!(finder.exports(&dir), found);
        fs::remove_dir_all(dir).unwrap();
    }
}
