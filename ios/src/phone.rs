//! What the window needs from the iPhone.
use crate::Do;
use anyhow::{Context, Result};
use block2::RcBlock;
use claudesync::pocket::Pocket;
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, available, define_class, msg_send, rc::Retained, runtime::{AnyObject, ProtocolObject}};
use objc2_foundation::{NSArray, NSDictionary, NSNotification, NSNotificationCenter, NSNumber, NSObject, NSObjectProtocol, NSString, NSURL, NSURLIsExcludedFromBackupKey};
use objc2_ui_kit::{UIApplication, UIApplicationDidEnterBackgroundNotification, UIApplicationWillEnterForegroundNotification, UIBarPositioningDelegate, UIColor, UIDevice, UIImage, UIPasteboard, UITabBar, UITabBarDelegate, UITabBarItem, UIView};
use serde_json::json;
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

define_class!(
    /// Hears about taps on the bar.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "ClaudeSyncTabs"]
    #[ivars = EventLoopProxy<Do>]
    struct Tabs;
    unsafe impl NSObjectProtocol for Tabs {}
    unsafe impl UIBarPositioningDelegate for Tabs {}
    unsafe impl UITabBarDelegate for Tabs {
        #[unsafe(method(tabBar:didSelectItem:))]
        fn picked(&self, _bar: &UITabBar, item: &UITabBarItem) {
            let _ = self.ivars().send_event(Do::Tell(json!({ "ev": "tab", "tab": item.tag() })));
        }
    }
);

/// The system's own bar over the page. From iOS 26 on it is Liquid Glass; before that, the page draws a similar one.
pub struct Bar {
    bar: Retained<UITabBar>,
    items: Vec<Retained<UITabBarItem>>,
    /// The bar itself does not keep it alive.
    _tabs: Retained<Tabs>,
}

impl Bar {
    pub fn new(page: &WebView, proxy: &EventLoopProxy<Do>) -> Option<Bar> {
        if !available!(ios = 26.0) {
            return None;
        }
        #[cfg(any(target_abi = "sim", target_env = "sim"))]
        if std::env::var("CLAUDESYNC_GLASS").is_ok_and(|g| g == "page") {
            return None;
        }
        let main = MainThreadMarker::new()?;
        let view = page.webview();
        let parent: Retained<UIView> = unsafe { msg_send![&*view, superview] };
        let tabs = Tabs::alloc(main).set_ivars(proxy.clone());
        let tabs: Retained<Tabs> = unsafe { msg_send![super(tabs), init] };
        let items: Vec<_> = [("Chats", "bubble.left.and.bubble.right"), ("Task board", "note.text"), ("Past chats", "clock")].iter().enumerate().map(|(i, (title, image))| {
            let image = UIImage::systemImageNamed(&NSString::from_str(image));
            UITabBarItem::initWithTitle_image_tag(UITabBarItem::alloc(main), Some(&NSString::from_str(title)), image.as_deref(), i as isize)
        }).collect();
        let bar = UITabBar::new(main);
        bar.setItems(Some(&NSArray::from_retained_slice(&items)));
        bar.setSelectedItem(Some(&items[0]));
        bar.setDelegate(Some(ProtocolObject::from_ref(&*tabs)));
        unsafe { bar.setTintColor(Some(&UIColor::colorWithRed_green_blue_alpha(0.94, 0.55, 0.41, 1.0))) };
        bar.setAlpha(0.0);
        bar.setUserInteractionEnabled(false);
        parent.addSubview(&bar);
        bar.setTranslatesAutoresizingMaskIntoConstraints(false);
        for edge in [
            bar.leadingAnchor().constraintEqualToAnchor(&parent.leadingAnchor()),
            bar.trailingAnchor().constraintEqualToAnchor(&parent.trailingAnchor()),
            bar.bottomAnchor().constraintEqualToAnchor(&parent.bottomAnchor()),
        ] {
            edge.setActive(true);
        }
        Some(Bar { bar, items, _tabs: tabs })
    }

    /// `badge` counts the chats that wait for an OK.
    pub fn show(&self, shown: bool, tab: usize, badge: u64) {
        let Some(main) = MainThreadMarker::new() else { return };
        if let Some(item) = self.items.get(tab) {
            self.bar.setSelectedItem(Some(item));
        }
        self.items[0].setBadgeValue((badge > 0).then(|| NSString::from_str(&badge.to_string())).as_deref());
        self.bar.setUserInteractionEnabled(shown);
        let bar = self.bar.clone();
        UIView::animateWithDuration_animations(0.18, &RcBlock::new(move || bar.setAlpha(if shown { 1.0 } else { 0.0 })), main);
    }

    /// For the test in the simulator, where nobody can tap: is the bar what a finger would hit there, and does a tap arrive?
    #[cfg(any(target_abi = "sim", target_env = "sim"))]
    pub fn press(&self, tab: usize) -> bool {
        let Some(parent) = self.bar.superview() else { return false };
        let frame = self.bar.frame();
        let mut at = frame.origin;
        // The items stand close together in the middle; the outer ones may not reach the edges.
        at.x += frame.size.width * (0.5 + (tab as f64 - 1.0) * 0.25);
        at.y += 26.0;
        let hit = parent.hitTest_withEvent(at, None);
        println!("bar at {:?}, a tap at {:.0},{:.0} hits it: {}", frame, at.x, at.y, hit.as_ref().is_some_and(|v| v.isDescendantOfView(&self.bar)));
        let _: () = unsafe { msg_send![&*self._tabs, tabBar: &*self.bar, didSelectItem: &*self.items[tab]] };
        hit.is_some_and(|v| v.isDescendantOfView(&self.bar))
    }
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
