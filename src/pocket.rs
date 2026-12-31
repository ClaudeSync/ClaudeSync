//! The phone app without its window: remembers the computer, keeps the connection, and passes messages between it and
//! the phone's interface. The iPhone app and the tests both run exactly this.
use crate::{phone::{self, Computer, Link, LinkEvent}, room::Net, store::Store};
use anyhow::{Context, Result};
use iroh::{EndpointId, SecretKey};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::{Arc, Mutex}};

type Emit = Arc<dyn Fn(Value) + Send + Sync>;

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    /// What the computer knows this phone by. It never leaves the app's own folder.
    key: Option<String>,
    computer: Option<Computer>,
    /// Small choices of the interface.
    #[serde(default)]
    prefs: Value,
}

/// What the interface asks for. Everything else is for the phone's own system.
#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum Cmd {
    Ready,
    Pair { code: String },
    Forget,
    /// Connects anew at once instead of at the next try.
    Retry,
    Send { msg: Value },
    Prefs { prefs: Value },
}

pub struct Pocket {
    /// Shared with the pairing, which ends on its own thread.
    inner: Arc<Mutex<Inner>>,
    rt: tokio::runtime::Runtime,
}

struct Inner {
    store: Store,
    saved: Saved,
    name: String,
    net: Net,
    emit: Emit,
    link: Option<Link>,
    /// Counts connections, so that the end of an old one is not taken for that of the new one.
    no: u64,
    /// The app is on the screen.
    awake: bool,
    pairing: bool,
}

impl Pocket {
    /// `name` is what the computer calls this phone.
    pub fn new(dir: PathBuf, name: &str, net: Net, emit: impl Fn(Value) + Send + Sync + 'static) -> Result<Pocket> {
        let store = Store::open(dir)?;
        let saved = store.load("phone.json").unwrap_or_default();
        let inner = Inner { store, saved, name: name.into(), net, emit: Arc::new(emit), link: None, no: 0, awake: true, pairing: false };
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?;
        Ok(Pocket { inner: Arc::new(Mutex::new(inner)), rt })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// One request of the interface. False if it is not for this part.
    pub fn command(&self, text: &str) -> bool {
        let Ok(cmd) = serde_json::from_str::<Cmd>(text) else { return false };
        let _guard = self.rt.enter();
        let mut i = self.lock();
        match cmd {
            Cmd::Ready => {
                let hello = json!({ "ev": "init", "computer": i.saved.computer.as_ref().map(|c| &c.name), "version": env!("CARGO_PKG_VERSION"), "prefs": i.saved.prefs });
                (i.emit)(hello);
                Inner::connect(&self.inner, &mut i);
            }
            Cmd::Pair { code } => self.pair(&mut i, code),
            Cmd::Forget => {
                i.link = None;
                i.no += 1;
                // A new identity: the old one means nothing to anybody any more.
                i.saved = Saved { prefs: i.saved.prefs.take(), ..Saved::default() };
                i.save();
                (i.emit)(json!({ "ev": "forgotten" }));
            }
            Cmd::Retry => Inner::connect(&self.inner, &mut i),
            Cmd::Send { msg } => {
                if let Some(link) = &i.link {
                    link.send(msg);
                }
            }
            Cmd::Prefs { prefs } => {
                i.saved.prefs = prefs;
                i.save();
            }
        }
        true
    }

    fn pair(&self, i: &mut Inner, code: String) {
        if std::mem::replace(&mut i.pairing, true) {
            return;
        }
        let (key, name, net, inner) = (i.key(), i.name.clone(), i.net.clone(), self.inner.clone());
        self.rt.spawn(async move {
            let found = phone::pair(&code, &key, &name, &net).await;
            let mut i = inner.lock().unwrap_or_else(|e| e.into_inner());
            i.pairing = false;
            match found {
                Ok(computer) => {
                    (i.emit)(json!({ "ev": "paired", "computer": computer.name }));
                    i.saved.computer = Some(computer);
                    i.save();
                    Inner::connect(&inner, &mut i);
                }
                Err(e) => (i.emit)(json!({ "ev": "pair_failed", "why": e.to_string() })),
            }
        });
    }

    /// The app leaves the screen: the system stops its network anyway.
    pub fn sleep(&self) {
        let mut i = self.lock();
        i.awake = false;
        i.no += 1;
        i.link = None;
    }

    pub fn wake(&self) {
        let _guard = self.rt.enter();
        let mut i = self.lock();
        if !std::mem::replace(&mut i.awake, true) {
            Inner::connect(&self.inner, &mut i);
        }
    }

    /// A code that the phone's camera has read: "claudesync://pair/XXXXX-…".
    pub fn code_of(url: &str) -> Option<String> {
        crate::room::parse_code(url.strip_prefix("claudesync://pair/")?.trim_end_matches('/'))
    }
}

impl Inner {
    fn save(&self) {
        if let Err(e) = self.store.save("phone.json", &self.saved) {
            (self.emit)(json!({ "ev": "problem", "message": format!("Could not save: {e}") }));
        }
    }

    fn key(&mut self) -> SecretKey {
        let known = self.saved.key.as_ref().and_then(|k| data_encoding::HEXLOWER.decode(k.as_bytes()).ok()).and_then(|k| <[u8; 32]>::try_from(k).ok());
        known.map(|k| SecretKey::from_bytes(&k)).unwrap_or_else(|| {
            let key = SecretKey::generate();
            self.saved.key = Some(data_encoding::HEXLOWER.encode(&key.to_bytes()));
            self.save();
            key
        })
    }

    /// (Re)connects to the known computer. Must run inside the runtime.
    fn connect(this: &Arc<Mutex<Inner>>, i: &mut Inner) {
        i.no += 1;
        i.link = None;
        let computer = i.saved.computer.as_ref().and_then(|c| c.id.parse::<EndpointId>().context("computer").ok());
        let (Some(computer), true) = (computer, i.awake) else { return };
        let (key, no, me, emit) = (i.key(), i.no, Arc::downgrade(this), i.emit.clone());
        i.link = Some(Link::start(key, computer, &i.name, i.net.clone(), move |e| {
            let Some(me) = me.upgrade() else { return };
            // Held while telling, so that nothing of an old connection follows after the start of a new one.
            let i = me.lock().unwrap_or_else(|e| e.into_inner());
            if i.no != no {
                return;
            }
            emit(match e {
                LinkEvent::State(state) => json!({ "ev": "link", "link": state }),
                LinkEvent::Msg(msg) => json!({ "ev": "msg", "msg": msg }),
            });
        }));
    }
}
