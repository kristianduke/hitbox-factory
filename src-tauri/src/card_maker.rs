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
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::models::*;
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
    let result = ask(app, &project, Some(&prompt::draft_schema()), &prompt::card_maker_rules(), &text, request_id)?;
    parse_drafts(&result["structured_output"], &cards)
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
) -> AppResult<Value> {
    let state = app.state::<AppState>();
    let settings = run_store::get_settings(&*state.db()?)?;
    let api_key = runner::api_key_for(project)?;
    let remaining = runner::budget_remaining(&state, project)?;
    let claude = runner::resolve_claude(&settings)?;

    let mut cmd = read_only_command(&claude, project, schema, rules, remaining);
    runner::set_billing_env(&mut cmd, api_key.as_deref());
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    run(cmd, &claude, text, request_id, &mut |_| {})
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
    let mut cmd = Command::new(claude);
    cmd.current_dir(&project.repo_path)
        .args(["-p", "--output-format", "stream-json", "--verbose", "--input-format", "stream-json"])
        .args(["--model", &project.default_model, "--effort", EFFORT]);
    if let Some(schema) = schema {
        cmd.args(["--json-schema", schema]);
    }
    cmd.args(["--append-system-prompt", rules])
        .args(["--permission-mode", "dontAsk", "--strict-mcp-config", "--no-session-persistence"]);
    if let Some(cap) = budget_cap {
        cmd.args(["--max-budget-usd", &format!("{cap:.4}")]);
    }
    // Variadic, so it goes last.
    cmd.args(["--disallowedTools", "Bash", "PowerShell", "Edit", "Write", "NotebookEdit"]);
    cmd
}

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
/// Call inside `tracked`, so Cancel can reach it.
pub(crate) fn run(
    mut cmd: Command,
    claude: &Path,
    text: &str,
    request_id: &str,
    on_line: &mut dyn FnMut(&str),
) -> AppResult<Value> {
    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Other(format!("Couldn't start Claude Code ({}): {e}", claude.display())))?;

    #[cfg(windows)]
    if let Some(job) = runner::agent_job() {
        use std::os::windows::io::AsRawHandle;
        let _ = job.assign_process(child.as_raw_handle() as isize);
    }

    // Cancelled before it was even up: don't start.
    let cancelled = {
        let mut drafts = lock();
        let d = drafts.entry(request_id.to_string()).or_default();
        d.pid = Some(child.id());
        d.cancelled
    };
    if cancelled {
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
/// default stands), blanks go, and a "split" of fewer than two cards isn't
/// one. Dependencies on `cards` are looked up by code (unknown codes go); a
/// split card keeps only those on earlier cards of the split.
pub fn parse_drafts(v: &Value, cards: &[Card]) -> Option<CardDrafts> {
    let raw: RawDrafts = serde_json::from_value(v.clone()).ok()?;
    let mut card = tidy(raw.card, cards)?;
    // One card on its own has no split to depend on.
    card.depends_on_split.clear();

    // Untitled cards drop out, so positions in the split shift: map the
    // positions the agent counted (from 1) to the ones that remain.
    let mut position = vec![None; raw.split.len()];
    let mut split: Vec<DraftCard> = Vec::new();
    for (i, c) in raw.split.into_iter().enumerate() {
        if let Some(d) = tidy(c, cards) {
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
fn tidy(c: RawCard, cards: &[Card]) -> Option<DraftCard> {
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
        prompt: c.prompt.trim().to_string(),
        details: c.details.trim().to_string(),
        acceptance: lines(c.acceptance),
        tags,
        depends_on,
        depends_on_split: c.depends_on_split.iter().filter_map(|n| n.as_i64()).filter_map(|n| i32::try_from(n).ok()).collect(),
    })
}
