//! The private room: an encrypted QUIC connection between exactly two computers.
//!
//! The invite code is the only secret. The host's network identity (a key pair) is derived from it,
//! so the guest can find the host and TLS proves it is the right one. The guest then proves that it
//! knows the code too, bound to this very connection. Nobody without the code can connect, read or
//! impersonate. Public relays help the two computers find each other and forward the
//! encrypted packets when a direct connection is impossible.
use crate::notes::{MAX_TEXT, Note, clamp};
use anyhow::{Context, Result, bail};
use iroh::{
    Endpoint, EndpointAddr, RelayMode, RelayUrl, SecretKey, Watcher,
    endpoint::{Connection, PortmapperConfig, QuicTransportConfig, RecvStream, SendStream, presets},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio::{sync::mpsc, time::{sleep, timeout}};

const ALPN: &[u8] = b"claudesync/1";
const MAX_FRAME: usize = 2 << 20;
/// The interface sends at most 300 kB at once for a shared team.
const MAX_TEAM: usize = 512 << 10;
const CLOSE_LEFT: u32 = 1;
const CLOSE_REPLACED: u32 = 2;
const CLOSE_REFUSED: u32 = 3;
/// Crockford base32: no I, L, O or U, so codes survive being read out loud.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LEN: usize = 20;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Host,
    Guest,
}

/// 100 random bits, shown as XXXXX-XXXXX-XXXXX-XXXXX.
pub fn new_code() -> String {
    let raw: String = (0..CODE_LEN).map(|_| ALPHABET[(rand::random::<u8>() & 31) as usize] as char).collect();
    format_code(&raw)
}

fn format_code(raw: &str) -> String {
    raw.as_bytes().chunks(5).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join("-")
}

/// Accepts sloppy input (spaces, lower case, look-alike letters) and returns the canonical form.
pub fn parse_code(input: &str) -> Option<String> {
    let mut raw = String::new();
    for c in input.chars().filter(|c| !c.is_whitespace() && *c != '-') {
        let c = match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        };
        if !c.is_ascii() || !ALPHABET.contains(&(c as u8)) {
            return None;
        }
        raw.push(c);
    }
    (raw.len() == CODE_LEN).then(|| format_code(&raw))
}

pub(crate) fn derive(label: &str, code: &str) -> [u8; 32] {
    Sha256::digest(format!("claudesync/1/{label}/{code}")).into()
}

fn host_key(code: &str) -> SecretKey {
    SecretKey::from_bytes(&derive("host", code))
}

/// Shows knowledge of the code without sending it. The exported keying material is unique to one
/// TLS session, so a proof is worthless anywhere else.
pub(crate) fn proof(conn: &Connection, secret: [u8; 32]) -> Result<[u8; 32]> {
    let mut session = [0u8; 32];
    conn.export_keying_material(&mut session, b"claudesync guest proof", b"")
        .map_err(|_| anyhow::anyhow!("no keying material"))?;
    let inner = Sha256::new().chain_update(secret).chain_update(session).finalize();
    Ok(Sha256::new().chain_update(secret).chain_update(inner).finalize().into())
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub color: String,
    /// ready, generating, limited, signedout, closed, ...
    pub status: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Presence {
    pub name: String,
    pub color: String,
    pub away: bool,
    /// Shared prompt this person is typing in right now.
    pub editing: Option<String>,
    /// What the person is looking at, e.g. the label of the focused account.
    pub focus: Option<String>,
    pub accounts: Vec<Account>,
    /// This version can bring its Claudes into a team with the friend's. Older ones say nothing about it.
    #[serde(default)]
    pub teams: bool,
}

/// Everything that ever travels between the two computers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Msg {
    Presence(Presence),
    Note(Note),
    /// A suggested prompt. It lands in the owner's inbox; the owner decides what happens with it.
    Draft { id: String, account: String, text: String },
    /// The draft was stored on the other side.
    Got { id: String },
    /// Part of a team over two computers. The interface checks every part of it (ui/pair.js), and does nothing with it
    /// before the person has said yes to that team.
    Team { id: String, body: Value },
}

