//! Small wrappers around Windows functions.
use anyhow::{Result, anyhow};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use windows::{
    Win32::{
        Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, HLOCAL, HWND, LPARAM, LocalFree, WPARAM},
        Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData},
        System::{
            Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize},
            SystemInformation::GetTickCount,
            Threading::CreateMutexW,
        },
        UI::{
            Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
            Shell::{
                Common::COMDLG_FILTERSPEC, FILEOPENDIALOGOPTIONS, FOLDERID_Desktop, FOLDERID_Documents, FOLDERID_Downloads, FOLDERID_Programs,
                FOS_ALLOWMULTISELECT, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog, IShellItem, KF_FLAG_DEFAULT,
                SHCreateItemFromParsingName, SHGetKnownFolderPath, SIGDN_FILESYSPATH, ShellExecuteW,
            },
            WindowsAndMessaging::*,
        },
    },
    core::{GUID, HSTRING, PWSTR, w},
};

pub const TITLE: &str = "ClaudeSync";
pub const CLOSING: &str = "ClaudeSync is closing";
/// Kind of the main window. The title alone would also match an Explorer window of a folder with that name.
pub const CLASS: &str = "ClaudeSyncMain";

pub fn data_dir() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("ClaudeSync")
}

/// Opens a web or mail address in the user's normal browser. Anything else is ignored.
pub fn open_external(url: &str) {
    if ["https://", "http://", "mailto:"].iter().any(|p| url.starts_with(p)) {
        unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), None, None, SW_SHOWNORMAL) };
    }
}

/// Paths on network servers are left alone: just looking at one can send the user's Windows login there.
fn local(path: &Path) -> bool {
    path.is_absolute() && !path.as_os_str().to_string_lossy().starts_with(r"\\")
}

/// Opens a folder in Explorer.
pub fn open_folder(path: &Path) {
    if local(path) && path.is_dir() {
        unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(path.as_os_str()), None, None, SW_SHOWNORMAL) };
    }
}

/// Shows a file in its folder. The file itself is never opened, because it could be a program.
pub fn reveal(path: &Path) {
    let text = path.to_string_lossy().replace('/', r"\");
    if local(path) && path.exists() && !text.contains('"') {
        unsafe { ShellExecuteW(None, w!("open"), w!("explorer.exe"), &HSTRING::from(format!("/select,\"{text}\"")), None, SW_SHOWNORMAL) };
    }
}

fn take(text: PWSTR) -> Option<PathBuf> {
    unsafe {
        let path = text.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(text.0 as *const _));
        path
    }
}

fn known(id: &GUID) -> Option<PathBuf> {
    unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) }.ok().and_then(take)
}

pub fn desktop() -> Option<PathBuf> {
    known(&FOLDERID_Desktop)
}

pub fn start_menu() -> Option<PathBuf> {
    known(&FOLDERID_Programs)
}

/// Folders that people commonly work in.
pub fn folders() -> Vec<PathBuf> {
    [&FOLDERID_Documents, &FOLDERID_Desktop, &FOLDERID_Downloads].into_iter().filter_map(known).collect()
}

pub fn downloads() -> Option<PathBuf> {
    known(&FOLDERID_Downloads)
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Pick {
    Folder,
    Files,
    /// The ZIP file from Claude's data export.
    Export,
}

/// Windows' own window for choosing files or a folder. Blocks, so call it from its own thread.
pub fn pick(owner: isize, what: Pick, start: Option<&Path>) -> Vec<PathBuf> {
    let choose = || -> windows::core::Result<Vec<PathBuf>> {
        unsafe {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            let kind = if what == Pick::Folder { FOS_PICKFOLDERS } else { FOS_ALLOWMULTISELECT };
            dialog.SetOptions(FILEOPENDIALOGOPTIONS(dialog.GetOptions()?.0 | FOS_FORCEFILESYSTEM.0 | kind.0))?;
            dialog.SetTitle(match what {
                Pick::Folder => w!("Choose the folder Claude works in"),
                Pick::Files => w!("Choose files for Claude"),
                Pick::Export => w!("Choose the export from Claude"),
            })?;
            if what == Pick::Export {
                dialog.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: w!("Claude export"), pszSpec: w!("*.zip;*.json") }])?;
            }
            if let Some(folder) = start.filter(|p| local(p)) {
                if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(folder.as_os_str()), None) {
                    let _ = dialog.SetFolder(&item);
                }
            }
            dialog.Show(Some(HWND(owner as *mut _)))?;
            let items = dialog.GetResults()?;
            Ok((0..items.GetCount()?).filter_map(|i| items.GetItemAt(i).ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok().and_then(take)).collect())
        }
    };
    unsafe {
        let ready = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let result = choose().unwrap_or_default();
        if ready {
            CoUninitialize();
        }
        result
    }
}

