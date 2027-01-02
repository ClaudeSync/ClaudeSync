//! The iPhone app: one window with the phone's interface in it, and the connection to the person's computer.
//! On Linux the same program opens as a small window, to look at the interface without an iPhone.
use anyhow::Result;
use claudesync::{pocket::Pocket, room::Net};
use serde_json::{Value, json};
use std::{borrow::Cow, sync::Arc};
use tao::{event::{Event, StartCause}, event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget}, window::{Window, WindowBuilder}};
use wry::{NewWindowResponse, WebView, WebViewBuilder, http::Response};

#[cfg_attr(target_os = "ios", path = "phone.rs")]
#[cfg_attr(not(target_os = "ios"), path = "preview.rs")]
mod sys;

const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; font-src 'self'; connect-src 'self'";

enum Do {
    /// Something for the interface.
    Tell(Value),
    /// Something from the interface.
    Asked(String),
    /// iOS has ended the page to save memory, or it has crashed.
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    Reload,
    /// A line of a test.
    #[cfg(not(target_os = "ios"))]
    Run(String),
}

fn asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    const JS: &str = "text/javascript; charset=utf-8";
    const CSS: &str = "text/css; charset=utf-8";
    Some(match path {
        "/" | "/index.html" => ("text/html; charset=utf-8", include_bytes!("../ui/index.html")),
        "/pocket.css" => (CSS, include_bytes!("../ui/pocket.css")),
        "/pocket.js" => (JS, include_bytes!("../ui/pocket.js")),
        "/style.css" => (CSS, include_bytes!("../../ui/style.css")),
        "/critter.js" => (JS, include_bytes!("../../ui/critter.js")),
        "/dom.js" => (JS, include_bytes!("../../ui/dom.js")),
        "/markdown.js" => (JS, include_bytes!("../../ui/markdown.js")),
        "/menu.js" => (JS, include_bytes!("../../ui/menu.js")),
        "/modes.js" => (JS, include_bytes!("../../ui/modes.js")),
        "/video.js" => (JS, include_bytes!("../../ui/video.js")),
        "/stickies.js" => (JS, include_bytes!("../../ui/stickies.js")),
        "/usage.js" => (JS, include_bytes!("../../ui/usage.js")),
        "/workshop.js" => (JS, include_bytes!("../../ui/workshop.js")),
        "/fonts/sans.woff2" => ("font/woff2", include_bytes!("../../ui/fonts/sans.woff2")),
        "/fonts/sans-ext.woff2" => ("font/woff2", include_bytes!("../../ui/fonts/sans-ext.woff2")),
        "/fonts/serif.woff2" => ("font/woff2", include_bytes!("../../ui/fonts/serif.woff2")),
        _ => return None,
    })
}

struct App {
    _window: Window,
    page: WebView,
    /// The system's own bar at the bottom, where it is made of glass.
    bar: Option<sys::Bar>,
    ready: bool,
    /// A code that came in before the page was there.
    code: Option<String>,
}

impl App {
    fn new(target: &EventLoopWindowTarget<Do>, proxy: &EventLoopProxy<Do>) -> Result<App> {
        let window = WindowBuilder::new().with_title("ClaudeSync");
        // On the iPhone the window is as large as the screen, but only if nobody asks for a size.
        #[cfg(not(target_os = "ios"))]
        let window = window.with_inner_size(tao::dpi::LogicalSize::new(390.0, 844.0));
        let window = window.build(target)?;
        let asked = proxy.clone();
        let builder = WebViewBuilder::new()
            .with_background_color((31, 30, 29, 255))
            .with_custom_protocol("app".into(), |_, request| {
                let (status, kind, body) = match asset(request.uri().path()) {
                    Some((kind, body)) => (200, kind, body),
                    None => (404, "text/plain", &b"not found"[..]),
                };
                Response::builder().status(status).header("Content-Type", kind).header("Content-Security-Policy", CSP).body(Cow::Borrowed(body)).unwrap()
            })
            .with_navigation_handler(|to| to.starts_with("app://"))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_ipc_handler(move |request| { let _ = asked.send_event(Do::Asked(request.into_body())); })
            .with_url("app://localhost/index.html");
        let page = sys::build(builder, &window, proxy)?;
        let bar = sys::Bar::new(&page, proxy);
        Ok(App { _window: window, page, bar, ready: false, code: None })
    }

