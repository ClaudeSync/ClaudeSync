//! The person's own phone, connected to their own computer.
//!
//! Once: the computer shows a code (as a QR code) that works for one phone and for a few minutes. With it the two
//! find each other, prove to each other that they know the code, and remember each other's network identity.
//! After that the computer only lets in the phones it remembers: the encrypted connection itself proves who is there.
//! Nothing about the Claude accounts' sign-ins ever travels. What does is made by the interface (`ui/phone.js`).
use crate::room::{Net, derive, is_direct, open, parse_code, proof, relay_online};
use anyhow::{Context, Result, bail};
use iroh::{
    Endpoint, EndpointId, SecretKey,
    endpoint::{Connection, ConnectionError, RecvStream, SendStream},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{sync::mpsc, time::{sleep, timeout}};

const TALK: &[u8] = b"claudesync-phone/1";
const PAIR: &[u8] = b"claudesync-pair/1";
/// Pictures from the phone are the largest messages.
const MAX_FRAME: usize = 8 << 20;
const CLOSE_LEFT: u32 = 1;
const CLOSE_REPLACED: u32 = 2;
/// The computer does not know this phone (any more), or the code was wrong.
const CLOSE_REFUSED: u32 = 3;
const PATIENCE: Duration = Duration::from_secs(10);
/// A code that was left on the screen stops working.
const CODE_LIFE: Duration = Duration::from_secs(10 * 60);

/// A phone that the computer lets in.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Phone {
    pub id: String,
    pub name: String,
    /// When it was connected for the first time, in milliseconds.
    pub since: u64,
}

/// The computer, as the phone remembers it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Computer {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize)]
struct Hello {
    name: String,
}

fn short(name: &str, otherwise: &str) -> String {
    let name: String = name.chars().filter(|c| !c.is_control()).take(40).collect();
    if name.trim().is_empty() { otherwise.into() } else { name.trim().into() }
}

fn pair_key(code: &str) -> SecretKey {
    SecretKey::from_bytes(&derive("phone/computer", code))
}

async fn write<T: Serialize>(send: &mut SendStream, value: &T) -> Result<()> {
    let body = serde_json::to_vec(value)?;
    if body.len() > MAX_FRAME {
        return Ok(()); // The interface keeps its messages far smaller; never end the connection over one.
    }
    send.write_all(&(body.len() as u32).to_be_bytes()).await?;
    send.write_all(&body).await?;
    Ok(())
}

async fn read<T: DeserializeOwned>(recv: &mut RecvStream) -> Result<T> {
    let mut len = [0u8; 4];
    recv.read_exact(&mut len).await?;
    let len = u32::from_be_bytes(len) as usize;
    if len > MAX_FRAME {
        bail!("message too large");
    }
    let mut body = vec![0; len];
    recv.read_exact(&mut body).await?;
    Ok(serde_json::from_slice(&body)?)
}

/// Passes messages both ways until the connection or `rx` ends.
async fn talk(conn: &Connection, mut send: SendStream, mut recv: RecvStream, rx: &mut mpsc::UnboundedReceiver<Value>, msg: impl Fn(Value), path: impl Fn(bool)) -> Result<()> {
    let reader = async {
        loop {
            msg(read(&mut recv).await?);
        }
        #[allow(unreachable_code)]
        anyhow::Ok(())
    };
    // Reading goes on while something large is written. Two sides that both only write would wait for each other forever.
    let writer = async {
        while let Some(m) = rx.recv().await {
            write(&mut send, &m).await?;
        }
        anyhow::Ok(())
    };
    tokio::pin!(reader, writer);
    let mut direct = is_direct(conn);
    path(direct);
    loop {
        tokio::select! {
            r = &mut reader => return r,
            r = &mut writer => return r,
            _ = sleep(Duration::from_secs(2)) => {
                if is_direct(conn) != direct {
                    direct = !direct;
                    path(direct);
                }
            }
        }
    }
}

// ---------------------------------------------------------------- On the computer

/// Waits for one phone that knows the code.
pub struct Pairing {
    stop: mpsc::Sender<()>,
}