pub fn ask(text: &str) -> bool {
    unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from(TITLE), MB_YESNO | MB_ICONINFORMATION) == IDYES }
}

pub fn alert(text: &str) {
    unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from(TITLE), MB_OK | MB_ICONERROR) };
}

/// Returns false when ClaudeSync is already running.
pub fn only_instance() -> bool {
    unsafe {
        let mutex = CreateMutexW(None, false, w!("Local\\ClaudeSync-single-instance"));
        let Ok(mutex) = mutex else { return true };
        if GetLastError() != ERROR_ALREADY_EXISTS {
            return true; // The handle is deliberately kept until the process ends.
        }
        let _ = CloseHandle(mutex);
        false
    }
}

/// The window of a ClaudeSync that is already open. Version 1 did not have a window class of its own.
fn running() -> Option<HWND> {
    unsafe { FindWindowW(&HSTRING::from(CLASS), None).or_else(|_| FindWindowW(w!("Window Class"), w!("ClaudeSync"))).ok() }
}

/// True while a ClaudeSync that was asked to quit still saves and closes its chats.
pub fn is_closing() -> bool {
    let mut title = [0; 64];
    let Some(hwnd) = running() else { return false };
    let length = unsafe { GetWindowTextW(hwnd, &mut title) } as usize;
    String::from_utf16_lossy(&title[..length]) == CLOSING
}

/// Asks ClaudeSync to quit. Closing its window may only hide it.
pub fn quit_message() -> u32 {
    unsafe { RegisterWindowMessageW(w!("ClaudeSync-quit")) }
}

/// Asks ClaudeSync to open its window again.
pub fn show_message() -> u32 {
    unsafe { RegisterWindowMessageW(w!("ClaudeSync-show")) }
}

/// Brings the window of a ClaudeSync that is already open to the front, also if it runs in the background.
pub fn show_running() -> bool {
    unsafe {
        let Some(hwnd) = running() else { return false };
        // It opens its own window, because it has to wake the interface in it too. Only the program that was just
        // started may come to the front, so it passes that on.
        let _ = AllowSetForegroundWindow(ASFW_ANY);
        let mut known = 0;
        if SendMessageTimeoutW(hwnd, show_message(), WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, 3000, Some(&mut known)).0 != 0 && known == 1 {
            return true;
        }
        // Versions before 2.5.1 do not know the message.
        if !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        SetForegroundWindow(hwnd).as_bool()
    }
}

/// Asks a running ClaudeSync to save and quit. Returns false if it is still open after ten seconds.
pub fn close_running() -> bool {
    unsafe {
        for i in 0..100 {
            let Some(hwnd) = running() else { return true };
            // Versions before 2.4 do not know the message, and quit when their window is closed.
            let mut known = 0;
            if i == 0 && (SendMessageTimeoutW(hwnd, quit_message(), WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, 3000, Some(&mut known)).0 == 0 || known == 0) {
                let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        false
    }
}

pub fn raise(hwnd: HWND) {
    unsafe {
        let _ = SetWindowPos(hwnd, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

/// Seconds since the last key press or mouse movement anywhere in Windows.
pub fn idle_seconds() -> u32 {
    let mut info = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    unsafe {
        if GetLastInputInfo(&mut info).as_bool() { GetTickCount().wrapping_sub(info.dwTime) / 1000 } else { 0 }
    }
}

/// Encrypts with the Windows account's own key: other users and other computers cannot read it.
pub fn protect(data: &[u8]) -> Result<Vec<u8>> {
    dpapi(data, true)
}

pub fn unprotect(data: &[u8]) -> Result<Vec<u8>> {
    dpapi(data, false)
}

fn dpapi(data: &[u8], encrypt: bool) -> Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if encrypt {
            CryptProtectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
        } else {
            CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
        }
        if out.pbData.is_null() {
            return Err(anyhow!("no data"));
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(out.pbData as *mut _)));
        Ok(bytes)
    }
}
