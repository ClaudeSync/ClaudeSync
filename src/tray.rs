//! The icon next to the clock. It is there as long as ClaudeSync runs, so also while its window is closed.
use crate::{app::UserEvent, sys};
use tao::event_loop::EventLoopProxy;
use windows::{
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::{Shell::*, WindowsAndMessaging::*},
    },
    core::{HSTRING, PCWSTR, w},
};

/// What Windows sends when something happens to the icon.
const ICON: u32 = WM_APP + 71;
/// The icon was chosen with the keyboard.
const KEY_SELECT: u32 = NIN_SELECT | NINF_KEY;
const OPEN: usize = 1;
const QUIT: usize = 2;

struct Ears {
    proxy: EventLoopProxy<UserEvent>,
    /// Sent when Windows' taskbar has started again and forgot all icons.
    taskbar: u32,
    quit: u32,
    show: u32,
}

pub struct Tray {
    window: HWND,
    pub shown: bool,
}

impl Tray {
    pub fn new(window: isize, proxy: EventLoopProxy<UserEvent>) -> Tray {
        let mut tray = Tray { window: HWND(window as *mut _), shown: false };
        // Lives as long as the program.
        let ears = Box::leak(Box::new(Ears { proxy, taskbar: unsafe { RegisterWindowMessageW(w!("TaskbarCreated")) }, quit: sys::quit_message(), show: sys::show_message() }));
        unsafe {
            let _ = SetWindowSubclass(tray.window, Some(listen), 1, ears as *const Ears as usize);
        }
        tray.add();
        tray
    }

    fn data(&self) -> NOTIFYICONDATAW {
        NOTIFYICONDATAW { cbSize: size_of::<NOTIFYICONDATAW>() as u32, hWnd: self.window, uID: 1, ..Default::default() }
    }

    pub fn add(&mut self) {
        let mut data = self.data();
        data.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
        data.uCallbackMessage = ICON;
        put(&mut data.szTip, sys::TITLE);
        unsafe {
            if let Ok(program) = GetModuleHandleW(None) {
                let size = GetSystemMetrics(SM_CXSMICON);
                if let Ok(icon) = LoadImageW(Some(HINSTANCE(program.0)), PCWSTR(1 as *const u16), IMAGE_ICON, size, size, LR_SHARED) {
                    data.hIcon = HICON(icon.0);
                }
            }
            self.shown = Shell_NotifyIconW(NIM_ADD, &data).as_bool() || (self.shown && Shell_NotifyIconW(NIM_MODIFY, &data).as_bool());
            data.Anonymous.uVersion = NOTIFYICON_VERSION_4;
            let _ = Shell_NotifyIconW(NIM_SETVERSION, &data);
        }
    }

    /// A notification of Windows. A click on it opens the window.
    pub fn say(&self, text: &str) {
        let mut data = self.data();
        data.uFlags = NIF_INFO | NIF_SHOWTIP;
        data.dwInfoFlags = NIIF_USER | NIIF_RESPECT_QUIET_TIME;
        put(&mut data.szInfoTitle, sys::TITLE);
        put(&mut data.szInfo, text);
        unsafe {
            let _ = Shell_NotifyIconW(NIM_MODIFY, &data);
        }
    }

    pub fn remove(&mut self) {
        self.shown = false;
        unsafe {
            let _ = Shell_NotifyIconW(NIM_DELETE, &self.data());
        }
    }
}

/// Copies as much of the text as fits, never half a character, and ends it with a zero.
fn put(to: &mut [u16], text: &str) {
    let mut at = 0;
    for c in text.chars() {
        let mut two = [0; 2];
        let units = c.encode_utf16(&mut two);
        if at + units.len() >= to.len() {
            break;
        }
        to[at..at + units.len()].copy_from_slice(units);
        at += units.len();
    }
    to[at] = 0;
}

unsafe extern "system" fn listen(window: HWND, message: u32, w: WPARAM, l: LPARAM, _: usize, ears: usize) -> LRESULT {
    let ears = unsafe { &*(ears as *const Ears) };
    let tell = |event| { let _ = ears.proxy.send_event(event); };
    match message {
        ICON => match l.0 as u32 & 0xffff {
            NIN_SELECT | KEY_SELECT | NIN_BALLOONUSERCLICK => tell(UserEvent::Show),
            WM_CONTEXTMENU => match unsafe { menu(window) } {
                OPEN => tell(UserEvent::Show),
                QUIT => tell(UserEvent::Leave),
                _ => {}
            },
            _ => {}
        },
        // Something else has made the window visible, such as an older ClaudeSync that was started a second time.
        // WM_SHOWWINDOW would not do: Windows leaves it out when a maximized window is shown in its normal size.
        WM_WINDOWPOSCHANGED if unsafe { (*(l.0 as *const WINDOWPOS)).flags }.contains(SWP_SHOWWINDOW) => tell(UserEvent::Shown),
        m if m == ears.taskbar && m != 0 => tell(UserEvent::Taskbar),
        m if m == ears.quit && m != 0 => {
            tell(UserEvent::Leave);
            return LRESULT(1);
        }
        // ClaudeSync was started a second time.
        m if m == ears.show && m != 0 => {
            tell(UserEvent::Show);
            return LRESULT(1);
        }
        _ => {}
    }
    unsafe { DefSubclassProc(window, message, w, l) }
}

unsafe fn menu(window: HWND) -> usize {
    unsafe {
        let Ok(menu) = CreatePopupMenu() else { return 0 };
        let _ = AppendMenuW(menu, MF_STRING, OPEN, &HSTRING::from("Open ClaudeSync"));
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, None);
        let _ = AppendMenuW(menu, MF_STRING, QUIT, &HSTRING::from("Quit ClaudeSync"));
        let _ = SetMenuDefaultItem(menu, OPEN as u32, 0);
        let mut at = POINT::default();
        let _ = GetCursorPos(&mut at);
        // Without this, a click elsewhere would not close the menu.
        let _ = SetForegroundWindow(window);
        let picked = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN, at.x, at.y, None, window, None);
        let _ = PostMessageW(Some(window), WM_NULL, WPARAM(0), LPARAM(0));
        let _ = DestroyMenu(menu);
        picked.0 as usize
    }
}
