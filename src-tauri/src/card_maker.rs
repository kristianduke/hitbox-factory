//! The Card Maker: a person describes a card in a sentence or two, and an
//! agent writes it out (title, kind, priority, model, prompt, details,
//! acceptance, tags), or proposes splitting it into several cards.
//!
//! One short `claude -p` in the project's repository, answering through a
//! `--json-schema`. It may read the code to ground the card; anything that
//! would change something is denied (`dontAsk`, edits and shell disallowed).
//! Nothing is saved here: the drafts go back to the UI, which creates the
//! cards the person picks.
//!
//! The Profile Maker and Ask ask their agents the same way (`tracked`, `ask`).

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::run_store::SpendSource;
use crate::{prompt, run_store, runner, store};

/// Writing a card (or a profile, or an answer) is a short job; it doesn't
/// need the project's full effort.
const EFFORT: &str = "medium";

/// Drafts in flight (cards, profiles, questions), by the id the UI gave them, so
/// Cancel can stop one.
#[derive(Default)]
struct Draft {
    pid: Option<u32>,
    cancelled: bool,
}

fn drafts() -> &'static Mutex<HashMap<String, Draft>> {
    static DRAFTS: OnceLock<Mutex<HashMap<String, Draft>>> = OnceLock::new();
    DRAFTS.get_or_init(Default::default)
}

/// Write a card from `request`. Blocks until the agent answers (tens of
/// seconds); `cancel` from another call stops it.
pub fn draft(
    app: &AppHandle,
    project_id: &str,
    checkpoint_id: Option<&str>,
    request: &str,
    request_id: &str,
) -> AppResult<CardDrafts> {
    let request = request.trim();
    if request.is_empty() {
        return Err(AppError::Invalid("Describe the card first.".into()));
    }
    tracked(request_id, || write(app, project_id, checkpoint_id, request, request_id))
}

/// Run `work` as the draft `request_id`, so `cancel` can stop it. A
/// cancelled draft answers "Cancelled." whatever `work` returned.
pub(crate) fn tracked<T>(request_id: &str, work: impl FnOnce() -> AppResult<T>) -> AppResult<T> {
    lock().insert(request_id.to_string(), Draft::default());
    let result = work();
    let cancelled = lock().remove(request_id).is_some_and(|d| d.cancelled);
    if cancelled {
        return Err(AppError::Invalid("Cancelled.".into()));
    }
    result
}

/// Stop a draft in flight. Unknown or finished ids are fine.
pub fn cancel(request_id: &str) -> AppResult<()> {
    let pid = {
        let mut drafts = lock();
        let Some(d) = drafts.get_mut(request_id) else { return Ok(()) };
        d.cancelled = true;
        d.pid
    };
    match pid {
        Some(pid) => runner::kill_tree(pid),
        None => Ok(()),
    }
}

fn lock() -> std::sync::MutexGuard<'static, HashMap<String, Draft>> {
    drafts().lock().unwrap_or_else(|e| e.into_inner())
}

fn write(
    app: &AppHandle,
    project_id: &str,
    checkpoint_id: Option<&str>,
    request: &str,
    request_id: &str,
) -> AppResult<CardDrafts> {
    let state = app.state::<AppState>();
    let (project, cards, checkpoint) = {
        let db = state.db()?;
        let project = store::get_project(&db, project_id)?;
        let cards = store::list_cards(&db, project_id)?;
        let checkpoint = match checkpoint_id {
            Some(id) => store::list_checkpoints(&db, project_id)?.into_iter().find(|c| c.id == id),
            None => None,
        };
        (project, cards, checkpoint)
    };
    let text = prompt::draft_prompt(&project, &cards, checkpoint.as_ref(), request);
    let result = ask(
        app,
        &project,
        Some(&prompt::draft_schema(project.card_maker_folder)),
        &prompt::card_maker_rules(project.card_maker_folder),
        &text,
        request_id,
        SpendSource::CardMaker,
    )?;
    parse_drafts(&result["structured_output"], &cards, project.use_worktrees, project.card_maker_folder)
        .ok_or_else(|| AppError::Other(format!("Generate didn't write a card: {}.", failure(&result))))
}

