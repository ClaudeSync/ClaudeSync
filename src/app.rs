//! The window, the interface view, and the glue between interface, account panels and room.
use crate::{claude::{self, Agent, Home, Output, Start, Task, Term}, panel::{self, Panel, Report}, setup, sys, tray::Tray};
use anyhow::{Context, Result};
use claudesync::{chats, media, notes::{Note, Notes}, phone::{Computer, Door, DoorEvent, Pairing, Phone}, policy, room::{self, Event as RoomEvent, Msg, Net, Presence, Role, Room, Status}, store::Store, update::{self, Plan, Ready, Release}};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    platform::windows::{WindowBuilderExtWindows, WindowExtWindows},
    window::{Icon, Theme, UserAttentionType, Window, WindowBuilder},
};
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment;
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows, http::Response};

const FILL: &str = include_str!("fill.js");
const RESTARTED: &str = "--restarted";
/// Quits a running ClaudeSync, also when it is in the background.
const QUIT: &str = "--quit";
pub const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; font-src 'self'; connect-src 'self'";
/// Set once the interface has answered for the first time.
static STARTED: AtomicBool = AtomicBool::new(false);

/// The browser engine can get stuck while starting. Then nobody should be left with a dead window.
fn watch_start() {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(30));
        if STARTED.load(Ordering::Relaxed) {
            return;
        }
        if setup::give_up() {
            again();
            std::process::exit(1);
        }
        if sys::ask("ClaudeSync's browser engine is not responding.\n\nRestart ClaudeSync now? Nothing is lost.") {
            if let Ok(exe) = std::env::current_exe() {
                let _ = std::process::Command::new(exe).args([RESTARTED, setup::PORTABLE]).spawn();
            }
            std::process::exit(1);
        }
    });
}

/// Starts the installed program. It waits until this one has ended.
fn again() {
    if let Ok(exe) = std::env::current_exe() {
        // This one may have been renamed for an update.
        let _ = std::process::Command::new(exe.with_file_name("ClaudeSync.exe")).arg(RESTARTED).spawn();
    }
}

/// How long until the next look for a new version.
const LOOK_AGAIN: Duration = Duration::from_secs(60 * 60);

/// Puts the cursor into the message box unless it is somewhere useful already.
const FOCUS_BOX: &str = r#"location.origin === "https://claude.ai" && document.activeElement === document.body
    && [...document.querySelectorAll('.ProseMirror[contenteditable="true"], [contenteditable="true"][role="textbox"]')].pop()?.focus()"#;
const AWAY_AFTER: u32 = 5 * 60;

pub enum UserEvent {
    Ui(String),
    Panel(String, Report),
    Load(String, String),
    NextPanel { back: bool },
    Room(u64, RoomEvent),
    Phone(DoorEvent),
    Paired(Phone),
    Fill(Fill),
    Filled(Fill, String),
    Erased(String),
    Idle(u32),
    /// Something for the interface from another thread.
    Emit(Value),
    /// News from the search for a new version.
    Update(News),
    /// The window is to be opened again.
    Show,
    /// The window has been opened again, from here or from outside.
    Shown,
    /// Windows' taskbar has started again.
    Taskbar,
    /// The person wants to quit: save first.
    Leave,
    Quit,
}

pub enum News {
    /// Time to look.
    Look,
    Found(Release),
    Loaded(Ready),
    Failed(String),
}

/// What everything that creates a view needs.
pub struct Shell {
    pub window: Window,
    pub env: ICoreWebView2Environment,
    pub proxy: EventLoopProxy<UserEvent>,
}

/// One prompt on its way into one message box.
#[derive(Clone, Deserialize)]
pub struct Fill {
    id: String,
    text: String,
    /// The text prepared last time; it may be replaced, anything else in the box is kept.
    #[serde(default)]
    prev: String,
    #[serde(default)]
    fresh: bool,
    #[serde(default)]
    focus: bool,
    #[serde(skip)]
    step: u8,
    #[serde(skip)]
    since: f64,
    #[serde(skip)]
    tries: u32,
}

