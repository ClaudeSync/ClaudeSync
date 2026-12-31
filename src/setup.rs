//! The installer and uninstaller: a small window in ClaudeSync's own style. The program that is started
//! from the download is the same one that gets installed, so there is nothing else to unpack.
use crate::{app::asset, sys};
use anyhow::{Context, Result, bail};
use claudesync::{store::Store, update::{self, Plan}};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{borrow::Cow, fs, path::{Path, PathBuf}, process::Command, thread, time::Duration};
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::{Icon, Theme, WindowBuilder},
};
use windows::{
    Win32::System::{
        Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, IPersistFile},
        Registry::*,
    },
    Win32::UI::Shell::{IShellLinkW, ShellLink},
    core::{HSTRING, Interface},
};
use wry::{NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows, http::Response};

pub const PORTABLE: &str = "--portable";
pub const UNINSTALL: &str = "--uninstall";
/// Not the name of the main window, which other copies look for.
const TITLE: &str = "ClaudeSync Setup";
const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\ClaudeSync";
const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum Cmd {
    Ready,
    Install { desktop: bool, menu: bool },
    /// Starts the installed program.
    Open,
    /// Starts this copy without installing anything.
    Portable,
    Uninstall { data: bool },
    Close,
}

enum UserEvent {
    Ui(Cmd),
    Done(Result<()>),
}

fn folder() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("Programs").join("ClaudeSync")
}

fn program() -> PathBuf {
    folder().join("ClaudeSync.exe")
}

/// True when the running program is the installed one.
pub fn is_installed_copy() -> bool {
    let real = |p: PathBuf| p.canonicalize().ok();
    std::env::current_exe().ok().and_then(real).is_some_and(|exe| real(program()) == Some(exe))
}

/// What is remembered about updates, and where a new version waits for the next start.
pub const PLAN: &str = "update.json";
pub fn waiting(store: &Store) -> PathBuf {
    store.dir().join("update").join(update::SETUP)
}
fn aside(name: &str) -> PathBuf {
    folder().join(name)
}

/// Puts a program in the place of the running one, which stays next to it as `away`. A running program cannot be
/// overwritten, but it can be renamed.
fn trade(new: &Path, away: &Path) -> Result<()> {
    let _ = fs::remove_file(away);
    fs::rename(program(), away).context("the program could not be moved aside")?;
    if let Err(e) = fs::rename(new, program()) {
        fs::rename(away, program()).context("the program is now called ClaudeSync.old")?;
        return Err(e).context("the new version could not be put in place");
    }
    Ok(())
}

fn put_in_place(store: &Store, sha256: &str) -> Result<()> {
    let bytes = fs::read(waiting(store)).context("the new version is gone")?;
    if update::fingerprint(&bytes) != sha256 {
        bail!("the new version is damaged");
    }
    let new = aside("ClaudeSync.new");
    fs::write(&new, &bytes)?;
    trade(&new, &aside("ClaudeSync.old"))
}

/// Before anything else is open: brings in a version that was downloaded, or goes back to the one before if the new one
/// does not start. True if the program has changed, and has to be started again.
pub fn renew() -> bool {
    let Ok(store) = Store::open(sys::data_dir()) else { return false };
    let Some(old) = store.load::<Plan>(PLAN) else { return false };
    let mut plan = old.clone();
    let mut changed = false;
    if plan.from.is_some() {
        // The interface takes this away as soon as it is there.
        plan.starts += 1;
        if plan.starts > 2 {
            changed = trade(&aside("ClaudeSync.old"), &aside("ClaudeSync.bad")).is_ok();
            plan = Plan { off: plan.off, skip: Some(VERSION.into()), ..Plan::default() };
        }
    } else if let Some(ready) = plan.ready.clone() {
        if !update::newer(&ready.version, VERSION) {
            plan.ready = None;
        } else if put_in_place(&store, &ready.sha256).is_ok() {
            changed = true;
            plan = Plan { off: plan.off, from: Some(VERSION.into()), skip: plan.skip, ..Plan::default() };
        } else {
            // A virus scanner may hold the file for a moment. If it goes on, the file is fetched again.
            plan.failed += 1;
            if plan.failed > 2 {
                plan = Plan { ready: None, failed: 0, ..plan };
            }
        }
        if plan.ready.is_none() {
            let _ = fs::remove_file(waiting(&store));
        }
    }
    if plan != old {
        let _ = store.save(PLAN, &plan);
    }
    changed
}

/// Goes back at once, when the person has seen that the new version does not start.
pub fn give_up() -> bool {
    let Ok(store) = Store::open(sys::data_dir()) else { return false };
    let Some(plan) = store.load::<Plan>(PLAN).filter(|p| p.from.is_some() && is_installed_copy()) else { return false };
    let _ = store.save(PLAN, &Plan { starts: 2, ..plan });
    renew()
}