/// One read-only `claude -p` in the project's repository. With a `schema`
/// it answers through `--json-schema` and the answer is the `result` event's
/// `structured_output`; without one, it answers in markdown, in `result`.
/// Returns the `result` event. Call inside `tracked`, so Cancel can reach it.
pub(crate) fn ask(
    app: &AppHandle,
    project: &Project,
    schema: Option<&str>,
    rules: &str,
    text: &str,
    request_id: &str,
    source: SpendSource,
) -> AppResult<Value> {
    ask_in_session(app, project, schema, rules, text, request_id, Session::None, source, false, None)
}

/// Whether a `claude -p` keeps its session, and which one it picks up.
#[derive(Clone, Copy)]
pub enum Session<'a> {
    /// One-off: nothing is saved.
    None,
    /// Saved, so a later run can `--resume` it. Starts a new session, or
    /// continues the given one.
    Keep(Option<&'a str>),
}

/// `ask`, optionally keeping the session so the next call can resume it,
/// optionally letting the agent edit files (never the shell), and optionally
/// letting it read one folder outside the repository.
#[allow(clippy::too_many_arguments)]
pub(crate) fn ask_in_session(
    app: &AppHandle,
    project: &Project,
    schema: Option<&str>,
    rules: &str,
    text: &str,
    request_id: &str,
    session: Session,
    source: SpendSource,
    allow_edits: bool,
    read_only_dir: Option<&Path>,
) -> AppResult<Value> {
    let state = app.state::<AppState>();
    let settings = run_store::get_settings(&*state.db()?)?;
    let api_key = runner::api_key_for(project)?;
    let remaining = runner::budget_remaining(&state, project)?;
    let claude = runner::resolve_claude(&settings)?;

    let call = Call {
        cwd: Path::new(&project.repo_path),
        model: &project.default_model,
        schema,
        rules,
        budget_cap: remaining,
        allow_edits,
        git_reads: false,
        read_only_dir,
    };
    let mut cmd = command_in(&claude, &call, session);
    runner::set_billing_env(&mut cmd, api_key.as_deref());
    let result = run(cmd, text, request_id, &mut |_| {})?;
    // Counted whatever the answer was, and even if the person cancelled since.
    run_store::record_spend(&*state.db()?, &project.id, source, &project.default_model, &result)?;
    Ok(result)
}

/// How a `claude -p` is asked: where, with which model, what it may spend,
/// and whether it may change files.
pub struct Call<'a> {
    pub cwd: &'a Path,
    pub model: &'a str,
    /// Answer through `--json-schema`; none for a free-text answer.
    pub schema: Option<&'a str>,
    /// Appended to Claude Code's system prompt.
    pub rules: &'a str,
    pub budget_cap: Option<f64>,
    /// Edit, Write and NotebookEdit allowed. The shell stays off either way:
    /// running commands is a command step's job, where the person sees it.
    pub allow_edits: bool,
    /// The few git commands that only read history (`git log`, `git show`,
    /// `git diff`...) allowed, and no other shell.
    pub git_reads: bool,
    /// A folder outside the repository it may read (`--add-dir`) but never
    /// write, even with edits allowed: Ask's cards snapshot.
    pub read_only_dir: Option<&'a Path>,
}

/// The `claude -p` that `ask` runs: in the repository, reading only. Whatever
/// would ask permission is refused, and edits and the shell are off outright.
pub fn read_only_command(
    claude: &Path,
    project: &Project,
    schema: Option<&str>,
    rules: &str,
    budget_cap: Option<f64>,
) -> Command {
    read_only_command_in(claude, project, schema, rules, budget_cap, Session::None)
}

pub fn read_only_command_in(
    claude: &Path,
    project: &Project,
    schema: Option<&str>,
    rules: &str,
    budget_cap: Option<f64>,
    session: Session,
) -> Command {
    command_in(
        claude,
        &Call {
            cwd: Path::new(&project.repo_path),
            model: &project.default_model,
            schema,
            rules,
            budget_cap,
            allow_edits: false,
            git_reads: false,
            read_only_dir: None,
        },
        session,
    )
}

/// A `claude -p` taking stream-json, as `call` says. Whatever would ask
/// permission is refused; the shell is off (but for reading git history, if
/// allowed), and so are edits unless allowed.
pub fn command(claude: &Path, call: &Call) -> Command {
    command_in(claude, call, Session::None)
}