#[derive(Deserialize)]
struct Place {
    id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// Requests from the interface.
#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum Cmd {
    Ready,
    Save { state: Value },
    /// Final answer to "flush": everything is saved, the window may close.
    Bye,
    Layout { panels: Vec<Place>, covered: bool },
    Open { id: String, account: String, url: String },
    Close { id: String },
    Nav { id: String, to: String },
    Zoom { id: String, factor: f64 },
    Focus { id: String },
    Fill(Fill),
    Remove { id: String },
    RoomCreate,
    RoomJoin { code: String },
    RoomLeave,
    RoomRetry,
    Presence { presence: Presence },
    Note { note: Note },
    Draft { id: String, account: String, text: String },
    Got { id: String },
    /// Part of a team over two computers, for the friend's side.
    Team { id: String, body: Value },
    External { url: String },
    /// Gives the keyboard back to the interface.
    FocusUi,
    /// Lets the taskbar button blink.
    Attention { text: String },
    /// What closing the window does.
    Background { keep: bool },
    Check(Home),
    /// How much of the usage limits is used, for an account without a running chat.
    Usage(Home),
    /// `run` tells the output of one start from that of the next.
    Start { id: String, run: u32, #[serde(flatten)] start: Start },
    Terminal { id: String, run: u32, task: Task, cols: i16, rows: i16, #[serde(flatten)] start: Start },
    /// One message in Claude Code's own format.
    Say { id: String, message: Value },
    Keys { id: String, text: String },
    Size { id: String, cols: i16, rows: i16 },
    Stop { id: String },
    Pick { id: String, what: sys::Pick, folder: Option<PathBuf> },
    Chats { homes: Vec<Home> },
    /// The messages of a stored chat.
    Messages { id: String, home: Home, chat: String, imported: bool, #[serde(default)] helper: Option<String> },
    /// With `paths`: exports that were found among the downloads. Otherwise the person chooses the file.
    Import { account: String, #[serde(default)] paths: Vec<PathBuf> },
    SignOut(Home),
    /// Shows a code for one more phone.
    PhonePair,
    PhonePairStop,
    /// Looks for a new version now.
    UpdateLook,
    /// Whether new versions are looked for and installed.
    Updates { on: bool },
    /// Closes ClaudeSync and opens the new version.
    UpdateNow,
    PhoneForget { id: String },
    /// Something for one phone, or for all that are there.
    PhoneSend { #[serde(default)] to: Option<String>, msg: Value },
    /// Calls the interface back soon, also while the window is closed and its own timers rest.
    Tick { ms: u64 },
    OpenFolder { path: PathBuf },
    Reveal { path: PathBuf },
}

#[derive(Serialize, Deserialize)]
struct SavedRoom {
    role: Role,
    /// Encrypted for this Windows user.
    code: Vec<u8>,
}

/// The person's own phones, and the identity by which they know this computer.
#[derive(Default, Serialize, Deserialize)]
struct Phones {
    /// Encrypted for this Windows user.
    key: Vec<u8>,
    list: Vec<Phone>,
}

#[derive(Default, Serialize, Deserialize)]
struct WindowState {
    width: f64,
    height: f64,
    maximized: bool,
}

/// What happens when the window is closed.
#[derive(Clone, Copy, Serialize, Deserialize)]
struct Background {
    keep: bool,
    /// The person has been told once where ClaudeSync went.
    told: bool,
}

struct App {
    shell: Shell,
    tray: Tray,
    background: Background,
    /// The window is closed and ClaudeSync goes on without it.
    hidden: bool,
    ui: WebView,
    panels: HashMap<String, Panel>,
    agents: HashMap<String, Agent>,
    terms: HashMap<String, Term>,
    index: Arc<Mutex<chats::Index>>,
    finder: Arc<Mutex<chats::Finder>>,
    store: Store,
    rt: tokio::runtime::Runtime,
    device: String,
    notes: Notes,
    room: Option<(Room, String, Role)>,
    /// Counts rooms, so late events of a room that was left are ignored.
    room_no: u64,
    status: Option<Status>,
    presence: Presence,
    phones: Phones,
    door: Option<Door>,
    pairing: Option<Pairing>,
    /// The phones that are connected right now.
    here: HashSet<String>,
    away: bool,
    closing: bool,
    plan: Plan,
    release: Option<Release>,
    /// Looking or downloading.
    updating: bool,
    /// Opens again after it has closed.
    restart: bool,
}

/// Where the network starts. The variable is for tests without the internet.
fn net() -> Net {
    Net { relay: std::env::var("CLAUDESYNC_RELAY").ok().and_then(|r| r.parse().ok()) }
}

fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs_f64() * 1000.0
}

/// A QR code as the path of its dark squares, with its width.
fn qr(text: &str) -> Value {
    let Ok(code) = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium) else { return Value::Null };
    let size = code.size();
    let path: String = (0..size).flat_map(|y| (0..size).map(move |x| (x, y))).filter(|&(x, y)| code.get_module(x, y)).map(|(x, y)| format!("M{x} {y}h1v1h-1z")).collect();
    json!({ "size": size, "path": path })
}

/// Account ids become profile names.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

pub fn main() {
    std::panic::set_hook(Box::new(|info| {
        let _ = std::fs::write(sys::data_dir().join("error.log"), info.to_string());
        sys::alert(&format!("ClaudeSync ran into a problem and has to close.\n\n{info}"));
    }));
    let asked = |flag: &str| std::env::args().any(|a| a == flag);
    if asked(QUIT) {
        sys::close_running();
        return;
    }
    let remove = asked(setup::UNINSTALL);
    if remove || !(asked(setup::PORTABLE) || setup::is_installed_copy()) {
        if let Err(e) = setup::run(remove) {
            sys::alert(&format!("ClaudeSync's setup could not start.\n\n{e:#}"));
        }
        return;
    }
    // A restarted copy arrives while the old one is still closing.
    let mut tries = 0;
    while !sys::only_instance() {
        if tries >= 50 || !(asked(RESTARTED) || sys::is_closing()) {
            sys::show_running();
            return;
        }
        tries += 1;
        std::thread::sleep(Duration::from_millis(200));
    }
    if setup::is_installed_copy() && setup::renew() {
        return again();
    }
    if let Err(e) = start() {
        if setup::give_up() {
            return again();
        }
        sys::alert(&format!("ClaudeSync could not start.\n\n{e:#}"));
    }
}

pub fn asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    Some(match path {
        "/" | "/index.html" => ("text/html; charset=utf-8", include_bytes!("../ui/index.html")),
        "/style.css" => ("text/css; charset=utf-8", include_bytes!("../ui/style.css")),
        "/setup.html" => ("text/html; charset=utf-8", include_bytes!("../ui/setup.html")),
        "/setup.css" => ("text/css; charset=utf-8", include_bytes!("../ui/setup.css")),
        "/setup.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/setup.js")),
        "/app.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/app.js")),
        "/critter.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/critter.js")),
        "/chat.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/chat.js")),
        "/dom.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/dom.js")),
        "/markdown.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/markdown.js")),
        "/team.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/team.js")),
        "/crew.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/crew.js")),
        "/media.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/media.js")),
        "/video.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/video.js")),
        "/queue.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/queue.js")),
        "/pair.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/pair.js")),
        "/usage.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/usage.js")),
        "/stickies.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/stickies.js")),
        "/board.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/board.js")),
        "/menu.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/menu.js")),
        "/modes.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/modes.js")),
        "/tour.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/tour.js")),
        "/workshop.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/workshop.js")),
        "/xterm/xterm.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/xterm/xterm.js")),
        "/xterm/fit.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/xterm/fit.js")),
        "/xterm/links.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/xterm/links.js")),
        "/xterm/xterm.css" => ("text/css; charset=utf-8", include_bytes!("../ui/xterm/xterm.css")),
        "/phone.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/phone.js")),
        "/grid.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/grid.js")),
        "/windows.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/windows.js")),
        "/fonts/sans.woff2" => ("font/woff2", include_bytes!("../ui/fonts/sans.woff2")),
        "/fonts/sans-ext.woff2" => ("font/woff2", include_bytes!("../ui/fonts/sans-ext.woff2")),
        "/fonts/serif.woff2" => ("font/woff2", include_bytes!("../ui/fonts/serif.woff2")),
        "/licenses.txt" => ("text/plain; charset=utf-8", include_bytes!("../ui/licenses.txt")),
        _ => return None,
    })
}

