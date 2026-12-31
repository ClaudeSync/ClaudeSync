#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![cfg_attr(windows, no_main)]

#[cfg(windows)]
mod app;
#[cfg(windows)]
mod claude;
#[cfg(windows)]
mod loader;
#[cfg(windows)]
mod panel;
#[cfg(windows)]
mod setup;
#[cfg(windows)]
mod sys;
#[cfg(windows)]
mod tray;

/// Replaces the start function that Rust normally generates. That one has no unwind data with the GNU
/// toolchain, and the browser component, which walks the stack while starting, can crash on it.
#[cfg(windows)]
#[unsafe(no_mangle)]
extern "C" fn main(_argc: i32, _argv: *const *const u8) -> i32 {
    app::main();
    0
}

#[cfg(not(windows))]
fn main() {
    eprintln!("ClaudeSync is a Windows app. Build it with: cargo build --release --target x86_64-pc-windows-gnu");
}
