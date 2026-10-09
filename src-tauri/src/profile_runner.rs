//! Running a card's work from its worktree with a run profile (a dev server,
//! the game, a test watcher), so it can be tried without switching branches
//! in the main folder. The project bar runs profiles in the main folder itself.
//!
//! Each run gets a free port of its own as `$PORT`, so two cards can run the
//! same profile side by side. Processes are spawned the way agents are: no
//! console window, inside the run's own job object, killed as a whole (along
//! with anything left in the background) when it ends, on Stop or when the
//! app exits. Output is kept in memory (the last few
//! thousand lines) and streamed as events; none of it outlives the app.
//!
//! Locks: the runs mutex is never held across spawning, waiting or the
//! database, only around reading and updating the map.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use tauri_specta::Event;

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::runner::RunJob;
use crate::{profile_store, store};

/// Output kept per run; older lines fall off the top.
const MAX_LINES: usize = 5000;
/// One line's limit: a minified bundle printed whole isn't worth keeping.
const MAX_LINE_CHARS: usize = 4000;

/// Profile runs this session, live and ended, by id.
#[derive(Default)]
pub struct ProfileRunner {
    runs: Mutex<HashMap<String, Live>>,
}

struct Live {
    run: ProfileRun,
    /// The process running now: the setup command, then the profile's.
    pid: Option<u32>,
    stop_requested: bool,
    /// Every step's processes and whatever they start. Dropped (so all of it
    /// ends) when the run ends or is stopped.
    job: Option<RunJob>,
    output: VecDeque<OutputLine>,
    next_seq: i32,
}

impl Live {
    fn ended(&self) -> bool {
        self.run.ended_at.is_some()
    }
}

impl ProfileRunner {
    /// This session's runs, newest first; one card's, or everyone's.
    pub fn list(&self, card_id: Option<&str>) -> Vec<ProfileRun> {
        self.list_where(|r| card_id.map_or(true, |c| r.card_id.as_deref() == Some(c)))
    }

    /// This session's runs in a project's own folder, newest first.
    pub fn list_main(&self, project_id: &str) -> Vec<ProfileRun> {
        self.list_where(|r| r.card_id.is_none() && r.project_id == project_id)
    }

    fn list_where(&self, pick: impl Fn(&ProfileRun) -> bool) -> Vec<ProfileRun> {
        let Ok(runs) = self.runs.lock() else { return vec![] };
        let mut list: Vec<ProfileRun> = runs.values().filter(|l| pick(&l.run)).map(|l| l.run.clone()).collect();
        list.sort_by(|a, b| b.started_at.total_cmp(&a.started_at));
        list
    }

    pub fn output(&self, run_id: &str) -> AppResult<Vec<OutputLine>> {
        let runs = self.runs.lock().map_err(poisoned)?;
        let live = runs.get(run_id).ok_or_else(|| AppError::NotFound("That run is gone.".into()))?;
        let lines = live.output.iter().cloned().collect();
        Ok(lines)
    }
}

/// What a run needs once it's off the calling thread.
struct Plan {
    run_id: String,
    profile: RunProfile,
    /// The card whose worktree it runs in; none in the main folder.
    card_id: Option<String>,
    repo: PathBuf,
    /// The card's worktree, or the main folder.
    folder: PathBuf,
    cwd: PathBuf,
    port: u16,
    /// First run in this folder, or "Run setup again".
    setup: bool,
}

/// Where a run is going, once checked.
struct Place {
    project_id: String,
    /// The card (id, code) whose worktree it runs in; none in the main folder.
    card: Option<(String, String)>,
    repo: PathBuf,
    folder: PathBuf,
    cwd: PathBuf,
}

