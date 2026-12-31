//! Finds newer versions of ClaudeSync among its releases on GitHub, and downloads them. Nothing about the person or
//! this computer is sent. What was downloaded is only used if it has the fingerprint that GitHub gives for it.
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path, time::Duration};
use url::Url;

const SOURCE: &str = "https://api.github.com/repos/ClaudeSync/ClaudeSync/releases/latest";
pub const SETUP: &str = "ClaudeSync-Setup.exe";
const APP: &str = "ClaudeSync.ipa";
/// Nothing we ever publish is as large as this.
const MOST: u64 = 200 << 20;

/// The newest release.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Release {
    pub version: String,
    /// Its page, with what is new.
    pub page: String,
    /// The files come a few minutes after the release itself.
    #[serde(skip)]
    pub setup: Option<File>,
    pub ipa: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct File {
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

/// What is remembered from one start to the next.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Plan {
    /// The person does not want updates.
    pub off: bool,
    /// Downloaded, and put in place at the next start.
    pub ready: Option<Ready>,
    /// How often that did not work.
    pub failed: u32,
    /// The version before this one, until this one has shown that it works.
    pub from: Option<String>,
    pub starts: u32,
    /// A version that did not start here. It is not tried again.
    pub skip: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ready {
    pub version: String,
    pub sha256: String,
}

fn number(version: &str) -> Option<[u64; 3]> {
    let mut parts = version.strip_prefix('v').unwrap_or(version).split('.').map(|p| (p.bytes().all(|b| b.is_ascii_digit())).then(|| p.parse().ok()).flatten());
    let all = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(all)
}

/// False as well if one of them is not a version like 2.6.0.
pub fn newer(this: &str, than: &str) -> bool {
    matches!((number(this), number(than)), (Some(a), Some(b)) if a > b)
}

pub fn fingerprint(bytes: &[u8]) -> String {
    data_encoding::HEXLOWER.encode(&Sha256::digest(bytes))
}

/// For tests on this computer the releases may come from this computer, and from nowhere else.
fn source() -> String {
    let own = std::env::var("CLAUDESYNC_UPDATES").ok().filter(|u| Url::parse(u).is_ok_and(|u| is_here(&u)));
    own.unwrap_or_else(|| SOURCE.into())
}
fn is_here(url: &Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("127.0.0.1")
}
fn allowed(url: &Url, test: bool) -> bool {
    let host = url.host_str().unwrap_or_default();
    test && is_here(url) || url.scheme() == "https" && (host == "github.com" || host == "api.github.com" || host.ends_with(".githubusercontent.com"))
}

fn client(test: bool) -> Result<reqwest::Client> {
    // The same encryption that iroh brings along. The one that replaces it would need a C compiler and an assembler.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let follow = reqwest::redirect::Policy::custom(move |next| {
        if next.previous().len() > 5 || !allowed(next.url(), test) { next.stop() } else { next.follow() }
    });
    Ok(reqwest::Client::builder().user_agent("ClaudeSync").redirect(follow).connect_timeout(Duration::from_secs(20)).read_timeout(Duration::from_secs(60)).build()?)
}

fn read(answer: &Value) -> Result<Release> {
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    let version = text(&answer["tag_name"]).trim_start_matches('v').to_string();
    if number(&version).is_none() {
        bail!("the newest release has no version number");
    }
    let page = text(&answer["html_url"]);
    let files = answer["assets"].as_array().map(Vec::as_slice).unwrap_or_default();
    let file = |name: &str| files.iter().find(|f| f["name"] == name && f["state"] == "uploaded");
    let setup = file(SETUP).and_then(|f| {
        let sha256 = text(&f["digest"]).strip_prefix("sha256:")?.to_ascii_lowercase();
        Some(File { url: text(&f["browser_download_url"]), size: f["size"].as_u64()?, sha256 }).filter(|f| f.sha256.len() == 64 && f.size <= MOST)
    });
    Ok(Release { version, page, setup, ipa: file(APP).is_some() })
}

/// Asks GitHub for the newest release.
pub async fn look() -> Result<Release> {
    let from = source();
    let answer = client(from != SOURCE)?.get(&from).header("Accept", "application/vnd.github+json").timeout(Duration::from_secs(40)).send().await
        .context("GitHub could not be reached")?;
    if !answer.status().is_success() {
        bail!("GitHub answered with {}", answer.status().as_u16());
    }
    read(&serde_json::from_slice(&answer.bytes().await?)?)
}