/// This version works: the one before it can go, and Windows' list of programs shows the right number.
pub fn settled() {
    for name in ["ClaudeSync.old", "ClaudeSync.bad"] {
        let _ = fs::remove_file(aside(name));
    }
    if is_installed_copy() && installed_version().is_some_and(|v| v != VERSION) {
        let _ = set_text("DisplayVersion", VERSION);
        if let Ok(file) = fs::metadata(program()) {
            let _ = set_number("EstimatedSize", file.len() as u32 / 1024);
        }
    }
}

fn installed_version() -> Option<String> {
    if !program().is_file() {
        return None;
    }
    let mut text = [0u16; 64];
    let mut size = size_of_val(&text) as u32;
    unsafe { RegGetValueW(HKEY_CURRENT_USER, &HSTRING::from(KEY), &HSTRING::from("DisplayVersion"), RRF_RT_REG_SZ, None, Some(text.as_mut_ptr().cast()), Some(&mut size)) }.ok().ok()?;
    Some(String::from_utf16_lossy(&text).trim_end_matches('\0').to_string())
}

fn set_text(name: &str, value: &str) -> Result<()> {
    let data: Vec<u16> = value.encode_utf16().chain([0]).collect();
    set(name, REG_SZ, data.as_ptr().cast(), size_of_val(&data[..]))
}

fn set_number(name: &str, value: u32) -> Result<()> {
    set(name, REG_DWORD, (&value as *const u32).cast(), 4)
}

fn set(name: &str, kind: REG_VALUE_TYPE, data: *const std::ffi::c_void, size: usize) -> Result<()> {
    unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(KEY), &HSTRING::from(name), kind.0, Some(data), size as u32) }.ok()?;
    Ok(())
}

fn shortcut(at: &Path) -> Result<()> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(program().as_os_str()))?;
        link.SetWorkingDirectory(&HSTRING::from(folder().as_os_str()))?;
        link.SetDescription(&HSTRING::from("Claude accounts and chats side by side"))?;
        link.cast::<IPersistFile>()?.Save(&HSTRING::from(at.as_os_str()), true)?;
    }
    Ok(())
}

fn links() -> [Option<PathBuf>; 2] {
    [sys::desktop(), sys::start_menu()].map(|p| p.map(|p| p.join("ClaudeSync.lnk")))
}

fn install(desktop: bool, menu: bool) -> Result<()> {
    if !sys::close_running() {
        bail!("ClaudeSync is still open. Close it, then try again.");
    }
    let bytes = fs::read(std::env::current_exe()?).context("the setup file could not be read")?;
    fs::create_dir_all(folder()).context("the folder could not be created")?;
    // The new file is complete before it takes the place of the old one.
    let new = folder().join("ClaudeSync.new");
    fs::write(&new, &bytes).context("the program could not be saved. Is the disk full?")?;
    let mut tries = 0;
    while let Err(e) = fs::rename(&new, program()) {
        tries += 1;
        if tries > 20 {
            let _ = fs::remove_file(&new);
            return Err(e).context("the old version could not be replaced. Restart the computer and try again");
        }
        thread::sleep(Duration::from_millis(250));
    }
    let [on_desktop, in_menu] = links();
    for (wanted, link) in [(desktop, on_desktop), (menu, in_menu)] {
        if let (true, Some(link)) = (wanted, link) {
            shortcut(&link).with_context(|| format!("the shortcut {} could not be created", link.display()))?;
        }
    }
    let exe = program().display().to_string();
    set_text("DisplayName", "ClaudeSync")?;
    set_text("DisplayVersion", VERSION)?;
    set_text("Publisher", "ClaudeSync (unofficial, not affiliated with Anthropic)")?;
    set_text("DisplayIcon", &exe)?;
    set_text("InstallLocation", &folder().display().to_string())?;
    set_text("UninstallString", &format!("\"{exe}\" {UNINSTALL}"))?;
    set_number("EstimatedSize", bytes.len() as u32 / 1024)?;
    set_number("NoModify", 1)?;
    set_number("NoRepair", 1)?;
    Ok(())
}