/// Start a profile in a card's worktree. Returns once it's under way; the run
/// carries on in the background and reports through events.
pub fn start(app: &AppHandle, card_id: &str, profile_id: &str, rerun_setup: bool) -> AppResult<ProfileRun> {
    let state = app.state::<AppState>();
    let (card, profile, setup_done) = {
        let db = state.db()?;
        let card = store::get_card(&db, card_id)?;
        let profile = profile_store::get_run_profile(&db, profile_id)?;
        if profile.project_id != card.project_id {
            return Err(AppError::Invalid("That run profile belongs to a different project.".into()));
        }
        let setup_done = match &card.worktree_path {
            Some(wt) => profile_store::setup_ran(&db, profile_id, card_id, wt)?,
            None => false,
        };
        (card, profile, setup_done)
    };
    let repo = PathBuf::from(store::get_project(&*state.db()?, &card.project_id)?.repo_path);
    let worktree = card
        .worktree_path
        .clone()
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .ok_or_else(|| AppError::Invalid(format!("{} has no worktree yet. Start an agent on it first.", card.code)))?;
    let cwd = if profile.working_dir.is_empty() { worktree.clone() } else { worktree.join(&profile.working_dir) };
    if !cwd.is_dir() {
        return Err(AppError::Invalid(format!(
            "The working folder “{}” isn't in {}'s worktree.",
            profile.working_dir, card.code
        )));
    }
    let place = Place { project_id: card.project_id, card: Some((card.id, card.code)), repo, folder: worktree, cwd };
    launch(app, profile, place, rerun_setup || !setup_done)
}

/// Start a profile in its project's own folder (the main checkout), for the
/// project bar. Its local files are already there, so none are copied.
pub fn start_main(app: &AppHandle, project_id: &str, profile_id: &str, rerun_setup: bool) -> AppResult<ProfileRun> {
    let state = app.state::<AppState>();
    let (project, profile) = {
        let db = state.db()?;
        (store::get_project(&db, project_id)?, profile_store::get_run_profile(&db, profile_id)?)
    };
    if profile.project_id != project.id {
        return Err(AppError::Invalid("That run profile belongs to a different project.".into()));
    }
    let repo = PathBuf::from(&project.repo_path);
    if !repo.is_dir() {
        return Err(AppError::Invalid(format!("{} isn't there any more.", project.repo_path)));
    }
    let setup_done = profile_store::main_setup_ran(&*state.db()?, &profile.id, &project.repo_path)?;
    let cwd = if profile.working_dir.is_empty() { repo.clone() } else { repo.join(&profile.working_dir) };
    if !cwd.is_dir() {
        return Err(AppError::Invalid(format!("The working folder “{}” isn't in {}.", profile.working_dir, project.name)));
    }
    let place = Place { project_id: project.id, card: None, repo: repo.clone(), folder: repo, cwd };
    launch(app, profile, place, rerun_setup || !setup_done)
}

/// Register the run and set it going: one live run per profile per folder.
fn launch(app: &AppHandle, profile: RunProfile, place: Place, setup: bool) -> AppResult<ProfileRun> {
    let state = app.state::<AppState>();
    let card_id = place.card.as_ref().map(|(id, _)| id.clone());
    let same = |r: &ProfileRun| r.card_id == card_id && r.profile_id == profile.id;

    // Pick the port and register the run under one lock, so two starts at
    // once can't be handed the same port.
    let run = {
        let mut runs = state.profiles.runs.lock().map_err(poisoned)?;
        if runs.values().any(|l| !l.ended() && same(&l.run)) {
            return Err(AppError::Invalid(match &place.card {
                Some((_, code)) => format!("{} is already running on {code}.", profile.name),
                None => format!("{} is already running.", profile.name),
            }));
        }
        // An ended run of the same profile in this folder makes way for the new one.
        runs.retain(|_, l| !(l.ended() && same(&l.run)));
        let taken: Vec<i32> = runs.values().filter(|l| !l.ended()).map(|l| l.run.port).collect();
        let port = free_port(&taken)?;
        let run = ProfileRun {
            id: store::new_id(),
            profile_id: profile.id.clone(),
            profile_name: profile.name.clone(),
            project_id: place.project_id.clone(),
            card_id: card_id.clone(),
            card_code: place.card.as_ref().map(|(_, code)| code.clone()),
            port: port as i32,
            url: profile.url.as_deref().map(|u| with_port(u, port)),
            ready: false,
            status: if setup && profile.setup_command.is_some() {
                ProfileRunStatus::SettingUp
            } else {
                ProfileRunStatus::Running
            },
            exit_code: None,
            error: None,
            started_at: store::now(),
            ended_at: None,
        };
        runs.insert(
            run.id.clone(),
            Live {
                run: run.clone(),
                pid: None,
                stop_requested: false,
                job: Some(RunJob::new()),
                output: VecDeque::new(),
                next_seq: 0,
            },
        );
        run
    };
    let _ = ProfileRunChanged(run.clone()).emit(app);

    let plan = Plan {
        run_id: run.id.clone(),
        card_id,
        repo: place.repo,
        folder: place.folder,
        cwd: place.cwd,
        port: run.port as u16,
        setup,
        profile,
    };
    let app = app.clone();
    std::thread::spawn(move || {
        let ending = execute(&app, &plan);
        finish(&app, &plan.run_id, ending);
    });
    Ok(run)
}

