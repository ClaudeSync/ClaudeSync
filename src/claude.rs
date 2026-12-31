//! Claude Code on this computer. ClaudeSync starts the program people install from Anthropic, unchanged,
//! in one of two ways: talking to it in its own message format (the app style) or inside a terminal (the
//! terminal style). Signing in happens inside Claude Code; ClaudeSync never sees or stores those keys.
use crate::sys;
use anyhow::{Context, Result, anyhow, bail};
use claudesync::chats;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    ffi::{OsStr, OsString, c_void},
    io::{BufRead, BufReader, Read, Write},
    os::windows::{ffi::OsStrExt, io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, atomic::{AtomicBool, Ordering}, mpsc},
    thread,
    time::{Duration, Instant},
};
use windows::{
    Win32::{
        Foundation::{CloseHandle, HANDLE},
        Storage::FileSystem::{ReadFile, WriteFile},
        System::{
            Console::{COORD, ClosePseudoConsole, CreatePseudoConsole, HPCON, ResizePseudoConsole},
            JobObjects::*,
            Pipes::CreatePipe,
            Threading::*,
        },
    },
    core::{PCWSTR, PWSTR},
};

/// Which sign-in a chat uses: the account's own, kept in ClaudeSync's folder, or the one that Claude Code
/// already has on this computer.
#[derive(Clone, Debug, Deserialize)]
pub struct Home {
    pub account: String,
    pub own: bool,
}

impl Home {
    pub fn dir(&self) -> PathBuf {
        if self.own {
            return own_dir(&self.account);
        }
        std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| profile().join(".claude"))
    }

    /// The environment for Claude Code. Keys that would bill an API account instead of using the
    /// subscription are left out, and so are the marks of another Claude Code that started ClaudeSync.
    fn env(&self) -> BTreeMap<OsString, OsString> {
        let mut env: BTreeMap<OsString, OsString> = std::env::vars_os().collect();
        for name in ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] {
            env.retain(|k, _| !k.eq_ignore_ascii_case(name));
        }
        if self.own {
            env.retain(|k, _| !k.eq_ignore_ascii_case("CLAUDE_CONFIG_DIR"));
            env.insert("CLAUDE_CONFIG_DIR".into(), self.dir().into());
        }
        env
    }
}

pub fn own_dir(account: &str) -> PathBuf {
    sys::data_dir().join("claude").join(account)
}

fn profile() -> PathBuf {
    std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_default()
}

/// Finds the installed program. Only full paths count, so a file in the chosen folder is never started by mistake.
pub fn find() -> Option<PathBuf> {
    let var = |name: &str| std::env::var_os(name).map(PathBuf::from).unwrap_or_default();
    let mut places = vec![profile().join(r".local\bin\claude.exe"), var("LOCALAPPDATA").join(r"Microsoft\WinGet\Links\claude.exe")];
    places.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).map(|p| p.join("claude.exe")));
    places.push(var("APPDATA").join(r"npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe"));
    places.into_iter().find(|p| p.is_absolute() && p.is_file())
}

fn quiet(exe: &Path, home: &Home) -> Command {
    let mut command = Command::new(exe);
    // Claude keeps a to-do list for bigger work, which the task board shows. Programs have to ask for that tool.
    command.env_clear().envs(home.env()).env("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1").env("CLAUDE_CODE_ENABLE_TASKS", "0").creation_flags(CREATE_NO_WINDOW.0);
    command
}