impl Pairing {
    /// `me` is what the phone will remember. Must run inside a tokio runtime.
    pub fn start(code: &str, me: Computer, net: Net, paired: impl Fn(Phone) + Send + Sync + 'static) -> Pairing {
        let (stop, mut stopped) = mpsc::channel(1);
        let code = code.to_string();
        tokio::spawn(async move {
            let work = async {
                let ep = loop {
                    match open(pair_key(&code), PAIR, &net).await {
                        Ok(ep) => break ep,
                        Err(_) => sleep(Duration::from_secs(3)).await,
                    }
                };
                // The code belongs to the first phone that knows it. That one may come again if it did not get the answer.
                let mut first = None;
                while let Some(incoming) = ep.accept().await {
                    let meet = timeout(PATIENCE, async {
                        let conn = incoming.await?;
                        let (mut send, mut recv) = conn.accept_bi().await?;
                        let mut theirs = [0u8; 32];
                        recv.read_exact(&mut theirs).await?;
                        if theirs != proof(&conn, derive("phone/phone", &code))? {
                            conn.close(CLOSE_REFUSED.into(), b"unknown");
                            bail!("refused");
                        }
                        let hello: Hello = read(&mut recv).await?;
                        if first.is_some_and(|id| id != conn.remote_id()) {
                            conn.close(CLOSE_REFUSED.into(), b"used");
                            bail!("used");
                        }
                        let phone = Phone { id: conn.remote_id().to_string(), name: short(&hello.name, "Phone"), since: now() };
                        // Known before the phone hears about it, so that it can come back at once.
                        if first.replace(conn.remote_id()).is_none() {
                            paired(phone);
                        }
                        write(&mut send, &me).await?;
                        send.finish()?;
                        conn.closed().await;
                        anyhow::Ok(())
                    });
                    if let Ok(Ok(())) = meet.await {
                        break;
                    }
                }
                ep.close().await;
            };
            tokio::select! {
                _ = timeout(CODE_LIFE, work) => {}
                _ = stopped.recv() => {}
            }
        });
        Pairing { stop }
    }
}

impl Drop for Pairing {
    fn drop(&mut self) {
        let _ = self.stop.try_send(());
    }
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[derive(Clone, Debug, PartialEq)]
pub enum DoorEvent {
    Online { id: String, name: String },
    Offline { id: String },
    Msg { id: String, msg: Value },
}

/// Where the known phones come in.
pub struct Door {
    known: Arc<Mutex<HashSet<String>>>,
    guests: Guests,
    stop: mpsc::Sender<()>,
}
type Guests = Arc<Mutex<HashMap<String, Guest>>>;

struct Guest {
    no: usize,
    tx: mpsc::UnboundedSender<Value>,
}

impl Door {
    /// Opens in the background. Must run inside a tokio runtime.
    pub fn open(key: SecretKey, phones: impl IntoIterator<Item = String>, net: Net, on: impl Fn(DoorEvent) + Send + Sync + 'static) -> Door {
        let known = Arc::new(Mutex::new(phones.into_iter().collect::<HashSet<_>>()));
        let guests = Guests::default();
        let (stop, mut stopped) = mpsc::channel(1);
        let door = Door { known: known.clone(), guests: guests.clone(), stop };
        let on = Arc::new(on);
        tokio::spawn(async move {
            let ep = loop {
                tokio::select! {
                    r = open(key.clone(), TALK, &net) => if let Ok(ep) = r { break ep },
                    _ = stopped.recv() => return,
                }
                tokio::select! {
                    _ = sleep(Duration::from_secs(5)) => {}
                    _ = stopped.recv() => return,
                }
            };
            let mut no = 0;
            loop {
                let incoming = tokio::select! {
                    i = ep.accept() => match i { Some(i) => i, None => break },
                    _ = stopped.recv() => break,
                };
                no += 1;
                let (known, guests, on) = (known.clone(), guests.clone(), on.clone());
                tokio::spawn(async move {
                    let Ok(Ok(conn)) = timeout(PATIENCE, incoming.into_future()).await else { return };
                    let _ = receive(conn, no, known, guests, &*on).await;
                });
            }
            guests.lock().unwrap().clear();
            let _ = timeout(Duration::from_secs(2), ep.close()).await;
        });
        door
    }

    /// Lets one more phone in from now on.
    pub fn allow(&self, id: &str) {
        self.known.lock().unwrap().insert(id.into());
    }