/// `command`, with the session kept or not.
pub fn command_in(claude: &Path, call: &Call, session: Session) -> Command {
    let mut cmd = Command::new(claude);
    cmd.current_dir(call.cwd)
        .args(["-p", "--output-format", "stream-json", "--verbose", "--input-format", "stream-json"])
        .args(["--model", call.model, "--effort", EFFORT]);
    if let Some(schema) = call.schema {
        cmd.args(["--json-schema", schema]);
    }
    // By file: Ask's rules carry all of Factory's docs, far past Windows'
    // command line limit.
    match write_rules_file(call.rules) {
        Ok(path) => cmd.arg(RULES_FLAG).arg(path),
        // Unwritable temp folder: inline still works for short rules.
        Err(_) => cmd.args(["--append-system-prompt", call.rules]),
    };
    if let Some(dir) = call.read_only_dir {
        cmd.arg("--add-dir").arg(dir);
    }
    cmd.args(["--permission-mode", "dontAsk", "--strict-mcp-config"]);
    match session {
        Session::None => {
            cmd.arg("--no-session-persistence");
        }
        Session::Keep(Some(id)) => {
            cmd.args(["--resume", id]);
        }
        Session::Keep(None) => {}
    }
    if let Some(cap) = call.budget_cap {
        cmd.args(["--max-budget-usd", &format!("{cap:.4}")]);
    }
    // Variadic, so they go last.
    let mut allowed: Vec<&str> = Vec::new();
    let mut denied: Vec<&str> = vec!["PowerShell"];
    if call.git_reads {
        allowed.extend(GIT_READS);
    } else {
        denied.insert(0, "Bash");
    }
    // Deny rules beat allow rules, so the folder stays read-only with edits
    // on. An `Edit(path)` rule covers every file-editing tool.
    let mut guarded: Option<String> = None;
    if call.allow_edits {
        allowed.extend(EDITS);
        guarded = call.read_only_dir.map(|dir| format!("Edit({})", crate::cards_snapshot::rule_path(dir)));
    } else {
        denied.extend(EDITS);
    }
    if !allowed.is_empty() {
        cmd.arg("--allowedTools").args(allowed);
    }
    cmd.arg("--disallowedTools").args(denied).args(guarded);
    cmd
}

const RULES_FLAG: &str = "--append-system-prompt-file";

fn rules_dir() -> PathBuf {
    std::env::temp_dir().join("hitbox-factory-rules")
}