fn uninstall(data: bool) -> Result<()> {
    if !sys::close_running() {
        bail!("ClaudeSync is still open. Close it, then try again.");
    }
    // A running program cannot be deleted, but it can be moved out of the way.
    if is_installed_copy() {
        let away = std::env::temp_dir().join(format!("ClaudeSync-removed-{}.exe", std::process::id()));
        fs::rename(program(), &away).or_else(|_| fs::rename(program(), folder().with_extension("removed"))).context("the program is still in use")?;
    } else if program().exists() {
        fs::remove_file(program()).context("the program is still in use")?;
    }
    for link in links().into_iter().flatten() {
        let _ = fs::remove_file(link);
    }
    for name in ["ClaudeSync.new", "ClaudeSync.old", "ClaudeSync.bad"] {
        let _ = fs::remove_file(aside(name));
    }
    let _ = fs::remove_dir_all(sys::data_dir().join("update"));
    let _ = fs::remove_dir(folder());
    unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(KEY)) }.ok()?;
    if data {
        // The browser engine needs a moment to let go of its files.
        for i in 0.. {
            match fs::remove_dir_all(sys::data_dir()) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    if i > 40 {
                        return Err(e).with_context(|| format!("ClaudeSync is removed, but some files are left in {}", sys::data_dir().display()));
                    }
                    thread::sleep(Duration::from_millis(250));
                }
                _ => break,
            }
        }
    }
    Ok(())
}

/// Shows the window. Never returns once it is open.
pub fn run(remove: bool) -> Result<()> {
    let temp = std::env::temp_dir().join("ClaudeSync-setup");
    fs::create_dir_all(&temp)?;
    crate::loader::load(&temp).context("the browser component could not be loaded")?;
    if !crate::app::has_browser() {
        return Ok(());
    }
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let (width, height) = (760.0, 500.0);
    let mut window = WindowBuilder::new()
        .with_title(TITLE)
        .with_theme(Some(Theme::Dark))
        .with_background_color((31, 30, 29, 255))
        .with_inner_size(LogicalSize::new(width, height))
        .with_resizable(false)
        .with_maximizable(false)
        .with_window_icon(Icon::from_rgba(include_bytes!("../res/icon-64.rgba").to_vec(), 64, 64).ok());
    if let Some(screen) = event_loop.primary_monitor() {
        let size = screen.size().to_logical::<f64>(screen.scale_factor());
        window = window.with_position(LogicalPosition::new(((size.width - width) / 2.0).max(0.0), ((size.height - height) / 2.0).max(0.0)));
    }
    let window = window.build(&event_loop)?;
    let proxy = event_loop.create_proxy();
    let mut context = WebContext::new(Some(temp.join("browser")));
    let ui = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color((31, 30, 29, 255))
        .with_custom_protocol("app".into(), |_, request| {
            let (status, kind, body) = asset(request.uri().path()).map_or((404, "text/plain", &b"not found"[..]), |(kind, body)| (200, kind, body));
            Response::builder().status(status).header("Content-Type", kind).header("Content-Security-Policy", crate::app::CSP).body(Cow::Borrowed(body)).unwrap()
        })
        .with_navigation_handler(|to| to.starts_with("http://app.localhost/") || to.starts_with("app://"))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_ipc_handler({
            let proxy = proxy.clone();
            move |request| {
                if let Ok(cmd) = serde_json::from_str(request.body()) {
                    let _ = proxy.send_event(UserEvent::Ui(cmd));
                }
            }
        })
        .with_browser_accelerator_keys(false)
        .with_default_context_menus(false)
        .with_url("app://localhost/setup.html")
        .build(&window)?;

    event_loop.run(move |event, _, flow| {
        let _context = &context;
        *flow = ControlFlow::Wait;
        let emit = |event: Value| { let _ = ui.evaluate_script(&format!("window.receive&&receive({event})")); };
        let start = |exe: std::io::Result<PathBuf>, args: &[&str]| exe.and_then(|exe| Command::new(exe).args(args).spawn()).map(|_| ());
        let work = |job: Box<dyn FnOnce() -> Result<()> + Send>| {
            let proxy = proxy.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(700)); // Too fast to see would look like nothing happened.
                let _ = proxy.send_event(UserEvent::Done(job()));
            });
        };
        match event {
            Event::UserEvent(UserEvent::Ui(cmd)) => match cmd {
                Cmd::Ready => emit(json!({ "ev": "setup", "remove": remove, "version": VERSION, "installed": installed_version(), "folder": folder() })),
                Cmd::Install { desktop, menu } => work(Box::new(move || install(desktop, menu))),
                Cmd::Uninstall { data } => work(Box::new(move || uninstall(data))),
                Cmd::Open | Cmd::Portable => {
                    let started = if matches!(cmd, Cmd::Open) { start(Ok(program()), &[]) } else { start(std::env::current_exe(), &[PORTABLE]) };
                    match started {
                        Ok(()) => *flow = ControlFlow::Exit,
                        Err(e) => emit(json!({ "ev": "failed", "message": e.to_string() })),
                    }
                }
                Cmd::Close => *flow = ControlFlow::Exit,
            },
            Event::UserEvent(UserEvent::Done(result)) => emit(match result {
                Ok(()) => json!({ "ev": "done" }),
                Err(e) => json!({ "ev": "failed", "message": format!("{e:#}") }),
            }),
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *flow = ControlFlow::Exit,
            _ => {}
        }
    })
}