    /// Never lets this phone in again, and ends its connection.
    pub fn forget(&self, id: &str) {
        self.known.lock().unwrap().remove(id);
        self.guests.lock().unwrap().remove(id);
    }

    /// To one phone, or to all that are connected.
    pub fn send(&self, to: Option<&str>, msg: Value) {
        let guests = self.guests.lock().unwrap();
        for (_, g) in guests.iter().filter(|(id, _)| to.is_none_or(|t| t == *id)) {
            let _ = g.tx.send(msg.clone());
        }
    }
}

impl Drop for Door {
    fn drop(&mut self) {
        let _ = self.stop.try_send(());
    }
}

/// One phone, from its knock to its goodbye.
async fn receive(conn: Connection, no: usize, known: Arc<Mutex<HashSet<String>>>, guests: Guests, on: &(impl Fn(DoorEvent) + Send + Sync)) -> Result<()> {
    let id = conn.remote_id().to_string();
    if !known.lock().unwrap().contains(&id) {
        conn.close(CLOSE_REFUSED.into(), b"unknown");
        return Ok(());
    }
    let (send, recv, hello) = timeout(PATIENCE, async {
        let (mut send, mut recv) = conn.accept_bi().await?;
        let hello: Hello = read(&mut recv).await?;
        write(&mut send, &Hello { name: String::new() }).await?;
        anyhow::Ok((send, recv, hello))
    }).await??;
    let (tx, mut rx) = mpsc::unbounded_channel();
    // A phone that comes back before its old connection timed out takes over.
    {
        // It may have been taken off the list since it knocked. `forget` waits here, so it cannot miss this phone.
        let known = known.lock().unwrap();
        if !known.contains(&id) {
            conn.close(CLOSE_REFUSED.into(), b"unknown");
            return Ok(());
        }
        guests.lock().unwrap().insert(id.clone(), Guest { no, tx });
    }
    on(DoorEvent::Online { id: id.clone(), name: short(&hello.name, "Phone") });
    let _ = talk(&conn, send, recv, &mut rx, |msg| on(DoorEvent::Msg { id: id.clone(), msg }), |_| {}).await;
    let refused = !known.lock().unwrap().contains(&id);
    conn.close(if refused { CLOSE_REFUSED } else { CLOSE_REPLACED }.into(), b"");
    let mut all = guests.lock().unwrap();
    let mine = all.get(&id).is_some_and(|g| g.no == no);
    if mine {
        all.remove(&id);
    }
    if mine || !all.contains_key(&id) {
        drop(all);
        on(DoorEvent::Offline { id });
    }
    Ok(())
}

// ---------------------------------------------------------------- On the phone

/// Finds the computer that shows this code. `key` stays on the phone and is what the computer will know it by.
pub async fn pair(code: &str, key: &SecretKey, name: &str, net: &Net) -> Result<Computer> {
    let code = parse_code(code).context("That code is not complete. It has 20 letters and digits.")?;
    let ep = open(key.clone(), PAIR, net).await?;
    let work = async {
        loop {
            // The computer may have shown the code only a moment ago: give the network time to hear of it.
            if let Ok(Ok(computer)) = timeout(Duration::from_secs(15), meet(&ep, &code, name, net)).await {
                return computer;
            }
            sleep(Duration::from_secs(1)).await;
        }
    };
    let found = timeout(Duration::from_secs(45), work).await;
    let _ = timeout(Duration::from_secs(1), ep.close()).await;
    found.ok().context("Your computer did not answer. Is the code still on its screen, and are both online?")
}

async fn meet(ep: &Endpoint, code: &str, name: &str, net: &Net) -> Result<Computer> {
    let conn = ep.connect(net.find(pair_key(code).public()), PAIR).await?;
    let (mut send, mut recv) = conn.open_bi().await?;
    send.write_all(&proof(&conn, derive("phone/phone", code))?).await?;
    write(&mut send, &Hello { name: name.into() }).await?;
    let computer: Computer = read(&mut recv).await?;
    conn.close(CLOSE_LEFT.into(), b"thanks");
    computer.id.parse::<EndpointId>()?;
    Ok(Computer { name: short(&computer.name, "Computer"), ..computer })
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum State {
    /// `network` is false while nothing can be reached at all.
    Connecting { network: bool },
    Online { direct: bool },
    /// The computer does not know this phone any more.
    Refused,
}

#[derive(Clone, Debug, PartialEq)]
pub enum LinkEvent {
    State(State),
    Msg(Value),
}

/// The phone's connection to the computer. It comes back by itself until it is dropped.
pub struct Link {
    tx: mpsc::UnboundedSender<Value>,
    stop: mpsc::Sender<()>,
}

impl Link {
    /// Must run inside a tokio runtime.
    pub fn start(key: SecretKey, computer: EndpointId, name: &str, net: Net, on: impl Fn(LinkEvent) + Send + Sync + 'static) -> Link {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let (stop, mut stopped) = mpsc::channel(1);
        let name = name.to_string();
        tokio::spawn(async move {
            on(LinkEvent::State(State::Connecting { network: true }));
            let ep = loop {
                tokio::select! {
                    r = open(key.clone(), TALK, &net) => match r {
                        Ok(ep) => break ep,
                        Err(_) => on(LinkEvent::State(State::Connecting { network: false })),
                    },
                    _ = stopped.recv() => return,
                }
                tokio::select! {
                    _ = sleep(Duration::from_secs(3)) => {}
                    _ = stopped.recv() => return,
                }
            };
            tokio::select! {
                _ = keep(&ep, computer, &name, &net, &mut rx, &on) => { stopped.recv().await; }
                _ = stopped.recv() => {}
            }
            // The computer hears at once that the phone was put away.
            let _ = timeout(Duration::from_secs(2), ep.close()).await;
        });
        Link { tx, stop }
    }

    pub fn send(&self, msg: Value) {
        let _ = self.tx.send(msg);
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        let _ = self.stop.try_send(());
    }
}

/// Connects again and again. Returns only when the computer does not want this phone.
async fn keep(ep: &Endpoint, computer: EndpointId, name: &str, net: &Net, rx: &mut mpsc::UnboundedReceiver<Value>, on: &(impl Fn(LinkEvent) + Send + Sync)) {
    let mut wait = 1;
    loop {
        let knock = timeout(Duration::from_secs(15), knock(ep, computer, name, net));
        tokio::pin!(knock);
        let mut shown = None;
        let answer = loop {
            tokio::select! {
                a = &mut knock => break a,
                _ = sleep(Duration::from_secs(2)) => {
                    let network = relay_online(ep);
                    if shown != Some(network) {
                        shown = Some(network);
                        on(LinkEvent::State(State::Connecting { network }));
                    }
                }
            }
        };
        match answer {
            Ok(Ok((conn, send, recv))) => {
                wait = 1;
                // What was meant for the last connection is old: the interface starts anew.
                while rx.try_recv().is_ok() {}
                let _ = talk(&conn, send, recv, rx, |m| on(LinkEvent::Msg(m)), |direct| on(LinkEvent::State(State::Online { direct }))).await;
                if refused(conn.close_reason()) {
                    return on(LinkEvent::State(State::Refused));
                }
                conn.close(CLOSE_LEFT.into(), b"");
                on(LinkEvent::State(State::Connecting { network: true }));
            }
            Ok(Err(e)) if e.downcast_ref::<Refused>().is_some() => return on(LinkEvent::State(State::Refused)),
            _ => {
                sleep(Duration::from_secs(wait)).await;
                wait = (wait * 2).min(8);
            }
        }
    }
}

#[derive(Debug)]
struct Refused;
impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("refused")
    }
}
impl std::error::Error for Refused {}

fn refused(reason: Option<ConnectionError>) -> bool {
    matches!(reason, Some(ConnectionError::ApplicationClosed(c)) if c.error_code == CLOSE_REFUSED.into())
}

async fn knock(ep: &Endpoint, computer: EndpointId, name: &str, net: &Net) -> Result<(Connection, SendStream, RecvStream)> {
    let conn = ep.connect(net.find(computer), TALK).await?;
    let hello = async {
        let (mut send, mut recv) = conn.open_bi().await?;
        write(&mut send, &Hello { name: name.into() }).await?;
        read::<Hello>(&mut recv).await?;
        anyhow::Ok((send, recv))
    };
    match hello.await {
        Ok((send, recv)) => Ok((conn, send, recv)),
        Err(_) if refused(conn.close_reason()) => Err(Refused.into()),
        Err(e) => Err(e),
    }
}
