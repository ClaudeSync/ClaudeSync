//! Embeds icon, manifest and version information into the Windows executable.
use std::{env, path::Path, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=res");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("resources.o");
    let tool = if cfg!(windows) { "windres" } else { "x86_64-w64-mingw32-windres" };
    let ok = Command::new(tool).args(["-I", "res", "res/app.rc", "-O", "coff", "-o"]).arg(&out).status();
    assert!(ok.is_ok_and(|s| s.success()), "{tool} failed");
    println!("cargo:rustc-link-arg-bins={}", out.display());
}