/// Stop a run: kill its process and everything it started.
pub fn stop(app: &AppHandle, run_id: &str) -> AppResult<()> {
    let state = app.state::<AppState>();
    let (pid, job) = {
        let mut runs = state.profiles.runs.lock().map_err(poisoned)?;
        let live = runs.get_mut(run_id).ok_or_else(|| AppError::Invalid("That run isn't running.".into()))?;
        if live.ended() {
            return Ok(());
        }
        // Between steps there's no process to kill; the flag stops the next one starting.
        live.stop_requested = true;
        (live.pid, live.job.take())
    };
    let killed = match pid {
        Some(pid) => crate::runner::kill_tree(pid),
        None => Ok(()),
    };
    // Then whatever outlived its parent, which the tree kill can't see.
    drop(job);
    killed
}

/// Stop every run on a card (before its worktree goes).
pub fn stop_card(app: &AppHandle, card_id: &str) {
    stop_where(app, |r| r.card_id.as_deref() == Some(card_id));
}

/// Stop every run in a project, its cards' and its own folder's (it's being deleted).
pub fn stop_project(app: &AppHandle, project_id: &str) {
    stop_where(app, |r| r.project_id == project_id);
}

/// Stop every run of a profile (it's being deleted).
pub fn stop_profile(app: &AppHandle, profile_id: &str) {
    stop_where(app, |r| r.profile_id == profile_id);
}

/// Stop everything: the app is closing. Safe to call before the app state exists.
pub fn stop_all(app: &AppHandle) {
    if app.try_state::<AppState>().is_some() {
        stop_where(app, |_| true);
    }
}

fn stop_where(app: &AppHandle, pick: impl Fn(&ProfileRun) -> bool) {
    let state = app.state::<AppState>();
    let ids: Vec<String> = {
        let Ok(runs) = state.profiles.runs.lock() else { return };
        runs.values().filter(|l| !l.ended() && pick(&l.run)).map(|l| l.run.id.clone()).collect()
    };
    for id in ids {
        let _ = stop(app, &id);
    }
}

// ---------------------------------------------------------------- internals

enum Ending {
    Exited(Option<i32>),
    Stopped,
    Failed(String),
}

