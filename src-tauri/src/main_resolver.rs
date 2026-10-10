//! AI resolution for the project folder: approving (or reverting) is blocked
//! by uncommitted changes on the base branch, or starting a card without
//! worktrees is blocked by uncommitted changes on whatever is checked out, so
//! an agent reviews them and commits or stashes them, and the blocked action
//! can go through.
//!
//! One short `claude -p` in the project folder itself (not a worktree),
//! started and cancelled the way the Card Maker's are (`card_maker::tracked`,
//! `cancel`, `run`). These are the user's own edits, so the agent may only
//! keep them: it reads, and runs the git commands in `ALLOWED`. Everything
//! else is refused (`dontAsk`), and the git commands that throw work away
//! are denied outright, whatever the user's own settings allow.
//!
//! What it did is read back from git afterwards (new commits, a new stash
//! entry, what's left), not taken from the agent's word.

use std::path::Path;
use std::process::{Command, Stdio};

use tauri::{AppHandle, Manager};
use tauri_specta::Event;

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::stream::StreamParser;
use crate::{card_maker, diff, git, prompt, run_store, runner, store};

/// Committing a few files is a short job.
const EFFORT: &str = "medium";

/// The git commands that keep work: look, add, commit, stash.
const ALLOWED: &[&str] = &[
    "Bash(git status:*)",
    "Bash(git diff:*)",
    "Bash(git log:*)",
    "Bash(git show:*)",
    "Bash(git add:*)",
    "Bash(git commit:*)",
    "Bash(git stash push:*)",
];

/// Never, even if the user's settings allow it: anything that edits, throws
/// away or rewrites.
const DENIED: &[&str] = &[
    "Edit",
    "Write",
    "NotebookEdit",
    "PowerShell",
    "Bash(git checkout:*)",
    "Bash(git restore:*)",
    "Bash(git reset:*)",
    "Bash(git clean:*)",
    "Bash(git rm:*)",
    "Bash(git mv:*)",
    "Bash(git switch:*)",
    "Bash(git stash drop:*)",
    "Bash(git stash pop:*)",
    "Bash(git stash clear:*)",
    "Bash(git stash apply:*)",
    "Bash(git commit --amend:*)",
    "Bash(git rebase:*)",
    "Bash(git merge:*)",
    "Bash(git push:*)",
    "Bash(rm:*)",
    "Bash(mv:*)",
];

/// Resolve the project folder's uncommitted changes. Blocks until the agent
/// is done (tens of seconds); `cancel` from another call stops it.
pub fn resolve(app: &AppHandle, project_id: &str, purpose: CleanFor, request_id: &str) -> AppResult<MainResolution> {
    card_maker::tracked(request_id, || work(app, project_id, purpose, request_id))
}

/// Stop a resolution in flight. Unknown or finished ids are fine.
pub fn cancel(request_id: &str) -> AppResult<()> {
    card_maker::cancel(request_id)
}

fn work(app: &AppHandle, project_id: &str, purpose: CleanFor, request_id: &str) -> AppResult<MainResolution> {
    let state = app.state::<AppState>();
    let (project, settings) = {
        let db = state.db()?;
        (store::get_project(&db, project_id)?, run_store::get_settings(&db)?)
    };
    let repo = Path::new(&project.repo_path);
    let base = &project.base_branch;
    git::ensure_clearable(repo, base, purpose)?;
    // On the base branch for a merge; for a start, whichever branch it's on.
    let branch = git::current_branch(repo).unwrap_or_else(|| base.clone());
    let changes = diff::main_diff(repo, base, purpose)?;
    if changes.files.is_empty() {
        return Ok(MainResolution {
            summary: "Nothing to do: the folder is already clean.".into(),
            commits: vec![],
            stashed: false,
            left: changes,
        });
    }
    let head = git::rev_parse(repo, "HEAD")?;
    let stash = git::stash_top(repo);

    let api_key = runner::api_key_for(&project)?;
    let remaining = runner::budget_remaining(&state, &project)?;
    let claude = runner::resolve_claude(&settings)?;

    let mut cmd = Command::new(&claude);
    cmd.current_dir(repo)
        .args(["-p", "--output-format", "stream-json", "--verbose", "--input-format", "stream-json"])
        .args(["--model", &project.default_model, "--effort", EFFORT])
        .args(["--json-schema", prompt::MAIN_RESOLUTION_SCHEMA])
        .args(["--append-system-prompt", &prompt::main_resolver_rules(&branch, purpose)])
        // Only what's allowed below: whatever would ask permission is refused.
        .args(["--permission-mode", "dontAsk", "--strict-mcp-config", "--no-session-persistence"]);
    if let Some(cap) = remaining {
        cmd.args(["--max-budget-usd", &format!("{cap:.4}")]);
    }
    // Variadic, so they go last.
    cmd.arg("--allowedTools").args(ALLOWED);
    cmd.arg("--disallowedTools").args(DENIED);
    runner::set_billing_env(&mut cmd, api_key.as_deref());
    // A commit with no message would wait on an editor no one can see.
    cmd.env("GIT_EDITOR", "true").env("GIT_TERMINAL_PROMPT", "0");
    if !git::has_identity(repo) {
        // As for merges: the app's identity when git has none of the user's.
        for (k, v) in [
            ("GIT_AUTHOR_NAME", "Hitbox Factory"),
            ("GIT_AUTHOR_EMAIL", "factory@localhost"),
            ("GIT_COMMITTER_NAME", "Hitbox Factory"),
            ("GIT_COMMITTER_EMAIL", "factory@localhost"),
        ] {
            cmd.env(k, v);
        }
    }
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let text = prompt::main_resolver_prompt(&project, &branch, purpose, &changes);
    let mut parser = StreamParser::new();
    let mut on_line = |line: &str| {
        for item in parser.parse_line(line) {
            if let TranscriptItem::ToolUse { summary, .. } = item {
                let _ = MainResolutionStep { request_id: request_id.to_string(), step: summary }.emit(app);
            }
        }
    };
    let result = card_maker::run(cmd, &text, request_id, &mut on_line)?;
    run_store::record_spend(&*state.db()?, &project.id, run_store::SpendSource::Resolve, &project.default_model, &result)?;

    let summary = result["structured_output"]["summary"].as_str().map(str::trim).unwrap_or_default().to_string();
    let failed = result["is_error"].as_bool().unwrap_or(false) || summary.is_empty();
    let mut resolution = what_changed(repo, base, purpose, &head, stash.as_deref(), summary)?;
    if failed {
        let reason = card_maker::failure(&result);
        // Nothing done: an error. Something done: say what, and that it stopped.
        if resolution.commits.is_empty() && !resolution.stashed {
            return Err(AppError::Other(format!("The agent didn't resolve the changes: {reason}.")));
        }
        resolution.summary = format!("It stopped before finishing: {reason}.");
    }
    Ok(resolution)
}

/// What happened to the folder since `head` and `stash` (the newest stash
/// entry, if any) were read: the commits made on top of `head`, whether
/// something was stashed, and what's still in the way of `purpose`.
pub fn what_changed(
    repo: &Path,
    base: &str,
    purpose: CleanFor,
    head: &str,
    stash: Option<&str>,
    summary: String,
) -> AppResult<MainResolution> {
    Ok(MainResolution {
        summary,
        commits: diff::commits(repo, &format!("{head}..HEAD"))?,
        stashed: git::stash_top(repo).as_deref() != stash,
        left: diff::main_diff(repo, base, purpose)?,
    })
}
