//! What the window needs from the system, on Linux.
use crate::Do;
use anyhow::Result;
use claudesync::pocket::Pocket;
use std::{path::PathBuf, sync::Arc};
use tao::{event_loop::EventLoopProxy, platform::unix::WindowExtUnix, window::Window};
use wry::{WebView, WebViewBuilder, WebViewBuilderExtUnix};

/// Tests steer it through its input: scripts for the page, "sleep", "wake", or an address that the camera has read.
pub fn build(builder: WebViewBuilder, window: &Window, proxy: &EventLoopProxy<Do>) -> Result<WebView> {
    let proxy = proxy.clone();
    std::thread::spawn(move || for line in std::io::stdin().lines().map_while(Result::ok) { let _ = proxy.send_event(Do::Run(line)); });
    Ok(builder.build_gtk(window.default_vbox().unwrap())?)
}
/// Only the iPhone has one. Here the page draws the bar itself.
pub struct Bar;
impl Bar {
    pub fn new(_: &WebView, _: &EventLoopProxy<Do>) -> Option<Bar> { None }
    pub fn show(&self, _: bool, _: usize, _: u64) {}
}

pub fn open(url: &str) { println!("open {url}") }
pub fn copy(text: &str) { println!("copy {text}") }
pub fn name() -> String { "Preview".into() }
pub fn folder() -> Result<PathBuf> { Ok(std::env::var("CLAUDESYNC_FOLDER").map(Into::into).unwrap_or_else(|_| std::env::temp_dir().join("claudesync-preview"))) }
/// A window on a desktop does not sleep.
pub fn watch_screen(_: &Arc<Pocket>) {}