/// Files, setup, then the command itself.
fn execute(app: &AppHandle, plan: &Plan) -> Ending {
    let id = &plan.run_id;
    // The main folder is where they're copied from: nothing to do there.
    if plan.card_id.is_some() {
        copy_local_files(app, plan);
    }

    if plan.setup {
        if let Some(setup) = &plan.profile.setup_command {
            system(app, id, format!("Setup: {setup}"));
            match run_step(app, plan, setup) {
                Err(e) => return Ending::Failed(e),
                Ok(_) if stop_requested(app, id) => return Ending::Stopped,
                Ok(Some(0)) => {}
                Ok(code) => {
                    return Ending::Failed(match code {
                        Some(c) => format!("Setup failed (exit code {c})."),
                        None => "Setup failed.".into(),
                    })
                }
            }
        }
        let folder = plan.folder.to_string_lossy();
        if let Ok(db) = app.state::<AppState>().db() {
            let _ = match &plan.card_id {
                Some(card_id) => profile_store::mark_setup_ran(&db, &plan.profile.id, card_id, &folder),
                None => profile_store::mark_main_setup_ran(&db, &plan.profile.id, &folder),
            };
        }
    }
    if stop_requested(app, id) {
        return Ending::Stopped;
    }

    update(app, id, |r| r.status = ProfileRunStatus::Running);
    system(app, id, format!("{}  (port {})", with_port(&plan.profile.command, plan.port), plan.port));
    if let Some(url) = &plan.profile.url {
        watch_until_ready(app, id, with_port(url, plan.port));
    }
    match run_step(app, plan, &plan.profile.command) {
        Err(e) => Ending::Failed(e),
        Ok(_) if stop_requested(app, id) => Ending::Stopped,
        Ok(code) => Ending::Exited(code),
    }
}

/// Copy the profile's local files in from the main folder: all of them on a
/// setup run, otherwise only ones the worktree doesn't have yet.
fn copy_local_files(app: &AppHandle, plan: &Plan) {
    for rel in &plan.profile.copy_files {
        let src = plan.repo.join(rel);
        let dst = plan.folder.join(rel);
        if !plan.setup && dst.exists() {
            continue;
        }
        if !src.exists() {
            system(app, &plan.run_id, format!("Skipped {rel}: it isn't in the main folder."));
            continue;
        }
        match copy_path(&src, &dst) {
            Ok(()) => system(app, &plan.run_id, format!("Copied {rel} from the main folder.")),
            Err(e) => system(app, &plan.run_id, format!("Couldn't copy {rel}: {e}")),
        }
    }
}

fn copy_path(src: &Path, dst: &Path) -> std::io::Result<()> {
    if src.is_dir() {
        std::fs::create_dir_all(dst)?;
        for entry in std::fs::read_dir(src)? {
            let entry = entry?;
            copy_path(&entry.path(), &dst.join(entry.file_name()))?;
        }
        Ok(())
    } else {
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::copy(src, dst).map(|_| ())
    }
}

/// Run one shell command to the end, streaming its output. The exit code, or
/// why it couldn't start.
fn run_step(app: &AppHandle, plan: &Plan, command: &str) -> Result<Option<i32>, String> {
    let id = &plan.run_id;
    let mut cmd = shell(&with_port(command, plan.port));
    cmd.current_dir(&plan.cwd)
        .envs(plan.profile.env.iter().map(|v| (v.key.clone(), with_port(&v.value, plan.port))))
        .env("PORT", plan.port.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start “{command}”: {e}"))?;

    // Into the run's job object: when the run ends, or the app does, Windows
    // ends this and everything it started. A Stop that arrived while this
    // was starting (and took the job) takes effect now.
    let stop_now = {
        let state = app.state::<AppState>();
        let mut runs = state.profiles.runs.lock().map_err(poisoned_text)?;
        match runs.get_mut(id) {
            Some(live) => {
                if let Some(job) = &live.job {
                    job.assign(&child);
                }
                live.pid = Some(child.id());
                live.stop_requested
            }
            None => true,
        }
    };
    if stop_now {
        let _ = crate::runner::kill_tree(child.id());
    }

    let (done_tx, done_rx) = mpsc::channel();
    if let Some(out) = child.stdout.take() {
        read_lines(app, id, OutputStream::Stdout, out, done_tx.clone());
    }
    if let Some(err) = child.stderr.take() {
        read_lines(app, id, OutputStream::Stderr, err, done_tx);
    }
    let status = child.wait();
    // Let the readers drain what's left; but not forever: something the
    // command left running in the background can hold the pipes open.
    let deadline = Instant::now() + Duration::from_secs(2);
    for _ in 0..2 {
        let left = deadline.saturating_duration_since(Instant::now());
        if done_rx.recv_timeout(left).is_err() {
            break;
        }
    }
    if let Ok(mut runs) = app.state::<AppState>().profiles.runs.lock() {
        if let Some(live) = runs.get_mut(id) {
            live.pid = None;
        }
    }
    status.map(|s| s.code()).map_err(|e| format!("Lost track of “{command}”: {e}"))
}

/// A command line through the platform's shell, with no console window.
fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new(std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into()));
        // `/s` with the whole line quoted: cmd drops the outer quotes and runs
        // the rest exactly as written, inner quotes and all.
        cmd.raw_arg(format!("/d /s /c \"{command}\""));
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        cmd
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::process::CommandExt;
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg(command);
        // Its own process group, so stopping it reaches everything it started.
        cmd.process_group(0);
        cmd
    }
}