impl Msg {
    /// The friend is trusted, but a bug or an old version must not be able to break this side.
    fn clean(mut self) -> Self {
        fn color(c: &mut String) {
            let ok = c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit());
            if !ok {
                *c = "#8b8d98".into();
            }
        }
        match &mut self {
            Msg::Presence(p) => {
                clamp(&mut p.name, 60);
                color(&mut p.color);
                p.focus.iter_mut().chain(p.editing.iter_mut()).for_each(|s| clamp(s, 64));
                p.accounts.truncate(50);
                for a in &mut p.accounts {
                    clamp(&mut a.id, 64);
                    clamp(&mut a.label, 60);
                    clamp(&mut a.status, 20);
                    color(&mut a.color);
                }
            }
            Msg::Note(_) => {} // Notes::merge checks these.
            Msg::Draft { id, account, text } => {
                clamp(id, 64);
                clamp(account, 64);
                clamp(text, MAX_TEXT);
            }
            Msg::Got { id } => clamp(id, 64),
            Msg::Team { id, body } => {
                clamp(id, 64);
                if body.to_string().len() > MAX_TEAM {
                    *body = Value::Null;
                }
            }
        }
        self
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Status {
    Starting,
    /// Looking for the friend. `online` is false while no relay can be reached at all.
    Waiting { online: bool },
    Connected { direct: bool },
    /// Someone else uses the same side of the same code; this copy stepped back.
    Replaced,
    Error { message: String },
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    Status(Status),
    Msg(Msg),
}

#[derive(Clone, Default)]
pub struct Net {
    /// Use this relay instead of the public ones.
    pub relay: Option<RelayUrl>,
}

impl Net {
    pub(crate) fn find(&self, id: iroh::EndpointId) -> EndpointAddr {
        match &self.relay {
            Some(relay) => EndpointAddr::new(id).with_relay_url(relay.clone()),
            None => EndpointAddr::new(id),
        }
    }
}

pub struct Room {
    tx: mpsc::UnboundedSender<Msg>,
    stop: mpsc::Sender<()>,
}

impl Room {
    /// Joins in the background and keeps reconnecting until stopped. Must run inside a tokio runtime.
    pub fn join(code: &str, role: Role, net: Net, on: impl Fn(Event) + Send + Sync + 'static) -> Room {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let (stop, mut stopped) = mpsc::channel(1);
        let code = code.to_string();
        tokio::spawn(async move {
            on(Event::Status(Status::Starting));
            let endpoint = loop {
                match bind(&code, role, &net).await {
                    Ok(ep) => break ep,
                    Err(e) => on(Event::Status(Status::Error { message: format!("{e:#}") })),
                }
                tokio::select! {
                    _ = sleep(Duration::from_secs(5)) => {}
                    _ = stopped.recv() => return,
                }
            };
            tokio::select! {
                _ = run(&endpoint, &code, role, &net, &mut rx, &on) => {
                    stopped.recv().await;
                }
                _ = stopped.recv() => {}
            }
            // Tells the friend right away instead of letting them wait for a timeout.
            let _ = timeout(Duration::from_secs(2), endpoint.close()).await;
        });
        Room { tx, stop }
    }

    pub fn send(&self, msg: Msg) {
        let _ = self.tx.send(msg);
    }