/// Is Claude Code installed, and who is signed in? Takes a moment, so it runs on its own thread.
pub fn check(home: &Home) -> Value {
    let Some(exe) = find() else { return json!({ "found": false }) };
    let status = || -> Result<Value> {
        let mut child = quiet(&exe, home).args(["auth", "status"]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
        let end = Instant::now() + Duration::from_secs(30);
        while child.try_wait()?.is_none() {
            if Instant::now() > end {
                child.kill()?;
                bail!("Claude Code did not answer");
            }
            thread::sleep(Duration::from_millis(40));
        }
        let mut text = String::new();
        child.stdout.take().context("no output")?.read_to_string(&mut text)?;
        serde_json::from_str(&text).map_err(|_| anyhow!("this version of Claude Code is too old. Update it with: claude update"))
    };
    match status() {
        Ok(s) => json!({ "found": true, "signed": s["loggedIn"] == true, "email": s["email"], "plan": s["subscriptionType"] }),
        Err(e) => json!({ "found": true, "signed": false, "error": format!("{e:#}") }),
    }
}

/// How much of the plan's usage limits is used. Claude Code asks Anthropic for that itself, with its own sign-in; ClaudeSync
/// only gets the numbers. Nothing is sent to the model, and neither hooks nor tools of the person are started for it.
pub fn usage(home: &Home) -> Value {
    let ask = || -> Result<Value> {
        let mut child = quiet(&find().context("Claude Code is not installed")?, home)
            .args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence"])
            .args(["--strict-mcp-config", "--tools", "", "--settings", r#"{"disableAllHooks":true}"#])
            .current_dir(sys::data_dir())
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn()?;
        // Ends everything that was started here, whatever happens.
        let job = Job::new()?;
        job.add(HANDLE(child.as_raw_handle()));
        let mut input = child.stdin.take().context("no input")?;
        writeln!(input, r#"{{"type":"control_request","request_id":"usage","request":{{"subtype":"get_usage","skip_behaviors":true}}}}"#)?;
        input.flush()?;
        let (output, answers) = (BufReader::new(child.stdout.take().context("no output")?), mpsc::channel());
        thread::spawn(move || {
            for line in output.lines().map_while(Result::ok) {
                if let Some(answer) = usage_answer(&line) {
                    let _ = answers.0.send(answer);
                    break;
                }
            }
        });
        let answer = answers.1.recv_timeout(Duration::from_secs(25));
        drop(job);
        let _ = child.wait();
        answer.context("Claude Code did not answer")
    };
    ask().unwrap_or_else(|e| json!({ "error": format!("{e:#}") }))
}
fn usage_answer(line: &str) -> Option<Value> {
    let message: Value = serde_json::from_str(line).ok()?;
    let response = message.get("response").filter(|r| message["type"] == "control_response" && r["request_id"] == "usage")?;
    Some(if response["subtype"] == "success" { response["response"].clone() } else { json!({ "old": true }) })
}

/// Signs an account's own Claude Code out.
pub fn sign_out(home: &Home) {
    if let Some(exe) = find() {
        let _ = quiet(&exe, home).args(["auth", "logout"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
}

/// Everything in a job ends together, including programs that Claude started.
struct Job(HANDLE);
unsafe impl Send for Job {}

impl Job {
    fn new() -> Result<Self> {
        unsafe {
            let job = Job(CreateJobObjectW(None, None)?);
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, &limits as *const _ as *const c_void, size_of_val(&limits) as u32)?;
            Ok(job)
        }
    }

    fn add(&self, process: HANDLE) {
        let _ = unsafe { AssignProcessToJobObject(self.0, process) };
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

pub enum Output {
    /// One message in the app style.
    Line(Value),
    /// Raw terminal output.
    Bytes(Vec<u8>),
    Ended { code: i32, error: String },
}

/// How a chat is started.
#[derive(Clone, Deserialize)]
pub struct Start {
    #[serde(flatten)]
    pub home: Home,
    pub folder: PathBuf,
    /// The chat's id. It is continued if Claude Code knows it already.
    pub session: String,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub model: String,
    /// How long Claude thinks: low, medium, high, xhigh, max; empty for the model's own choice.
    #[serde(default)]
    pub effort: String,
}

impl Start {
    fn args(&self) -> Result<Vec<String>> {
        if !chats::valid_uuid(&self.session) {
            bail!("the chat has no valid id");
        }
        if !self.folder.is_dir() {
            bail!("the folder {} does not exist any more", self.folder.display());
        }
        let known = chats::find(&self.home.dir(), &self.session).is_some();
        let mut args = vec![if known { "--resume" } else { "--session-id" }.to_string(), self.session.clone()];
        // Always said out loud: by itself, Claude Code may start in a mode that asks less.
        let mode = if matches!(self.mode.as_str(), "acceptEdits" | "plan" | "auto" | "dontAsk" | "bypassPermissions") { &self.mode } else { "default" };
        args.extend(["--permission-mode".into(), mode.into()]);
        // Only for a chat in which the person chose this. Without it, Claude Code refuses to go there later on.
        if mode == "bypassPermissions" {
            args.push("--allow-dangerously-skip-permissions".into());
        }
        if !self.model.is_empty() && self.model.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._[]".contains(&b)) {
            args.extend(["--model".into(), self.model.clone()]);
        }
        if !self.effort.is_empty() && self.effort.bytes().all(|b| b.is_ascii_lowercase()) {
            args.extend(["--effort".into(), self.effort.clone()]);
        }
        Ok(args)
    }
}

/// Claude Code keeps its to-do tool out of sight until it is searched for, so a chat has to know that somebody looks at the list.
const BOARD: &str = "The user sees your to-do list as sticky notes on a task board. For work with three or more separate steps, keep that list with the TodoWrite tool (if it is not loaded yet, load it with ToolSearch, query \"select:TodoWrite\") and update it as you go. Use short titles in the user's language. Do not make a list for small requests.";

/// Claude Code in the app style.
pub struct Agent {
    input: Option<mpsc::Sender<String>>,
    job: Option<Job>,
    ended: Arc<AtomicBool>,
}

impl Agent {
    pub fn start(start: &Start, emit: impl Fn(Output) + Send + 'static) -> Result<Agent> {
        let exe = find().context("Claude Code is not installed")?;
        let mut child = quiet(&exe, &start.home)
            .args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-prompt-tool", "stdio"])
            .args(["--append-system-prompt", BOARD])
            .args(start.args()?)
            .current_dir(&start.folder)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .spawn().context("Claude Code could not be started")?;
        let job = Job::new()?;
        job.add(HANDLE(child.as_raw_handle()));

        // Pictures can be larger than the pipe, so writing must not hold up the window.
        let (input, lines) = mpsc::channel::<String>();
        let mut stdin = child.stdin.take().unwrap();
        thread::spawn(move || {
            for line in lines {
                if writeln!(stdin, "{line}").and_then(|_| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        let stderr = child.stderr.take().unwrap();
        let errors = thread::spawn(move || {
            let mut last: Vec<String> = Vec::new();
            for line in BufReader::new(stderr).lines().map_while(Result::ok).filter(|l| !l.trim().is_empty()) {
                last.push(line);
                if last.len() > 6 {
                    last.remove(0);
                }
            }
            last.join("\n")
        });
        let ended = Arc::new(AtomicBool::new(false));
        let done = ended.clone();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        thread::spawn(move || {
            let mut line = Vec::new();
            while stdout.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
                if let Some(message) = serde_json::from_slice(&line).ok().and_then(chats::slim) {
                    emit(Output::Line(message));
                }
                line.clear();
            }
            let code = child.wait().ok().and_then(|s| s.code()).unwrap_or(-1);
            done.store(true, Ordering::Relaxed);
            emit(Output::Ended { code, error: errors.join().unwrap_or_default() });
        });
        Ok(Agent { input: Some(input), job: Some(job), ended })
    }

    pub fn write(&self, message: &Value) {
        if let Some(input) = &self.input {
            let _ = input.send(message.to_string());
        }
    }
}

/// Lets Claude Code save and close by itself; whatever is still running after five seconds is ended.
impl Drop for Agent {
    fn drop(&mut self) {
        self.write(&json!({ "type": "control_request", "request_id": "bye", "request": { "subtype": "interrupt" } }));
        self.input = None;
        let (job, ended) = (self.job.take(), self.ended.clone());
        thread::spawn(move || {
            for _ in 0..50 {
                if ended.load(Ordering::Relaxed) {
                    break;
                }
                thread::sleep(Duration::from_millis(100));
            }
            drop(job);
        });
    }
}

/// What runs in a terminal.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Task {
    Chat,
    /// Claude Code's own sign-in.
    Login,
    /// Anthropic's official installer.
    Install,
}

/// A program inside a Windows terminal that ClaudeSync draws itself.
pub struct Term {
    console: isize,
    input: mpsc::Sender<Vec<u8>>,
    job: Option<Job>,
}

fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain([0]).collect()
}

/// A handle that may move to another thread and is closed there.
struct Handle(HANDLE);
unsafe impl Send for Handle {}
impl Drop for Handle {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

fn pipe() -> Result<(Handle, Handle)> {
    let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
    unsafe { CreatePipe(&mut read, &mut write, None, 0)? };
    Ok((Handle(read), Handle(write)))
}

impl Term {
    pub fn start(task: Task, start: &Start, cols: i16, rows: i16, emit: impl Fn(Output) + Send + Clone + 'static) -> Result<Term> {
        let mut line = OsString::new();
        let mut word = |w: &OsStr| {
            line.push(if line.is_empty() { "\"" } else { " \"" });
            line.push(w);
            line.push("\"");
        };
        let mut folder = start.folder.clone();
        if task == Task::Install {
            let root = std::env::var_os("SystemRoot").map(PathBuf::from).context("Windows folder not found")?;
            word(root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe").as_os_str());
            for w in ["-NoProfile", "-Command", "irm https://claude.ai/install.ps1 | iex"] {
                word(w.as_ref());
            }
            folder = profile();
        } else {
            word(find().context("Claude Code is not installed")?.as_os_str());
            if task == Task::Login {
                ["auth", "login", "--claudeai"].iter().for_each(|w| word(w.as_ref()));
                folder = profile();
            } else {
                start.args()?.iter().for_each(|w| word(w.as_ref()));
            }
        }
        let mut env = start.home.env();
        env.insert("TERM".into(), "xterm-256color".into());
        env.insert("COLORTERM".into(), "truecolor".into());
        let mut block: Vec<u16> = Vec::new();
        for (k, v) in &env {
            block.extend(k.encode_wide().chain([u16::from(b'=')]).chain(v.encode_wide()).chain([0]));
        }
        block.push(0);

        let (program_reads, we_write) = pipe()?;
        let (we_read, program_writes) = pipe()?;
        let job = Job::new()?;
        let console = unsafe { CreatePseudoConsole(COORD { X: cols.max(20), Y: rows.max(5) }, program_reads.0, program_writes.0, 0)? };
        let run = || unsafe {
            let mut size = 0;
            let _ = InitializeProcThreadAttributeList(None, 1, None, &mut size);
            let mut space = vec![0usize; size.div_ceil(size_of::<usize>())];
            let list = LPPROC_THREAD_ATTRIBUTE_LIST(space.as_mut_ptr().cast());
            InitializeProcThreadAttributeList(Some(list), 1, None, &mut size)?;
            UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize, Some(console.0 as *const c_void), size_of::<HPCON>(), None, None)?;
            let mut info = STARTUPINFOEXW { lpAttributeList: list, ..Default::default() };
            info.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
            // Without this the program could write to handles that ClaudeSync itself was started with.
            info.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            let mut made = PROCESS_INFORMATION::default();
            let (mut command, folder) = (wide(&line), wide(&folder));
            let result = CreateProcessW(None, Some(PWSTR(command.as_mut_ptr())), None, None, false,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
                Some(block.as_ptr().cast()), PCWSTR(folder.as_ptr()), &info.StartupInfo, &mut made);
            DeleteProcThreadAttributeList(list);
            result?;
            job.add(made.hProcess);
            ResumeThread(made.hThread);
            let _ = CloseHandle(made.hThread);
            Ok::<_, windows::core::Error>(Handle(made.hProcess))
        };
        let process = match run() {
            Ok(p) => p,
            Err(e) => {
                unsafe { ClosePseudoConsole(console) };
                return Err(e).context("the terminal could not be started");
            }
        };
        drop((program_reads, program_writes));

        let (input, keys) = mpsc::channel::<Vec<u8>>();
        thread::spawn(move || {
            let pipe = we_write;
            for bytes in keys {
                let mut rest = &bytes[..];
                while !rest.is_empty() {
                    let mut n = 0;
                    if unsafe { WriteFile(pipe.0, Some(rest), Some(&mut n), None) }.is_err() || n == 0 {
                        return;
                    }
                    rest = &rest[n as usize..];
                }
            }
        });
        let show = emit.clone();
        thread::spawn(move || {
            let pipe = we_read;
            let mut buffer = vec![0u8; 32 * 1024];
            loop {
                let mut n = 0;
                if unsafe { ReadFile(pipe.0, Some(&mut buffer), Some(&mut n), None) }.is_err() || n == 0 {
                    return;
                }
                show(Output::Bytes(buffer[..n as usize].to_vec()));
            }
        });
        thread::spawn(move || {
            let process = process;
            let mut code = 0;
            unsafe {
                WaitForSingleObject(process.0, INFINITE);
                let _ = GetExitCodeProcess(process.0, &mut code);
            }
            thread::sleep(Duration::from_millis(150)); // The last output is still on its way.
            emit(Output::Ended { code: code as i32, error: String::new() });
        });
        Ok(Term { console: console.0, input, job: Some(job) })
    }

    pub fn write(&self, bytes: Vec<u8>) {
        let _ = self.input.send(bytes);
    }

    pub fn resize(&self, cols: i16, rows: i16) {
        let _ = unsafe { ResizePseudoConsole(HPCON(self.console), COORD { X: cols.max(20), Y: rows.max(5) }) };
    }
}

impl Drop for Term {
    fn drop(&mut self) {
        let (console, job) = (self.console, self.job.take());
        thread::spawn(move || {
            // Tells the program to close. Older versions of Windows wait here until all output has been read.
            unsafe { ClosePseudoConsole(HPCON(console)) };
            thread::sleep(Duration::from_millis(1500));
            drop(job);
        });
    }
}