/// Tells the person what to do when the browser engine is missing.
pub fn has_browser() -> bool {
    if wry::webview_version().is_ok() {
        return true;
    }
    if sys::ask("ClaudeSync needs Microsoft Edge WebView2, a free component that is part of Windows 11 and most Windows 10 PCs, but it is missing here.\n\nOpen Microsoft's download page now? Install the \"Evergreen Bootstrapper\", then start ClaudeSync again.") {
        sys::open_external("https://developer.microsoft.com/microsoft-edge/webview2/#download");
    }
    false
}

fn start() -> Result<()> {
    let store = Store::open(sys::data_dir())?;
    crate::loader::load(store.dir()).context("the browser component could not be loaded")?;
    if !has_browser() {
        return Ok(());
    }

    watch_start();
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let size: WindowState = store.load("window.json").unwrap_or(WindowState { width: 1400.0, height: 880.0, maximized: false });
    let icon = Icon::from_rgba(include_bytes!("../res/icon-64.rgba").to_vec(), 64, 64).ok();
    let window = WindowBuilder::new()
        .with_title(sys::TITLE)
        .with_window_classname(sys::CLASS)
        .with_theme(Some(Theme::Dark))
        .with_background_color((24, 25, 28, 255))
        .with_inner_size(LogicalSize::new(size.width.max(900.0), size.height.max(560.0)))
        .with_min_inner_size(LogicalSize::new(900.0, 560.0))
        .with_maximized(size.maximized)
        .with_window_icon(icon)
        .build(&event_loop)?;

    let mut context = WebContext::new(Some(store.dir().join("browser")));
    let ui = WebViewBuilder::new_with_web_context(&mut context)
        .with_additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI")
        .with_profile_name("interface")
        .with_background_color((24, 25, 28, 255))
        .with_asynchronous_custom_protocol("app".into(), |_, request, responder| {
            // Pictures and videos can be large, so they are read next to everything else.
            if request.uri().path() == "/media" {
                std::thread::spawn(move || {
                    let range = request.headers().get("Range").and_then(|r| r.to_str().ok());
                    let a = media::answer(request.uri().query().unwrap_or_default(), range);
                    // As a page of its own, a picture could not do anything either.
                    let mut response = Response::builder().status(a.status).header("Content-Type", a.kind).header("Accept-Ranges", "bytes")
                        .header("X-Content-Type-Options", "nosniff").header("Cache-Control", "no-cache").header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
                    if let Some(range) = a.range {
                        response = response.header("Content-Range", range);
                    }
                    responder.respond(response.body(Cow::<[u8]>::Owned(a.body)).unwrap());
                });
                return;
            }
            let (status, kind, body) = match asset(request.uri().path()) {
                Some((kind, body)) => (200, kind, body),
                None => (404, "text/plain", &b"not found"[..]),
            };
            responder.respond(Response::builder().status(status).header("Content-Type", kind)
                .header("Content-Security-Policy", CSP)
                .body(Cow::Borrowed(body)).unwrap());
        })
        .with_navigation_handler(|to| to.starts_with("http://app.localhost/") || to.starts_with("app://"))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_ipc_handler({
            let proxy = proxy.clone();
            move |request| { let _ = proxy.send_event(UserEvent::Ui(request.into_body())); }
        })
        .with_browser_accelerator_keys(false)
        .with_default_context_menus(true)
        .with_url("app://localhost/index.html")
        .build(&window)?;

    let shell = Shell { env: ui.environment(), window, proxy: proxy.clone() };
    panel::watch_keys(&ui, &shell)?;

    std::thread::spawn(move || while proxy.send_event(UserEvent::Idle(sys::idle_seconds())).is_ok() {
        std::thread::sleep(Duration::from_secs(10));
    });

    let device = store.load("device.json").unwrap_or_else(|| {
        let id = data_encoding::HEXLOWER.encode(&rand::random::<[u8; 8]>());
        let _ = store.save("device.json", &id);
        id
    });
    let mut app = App {
        tray: Tray::new(shell.window.hwnd(), shell.proxy.clone()),
        background: store.load("background.json").unwrap_or(Background { keep: true, told: false }),
        hidden: false,
        shell,
        ui,
        panels: HashMap::new(),
        agents: HashMap::new(),
        terms: HashMap::new(),
        index: Default::default(),
        finder: Default::default(),
        plan: store.load(setup::PLAN).unwrap_or_default(),
        release: None,
        updating: false,
        restart: false,
        notes: store.load("shared.json").unwrap_or_default(),
        phones: store.load("phones.json").unwrap_or_default(),
        door: None,
        pairing: None,
        here: HashSet::new(),
        store,
        rt: tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?,
        device,
        room: None,
        room_no: 0,
        status: None,
        presence: Presence::default(),
        away: false,
        closing: false,
    };

    event_loop.run(move |event, _, flow| {
        let _context = &context;
        *flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(UserEvent::Quit) => {
                app.quit();
                if app.restart {
                    again();
                }
                *flow = ControlFlow::Exit;
            }
            Event::UserEvent(e) => app.on(e),
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => app.close(),
            _ => {}
        }
    })
}

impl App {
    fn emit(&self, event: Value) {
        let _ = self.ui.evaluate_script(&format!("window.receive&&receive({event})"));
    }

    fn problem(&self, what: &str, e: impl std::fmt::Display) {
        self.emit(json!({ "ev": "problem", "message": format!("{what}: {e}") }));
    }