fn read_lines(app: &AppHandle, run_id: &str, stream: OutputStream, pipe: impl Read + Send + 'static, done: mpsc::Sender<()>) {
    let (app, run_id) = (app.clone(), run_id.to_string());
    std::thread::spawn(move || {
        let mut reader = BufReader::new(pipe);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
            let raw = String::from_utf8_lossy(&buf);
            let raw = raw.trim_end_matches(['\r', '\n']);
            // Progress bars redraw a line with \r; keep the last frame.
            let last = raw.rsplit('\r').next().unwrap_or_default();
            push_line(&app, &run_id, stream, strip_ansi(last));
        }
        let _ = done.send(());
    });
}

fn system(app: &AppHandle, run_id: &str, text: String) {
    push_line(app, run_id, OutputStream::System, text);
}

fn push_line(app: &AppHandle, run_id: &str, stream: OutputStream, mut text: String) {
    if text.chars().count() > MAX_LINE_CHARS {
        text = text.chars().take(MAX_LINE_CHARS).collect::<String>() + "…";
    }
    let state = app.state::<AppState>();
    let (line, card_id) = {
        let Ok(mut runs) = state.profiles.runs.lock() else { return };
        let Some(live) = runs.get_mut(run_id) else { return };
        let line = OutputLine { seq: live.next_seq, stream, text };
        live.next_seq += 1;
        live.output.push_back(line.clone());
        while live.output.len() > MAX_LINES {
            live.output.pop_front();
        }
        (line, live.run.card_id.clone())
    };
    let _ = ProfileOutput { run_id: run_id.to_string(), card_id, line }.emit(app);
}

/// Change a run and tell the UI.
fn update(app: &AppHandle, run_id: &str, change: impl FnOnce(&mut ProfileRun)) {
    let state = app.state::<AppState>();
    let run = {
        let Ok(mut runs) = state.profiles.runs.lock() else { return };
        let Some(live) = runs.get_mut(run_id) else { return };
        change(&mut live.run);
        live.run.clone()
    };
    let _ = ProfileRunChanged(run).emit(app);
}

fn stop_requested(app: &AppHandle, run_id: &str) -> bool {
    app.state::<AppState>()
        .profiles
        .runs
        .lock()
        .ok()
        .and_then(|runs| runs.get(run_id).map(|l| l.stop_requested))
        .unwrap_or(true)
}

fn finish(app: &AppHandle, run_id: &str, ending: Ending) {
    let note = match &ending {
        Ending::Exited(Some(code)) => format!("Exited with code {code}."),
        Ending::Exited(None) => "Exited.".to_string(),
        Ending::Stopped => "Stopped.".to_string(),
        Ending::Failed(why) => why.clone(),
    };
    system(app, run_id, note);
    // Anything the run left going in the background ends with it.
    let job = app.state::<AppState>().profiles.runs.lock().ok().and_then(|mut runs| runs.get_mut(run_id)?.job.take());
    drop(job);
    update(app, run_id, |r| {
        r.ended_at = Some(store::now());
        r.ready = false;
        match ending {
            Ending::Exited(code) => {
                r.status = ProfileRunStatus::Exited;
                r.exit_code = code;
            }
            Ending::Stopped => r.status = ProfileRunStatus::Stopped,
            Ending::Failed(why) => {
                r.status = ProfileRunStatus::Failed;
                r.error = Some(why);
            }
        }
    });
}

