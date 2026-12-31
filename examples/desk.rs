//! A computer for tests of the phone app: lets one phone in with the given code, shows it recorded chats, and answers
//! every message itself. `desk <relay> <code> <file with recorded messages>`; prints what the phone sends.
use claudesync::{phone::{Computer, Door, DoorEvent, Pairing}, room::Net};
use iroh::SecretKey;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::{Arc, Mutex}, time::{SystemTime, UNIX_EPOCH}};
use tokio::sync::mpsc;

/// Moves all times in the recording, as if it had just been made.
fn shift(x: &mut Value, by: i64) {
    match x {
        Value::Array(list) => list.iter_mut().for_each(|x| shift(x, by)),
        Value::Object(map) => map.values_mut().for_each(|x| shift(x, by)),
        Value::Number(n) => if let Some(t) = n.as_i64().filter(|t| *t > 1_700_000_000_000) { *x = json!(t + by) },
        _ => {}
    }
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let net = Net { relay: Some(args[0].parse().unwrap()) };
    let mut recorded: Value = serde_json::from_slice(&std::fs::read(&args[2]).unwrap()).unwrap();
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64;
    let later = now - recorded["now"].as_i64().unwrap();
    shift(&mut recorded, later);
    let key = SecretKey::generate();
    let (tx, mut rx) = mpsc::unbounded_channel();
    let door = Arc::new(Door::open(key.clone(), [], net.clone(), move |e| { let _ = tx.send(e); }));
    let known = door.clone();
    let me = Computer { id: key.public().to_string(), name: "SAMS-PC".into() };
    let _pairing = Pairing::start(&args[1], me, net, move |phone| { println!("paired {}", phone.name); known.allow(&phone.id); });
    println!("ready");
    // What the phone looks at, and how often a page was sent.
    let open: Mutex<HashMap<String, (Value, u64)>> = Mutex::default();
    while let Some(event) = rx.recv().await {
        let (id, msg) = match event {
            DoorEvent::Online { id, name } => {
                println!("online {name}");
                door.send(Some(&id), json!({ "t": "state", "now": now, "s": recorded["s"] }));
                door.send(Some(&id), json!({ "t": "board", "b": recorded["b"] }));
                continue;
            }
            DoorEvent::Offline { .. } => { println!("offline"); continue }
            DoorEvent::Msg { id, msg } => (id, msg),
        };
        println!("{msg}");
        let send = |x: Value| door.send(Some(&id), x);
        let mut open = open.lock().unwrap();
        match msg["t"].as_str().unwrap_or_default() {
            "look" if msg["chat"].is_string() => {
                let mut page = recorded["page"].clone();
                page["chat"] = msg["chat"].clone();
                open.insert(id.clone(), (page["order"].clone(), 1));
                send(page);
            }
            "say" => if let Some((order, n)) = open.get_mut(&id) {
                *n += 1;
                let (q, a) = (format!("q{n}"), format!("a{n}"));
                order.as_array_mut().unwrap().extend([json!(q), json!(a)]);
                let text = msg["text"].as_str().unwrap_or_default();
                send(json!({ "t": "page", "chat": msg["chat"], "sub": "", "order": order, "n": n, "add": {}, "older": false, "first": false,
                    "set": { q: { "k": "u", "text": text }, a: { "k": "a", "text": format!("You said: **{text}**") } } }));
            },
            _ => {}
        }
        if msg["re"].is_number() {
            send(json!({ "t": "re", "re": msg["re"], "ok": true, "list": recorded["past"] }));
        }
    }
}
