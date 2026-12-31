use claudesync::{notes::Note, room::*};
use iroh::EndpointAddr;
use std::time::Duration;
use tokio::{sync::mpsc, time::timeout};

type Events = mpsc::UnboundedReceiver<Event>;

fn join(code: &str, role: Role, net: Net) -> (Room, Events) {
    let (tx, rx) = mpsc::unbounded_channel();
    (Room::join(code, role, net, move |e| { let _ = tx.send(e); }), rx)
}

async fn until(rx: &mut Events, what: &str, mut f: impl FnMut(&Event) -> bool) -> Event {
    timeout(Duration::from_secs(25), async {
        loop {
            let e = rx.recv().await.expect("room ended");
            if f(&e) { return e; }
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out: {what}"))
}

async fn connected(rx: &mut Events) {
    until(rx, "connected", |e| matches!(e, Event::Status(Status::Connected { .. }))).await;
}

async fn waiting(rx: &mut Events) {
    until(rx, "waiting", |e| matches!(e, Event::Status(Status::Waiting { .. }))).await;
}

/// The host's port is random, so the guest needs a relay to find it. A tiny local one stands in for the public ones.
async fn relay() -> (iroh_relay::server::Server, Net) {
    use iroh_relay::server::{Server, ServerConfig, RelayConfig};
    let mut config: ServerConfig = ServerConfig::default();
    config.relay = Some(RelayConfig::new((std::net::Ipv4Addr::LOCALHOST, 0)));
    let server = Server::spawn(config).await.unwrap();
    let url = format!("http://{}", server.http_addr().unwrap()).parse().unwrap();
    (server, Net { relay: Some(url), })
}

fn draft(id: &str) -> Msg {
    Msg::Draft { id: id.into(), account: "acc".into(), text: "Grüße 👋\nline two".into() }
}

#[tokio::test(flavor = "multi_thread")]
async fn both_send_a_lot_at_once() {
    let (_server, net) = relay().await;
    let code = new_code();
    let (host, mut h) = join(&code, Role::Host, net.clone());
    let (guest, mut g) = join(&code, Role::Guest, net);
    tokio::join!(connected(&mut h), connected(&mut g));
    // On connecting, both send every shared prompt they have.
    const COUNT: usize = 40;
    for i in 0..COUNT {
        for room in [&host, &guest] {
            room.send(Msg::Note(Note { id: i.to_string(), text: "x".repeat(190_000), ..Default::default() }));
        }
    }
    async fn all(rx: &mut Events) {
        for _ in 0..COUNT {
            until(rx, "a large note while sending", |e| matches!(e, Event::Msg(Msg::Note(_)))).await;
        }
    }
    tokio::join!(all(&mut h), all(&mut g));
}

#[test]
fn codes() {
    let c = new_code();
    assert_eq!(c.len(), 23);
    assert_eq!(parse_code(&c).as_deref(), Some(c.as_str()));
    assert_eq!(parse_code(&format!("  {} ", c.to_lowercase().replace('-', " "))).as_deref(), Some(c.as_str()));
    assert_eq!(parse_code("OIL00-00000-00000-00000").as_deref(), Some("01100-00000-00000-00000"));
    assert!(parse_code("ABC").is_none() && parse_code("UUUUU-UUUUU-UUUUU-UUUUU").is_none());
    assert_ne!(new_code(), new_code());
}

#[tokio::test(flavor = "multi_thread")]
async fn talk_drop_and_come_back() {
    let (_server, net) = relay().await;
    let code = new_code();
    // The guest starts first: order must not matter.
    let (guest, mut g) = join(&code, Role::Guest, net.clone());
    waiting(&mut g).await;
    let (host, mut h) = join(&code, Role::Host, net.clone());
    connected(&mut h).await;
    connected(&mut g).await;

    host.send(draft("1"));
    guest.send(Msg::Note(Note { id: "n".into(), text: "x".repeat(200_000), ..Default::default() }));
    until(&mut g, "draft", |e| *e == Event::Msg(draft("1"))).await;
    until(&mut h, "big note", |e| matches!(e, Event::Msg(Msg::Note(n)) if n.text.len() == 200_000)).await;

    // Leaving is noticed at once, not after the 15 s timeout.
    let left = std::time::Instant::now();
    guest.leave();
    waiting(&mut h).await;
    assert!(left.elapsed() < Duration::from_secs(5), "{:?}", left.elapsed());

    let (guest, mut g) = join(&code, Role::Guest, net.clone());
    connected(&mut h).await;
    connected(&mut g).await;
    guest.send(draft("2"));
    until(&mut h, "draft after reconnect", |e| *e == Event::Msg(draft("2"))).await;

    // And the other way round: the host restarts.
    host.leave();
    waiting(&mut g).await;
    let (_host, mut h) = join(&code, Role::Host, net);
    connected(&mut h).await;
    connected(&mut g).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn second_copy_replaces_the_first() {
    let (_server, net) = relay().await;
    let code = new_code();
    let (_host, mut h) = join(&code, Role::Host, net.clone());
    let (_g1, mut a) = join(&code, Role::Guest, net.clone());
    connected(&mut h).await;
    connected(&mut a).await;
    let (_g2, mut b) = join(&code, Role::Guest, net);
    connected(&mut b).await;
    until(&mut a, "replaced", |e| *e == Event::Status(Status::Replaced)).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn strangers_stay_out() {
    let (_server, net) = relay().await;
    let code = new_code();
    let (_host, mut h) = join(&code, Role::Host, net.clone());
    waiting(&mut h).await;
    tokio::time::sleep(Duration::from_secs(1)).await;

    // Knows the host's public address (visible to a relay) but not the invite code.
    let stranger = iroh::Endpoint::builder(iroh::endpoint::presets::Minimal)
        .relay_mode(iroh::RelayMode::custom([net.relay.clone().unwrap()]))
        .bind().await.unwrap();
    let addr = EndpointAddr::new(host_id(&code)).with_relay_url(net.relay.clone().unwrap());
    if let Ok(Ok(conn)) = timeout(Duration::from_secs(10), stranger.connect(addr, b"claudesync/1")).await {
        // Reaching the host is not enough: a wrong proof is refused.
        let (mut send, _recv) = conn.open_bi().await.unwrap();
        send.write_all(&[7u8; 32]).await.unwrap();
        timeout(Duration::from_secs(5), conn.closed()).await.expect("the host hangs up");
    } else {
        panic!("the stranger should reach the host and be refused there");
    }
    // Another valid code never meets this host.
    let (_other, mut o) = join(&new_code(), Role::Guest, net.clone());
    let met = timeout(Duration::from_secs(4), connected(&mut o)).await;
    assert!(met.is_err());
    // The real friend is still welcome, and the host never reported anyone before.
    let (_friend, mut f) = join(&code, Role::Guest, net);
    connected(&mut f).await;
    let mut seen = 0;
    while let Ok(e) = h.try_recv() { seen += matches!(e, Event::Status(Status::Connected { .. })) as u32; }
    assert!(seen <= 1);
}

/// Needs the internet: cargo test --test room public -- --ignored
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn public_servers_introduce_two_strangers() {
    let code = new_code();
    let start = std::time::Instant::now();
    let (guest, mut g) = join(&code, Role::Guest, Net::default());
    let (host, mut h) = join(&code, Role::Host, Net::default());
    until(&mut h, "relay reachable", |e| *e == Event::Status(Status::Waiting { online: true })).await;
    println!("relay reachable after {:?}", start.elapsed());
    timeout(Duration::from_secs(40), async { connected(&mut h).await; connected(&mut g).await }).await.expect("connected");
    println!("connected after {:?}", start.elapsed());
    host.send(draft("a"));
    guest.send(draft("b"));
    until(&mut g, "to guest", |e| *e == Event::Msg(draft("a"))).await;
    until(&mut h, "to host", |e| *e == Event::Msg(draft("b"))).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_shared_team_crosses_the_room() {
    let (_server, net) = relay().await;
    let code = new_code();
    let (host, mut h) = join(&code, Role::Host, net.clone());
    let (guest, mut g) = join(&code, Role::Guest, net);
    tokio::join!(connected(&mut h), connected(&mut g));
    let team = |text: String| Msg::Team { id: "t".into(), body: serde_json::json!({ "op": "tell", "n": 1, "text": text }) };
    host.send(team("Grüße 👋".into()));
    until(&mut g, "a team message", |e| *e == Event::Msg(team("Grüße 👋".into()))).await;
    // More than the interface ever sends arrives empty, and the room goes on.
    guest.send(team("x".repeat(600_000)));
    until(&mut h, "an emptied message", |e| matches!(e, Event::Msg(Msg::Team { body, .. }) if body.is_null())).await;
    guest.send(draft("after"));
    until(&mut h, "the next message", |e| *e == Event::Msg(draft("after"))).await;
}

#[test]
fn older_versions_understand_each_other() {
    // 2.6 does not say whether it can do teams.
    let old: Msg = serde_json::from_str(r##"{"t":"presence","name":"Sam","color":"#112233","away":false,"editing":null,"focus":null,"accounts":[]}"##).unwrap();
    assert!(matches!(old, Msg::Presence(p) if !p.teams));
}
