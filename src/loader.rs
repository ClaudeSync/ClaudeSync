//! Microsoft's WebView2Loader.dll travels inside the exe, so Windows cannot connect its functions when
//! the program starts. These stand-ins, which the linker picks up under the real names, pass each call on
//! to the unpacked DLL.
use std::{ffi::c_void, mem::transmute, os::windows::ffi::OsStrExt, path::Path, sync::OnceLock};

use anyhow::Result;
use windows::{
    Win32::{
        Foundation::HMODULE,
        System::LibraryLoader::{GetProcAddress, LoadLibraryW},
    },
    core::{PCSTR, PCWSTR},
};

static DLL: OnceLock<usize> = OnceLock::new();

/// Writes the DLL next to the app's data and loads it. Must run before anything else uses WebView2.
pub fn load(dir: &Path) -> Result<()> {
    let bytes = include_bytes!("../vendor/webview2/WebView2Loader.dll");
    let path = dir.join("WebView2Loader.dll");
    if std::fs::read(&path).ok().as_deref() != Some(bytes) {
        std::fs::write(&path, bytes)?;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let module = unsafe { LoadLibraryW(PCWSTR(wide.as_ptr()))? };
    let _ = DLL.set(module.0 as usize);
    Ok(())
}

fn find(name: &'static [u8]) -> Option<unsafe extern "system" fn() -> isize> {
    unsafe { GetProcAddress(HMODULE(*DLL.get()? as *mut c_void), PCSTR(name.as_ptr())) }
}

/// HRESULT_FROM_WIN32(ERROR_PROC_NOT_FOUND)
const NOT_FOUND: i32 = 0x8007_007F_u32 as i32;

macro_rules! forward {
    ($($name:ident($($arg:ident),*);)*) => {$(
        #[unsafe(no_mangle)]
        extern "system" fn $name($($arg: *mut c_void),*) -> i32 {
            type Real = unsafe extern "system" fn($(forward!(@ptr $arg)),*) -> i32;
            match find(concat!(stringify!($name), "\0").as_bytes()) {
                Some(real) => unsafe { transmute::<_, Real>(real)($($arg),*) },
                None => NOT_FOUND,
            }
        }
        // The pointer through which calls into a DLL normally go.
        const _: () = {
            #[used]
            #[unsafe(export_name = concat!("__imp_", stringify!($name)))]
            static IMPORT: extern "system" fn($(forward!(@ptr $arg)),*) -> i32 = $name;
        };
    )*};
    (@ptr $arg:ident) => { *mut c_void };
}

forward! {
    CompareBrowserVersions(a, b, result);
    CreateCoreWebView2Environment(done);
    CreateCoreWebView2EnvironmentWithOptions(browser, data, options, done);
    GetAvailableCoreWebView2BrowserVersionString(browser, version);
    GetAvailableCoreWebView2BrowserVersionStringWithOptions(browser, options, version);
}
