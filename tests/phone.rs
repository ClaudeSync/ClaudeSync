use claudesync::{phone::*, room::{Net, new_code}};
use iroh::SecretKey;
use serde_json::{Value, json};
use std::time::Duration;
use tokio::{sync::mpsc, time::timeout};

async fn relay() -> (iroh_relay::server::Server, Net) {
    use iroh_relay::server::{RelayConfig, Server, ServerConfig};
    let mut config: ServerConfig = ServerConfig::default();
    config.relay = Some(RelayConfig::new((std::net::Ipv4Addr::LOCALHOST, 0)));
    let server = Server::spawn(config).await.unwrap();
    let url = format!("http://{}", server.http_addr().unwrap()).parse().unwrap();
    (server, Net { relay: Some(url) })
}

async fn until<T: std::fmt::Debug>(rx: &mut mpsc::UnboundedReceiver<T>, what: &str, f: impl Fn(&T) -> bool) -> T {
    timeout(Duration::from_secs(25), async {
        loop {
            let e = rx.recv().await.expect("ended");
            if f(&e) { return e; }
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out: {what}"))
}

fn door(key: &SecretKey, phones: Vec<String>, net: &Net) -> (Door, mpsc::UnboundedReceiver<DoorEvent>) {
    let (tx, rx) = mpsc::unbounded_channel();
    (Door::open(key.clone(), phones, net.clone(), move |e| { let _ = tx.send(e); }), rx)
}
fn link(key: &SecretKey, pc: &SecretKey, net: &Net) -> (Link, mpsc::UnboundedReceiver<LinkEvent>) {
    let (tx, rx) = mpsc::unbounded_channel();
    (Link::start(key.clone(), pc.public(), "My phone", net.clone(), move |e| { let _ = tx.send(e); }), rx)
}
fn online(e: &LinkEvent) -> bool { matches!(e, LinkEvent::State(State::Online { .. })) }
fn refused(e: &LinkEvent) -> bool { *e == LinkEvent::State(State::Refused) }

#[tokio::test(flavor = "multi_thread")]
async fn pair_once_with_the_code() {
    let (_server, net) = relay().await;
    let (pc, phone, code) = (SecretKey::generate(), SecretKey::generate(), new_code());
    let (tx, mut rx) = mpsc::unbounded_channel();
    let me = Computer { id: pc.public().to_string(), name: "Desk".into() };
    let pairing = Pairing::start(&code, me.clone(), net.clone(), move |p| { let _ = tx.send(p); });
    // Typed by hand, with small letters and without dashes.
    let typed = code.to_lowercase().replace('-', "");
    assert_eq!(pair(&typed, &phone, "My phone", &net).await.unwrap(), me);
    let known = rx.recv().await.unwrap();
    assert_eq!((known.id, known.name.as_str()), (phone.public().to_string(), "My phone"));
    assert!(known.since > 1_600_000_000_000);
    // Used up: nobody else can use the code again.
    let other = SecretKey::generate();
    assert!(timeout(Duration::from_secs(6), pair(&code, &other, "Other", &net)).await.is_err());
    assert!(timeout(Duration::from_millis(100), rx.recv()).await.ok().flatten().is_none());
    drop(pairing);
    assert!(pair("nonsense", &phone, "", &net).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn known_phones_talk_and_others_stay_out() {
    let (_server, net) = relay().await;
    let (pc, mine, stranger) = (SecretKey::generate(), SecretKey::generate(), SecretKey::generate());
    let id = mine.public().to_string();
    let (door, mut at_pc) = door(&pc, vec![id.clone()], &net);
    let (_no, mut at_stranger) = link(&stranger, &pc, &net);
    until(&mut at_stranger, "refused", refused).await;

    let (phone, mut at_phone) = link(&mine, &pc, &net);
    until(&mut at_phone, "online", online).await;
    assert_eq!(until(&mut at_pc, "phone is there", |_| true).await, DoorEvent::Online { id: id.clone(), name: "My phone".into() });
    phone.send(json!({ "t": "hi", "text": "Grüße 👋" }));
    assert_eq!(until(&mut at_pc, "message", |e| matches!(e, DoorEvent::Msg { .. })).await, DoorEvent::Msg { id: id.clone(), msg: json!({ "t": "hi", "text": "Grüße 👋" }) });
    // Many in a row arrive complete and in order, large ones too; one that is far too large is left out.
    let big = "x".repeat(3 << 20);
    door.send(None, json!("y".repeat(9 << 20)));
    door.send(Some(&id), json!(big));
    for i in 0..500 { door.send(None, json!(i)); }
    door.send(Some("nobody"), json!("not for this phone"));
    let mut got = vec![];
    while got.len() < 501 {
        if let LinkEvent::Msg(m) = until(&mut at_phone, "messages", |e| matches!(e, LinkEvent::Msg(_))).await { got.push(m); }
    }
    assert_eq!(got[0], json!(big));
    assert_eq!(got[1..], (0..500).map(|i| json!(i)).collect::<Vec<Value>>()[..]);

    // Taken off the list: out at once, and it knows why.
    door.forget(&id);
    until(&mut at_phone, "forgotten", refused).await;
    until(&mut at_pc, "gone", |e| matches!(e, DoorEvent::Offline { .. })).await;
    drop(phone);
    // Paired again: welcome again.
    door.allow(&id);
    let (_phone, mut at_phone) = link(&mine, &pc, &net);
    until(&mut at_phone, "back", online).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn come_back_after_sleep_and_restart() {
    let (_server, net) = relay().await;
    let (pc, mine) = (SecretKey::generate(), SecretKey::generate());
    let id = mine.public().to_string();
    let (first, mut at_pc) = door(&pc, vec![id.clone()], &net);
    let (phone, mut at_phone) = link(&mine, &pc, &net);
    until(&mut at_phone, "online", online).await;
    until(&mut at_pc, "there", |e| matches!(e, DoorEvent::Online { .. })).await;
    // The phone is put away: the computer hears it at once.
    drop(phone);
    timeout(Duration::from_secs(4), until(&mut at_pc, "away", |e| matches!(e, DoorEvent::Offline { .. }))).await.unwrap();
    let (phone, mut at_phone) = link(&mine, &pc, &net);
    until(&mut at_phone, "online again", online).await;
    // The computer restarts: the phone finds it again by itself.
    drop(first);
    until(&mut at_phone, "lost", |e| matches!(e, LinkEvent::State(State::Connecting { .. }))).await;
    let (second, mut at_pc) = door(&pc, vec![id.clone()], &net);
    until(&mut at_phone, "found again", online).await;
    until(&mut at_pc, "there again", |e| matches!(e, DoorEvent::Online { .. })).await;
    second.send(None, json!("welcome back"));
    until(&mut at_phone, "message", |e| *e == LinkEvent::Msg(json!("welcome back"))).await;
    phone.send(json!("hello"));
    until(&mut at_pc, "answer", |e| matches!(e, DoorEvent::Msg { msg, .. } if *msg == json!("hello"))).await;
    // Two at a time with the same key: the newer one stays.
    let (_newer, mut at_newer) = link(&mine, &pc, &net);
    until(&mut at_newer, "newer online", online).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn both_send_a_lot_at_once() {
    let (_server, net) = relay().await;
    let (pc, mine) = (SecretKey::generate(), SecretKey::generate());
    let (door, mut at_pc) = door(&pc, vec![mine.public().to_string()], &net);
    let (phone, mut at_phone) = link(&mine, &pc, &net);
    until(&mut at_phone, "online", online).await;
    until(&mut at_pc, "there", |e| matches!(e, DoorEvent::Online { .. })).await;
    const COUNT: usize = 6;
    for _ in 0..COUNT {
        phone.send(json!("p".repeat(2 << 20)));
        door.send(None, json!("c".repeat(2 << 20)));
    }
    tokio::join!(
        async { for _ in 0..COUNT { until(&mut at_pc, "a picture while sending", |e| matches!(e, DoorEvent::Msg { .. })).await; } },
        async { for _ in 0..COUNT { until(&mut at_phone, "a page while sending", |e| matches!(e, LinkEvent::Msg(_))).await; } },
    );
}

/// A phone that knows the code but never says goodbye.
#[tokio::test(flavor = "multi_thread")]
async fn a_code_belongs_to_the_first_phone() {
    let (_server, net) = relay().await;
    let (pc, first, code) = (SecretKey::generate(), SecretKey::generate(), new_code());
    let (tx, mut rx) = mpsc::unbounded_channel();
    let me = Computer { id: pc.public().to_string(), name: "Desk".into() };
    let _pairing = Pairing::start(&code, me.clone(), net.clone(), move |p| { let _ = tx.send(p); });
    // Cut off as soon as the computer knows it, before the answer is confirmed.
    tokio::select! {
        _ = pair(&code, &first, "First", &net) => {}
        p = rx.recv() => assert_eq!(p.unwrap().id, first.public().to_string()),
    }
    while rx.try_recv().is_ok() {}
    let other = SecretKey::generate();
    assert!(timeout(Duration::from_secs(20), pair(&code, &other, "Other", &net)).await.map_or(true, |r| r.is_err()));
    assert!(rx.try_recv().is_err(), "nobody else gets in with it");
}