    pub fn leave(&self) {
        let _ = self.stop.try_send(());
    }
}

async fn bind(code: &str, role: Role, net: &Net) -> Result<Endpoint> {
    let key = match role {
        Role::Host => host_key(code),
        Role::Guest => SecretKey::generate(),
    };
    open(key, ALPN, net).await
}

/// Opens a place in the network with this identity.
pub(crate) async fn open(key: SecretKey, alpn: &[u8], net: &Net) -> Result<Endpoint> {
    let transport = QuicTransportConfig::builder()
        .keep_alive_interval(Duration::from_secs(4))
        .max_idle_timeout(Some(Duration::from_secs(15).try_into()?))
        .build();
    let builder = if let Some(relay) = &net.relay {
        Endpoint::builder(presets::Minimal).relay_mode(RelayMode::custom([relay.clone()]))
    } else {
        // School and office networks sometimes only let traffic out through a proxy.
        Endpoint::builder(presets::N0).proxy_from_env()
    };
    // Asking the router for an open port needs a special permission from Apple. The computer does it on its side.
    let builder = if cfg!(target_os = "ios") { builder.portmapper_config(PortmapperConfig::Disabled) } else { builder };
    builder
        .secret_key(key)
        .alpns(vec![alpn.to_vec()])
        .transport_config(transport)
        .bind()
        .await
        .context("could not open the network connection")
}

pub(crate) fn relay_online(ep: &Endpoint) -> bool {
    ep.home_relay_status().get().iter().any(|s| s.is_connected())
}

async fn run(
    ep: &Endpoint,
    code: &str,
    role: Role,
    net: &Net,
    rx: &mut mpsc::UnboundedReceiver<Msg>,
    on: &(impl Fn(Event) + Send + Sync),
) {
    let mut next: Option<Link> = None;
    loop {
        let (conn, send, recv) = match next.take() {
            Some(c) => c,
            None => {
                let find = find(ep, code, role, net);
                tokio::pin!(find);
                let mut shown = None;
                loop {
                    let online = relay_online(ep);
                    if shown != Some(online) {
                        shown = Some(online);
                        on(Event::Status(Status::Waiting { online }));
                    }
                    tokio::select! {
                        c = &mut find => break c,
                        _ = sleep(Duration::from_secs(2)) => {}
                    }
                }
            }
        };
        // Whatever was queued for the last connection is stale: a fresh hello follows.
        while rx.try_recv().is_ok() {}
        let ended = tokio::select! {
            r = session(&conn, send, recv, rx, on) => r,
            // The friend restarted and is back before the old connection timed out.
            c = accept(ep, code), if role == Role::Host => {
                conn.close(CLOSE_REPLACED.into(), b"replaced");
                next = Some(c);
                continue;
            }
        };
        let replaced = matches!(conn.close_reason(), Some(iroh::endpoint::ConnectionError::ApplicationClosed(c)) if c.error_code == CLOSE_REPLACED.into());
        if replaced && role == Role::Guest {
            on(Event::Status(Status::Replaced));
            return;
        }
        if ended.is_err() {
            conn.close(CLOSE_LEFT.into(), b"error");
        }
    }
}

/// A connection whose two ends both know the code.
type Link = (Connection, SendStream, RecvStream);

async fn find(ep: &Endpoint, code: &str, role: Role, net: &Net) -> Link {
    if role == Role::Host {
        return accept(ep, code).await;
    }
    let mut wait = 1;
    loop {
        if let Ok(Ok(link)) = timeout(Duration::from_secs(20), dial(ep, code, net)).await {
            return link;
        }
        sleep(Duration::from_secs(wait)).await;
        wait = (wait * 2).min(10);
    }
}

async fn dial(ep: &Endpoint, code: &str, net: &Net) -> Result<Link> {
    let conn = ep.connect(net.find(host_id(code)), ALPN).await?;
    let (mut send, mut recv) = conn.open_bi().await?;
    send.write_all(&proof(&conn, derive("guest", code))?).await?;
    recv.read_exact(&mut [0u8; 1]).await?;
    Ok((conn, send, recv))
}

async fn accept(ep: &Endpoint, code: &str) -> Link {
    loop {
        let Some(incoming) = ep.accept().await else {
            // Endpoint closed: the room is being left.
            return std::future::pending().await;
        };
        let link = timeout(Duration::from_secs(8), async {
            let conn = incoming.await?;
            let (mut send, mut recv) = conn.accept_bi().await?;
            let mut theirs = [0u8; 32];
            recv.read_exact(&mut theirs).await?;
            if theirs != proof(&conn, derive("guest", code))? {
                conn.close(CLOSE_REFUSED.into(), b"unknown");
                bail!("refused");
            }
            send.write_all(&[1]).await?;
            anyhow::Ok((conn, send, recv))
        });
        if let Ok(Ok(link)) = link.await {
            return link;
        }
    }
}

/// Whether the two computers talk to each other without a relay in between.
pub(crate) fn is_direct(conn: &Connection) -> bool {
    conn.paths().iter().any(|p| p.is_selected() && p.is_ip())
}

async fn session(
    conn: &Connection,
    mut send: SendStream,
    recv: RecvStream,
    rx: &mut mpsc::UnboundedReceiver<Msg>,
    on: &(impl Fn(Event) + Send + Sync),
) -> Result<()> {
    let mut direct = is_direct(conn);
    on(Event::Status(Status::Connected { direct }));
    let reader = read_all(recv, on);
    // Reading goes on while something large is written. Two sides that both only write would wait for each other forever.
    let writer = async {
        while let Some(m) = rx.recv().await {
            write(&mut send, &m).await?;
        }
        anyhow::Ok(())
    };
    tokio::pin!(reader, writer);
    loop {
        tokio::select! {
            r = &mut reader => return r,
            r = &mut writer => return r,
            _ = sleep(Duration::from_secs(2)) => {
                if is_direct(conn) != direct {
                    direct = !direct;
                    on(Event::Status(Status::Connected { direct }));
                }
            }
        }
    }
}

async fn write(send: &mut SendStream, msg: &Msg) -> Result<()> {
    let body = serde_json::to_vec(msg)?;
    if body.len() > MAX_FRAME {
        return Ok(()); // Cannot happen with the text limits in place; never kill the room over it.
    }
    send.write_all(&(body.len() as u32).to_be_bytes()).await?;
    send.write_all(&body).await?;
    Ok(())
}

async fn read_all(mut recv: RecvStream, on: &(impl Fn(Event) + Send + Sync)) -> Result<()> {
    loop {
        let mut len = [0u8; 4];
        recv.read_exact(&mut len).await?;
        let len = u32::from_be_bytes(len) as usize;
        if len > MAX_FRAME {
            bail!("message too large");
        }
        let mut body = vec![0; len];
        recv.read_exact(&mut body).await?;
        // Unknown messages from a newer version are skipped.
        if let Ok(msg) = serde_json::from_slice::<Msg>(&body) {
            on(Event::Msg(msg.clean()));
        }
    }
}

/// The host's public network identity. Relays see it; it does not reveal the code.
pub fn host_id(code: &str) -> iroh::EndpointId {
    host_key(code).public()
}
