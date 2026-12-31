//! One chat panel: a browser view inside its account's profile. Every account has its own cookies,
//! storage and cache; several chats of the same account share them.
use crate::{app::{Shell, UserEvent}, sys};
use anyhow::{Context, Result};
use claudesync::policy::{self, Action};
use std::{cell::{Cell, RefCell}, collections::HashSet, rc::Rc};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_SHIFT, VK_TAB},
    core::{HSTRING, Interface, PWSTR, w},
};
use wry::{
    MemoryUsageLevel, NewWindowResponse, PermissionKind, PermissionResponse, Rect, WebView, WebViewBuilder,
    WebViewBuilderExtWindows, WebViewExtWindows,
    dpi::{LogicalPosition, LogicalSize},
};

/// What a panel reports; `kind` and `value` go to the interface unchanged.
#[derive(Debug)]
pub struct Report {
    pub kind: &'static str,
    pub value: String,
}

pub struct Panel {
    pub view: WebView,
    pub url: Rc<RefCell<String>>,
    shown: bool,
    bounds: (i32, i32, i32, i32),
}

fn string(read: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut p = PWSTR::null();
    match read(&mut p) {
        Ok(()) => take_pwstr(p),
        Err(_) => String::new(),
    }
}

impl Panel {
    pub fn open(shell: &Shell, id: &str, account: &str, start: &str) -> Result<Panel> {
        let url = Rc::new(RefCell::new(start.to_string()));
        let proxy = shell.proxy.clone();
        let report = {
            let id = id.to_string();
            move |kind: &'static str, value: String| {
                let _ = proxy.send_event(UserEvent::Panel(id.clone(), Report { kind, value }));
            }
        };

        let view = WebViewBuilder::new()
            .with_environment(shell.env.clone())
            .with_profile_name(format!("acct-{account}"))
            .with_theme(wry::Theme::Dark)
            .with_bounds(rect(0, 0, 400, 300))
            .with_visible(false)
            .with_focused(false)
            .with_background_color((38, 38, 36, 255))
            .with_navigation_handler({
                let url = url.clone();
                move |to| match policy::navigate(&url.borrow(), &to) {
                    Action::Allow => true,
                    Action::External => {
                        sys::open_external(&to);
                        false
                    }
                    Action::Block => false,
                }
            })
            .with_new_window_req_handler({
                let (url, proxy, id) = (url.clone(), shell.proxy.clone(), id.to_string());
                move |to, _| {
                    // A chat opened "in a new tab" stays in its own panel.
                    if policy::is_claude(&to) {
                        let _ = proxy.send_event(UserEvent::Load(id.clone(), to));
                        return NewWindowResponse::Deny;
                    }
                    match policy::popup(&url.borrow(), &to) {
                        Action::Allow => return NewWindowResponse::Allow,
                        Action::External => sys::open_external(&to),
                        Action::Block => {}
                    }
                    NewWindowResponse::Deny
                }
            })
            // Dictation and image paste ask through the browser's own prompt; the rest is not needed.
            .with_permission_handler(|kind| match kind {
                PermissionKind::Microphone | PermissionKind::ClipboardRead => PermissionResponse::Default,
                _ => PermissionResponse::Deny,
            })
            .with_document_title_changed_handler({
                let report = report.clone();
                move |title| report("title", title)
            })
            .with_url(start)
            .build_as_child(&shell.window)
            .context("could not open the chat panel")?;

        watch(&view, url.clone(), report, shell)?;
        Ok(Panel { view, url, shown: false, bounds: (0, 0, 0, 0) })
    }

    pub fn place(&mut self, x: i32, y: i32, w: i32, h: i32) {
        if self.bounds != (x, y, w, h) {
            self.bounds = (x, y, w, h);
            let _ = self.view.set_bounds(rect(x, y, w, h));
        }
        if !self.shown {
            self.shown = true;
            let _ = self.view.set_memory_usage_level(MemoryUsageLevel::Normal);
            let _ = self.view.set_visible(true);
            sys::raise(self.view.hwnd());
        }
    }

    /// `long` is false for the short moments while a dialog is open or a border is being dragged.
    pub fn hide(&mut self, long: bool) {
        if self.shown {
            self.shown = false;
            let _ = self.view.set_visible(false);
        }
        if long {
            let _ = self.view.set_memory_usage_level(MemoryUsageLevel::Low);
        }
    }

    /// Signs the account out on this computer by erasing everything its profile holds.
    pub fn erase(&self, done: impl Fn() + 'static) -> Result<()> {
        unsafe {
            let profile: ICoreWebView2Profile2 = self.view.webview().cast::<ICoreWebView2_13>()?.Profile()?.cast()?;
            profile.ClearBrowsingDataAll(&ClearBrowsingDataCompletedHandler::create(Box::new(move |_| {
                done();
                Ok(())
            })))?;
        }
        Ok(())
    }

    /// Removes the empty profile folder as well, where the installed WebView2 can do that.
    pub fn delete_profile(&self) {
        unsafe {
            let _ = self.view.webview().cast::<ICoreWebView2_13>().and_then(|v| v.Profile())
                .and_then(|p| p.cast::<ICoreWebView2Profile8>()).and_then(|p| p.Delete());
        }
    }
}