/// Downloads a file. It is only at `to` when it is complete and is the right one.
pub async fn fetch(file: &File, to: &Path) -> Result<()> {
    let test = source() != SOURCE;
    if !allowed(&Url::parse(&file.url)?, test) {
        bail!("the download is not on GitHub");
    }
    let mut answer = client(test)?.get(&file.url).send().await.context("the download did not start")?;
    if !answer.status().is_success() {
        bail!("GitHub answered with {}", answer.status().as_u16());
    }
    let part = to.with_extension("part");
    if let Some(dir) = to.parent() {
        fs::create_dir_all(dir)?;
    }
    let got = async {
        let (mut out, mut sum, mut size) = (fs::File::create(&part)?, Sha256::new(), 0);
        while let Some(bytes) = answer.chunk().await.context("the download broke off")? {
            size += bytes.len() as u64;
            if size > file.size {
                bail!("the download is larger than it should be");
            }
            sum.update(&bytes);
            out.write_all(&bytes).context("the download could not be saved. Is the disk full?")?;
        }
        if data_encoding::HEXLOWER.encode(&sum.finalize()) != file.sha256 {
            bail!("the download is damaged");
        }
        out.sync_all()?;
        Ok(())
    }.await;
    if let Err(e) = got.and_then(|()| Ok(fs::rename(&part, to)?)) {
        let _ = fs::remove_file(&part);
        return Err(e);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{io::{Read, Write}, net::TcpListener};

    #[test]
    fn versions() {
        assert!(newer("2.6.0", "2.5.1") && newer("v2.10.0", "2.9.9") && newer("3.0.0", "2.99.99"));
        for (a, b) in [("2.5.1", "2.5.1"), ("2.5.0", "2.5.1"), ("2.6", "2.5.1"), ("2.6.0-beta", "2.5.1"), ("", "2.5.1"), ("2.6.0.1", "2.5.1"), ("+2.6.0", "2.5.1"), ("9.9.9", "?")] {
            assert!(!newer(a, b), "{a} {b}");
        }
    }

    #[test]
    fn only_from_github() {
        let ok = |u: &str, test| allowed(&Url::parse(u).unwrap(), test);
        assert!(ok("https://github.com/a/b", false) && ok("https://release-assets.githubusercontent.com/x", false));
        for bad in ["http://github.com/a", "https://github.com.evil.example/a", "https://evilgithubusercontent.com/a", "https://github.com@evil.example/", "http://127.0.0.1:1/"] {
            assert!(!ok(bad, false), "{bad}");
        }
        assert!(ok("http://127.0.0.1:1/", true) && !ok("http://localhost.evil.example/", true));
    }

    #[test]
    fn a_release_without_its_files() {
        let file = |name: &str| json!({ "name": name, "state": "uploaded", "size": 5, "digest": format!("sha256:{}", "a".repeat(64)), "browser_download_url": "https://github.com/x" });
        let release = |assets: Value| read(&json!({ "tag_name": "v2.6.0", "html_url": "https://github.com/p", "assets": assets })).unwrap();
        assert_eq!(release(json!([])), Release { version: "2.6.0".into(), page: "https://github.com/p".into(), setup: None, ipa: false });
        let both = release(json!([file(SETUP), file(APP)]));
        assert!(both.setup.is_some() && both.ipa);
        let mut bare = file(SETUP);
        bare["digest"] = Value::Null;
        assert!(release(json!([bare])).setup.is_none(), "without a fingerprint it is not used");
        assert!(read(&json!({ "message": "Not Found" })).is_err());
    }

    /// Answers every request with the same bytes.
    fn serve(body: &'static [u8]) -> String {
        let at = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file", at.local_addr().unwrap());
        std::thread::spawn(move || for stream in at.incoming() {
            let mut stream = stream.unwrap();
            let _ = stream.read(&mut [0; 4096]);
            let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = stream.write_all(body);
        });
        url
    }

    #[test]
    fn only_the_right_file_arrives() {
        let url = serve(b"the new version");
        // No other test reads or writes the environment.
        unsafe { std::env::set_var("CLAUDESYNC_UPDATES", &url) };
        let dir = std::env::temp_dir().join(format!("claudesync-update-{}", std::process::id()));
        let to = dir.join("new.exe");
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let good = File { url, size: 15, sha256: fingerprint(b"the new version") };
        for bad in [File { sha256: fingerprint(b"another"), ..good.clone() }, File { size: 3, ..good.clone() }, File { url: "https://example.com/x".into(), ..good.clone() }] {
            assert!(rt.block_on(fetch(&bad, &to)).is_err());
            assert!(!to.exists() && !to.with_extension("part").exists());
        }
        rt.block_on(fetch(&good, &to)).unwrap();
        assert_eq!(fs::read(&to).unwrap(), b"the new version");
        fs::remove_dir_all(dir).unwrap();
    }
}
