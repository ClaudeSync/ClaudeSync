//! What the window needs from the iPhone.
use crate::Do;
use anyhow::{Context, Result};
use block2::RcBlock;
use claudesync::pocket::Pocket;
use objc2::{MainThreadMarker, msg_send, rc::Retained, runtime::AnyObject};
use objc2_foundation::{NSDictionary, NSNotification, NSNotificationCenter, NSNumber, NSString, NSURL, NSURLIsExcludedFromBackupKey};
use objc2_ui_kit::{UIApplication, UIApplicationDidEnterBackgroundNotification, UIApplicationWillEnterForegroundNotification, UIDevice, UIPasteboard};
use std::{path::PathBuf, ptr::NonNull, sync::Arc};
use tao::{event_loop::EventLoopProxy, window::Window};
use wry::{WebView, WebViewBuilder, WebViewBuilderExtDarwin, WebViewExtIOS};

pub fn build(builder: WebViewBuilder, window: &Window, proxy: &EventLoopProxy<Do>) -> Result<WebView> {
    let proxy = proxy.clone();
    let page = builder.with_on_web_content_process_terminate_handler(move || { let _ = proxy.send_event(Do::Reload); }).build(window)?;
    // The page itself keeps clear of the notch and the bar at the bottom. 2 is "never" of the scroll view's own way.
    unsafe {
        let view = page.webview();
        let scroll: Retained<AnyObject> = msg_send![&*view, scrollView];
        let _: () = msg_send![&*scroll, setContentInsetAdjustmentBehavior: 2isize];
    }
    Ok(page)
}

pub fn open(url: &str) {
    let (Some(main), Some(url)) = (MainThreadMarker::new(), NSURL::URLWithString(&NSString::from_str(url))) else { return };
    unsafe { UIApplication::sharedApplication(main).openURL_options_completionHandler(&url, &NSDictionary::new(), None) };
}

pub fn copy(text: &str) {
    unsafe { UIPasteboard::generalPasteboard().setString(Some(&NSString::from_str(text))) };
}

/// "iPhone" or "iPad". The name that the person gave it is not shown to apps.
pub fn name() -> String {
    MainThreadMarker::new().map_or("iPhone".into(), |main| UIDevice::currentDevice(main).model().to_string())
}

/// The app's own folder. It stays out of backups: the key in it belongs to this phone alone.
pub fn folder() -> Result<PathBuf> {
    let folder = PathBuf::from(std::env::var("HOME").context("no home folder")?).join("Library/Application Support/ClaudeSync");
    std::fs::create_dir_all(&folder)?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(&folder.to_string_lossy()));
    unsafe { url.setResourceValue_forKey_error(Some(&NSNumber::new_bool(true)), NSURLIsExcludedFromBackupKey) }.ok();
    Ok(folder)
}

/// iOS stops the network of an app that is not on the screen. The connection ends cleanly and comes back with the app.
/// (Only losing the focus, as when iOS asks for a permission, is not enough to end it.)
pub fn watch_screen(pocket: &Arc<Pocket>) {
    let center = NSNotificationCenter::defaultCenter();
    for (name, awake) in unsafe { [(UIApplicationDidEnterBackgroundNotification, false), (UIApplicationWillEnterForegroundNotification, true)] } {
        let pocket = pocket.clone();
        let block = RcBlock::new(move |_: NonNull<NSNotification>| if awake { pocket.wake() } else { pocket.sleep() });
        // The app listens as long as it runs.
        std::mem::forget(unsafe { center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block) });
    }
}
