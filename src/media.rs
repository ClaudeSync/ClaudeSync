//! Pictures and videos on this computer, for the previews in a chat. Only the program's own window can ask for them, only
//! by a full path on a local drive, and only for kinds of files that are shown as they are.
use std::{fs::File, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}};

/// Videos are read in parts of this size; the player asks for the next one. Pictures come in one piece.
const PART: u64 = 2 << 20;
const MAX_PICTURE: u64 = 60 << 20;

#[derive(Debug, PartialEq)]
pub struct Answer {
    pub status: u16,
    pub kind: &'static str,
    /// For a part: "bytes first-last/length".
    pub range: Option<String>,
    pub body: Vec<u8>,
}

/// What kind of file this is, by its name.
pub fn kind(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "mp4" | "m4v" | "mov" => "video/mp4",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        _ => return None,
    })
}

/// The file that `/media?p=…` asks for. Network addresses are refused: opening one would tell it who is asking.
pub fn wanted(query: &str) -> Option<PathBuf> {
    let path = PathBuf::from(url::form_urlencoded::parse(query.as_bytes()).find(|(k, _)| k == "p")?.1.into_owned());
    let text = path.to_string_lossy().replace('/', "\\");
    (path.is_absolute() && !text.starts_with(r"\\")).then_some(path)
}

/// "bytes=5-" or "bytes=5-9" or "bytes=-5", for a file of this length.
fn part(range: &str, length: u64) -> Option<(u64, u64)> {
    let (from, to) = range.trim().strip_prefix("bytes=")?.split(',').next()?.trim().split_once('-')?;
    let (from, to) = match (from.parse::<u64>().ok(), to.parse::<u64>().ok()) {
        (Some(from), to) => (from, to.unwrap_or(u64::MAX)),
        (None, Some(last)) if last > 0 => (length.saturating_sub(last), u64::MAX),
        _ => return None,
    };
    let to = to.min(length.saturating_sub(1)).min(from.saturating_add(PART - 1));
    (from <= to && from < length).then_some((from, to))
}

pub fn answer(query: &str, range: Option<&str>) -> Answer {
    let none = |status| Answer { status, kind: "text/plain", range: None, body: Vec::new() };
    let Some((path, kind)) = wanted(query).and_then(|p| kind(&p).map(|k| (p, k))) else { return none(404) };
    let read = || -> std::io::Result<Answer> {
        let mut file = File::open(&path)?;
        let about = file.metadata()?;
        let length = about.len();
        if !about.is_file() || length == 0 {
            return Ok(none(404));
        }
        let video = kind.starts_with("video/");
        let (from, to) = match range.map(|r| part(r, length)) {
            Some(Some(part)) => part,
            Some(None) => return Ok(Answer { range: Some(format!("bytes */{length}")), ..none(416) }),
            None if video => (0, length.min(PART) - 1),
            None if length > MAX_PICTURE => return Ok(none(413)),
            None => (0, length - 1),
        };
        let mut body = Vec::with_capacity((to - from + 1) as usize);
        file.seek(SeekFrom::Start(from))?;
        file.take(to - from + 1).read_to_end(&mut body)?;
        let whole = range.is_none() && !video;
        Ok(Answer { status: if whole { 200 } else { 206 }, kind, range: (!whole).then(|| format!("bytes {from}-{to}/{length}")), body })
    };
    read().unwrap_or_else(|_| none(404))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(path: &Path) -> String {
        url::form_urlencoded::Serializer::new(String::new()).append_pair("p", path.to_str().unwrap()).finish()
    }

    #[test]
    fn pictures_whole_and_videos_in_parts() {
        let dir = std::env::temp_dir().join(format!("claudesync-media-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (picture, video, secret) = (dir.join("a b+c&ü.PNG"), dir.join("v.mp4"), dir.join("secret.txt"));
        std::fs::write(&picture, b"picture").unwrap();
        std::fs::write(&video, vec![7u8; PART as usize + 10]).unwrap();
        std::fs::write(&secret, b"no").unwrap();

        assert_eq!(answer(&query(&picture), None), Answer { status: 200, kind: "image/png", range: None, body: b"picture".to_vec() });
        let first = answer(&query(&video), Some("bytes=0-"));
        assert_eq!((first.status, first.body.len() as u64, first.range.as_deref()), (206, PART, Some("bytes 0-2097151/2097162")));
        let last = answer(&query(&video), Some("bytes=2097152-"));
        assert_eq!((last.status, last.body.len(), last.range.as_deref()), (206, 10, Some("bytes 2097152-2097161/2097162")));
        assert_eq!(answer(&query(&video), Some("bytes=-4")).body.len(), 4);
        for bad in ["bytes=9999999-", "bytes=5-2", "bytes=-0", "x", "bytes=a-b"] {
            assert_eq!(answer(&query(&video), Some(bad)).status, 416, "{bad}");
        }
        // Nothing but pictures and videos, and nothing that is not there.
        assert_eq!(answer(&query(&secret), None).status, 404);
        assert_eq!(answer(&query(&dir.join("gone.png")), None).status, 404);
        assert_eq!(answer(&query(&dir), None).status, 404);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn no_network_and_no_relative_paths() {
        for bad in [r"\\server\share\a.png", "//server/share/a.png", r"\\?\C:\a.png", r"\/server/a.png", "a.png", r"..\a.png", ""] {
            assert_eq!(wanted(&query(Path::new(bad))), None, "{bad}");
        }
        assert_eq!(wanted("x=1"), None);
    }
}