    fn later(&self, ms: u64, event: UserEvent) {
        let proxy = self.shell.proxy.clone();
        self.rt.spawn(async move {
            tokio::time::sleep(Duration::from_millis(ms)).await;
            let _ = proxy.send_event(event);
        });
    }

    /// The window's own X: everything goes on without it, if there is an icon to open it again.
    fn close(&mut self) {
        if self.closing || !self.background.keep || !self.tray.shown {
            return self.leave();
        }
        if self.hidden {
            return;
        }
        self.hidden = true;
        self.save_window();
        self.emit(json!({ "ev": "hidden" }));
        self.shell.window.set_visible(false);
        // Nobody looks: the pages may rest, their answers still arrive.
        for p in self.panels.values_mut() {
            p.hide(false);
        }
        let _ = self.ui.set_visible(false);
        if !self.background.told {
            self.background.told = true;
            let _ = self.store.save("background.json", &self.background);
            self.tray.say("ClaudeSync keeps running here, next to the clock. Click the icon to open it, right-click it to quit.");
        }
    }

    fn show(&mut self) {
        let window = &self.shell.window;
        window.set_visible(true);
        window.set_minimized(false);
        window.set_focus();
        self.shown();
    }

    fn shown(&mut self) {
        if self.closing || !std::mem::take(&mut self.hidden) {
            return;
        }
        self.shell.window.set_visible(true);
        let _ = self.ui.set_visible(true);
        let _ = self.ui.focus();
        self.emit(json!({ "ev": "shown" }));
    }

    /// Quits. Gives the interface a moment to save what is still being typed.
    fn leave(&mut self) {
        if self.closing {
            let _ = self.shell.proxy.send_event(UserEvent::Quit);
            return;
        }
        self.closing = true;
        self.shell.window.set_title(sys::CLOSING);
        self.emit(json!({ "ev": "flush" }));
        self.later(1500, UserEvent::Quit);
    }

    fn save_window(&self) {
        let window = &self.shell.window;
        let maximized = window.is_maximized();
        let size = window.inner_size().to_logical::<f64>(window.scale_factor());
        let old: WindowState = self.store.load("window.json").unwrap_or_default();
        let (width, height) = if maximized || window.is_minimized() { (old.width, old.height) } else { (size.width, size.height) };
        let _ = self.store.save("window.json", &WindowState { width, height, maximized });
    }

    fn quit(&mut self) {
        if !self.hidden {
            self.save_window();
        }
        self.tray.remove();
        self.shell.window.set_title(sys::CLOSING);
        self.shell.window.set_visible(false);
        if let Some((room, ..)) = self.room.take() {
            room.leave();
            std::thread::sleep(Duration::from_millis(300)); // Lets the goodbye reach the friend.
        }
        self.panels.clear();
        if !self.agents.is_empty() {
            self.agents.clear();
            std::thread::sleep(Duration::from_millis(1200)); // Lets Claude Code save the chats.
        }
        self.terms.clear();
    }

    /// What the interface shows about updates.
    fn tell_update(&self, more: Value) {
        let mut news = json!({ "ev": "update", "on": !self.plan.off, "installed": setup::is_installed_copy(), "busy": self.updating, "release": self.release,
            "newer": self.release.as_ref().is_some_and(|r| self.wanted(r)), "ready": self.plan.ready.as_ref().map(|r| &r.version) });
        if let (Some(news), Value::Object(more)) = (news.as_object_mut(), more) {
            news.extend(more);
        }
        self.emit(news);
    }

    fn wanted(&self, release: &Release) -> bool {
        update::newer(&release.version, env!("CARGO_PKG_VERSION")) && self.plan.skip.as_ref() != Some(&release.version)
    }

    fn save_plan(&self) {
        let _ = self.store.save(setup::PLAN, &self.plan);
    }

    fn look_for_update(&mut self) {
        if self.updating || self.closing {
            return;
        }
        self.updating = true;
        self.tell_update(Value::Null);
        let proxy = self.shell.proxy.clone();
        self.rt.spawn(async move {
            let news = update::look().await.map_or_else(|e| News::Failed(format!("{e:#}")), News::Found);
            let _ = proxy.send_event(UserEvent::Update(news));
        });
    }

    fn update_news(&mut self, news: News) {
        match news {
            News::Look => {
                self.later(LOOK_AGAIN.as_millis() as u64, UserEvent::Update(News::Look));
                if !self.plan.off {
                    self.look_for_update();
                }
            }
            News::Found(release) => {
                let file = release.setup.clone().filter(|f| self.wanted(&release) && setup::is_installed_copy() && !self.plan.off
                    && !self.plan.ready.as_ref().is_some_and(|r| r.sha256 == f.sha256));
                let version = release.version.clone();
                self.release = Some(release);
                self.updating = file.is_some();
                if let Some(file) = file {
                    let (proxy, to) = (self.shell.proxy.clone(), setup::waiting(&self.store));
                    // While it is replaced, the version that waited there is not complete.
                    if self.plan.ready.take().is_some() {
                        self.save_plan();
                    }
                    self.rt.spawn(async move {
                        let news = match update::fetch(&file, &to).await {
                            Ok(()) => News::Loaded(Ready { version, sha256: file.sha256 }),
                            Err(e) => News::Failed(format!("{e:#}")),
                        };
                        let _ = proxy.send_event(UserEvent::Update(news));
                    });
                }
                self.tell_update(json!({ "looked": now_ms() }));
            }
            News::Loaded(ready) => {
                self.updating = false;
                // It may have been switched off in the meantime.
                if self.plan.off {
                    let _ = std::fs::remove_file(setup::waiting(&self.store));
                } else {
                    self.plan.ready = Some(ready);
                    self.plan.failed = 0;
                    self.save_plan();
                }
                self.tell_update(Value::Null);
            }
            News::Failed(why) => {
                self.updating = false;
                self.tell_update(json!({ "error": why }));
            }
        }
    }

    /// Does something slow without holding up the window, then hands the result to the interface.
    fn background(&self, work: impl FnOnce() -> Value + Send + 'static) {
        let proxy = self.shell.proxy.clone();
        std::thread::spawn(move || { let _ = proxy.send_event(UserEvent::Emit(work())); });
    }

