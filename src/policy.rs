//! Which addresses an account panel may show, and what to do with every other link.
use url::Url;

pub const HOME: &str = "https://claude.ai/new";

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Action {
    /// Load it in the panel (or in a sign-in popup that belongs to the panel).
    Allow,
    /// Hand it to the user's normal browser.
    External,
    Block,
}

/// Identity providers that Claude's sign-in page sends people to.
const SIGN_IN_HOSTS: &[&str] = &[
    "accounts.google.com",
    "appleid.apple.com",
    "login.microsoftonline.com",
    "login.live.com",
];

pub fn is_claude(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some("claude.ai") && u.port().is_none())
}

/// True while the account is on a page where nobody is signed in yet.
pub fn is_sign_in(url: &str) -> bool {
    is_claude(url)
        && Url::parse(url).is_ok_and(|u| {
            let first = u.path_segments().and_then(|mut s| s.next()).unwrap_or("").to_string();
            matches!(first.as_str(), "login" | "magic-link" | "sso-callback" | "logout" | "onboarding" | "signup" | "oauth")
        })
}

fn is_sign_in_host(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|h| SIGN_IN_HOSTS.contains(&h))
}

fn external(url: &Url) -> Action {
    match url.scheme() {
        "https" | "http" | "mailto" => Action::External,
        _ => Action::Block,
    }
}

/// The panel itself wants to go to `to`. `from` is the page it shows now.
pub fn navigate(from: &str, to: &str) -> Action {
    if to == "about:blank" || is_claude(to) {
        return Action::Allow;
    }
    let Ok(url) = Url::parse(to) else { return Action::Block };
    // Company single sign-on can pass through any host, so follow https while signing in.
    let signing_in = !is_claude(from) || is_sign_in(from);
    if is_sign_in_host(&url) || (signing_in && url.scheme() == "https") || (signing_in && is_claude_code(&url)) {
        return Action::Allow;
    }
    external(&url)
}

/// Claude Code, waiting on this computer for the end of its sign-in.
fn is_claude_code(url: &Url) -> bool {
    url.scheme() == "http" && matches!(url.host_str(), Some("localhost" | "127.0.0.1")) && url.path() == "/callback"
}

/// The panel wants a new window for `to`.
pub fn popup(from: &str, to: &str) -> Action {
    let signing_in = !is_claude(from) || is_sign_in(from);
    if to.is_empty() || to == "about:blank" {
        return if signing_in { Action::Allow } else { Action::Block };
    }
    let Ok(url) = Url::parse(to) else { return Action::Block };
    if is_sign_in_host(&url) || (signing_in && url.scheme() == "https") {
        return Action::Allow;
    }
    external(&url)
}

/// Address of the request Claude's page makes when a message has been submitted.
pub fn is_completion(url: &str) -> bool {
    is_claude(url)
        && Url::parse(url).is_ok_and(|u| {
            let p = u.path();
            p.contains("/chat_conversations/") && (p.ends_with("/completion") || p.ends_with("/retry_completion"))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_real_site_is_claude() {
        assert!(is_claude("https://claude.ai/new"));
        for bad in ["http://claude.ai/", "https://claude.ai.evil.com/", "https://evil.com/?claude.ai", "https://claude.ai:8443/", "https://claude.ai@evil.com/", ""] {
            assert!(!is_claude(bad), "{bad}");
        }
    }

    #[test]
    fn links_in_answers_leave_the_app() {
        let chat = "https://claude.ai/chat/1";
        assert_eq!(navigate(chat, "https://example.com/"), Action::External);
        assert_eq!(navigate(chat, "https://claude.ai/chat/2"), Action::Allow);
        assert_eq!(navigate(chat, "file:///C:/Windows/win.ini"), Action::Block);
        assert_eq!(navigate(chat, "ms-settings:foo"), Action::Block);
        assert_eq!(popup(chat, "https://example.com/"), Action::External);
        assert_eq!(popup(chat, "javascript:alert(1)"), Action::Block);
    }

    #[test]
    fn sign_in_can_leave_and_come_back() {
        let login = "https://claude.ai/login?returnTo=%2Fnew";
        assert!(is_sign_in(login) && !is_sign_in("https://claude.ai/new"));
        assert_eq!(popup(login, "https://accounts.google.com/gsi/select"), Action::Allow);
        assert_eq!(navigate(login, "https://sso.company.com/x"), Action::Allow);
        assert_eq!(navigate("https://sso.company.com/x", "https://claude.ai/sso-callback"), Action::Allow);
        assert_eq!(navigate(login, "http://insecure.com/"), Action::External);
        let code = "https://claude.ai/oauth/authorize?code=true";
        assert_eq!(navigate(code, "http://localhost:5123/callback?code=1"), Action::Allow);
        assert_eq!(navigate(code, "http://localhost:5123/other"), Action::External);
        assert_eq!(navigate("https://claude.ai/chat/1", "http://localhost:5123/callback"), Action::External);
    }

    #[test]
    fn completion_requests() {
        assert!(is_completion("https://claude.ai/api/organizations/a/chat_conversations/b/completion"));
        assert!(is_completion("https://claude.ai/api/organizations/a/chat_conversations/b/retry_completion"));
        assert!(!is_completion("https://claude.ai/api/organizations/a/chat_conversations/b"));
        assert!(!is_completion("https://evil.com/chat_conversations/b/completion"));
    }
}