/// `rules` in a fresh temp file. `run_with` removes it once the process ends;
/// any left by a crash go with the next sweep.
fn write_rules_file(rules: &str) -> std::io::Result<PathBuf> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = rules_dir();
    std::fs::create_dir_all(&dir)?;
    let day = std::time::Duration::from_secs(24 * 60 * 60);
    for old in std::fs::read_dir(&dir)?.flatten() {
        let stale = old.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
        if stale.is_some_and(|age| age > day) {
            let _ = std::fs::remove_file(old.path());
        }
    }
    let path = dir.join(format!("rules-{}-{}.md", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    std::fs::write(&path, rules)?;
    Ok(path)
}

/// Remove the rules file `command_in` wrote for `cmd`, if any.
pub fn discard_rules_file(cmd: &Command) {
    let mut args = cmd.get_args();
    while let Some(arg) = args.next() {
        if arg == RULES_FLAG {
            if let Some(path) = args.next() {
                let path = Path::new(path);
                if path.parent() == Some(rules_dir().as_path()) {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
    }
}

const EDITS: [&str; 3] = ["Edit", "Write", "NotebookEdit"];
const GIT_READS: [&str; 6] = [
    "Bash(git log:*)",
    "Bash(git show:*)",
    "Bash(git diff:*)",
    "Bash(git status:*)",
    "Bash(git describe:*)",
    "Bash(git rev-parse:*)",
];

/// Why a `result` event carries no usable answer, for an error message.
pub(crate) fn failure(result: &Value) -> String {
    let errors: Vec<String> = result["errors"]
        .as_array()
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    let outcome = result["subtype"].as_str().unwrap_or("error");
    runner::failure_reason(outcome, &errors)
}

/// Start `cmd` (a `claude -p` taking stream-json), send it `text`, and wait
/// for its `result` event. Every stdout line goes past `on_line` on the way.
/// Call inside `tracked`, so Cancel can reach it. The process joins the app's
/// job object, so it ends with the app.
pub(crate) fn run(cmd: Command, text: &str, request_id: &str, on_line: &mut dyn FnMut(&str)) -> AppResult<Value> {
    let mut started = |child: &Child| {
        #[cfg(windows)]
        if let Some(job) = runner::agent_job() {
            use std::os::windows::io::AsRawHandle;
            let _ = job.assign_process(child.as_raw_handle() as isize);
        }
        let mut drafts = lock();
        let d = drafts.entry(request_id.to_string()).or_default();
        d.pid = Some(child.id());
        !d.cancelled
    };
    run_with(cmd, text, &mut started, on_line)
}

/// `run`, for a caller that tracks the process itself: `started` gets it as
/// soon as it's up (to put it in a job object, and note its pid for a
/// stop) and answers whether to carry on. No window, and stdio piped.
pub fn run_with(
    mut cmd: Command,
    text: &str,
    started: &mut dyn FnMut(&Child) -> bool,
    on_line: &mut dyn FnMut(&str),
) -> AppResult<Value> {
    let result = spawn_and_read(&mut cmd, text, started, on_line);
    discard_rules_file(&cmd);
    result
}

fn spawn_and_read(
    cmd: &mut Command,
    text: &str,
    started: &mut dyn FnMut(&Child) -> bool,
    on_line: &mut dyn FnMut(&str),
) -> AppResult<Value> {
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Other(format!("Couldn't start Claude Code ({}): {e}", Path::new(cmd.get_program()).display())))?;

    // Cancelled before it was even up: don't start.
    if !started(&child) {
        let _ = runner::kill_tree(child.id());
        let _ = child.wait();
        return Err(AppError::Invalid("Cancelled.".into()));
    }

    let mut stdin = child.stdin.take();
    let stdout = child.stdout.take().expect("stdout is piped");
    let stderr = child.stderr.take().expect("stderr is piped");
    if let Some(input) = stdin.as_mut() {
        if let Err(e) = runner::write_user_message(input, text) {
            let _ = runner::kill_tree(child.id());
            return Err(AppError::Other(format!("Couldn't send the request to Claude Code: {e}")));
        }
    }

    let stderr_tail = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = BufReader::new(stderr).read_to_string(&mut buf);
        crate::stream::truncate(buf.trim(), 2000)
    });

    let mut result: Option<Value> = None;
    for line in BufReader::new(stdout).lines() {
        let Ok(line) = line else { break };
        on_line(&line);
        let Ok(event) = serde_json::from_str::<Value>(&line) else { continue };
        if event["type"] == "result" {
            result = Some(event);
            // The answer's in: closing stdin ends the process.
            stdin = None;
        }
    }
    drop(stdin);
    let status = child.wait();
    let stderr = stderr_tail.join().unwrap_or_default();

    let Some(result) = result else {
        let code = status.ok().and_then(|s| s.code());
        return Err(AppError::Other(match (code, stderr.is_empty()) {
            (Some(code), false) => format!("Claude Code exited with code {code}: {stderr}"),
            (Some(code), true) => format!("Claude Code exited with code {code} before answering."),
            (None, _) => "Claude Code ended unexpectedly.".into(),
        }));
    };
    Ok(result)
}

// ------------------------------------------------------------------ parsing

#[derive(Deserialize)]
struct RawDrafts {
    card: RawCard,
    #[serde(default)]
    split: Vec<RawCard>,
    #[serde(default, alias = "split_reason", rename = "splitReason")]
    split_reason: Option<String>,
}

#[derive(Deserialize)]
struct RawCard {
    #[serde(default)]
    title: String,
    #[serde(default)]
    kind: Value,
    #[serde(default)]
    priority: Value,
    #[serde(default)]
    model: Value,
    /// "worktree" or "folder".
    #[serde(default)]
    place: Value,
    #[serde(default)]
    prompt: String,
    #[serde(default)]
    details: String,
    #[serde(default)]
    acceptance: Vec<String>,
    #[serde(default)]
    tags: Vec<String>,
    /// Codes of existing cards, like "HB-12".
    #[serde(default, alias = "depends_on", rename = "dependsOn")]
    depends_on: Vec<Value>,
    /// Positions in the split, from 1.
    #[serde(default, alias = "depends_on_split", rename = "dependsOnSplit")]
    depends_on_split: Vec<Value>,
}

/// The agent's answer, tidied: unknown kinds and priorities fall back to the
/// defaults, a model other than Haiku, Sonnet or Opus is dropped (the project
/// default stands), so is a place that matches the project's default
/// (`use_worktrees`), blanks go, and a "split" of fewer than two cards isn't
/// one. Without `allow_folder` any place is dropped. Dependencies on `cards`
/// are looked up by code (unknown codes go); a split card keeps only those on
/// earlier cards of the split.
pub fn parse_drafts(v: &Value, cards: &[Card], use_worktrees: bool, allow_folder: bool) -> Option<CardDrafts> {
    let raw: RawDrafts = serde_json::from_value(v.clone()).ok()?;
    let tidy = |c: RawCard| tidy(c, cards, use_worktrees, allow_folder);
    let mut card = tidy(raw.card)?;
    // One card on its own has no split to depend on.
    card.depends_on_split.clear();

    // Untitled cards drop out, so positions in the split shift: map the
    // positions the agent counted (from 1) to the ones that remain.
    let mut position = vec![None; raw.split.len()];
    let mut split: Vec<DraftCard> = Vec::new();
    for (i, c) in raw.split.into_iter().enumerate() {
        if let Some(d) = tidy(c) {
            position[i] = Some(split.len() as i32);
            split.push(d);
        }
    }
    for (i, d) in split.iter_mut().enumerate() {
        let mut mapped: Vec<i32> = d
            .depends_on_split
            .iter()
            .filter_map(|&n| usize::try_from(n - 1).ok().and_then(|n| position.get(n).copied().flatten()))
            .filter(|&p| (p as usize) < i)
            .collect();
        mapped.sort_unstable();
        mapped.dedup();
        d.depends_on_split = mapped;
    }
    let split = if split.len() >= 2 { split } else { vec![] };
    let split_reason = raw.split_reason.map(|r| r.trim().to_string()).filter(|r| !r.is_empty() && !split.is_empty());
    Some(CardDrafts { card, split, split_reason })
}

/// The card, with its `depends_on_split` still as the agent counted it (from 1).
fn tidy(c: RawCard, cards: &[Card], use_worktrees: bool, allow_folder: bool) -> Option<DraftCard> {
    let title = c.title.trim().to_string();
    if title.is_empty() {
        return None;
    }
    let lines = |items: Vec<String>| -> Vec<String> {
        items.into_iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()
    };
    let mut tags = lines(c.tags);
    let mut seen = std::collections::HashSet::new();
    tags.retain(|t| seen.insert(t.to_lowercase()));
    tags.truncate(3);
    let mut depends_on: Vec<DraftDependency> = Vec::new();
    for code in c.depends_on.iter().filter_map(Value::as_str) {
        let code = code.trim();
        let found = cards.iter().find(|k| k.code.eq_ignore_ascii_case(code));
        if let Some(k) = found.filter(|k| !depends_on.iter().any(|d| d.id == k.id)) {
            depends_on.push(DraftDependency { id: k.id.clone(), code: k.code.clone() });
        }
    }
    Some(DraftCard {
        title,
        kind: serde_json::from_value(c.kind).unwrap_or(CardKind::Feature),
        priority: serde_json::from_value(c.priority).unwrap_or(CardPriority::Normal),
        model: c.model.as_str().filter(|m| matches!(*m, "sonnet" | "opus" | "haiku")).map(str::to_string),
        use_worktree: match c.place.as_str().filter(|_| allow_folder) {
            Some("worktree") => Some(true),
            Some("folder") => Some(false),
            _ => None,
        }
        .filter(|&w| w != use_worktrees),
        prompt: c.prompt.trim().to_string(),
        details: c.details.trim().to_string(),
        acceptance: lines(c.acceptance),
        tags,
        depends_on,
        depends_on_split: c.depends_on_split.iter().filter_map(|n| n.as_i64()).filter_map(|n| i32::try_from(n).ok()).collect(),
    })
}