/// Knock on the URL's host and port until something answers, then mark the
/// run ready and open the URL in the browser. Gives up when the run ends.
fn watch_until_ready(app: &AppHandle, run_id: &str, url: String) {
    let Some((host, port)) = url_addr(&url) else { return };
    let (app, run_id) = (app.clone(), run_id.to_string());
    std::thread::spawn(move || {
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(600) {
            std::thread::sleep(Duration::from_millis(500));
            let live = app
                .state::<AppState>()
                .profiles
                .runs
                .lock()
                .ok()
                .and_then(|runs| runs.get(&run_id).map(|l| !l.ended() && !l.stop_requested))
                .unwrap_or(false);
            if !live {
                return;
            }
            let answers = (host.as_str(), port)
                .to_socket_addrs()
                .map(|addrs| addrs.into_iter().any(|a| TcpStream::connect_timeout(&a, Duration::from_millis(300)).is_ok()))
                .unwrap_or(false);
            if answers {
                update(&app, &run_id, |r| r.ready = true);
                use tauri_plugin_opener::OpenerExt;
                if let Err(e) = app.opener().open_url(&url, None::<&str>) {
                    system(&app, &run_id, format!("Couldn't open {url}: {e}"));
                }
                return;
            }
        }
    });
}

/// A port nothing's listening on, and that no other live run was given.
fn free_port(taken: &[i32]) -> AppResult<u16> {
    for _ in 0..20 {
        let port = TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port();
        if !taken.contains(&(port as i32)) {
            return Ok(port);
        }
    }
    Err(AppError::Other("Couldn't find a free port.".into()))
}

/// `$PORT` and `${PORT}` replaced with the port: in the command (cmd.exe has
/// no `$` variables), the environment and the URL. `$PORTAL` is left alone.
pub fn with_port(text: &str, port: u16) -> String {
    let port = port.to_string();
    let text = text.replace("${PORT}", &port);
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(i) = rest.find("$PORT") {
        out.push_str(&rest[..i]);
        let after = &rest[i + 5..];
        if after.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_') {
            out.push_str("$PORT");
        } else {
            out.push_str(&port);
        }
        rest = after;
    }
    out.push_str(rest);
    out
}

/// The host and port a URL points at: `http://localhost:5173/x` → (`localhost`, 5173).
pub fn url_addr(url: &str) -> Option<(String, u16)> {
    let (scheme, rest) = url.trim().split_once("://").unwrap_or(("http", url.trim()));
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit('@').next()?;
    let default = if scheme.eq_ignore_ascii_case("https") { 443 } else { 80 };
    let (host, port) = if let Some(bracketed) = authority.strip_prefix('[') {
        // [::1]:8080
        let (host, after) = bracketed.split_once(']')?;
        (host, after.strip_prefix(':'))
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (authority, None),
        }
    };
    if host.is_empty() {
        return None;
    }
    let port = match port {
        Some(p) => p.parse().ok()?,
        None => default,
    };
    Some((host.to_string(), port))
}

/// Terminal colour and cursor codes out: the panel shows plain text.
pub fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\x1b' {
            out.push(c);
            continue;
        }
        match chars.next() {
            // CSI: ESC [ … final byte in @..~
            Some('[') => {
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            // OSC: ESC ] … BEL or ESC \
            Some(']') => {
                while let Some(c) = chars.next() {
                    if c == '\x07' {
                        break;
                    }
                    if c == '\x1b' && chars.peek() == Some(&'\\') {
                        chars.next();
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

fn poisoned<T>(_: T) -> AppError {
    AppError::Other("Internal state lock was poisoned.".into())
}

fn poisoned_text<T>(_: T) -> String {
    "Internal state lock was poisoned.".into()
}