pub fn rect(x: i32, y: i32, w: i32, h: i32) -> Rect {
    Rect { position: LogicalPosition::new(x, y).into(), size: LogicalSize::new(w.max(1), h.max(1)).into() }
}

/// Ctrl+Tab jumps between panels no matter which one has the keyboard.
pub fn watch_keys(view: &WebView, shell: &Shell) -> Result<()> {
    let proxy = shell.proxy.clone();
    let mut token = 0i64;
    unsafe {
        view.controller().add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let (mut kind, mut key) = (COREWEBVIEW2_KEY_EVENT_KIND::default(), 0u32);
                args.KeyEventKind(&mut kind)?;
                args.VirtualKey(&mut key)?;
                if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && key == VK_TAB.0 as u32 && GetKeyState(VK_CONTROL.0 as i32) < 0 {
                    args.SetHandled(true)?;
                    let _ = proxy.send_event(UserEvent::NextPanel { back: GetKeyState(VK_SHIFT.0 as i32) < 0 });
                }
                Ok(())
            })),
            &mut token,
        )?;
    }
    Ok(())
}

/// Observes the panel from the outside: address, keyboard focus, crashes, and the start and end of
/// answers (from the browser's network events). Nothing is added to Claude's page for this.
fn watch(view: &WebView, url: Rc<RefCell<String>>, report: impl Fn(&'static str, String) + Clone + 'static, shell: &Shell) -> Result<()> {
    watch_keys(view, shell)?;
    let core = view.webview();
    let mut token = 0i64;
    unsafe {
        core.add_SourceChanged(
            &SourceChangedEventHandler::create(Box::new({
                let report = report.clone();
                move |core, _| {
                    if let Some(core) = core {
                        let now = string(|p| core.Source(p));
                        *url.borrow_mut() = now.clone();
                        report("url", now);
                    }
                    Ok(())
                }
            })),
            &mut token,
        )?;
        let newest = Rc::new(Cell::new(0u64));
        core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new({
                let newest = newest.clone();
                move |_, args| {
                    let mut id = 0;
                    if let Some(args) = args {
                        args.NavigationId(&mut id)?;
                    }
                    newest.set(id);
                    Ok(())
                }
            })),
            &mut token,
        )?;
        core.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new({
                let report = report.clone();
                move |_, args| {
                    if let Some(args) = args {
                        let (mut ok, mut error, mut id) = (Default::default(), COREWEBVIEW2_WEB_ERROR_STATUS::default(), 0);
                        args.IsSuccess(&mut ok)?;
                        args.WebErrorStatus(&mut error)?;
                        args.NavigationId(&mut id)?;
                        // A page load that another one replaced is not a failure.
                        if id == newest.get() && (ok.as_bool() || error != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED) {
                            report("loaded", if ok.as_bool() { "ok" } else { "failed" }.into());
                        }
                    }
                    Ok(())
                }
            })),
            &mut token,
        )?;
        core.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new({
                let report = report.clone();
                move |_, args| {
                    let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                    if let Some(args) = args {
                        args.ProcessFailedKind(&mut kind)?;
                    }
                    // Helper processes (graphics, network) restart by themselves.
                    if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                        report("crashed", String::new());
                    }
                    Ok(())
                }
            })),
            &mut token,
        )?;
        view.controller().add_GotFocus(
            &FocusChangedEventHandler::create(Box::new({
                let report = report.clone();
                move |_, _| {
                    report("focus", String::new());
                    Ok(())
                }
            })),
            &mut token,
        )?;

        let running: Rc<RefCell<HashSet<String>>> = Default::default();
        for event in ["Network.requestWillBeSent", "Network.responseReceived", "Network.loadingFinished", "Network.loadingFailed"] {
            let (running, report) = (running.clone(), report.clone());
            core.GetDevToolsProtocolEventReceiver(&HSTRING::from(event))?.add_DevToolsProtocolEventReceived(
                &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut running = running.borrow_mut();
                    let starting = event == "Network.requestWillBeSent";
                    if !starting && running.is_empty() {
                        return Ok(());
                    }
                    let json = string(|p| args.ParameterObjectAsJson(p));
                    if starting && !json.contains("completion") {
                        return Ok(());
                    }
                    let Ok(data) = serde_json::from_str::<serde_json::Value>(&json) else { return Ok(()) };
                    let id = data["requestId"].as_str().unwrap_or_default().to_string();
                    if starting {
                        let post = data["request"]["method"] == "POST";
                        if post && policy::is_completion(data["request"]["url"].as_str().unwrap_or_default()) && running.insert(id) {
                            report("sent", String::new());
                        }
                    } else if running.contains(&id) {
                        if event == "Network.responseReceived" {
                            if data["response"]["status"] == 429 {
                                running.remove(&id);
                                report("limited", String::new());
                            }
                        } else {
                            running.remove(&id);
                            report("done", String::new());
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
        }
        // Keep no copies of what is sent or received.
        core.CallDevToolsProtocolMethod(
            w!("Network.enable"),
            w!(r#"{"maxTotalBufferSize":0,"maxResourceBufferSize":0,"maxPostDataSize":0}"#),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(()))),
        )?;
    }
    Ok(())
}