    fn tell(&self, event: &Value) {
        let _ = self.page.evaluate_script(&format!("receive({event})"));
    }

    fn asked(&mut self, pocket: &Pocket, text: &str) {
        let ask: Value = serde_json::from_str(text).unwrap_or_default();
        let field = |name: &str| ask[name].as_str().unwrap_or_default();
        match field("cmd") {
            "open" if ["https://", "http://"].iter().any(|s| field("url").starts_with(s)) => sys::open(field("url")),
            "copy" => sys::copy(field("text")),
            // Only the tests in the simulator use this.
            "log" => println!("{}", field("text")),
            "bar" => if let Some(bar) = &self.bar {
                bar.show(ask["shown"] == true, ask["tab"].as_u64().unwrap_or(0) as usize, ask["badge"].as_u64().unwrap_or(0));
            },
            #[cfg(any(target_abi = "sim", target_env = "sim"))]
            "press" => println!("{}", if self.bar.as_ref().is_some_and(|b| b.press(ask["tab"].as_u64().unwrap_or(0) as usize)) { "ok   the bar takes the tap" } else { "FAIL the bar does not take the tap" }),
            "ready" => {
                if self.bar.is_some() {
                    self.tell(&json!({ "ev": "native" }));
                }
                pocket.command(text);
                if !std::mem::replace(&mut self.ready, true) && let Some(code) = self.code.take() {
                    self.tell(&json!({ "ev": "code", "code": code }));
                }
                #[cfg(any(target_abi = "sim", target_env = "sim", target_os = "linux"))]
                if let Some(script) = std::env::var("CLAUDESYNC_SCRIPT").ok().and_then(|f| std::fs::read_to_string(f).ok()) {
                    let _ = self.page.evaluate_script(&script);
                }
            }
            _ => { pocket.command(text); }
        }
    }

    fn opened(&mut self, url: &str) {
        let Some(code) = Pocket::code_of(url) else { return };
        if self.ready { self.tell(&json!({ "ev": "code", "code": code })) } else { self.code = Some(code) }
    }
}

fn main() -> Result<()> {
    let events = EventLoopBuilder::<Do>::with_user_event().build();
    let proxy = events.create_proxy();
    let net = Net { relay: std::env::var("CLAUDESYNC_RELAY").ok().and_then(|r| r.parse().ok()) };
    let tell = proxy.clone();
    let pocket = Arc::new(Pocket::new(sys::folder()?, &sys::name(), net, move |event| { let _ = tell.send_event(Do::Tell(event)); })?);
    sys::watch_screen(&pocket);
    let mut app: Option<App> = None;
    events.run(move |event, target, flow| {
        *flow = ControlFlow::Wait;
        match (event, &mut app) {
            (Event::NewEvents(StartCause::Init), none) => match App::new(target, &proxy) {
                Ok(new) => *none = Some(new),
                Err(e) => eprintln!("could not open the window: {e:#}"),
            },
            (Event::UserEvent(Do::Tell(event)), Some(app)) => app.tell(&event),
            (Event::UserEvent(Do::Asked(text)), Some(app)) => app.asked(&pocket, &text),
            (Event::UserEvent(Do::Reload), Some(app)) => { let _ = app.page.reload(); }
            #[cfg(not(target_os = "ios"))]
            (Event::UserEvent(Do::Run(line)), Some(app)) => match line.as_str() {
                "sleep" => pocket.sleep(),
                "wake" => pocket.wake(),
                url if url.starts_with("claudesync:") => app.opened(url),
                script => { let _ = app.page.evaluate_script(script); }
            },
            (Event::Opened { urls }, Some(app)) => urls.iter().for_each(|u| app.opened(u.as_str())),
            // iOS can take the window of a sleeping app away to save memory. When the app comes back, it asks for a new one.
            #[cfg(target_os = "ios")]
            (Event::WindowEvent { event: tao::event::WindowEvent::Destroyed, .. }, app) => *app = None,
            #[cfg(target_os = "ios")]
            (Event::SceneRequested { .. }, app) => *app = App::new(target, &proxy).ok(),
            #[cfg(not(target_os = "ios"))]
            (Event::WindowEvent { event: tao::event::WindowEvent::CloseRequested, .. }, _) => *flow = ControlFlow::Exit,
            _ => {}
        }
    })
}