    /// Passes everything one Claude Code says on to the interface.
    fn output(&self, id: &str, run: u32) -> impl Fn(Output) + Send + Clone + 'static {
        let (proxy, id) = (self.shell.proxy.clone(), id.to_string());
        move |output| {
            let _ = proxy.send_event(UserEvent::Emit(match output {
                Output::Line(line) => json!({ "ev": "line", "id": id, "run": run, "line": line }),
                Output::Bytes(bytes) => json!({ "ev": "bytes", "id": id, "run": run, "data": data_encoding::BASE64.encode(&bytes) }),
                Output::Ended { code, error } => json!({ "ev": "ended", "id": id, "run": run, "code": code, "error": error }),
            }));
        }
    }

    fn chats_dir(&self, account: &str) -> PathBuf {
        self.store.dir().join("chats").join(account)
    }

    fn on(&mut self, event: UserEvent) {
        match event {
            UserEvent::Ui(text) => match serde_json::from_str::<Cmd>(&text) {
                Ok(cmd) => self.command(cmd),
                Err(e) => self.problem("Internal request not understood", e),
            },
            UserEvent::Panel(id, r) => self.emit(json!({ "ev": "panel", "id": id, "kind": r.kind, "value": r.value })),
            UserEvent::Load(id, url) => {
                if let Some(p) = self.panels.get(&id) {
                    let _ = p.view.load_url(&url);
                }
            }
            UserEvent::NextPanel { back } => self.emit(json!({ "ev": "next", "back": back })),
            UserEvent::Room(no, event) if no == self.room_no && self.room.is_some() => self.room_event(event),
            UserEvent::Room(..) => {}
            UserEvent::Phone(event) => self.phone_event(event),
            UserEvent::Paired(phone) => self.paired(phone),
            UserEvent::Fill(job) => self.fill(job),
            UserEvent::Filled(job, result) => self.filled(job, result),
            UserEvent::Erased(id) => {
                if let Some(p) = self.panels.remove(&format!("erase-{id}")) {
                    p.delete_profile();
                }
                // Its own Claude Code sign-in and its chats on this computer go with it.
                let dirs = [claude::own_dir(&id), self.chats_dir(&id)];
                let gone = id.clone();
                self.background(move || {
                    if dirs[0].exists() {
                        claude::sign_out(&Home { account: gone, own: true });
                    }
                    for i in 0..40 {
                        dirs.iter().for_each(|d| { let _ = std::fs::remove_dir_all(d); });
                        match dirs.iter().find(|d| d.exists()) {
                            None => return json!({ "ev": "nothing" }),
                            Some(left) if i == 39 => return json!({ "ev": "problem", "message": format!("Some files of that account are left in {}", left.display()) }),
                            _ => std::thread::sleep(Duration::from_millis(250)), // Programs that are closing still hold their files.
                        }
                    }
                    Value::Null
                });
                self.emit(json!({ "ev": "removed", "id": id }));
            }
            UserEvent::Idle(seconds) => {
                let away = seconds >= AWAY_AFTER;
                if away != self.away {
                    self.away = away;
                    self.emit(json!({ "ev": "away", "away": away }));
                }
            }
            UserEvent::Emit(event) => self.emit(event),
            UserEvent::Update(news) => self.update_news(news),
            UserEvent::Show => self.show(),
            UserEvent::Shown => self.shown(),
            UserEvent::Taskbar => self.tray.add(),
            UserEvent::Leave => self.leave(),
            UserEvent::Quit => {}
        }
    }

    fn command(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::Ready => {
                let first = !STARTED.swap(true, Ordering::Relaxed);
                let saved: Option<SavedRoom> = self.store.load("room.json");
                if let (None, Some(saved)) = (&self.room, saved) {
                    if let Some(code) = sys::unprotect(&saved.code).ok().and_then(|b| String::from_utf8(b).ok()) {
                        self.join(code, saved.role);
                    }
                }
                if !self.phones.list.is_empty() {
                    self.open_door();
                }
                self.emit(json!({
                    "ev": "init",
                    "phones": self.phone_list(),
                    "background": self.background.keep,
                    "state": self.store.load::<Value>("state.json"),
                    "notes": self.notes.all().collect::<Vec<_>>(),
                    "room": self.room.as_ref().map(|(_, code, role)| json!({ "code": code, "role": role })),
                    "device": self.device,
                    "version": env!("CARGO_PKG_VERSION"),
                    "folders": sys::folders(),
                }));
                let from = self.plan.from.take();
                if from.is_some() {
                    self.plan.starts = 0;
                    self.save_plan();
                }
                if first {
                    setup::settled();
                    self.later(8000, UserEvent::Update(News::Look));
                }
                self.tell_update(json!({ "from": from }));
            }
            Cmd::Save { state } => {
                if let Err(e) = self.store.save("state.json", &state) {
                    self.problem("Could not save", e);
                }
            }
            Cmd::Bye => { let _ = self.shell.proxy.send_event(UserEvent::Quit); }
            Cmd::Layout { panels, covered } => {
                for (id, p) in &mut self.panels {
                    match panels.iter().find(|place| place.id == *id) {
                        Some(r) if !covered => {
                            let (x, y) = (r.x.round() as i32, r.y.round() as i32);
                            p.place(x, y, (r.x + r.w).round() as i32 - x, (r.y + r.h).round() as i32 - y);
                        }
                        Some(_) => p.hide(false),
                        None => p.hide(true),
                    }
                }
                if covered {
                    let _ = self.ui.focus();
                }
            }
            Cmd::Open { id, account, url } => {
                if !valid_id(&id) || !valid_id(&account) || self.panels.contains_key(&id) {
                    return;
                }
                let start = if policy::is_claude(&url) { url } else { policy::HOME.into() };
                match Panel::open(&self.shell, &id, &account, &start) {
                    Ok(p) => {
                        self.panels.insert(id.clone(), p);
                        self.emit(json!({ "ev": "opened", "id": id }));
                    }
                    Err(e) => self.problem("Could not open the chat", format!("{e:#}")),
                }
            }
            Cmd::Close { id } => {
                self.panels.remove(&id);
                self.agents.remove(&id);
                self.terms.remove(&id);
            }
            Cmd::Nav { id, to } => {
                let Some(p) = self.panels.get(&id) else { return };
                let _ = match to.as_str() {
                    "back" => p.view.go_back(),
                    "reload" => p.view.reload(),
                    "new" => p.view.load_url(policy::HOME),
                    url if policy::is_claude(url) => p.view.load_url(url),
                    _ => Ok(()),
                };
            }
            Cmd::Zoom { id, factor } => {
                if let Some(p) = self.panels.get(&id) {
                    let _ = p.view.zoom(factor.clamp(0.4, 2.0));
                }
            }
            Cmd::Focus { id } => {
                if let Some(p) = self.panels.get(&id) {
                    let _ = p.view.focus();
                    let _ = p.view.evaluate_script(FOCUS_BOX);
                }
            }
            Cmd::Fill(mut job) => {
                let Some(p) = self.panels.get(&job.id) else {
                    return self.filled(Fill { tries: u32::MAX, ..job }, "\"nobox\"".into());
                };
                if job.fresh && !p.url.borrow().trim_end_matches('/').ends_with("claude.ai/new") {
                    job.since = now_ms() - 50.0;
                    let _ = p.view.load_url(policy::HOME);
                }
                self.fill(job);
            }
            Cmd::Remove { id } => self.remove(id),
            Cmd::RoomCreate => {
                let code = room::new_code();
                self.remember_and_join(code, Role::Host);
            }
            Cmd::RoomJoin { code } => match room::parse_code(&code) {
                Some(code) if self.room.as_ref().is_some_and(|(_, own, _)| *own == code) => {
                    self.emit(json!({ "ev": "bad_code", "message": "That is your own code. Send it to your friend; they enter it on their computer." }));
                }
                Some(code) => self.remember_and_join(code, Role::Guest),
                None => self.emit(json!({ "ev": "bad_code", "message": "That code is not complete. It has 20 letters and digits, like 7K2QD-…" })),
            },
            Cmd::RoomLeave => {
                if let Some((room, ..)) = self.room.take() {
                    room.leave();
                }
                self.status = None;
                self.store.remove("room.json");
                self.emit(json!({ "ev": "room", "room": null }));
            }
            Cmd::RoomRetry => {
                if let Some((room, code, role)) = self.room.take() {
                    room.leave();
                    self.join(code, role);
                }
            }
            Cmd::Presence { presence } => {
                self.presence = presence;
                self.send(Msg::Presence(self.presence.clone()));
            }
            Cmd::Note { mut note } => {
                note.device = self.device.clone();
                if let Some(note) = self.notes.edit(note) {
                    self.save_notes();
                    self.send(Msg::Note(note));
                } else {
                    self.problem("Not saved", format!("the shared list is full ({} prompts)", claudesync::notes::MAX_NOTES));
                }
            }
            Cmd::Draft { id, account, text } => self.send(Msg::Draft { id, account, text }),
            Cmd::Got { id } => self.send(Msg::Got { id }),
            Cmd::Team { id, body } => self.send(Msg::Team { id, body }),
            Cmd::External { url } => sys::open_external(&url),
            Cmd::Attention { text } if self.hidden => self.tray.say(&text),
            Cmd::Attention { .. } => self.shell.window.request_user_attention(Some(UserAttentionType::Informational)),
            Cmd::Background { keep } => {
                self.background.keep = keep;
                let _ = self.store.save("background.json", &self.background);
            }
            Cmd::UpdateLook => self.look_for_update(),
            Cmd::Updates { on } => {
                self.plan.off = !on;
                self.plan.skip = None;
                if !on && self.plan.ready.take().is_some() {
                    let _ = std::fs::remove_file(setup::waiting(&self.store));
                }
                self.save_plan();
                self.tell_update(Value::Null);
                if on {
                    self.look_for_update();
                }
            }
            Cmd::UpdateNow => if self.plan.ready.is_some() && !self.closing {
                self.restart = true;
                self.leave();
            },
            Cmd::PhonePair => self.pair_phone(),
            Cmd::PhonePairStop => self.pairing = None,
            Cmd::PhoneForget { id } => {
                self.phones.list.retain(|p| p.id != id);
                self.save_phones();
                if let Some(door) = &self.door {
                    door.forget(&id);
                }
                if self.phones.list.is_empty() {
                    // Nobody is expected any more. A moment later, so that the phone still hears why.
                    if let Some(door) = self.door.take() {
                        self.rt.spawn(async move { tokio::time::sleep(Duration::from_secs(2)).await; drop(door); });
                    }
                    self.here.clear();
                }
                self.emit(json!({ "ev": "phones", "list": self.phone_list() }));
            }
            Cmd::PhoneSend { to, msg } => {
                if let Some(door) = &self.door {
                    door.send(to.as_deref(), msg);
                }
            }
            Cmd::Tick { ms } => self.later(ms.clamp(20, 5000), UserEvent::Emit(json!({ "ev": "tick" }))),
            Cmd::FocusUi => { let _ = self.ui.focus(); }
            cmd => self.claude_code(cmd),
        }
    }

    // --- Claude on this computer ------------------------------------------------------------

    fn claude_code(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::Check(home) if valid_id(&home.account) => self.background(move || json!({ "ev": "checked", "account": home.account, "own": home.own, "state": claude::check(&home) })),
            Cmd::Usage(home) if valid_id(&home.account) => self.background(move || json!({ "ev": "usage", "account": home.account, "answer": claude::usage(&home) })),
            Cmd::Start { id, run, start } if valid_id(&start.home.account) => match Agent::start(&start, self.output(&id, run)) {
                Ok(agent) => { self.agents.insert(id, agent); }
                Err(e) => self.emit(json!({ "ev": "ended", "id": id, "run": run, "code": -1, "error": format!("{e:#}") })),
            },
            Cmd::Terminal { id, run, task, cols, rows, start } if valid_id(&start.home.account) => match Term::start(task, &start, cols, rows, self.output(&id, run)) {
                Ok(term) => { self.terms.insert(id, term); }
                Err(e) => self.emit(json!({ "ev": "ended", "id": id, "run": run, "code": -1, "error": format!("{e:#}") })),
            },
            Cmd::Say { id, message } => {
                if let Some(agent) = self.agents.get(&id) {
                    agent.write(&message);
                }
            }
            Cmd::Keys { id, text } => {
                if let Some(term) = self.terms.get(&id) {
                    term.write(text.into_bytes());
                }
            }
            Cmd::Size { id, cols, rows } => {
                if let Some(term) = self.terms.get(&id) {
                    term.resize(cols, rows);
                }
            }
            Cmd::Stop { id } => {
                self.agents.remove(&id);
                self.terms.remove(&id);
            }
            Cmd::Pick { id, what, folder } => {
                let owner = self.shell.window.hwnd() as isize;
                self.background(move || json!({ "ev": "picked", "id": id, "what": format!("{what:?}").to_lowercase(), "paths": sys::pick(owner, what, folder.as_deref()) }));
            }
            Cmd::Chats { homes } => {
                let (index, finder) = (self.index.clone(), self.finder.clone());
                let homes: Vec<_> = homes.into_iter().filter(|h| valid_id(&h.account)).map(|h| (self.chats_dir(&h.account), h)).collect();
                self.background(move || {
                    let mut index = index.lock().unwrap_or_else(|e| e.into_inner());
                    let lists: Vec<_> = homes.iter().map(|(dir, h)| json!({ "account": h.account, "code": index.sessions(&h.dir()), "imported": chats::imported(dir) })).collect();
                    let exports = sys::downloads().map(|d| finder.lock().unwrap_or_else(|e| e.into_inner()).exports(&d)).unwrap_or_default();
                    json!({ "ev": "chats", "lists": lists, "exports": exports })
                });
            }
            Cmd::Messages { id, home, chat, helper: Some(helper), .. } if valid_id(&home.account) => self.background(move || {
                let messages = chats::helper(&home.dir(), &chat, &helper);
                json!({ "ev": "helper", "id": id, "chat": chat, "helper": helper, "messages": messages })
            }),
            Cmd::Messages { id, home, chat, imported, helper: None } if valid_id(&home.account) => {
                let dir = self.chats_dir(&home.account);
                self.background(move || {
                    let messages = if imported { chats::imported_chat(&dir, &chat) } else { chats::session(&home.dir(), &chat) };
                    let helpers = if imported { Vec::new() } else { chats::helpers(&home.dir(), &chat) };
                    json!({ "ev": "messages", "id": id, "chat": chat, "messages": messages, "helpers": helpers })
                });
            }
            Cmd::Import { account, paths } if valid_id(&account) => {
                let (dir, owner) = (self.chats_dir(&account), self.shell.window.hwnd() as isize);
                let (downloads, finder) = (sys::downloads(), self.finder.clone());
                self.background(move || {
                    let files = if paths.is_empty() {
                        sys::pick(owner, sys::Pick::Export, downloads.as_deref())
                    } else {
                        let found = downloads.map(|d| finder.lock().unwrap_or_else(|e| e.into_inner()).exports(&d)).unwrap_or_default();
                        found.into_iter().map(|e| e.path).filter(|p| paths.contains(p)).collect()
                    };
                    let (mut count, mut error) = (0, None);
                    for file in &files {
                        match chats::import(file, &dir) {
                            Ok(n) => count += n,
                            Err(e) => error = Some(format!("{}: {e:#}", file.file_name().unwrap_or_default().to_string_lossy())),
                        }
                    }
                    json!({ "ev": "imported", "account": account, "count": count, "error": error, "cancelled": files.is_empty() })
                });
            }
            Cmd::SignOut(home) if valid_id(&home.account) => self.background(move || {
                claude::sign_out(&home);
                json!({ "ev": "checked", "account": home.account, "own": home.own, "state": claude::check(&home) })
            }),
            Cmd::OpenFolder { path } => sys::open_folder(&path),
            Cmd::Reveal { path } => sys::reveal(&path),
            _ => {}
        }
    }

    // --- Accounts ---------------------------------------------------------------------------

    fn fill(&self, job: Fill) {
        let Some(p) = self.panels.get(&job.id) else { return };
        if job.focus && job.step == 0 {
            let _ = p.view.focus();
        }
        let args = json!({ "text": job.text, "prev": job.prev, "step": job.step, "since": job.since });
        let proxy = self.shell.proxy.clone();
        let _ = p.view.evaluate_script_with_callback(&format!("{}({args})", FILL.trim_end()), move |result| {
            let _ = proxy.send_event(UserEvent::Filled(job.clone(), result));
        });
    }

    fn filled(&self, mut job: Fill, result: String) {
        let result = result.trim_matches('"');
        match result {
            "selected" => {
                job.step = 1;
                self.later(80, UserEvent::Fill(job));
            }
            "ok" | "added" | "same" => {
                if job.focus {
                    if let Some(p) = self.panels.get(&job.id) {
                        let _ = p.view.focus();
                    }
                }
                self.emit(json!({ "ev": "filled", "id": job.id, "result": result, "text": job.text }));
            }
            // The page may still be loading: wait up to 14 seconds for the message box.
            _ if job.tries < 40 => {
                job.tries += 1;
                job.step = 0;
                self.later(350, UserEvent::Fill(job));
            }
            _ => self.emit(json!({ "ev": "filled", "id": job.id, "result": "nobox", "text": job.text })),
        }
    }

    /// Signs an account out on this computer. The interface has closed its chats already; erasing
    /// goes through one more view of that profile, kept out of sight.
    fn remove(&mut self, id: String) {
        let key = format!("erase-{id}");
        if !valid_id(&id) || self.panels.contains_key(&key) {
            return;
        }
        let panel = match Panel::open(&self.shell, &key, &id, "about:blank") {
            Ok(p) => p,
            Err(e) => return self.problem("Could not remove the account", format!("{e:#}")),
        };
        let (proxy, done) = (self.shell.proxy.clone(), id);
        match panel.erase(move || { let _ = proxy.send_event(UserEvent::Erased(done.clone())); }) {
            Ok(()) => { self.panels.insert(key, panel); }
            Err(e) => self.problem("Could not erase the sign-in", e),
        }
    }

    // --- The person's own phones ------------------------------------------------------------

    fn save_phones(&self) {
        if let Err(e) = self.store.save("phones.json", &self.phones) {
            self.problem("Could not save the phones", e);
        }
    }

    fn phone_list(&self) -> Vec<Value> {
        self.phones.list.iter().map(|p| json!({ "id": p.id, "name": p.name, "since": p.since, "on": self.here.contains(&p.id) })).collect()
    }

    /// The identity of this computer for its phones. Without the old one, the phones have to be connected anew.
    fn phone_key(&mut self) -> Result<iroh::SecretKey> {
        if let Some(key) = sys::unprotect(&self.phones.key).ok().and_then(|k| <[u8; 32]>::try_from(k).ok()) {
            return Ok(iroh::SecretKey::from_bytes(&key));
        }
        let key = iroh::SecretKey::generate();
        self.phones = Phones { key: sys::protect(&key.to_bytes())?, list: Vec::new() };
        self.save_phones();
        Ok(key)
    }

    fn open_door(&mut self) {
        if self.door.is_some() {
            return;
        }
        let key = match self.phone_key() {
            Ok(key) => key,
            Err(e) => return self.problem("Your phone cannot connect", e),
        };
        let proxy = self.shell.proxy.clone();
        let _guard = self.rt.enter();
        let known: Vec<_> = self.phones.list.iter().map(|p| p.id.clone()).collect();
        self.door = Some(Door::open(key, known, net(), move |e| { let _ = proxy.send_event(UserEvent::Phone(e)); }));
    }

    fn pair_phone(&mut self) {
        let key = match self.phone_key() {
            Ok(key) => key,
            Err(e) => return self.problem("No phone can be added", e),
        };
        let code = room::new_code();
        let link = format!("claudesync://pair/{code}");
        let me = Computer { id: key.public().to_string(), name: std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Computer".into()) };
        let proxy = self.shell.proxy.clone();
        let _guard = self.rt.enter();
        self.pairing = Some(Pairing::start(&code, me, net(), move |phone| { let _ = proxy.send_event(UserEvent::Paired(phone)); }));
        self.emit(json!({ "ev": "pairing", "code": code, "qr": qr(&link) }));
    }

    fn paired(&mut self, phone: Phone) {
        self.phones.list.retain(|p| p.id != phone.id);
        self.phones.list.push(phone.clone());
        self.save_phones();
        self.open_door();
        if let Some(door) = &self.door {
            door.allow(&phone.id);
        }
        self.emit(json!({ "ev": "phones", "list": self.phone_list(), "fresh": phone.name }));
    }

    fn phone_event(&mut self, event: DoorEvent) {
        match event {
            DoorEvent::Msg { id, msg } => return self.emit(json!({ "ev": "phone", "id": id, "msg": msg })),
            DoorEvent::Offline { id } => { self.here.remove(&id); }
            DoorEvent::Online { id, name } => {
                if let Some(p) = self.phones.list.iter_mut().find(|p| p.id == id) {
                    if p.name != name {
                        p.name = name;
                        self.save_phones();
                    }
                    self.here.insert(id.clone());
                    self.emit(json!({ "ev": "phone", "id": id, "msg": { "t": "online" } }));
                }
            }
        }
        self.emit(json!({ "ev": "phones", "list": self.phone_list() }));
    }

    // --- Room -------------------------------------------------------------------------------

    fn save_notes(&self) {
        if let Err(e) = self.store.save("shared.json", &self.notes) {
            self.problem("Could not save the shared prompts", e);
        }
    }

    fn send(&self, msg: Msg) {
        if let (Some((room, ..)), Some(Status::Connected { .. })) = (&self.room, &self.status) {
            room.send(msg);
        }
    }

    fn remember_and_join(&mut self, code: String, role: Role) {
        if let Some((room, ..)) = self.room.take() {
            room.leave();
        }
        match sys::protect(code.as_bytes()) {
            Ok(secret) => { let _ = self.store.save("room.json", &SavedRoom { role, code: secret }); }
            Err(e) => self.problem("The room will be forgotten when ClaudeSync closes", e),
        }
        self.join(code, role);
    }

    fn join(&mut self, code: String, role: Role) {
        self.room_no += 1;
        self.status = None;
        let (no, proxy) = (self.room_no, self.shell.proxy.clone());
        let _guard = self.rt.enter();
        let room = Room::join(&code, role, net(), move |e| { let _ = proxy.send_event(UserEvent::Room(no, e)); });
        self.emit(json!({ "ev": "room", "room": { "code": code, "role": role } }));
        self.room = Some((room, code, role));
    }

    fn room_event(&mut self, event: RoomEvent) {
        match event {
            RoomEvent::Status(status) => {
                let fresh = matches!(status, Status::Connected { .. }) && !matches!(self.status, Some(Status::Connected { .. }));
                self.status = Some(status.clone());
                if fresh {
                    // Both sides send everything they have; merging sorts out who is newer.
                    self.send(Msg::Presence(self.presence.clone()));
                    self.notes.all().for_each(|n| self.send(Msg::Note(n.clone())));
                }
                self.emit(json!({ "ev": "status", "status": status }));
            }
            RoomEvent::Msg(Msg::Note(note)) => {
                if self.notes.merge(note.clone()) {
                    self.save_notes();
                    self.emit(json!({ "ev": "notes", "notes": [note] }));
                }
            }
            RoomEvent::Msg(msg) => self.emit(json!({ "ev": "peer", "msg": msg })),
        }
    }
}
