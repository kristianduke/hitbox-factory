//! Running cards through headless Claude Code.
//!
//! One `claude -p` process per run, in the card's git worktree (or, for a
//! card set to work there, the project folder on the card's branch), speaking
//! stream-json both ways: stdin stays open while it works (so people can send
//! messages into a live run) and is closed at its first `result`. That isn't
//! always the end: a turn that leaves background tasks or subagents going
//! still emits a `result`, and the CLI carries on with another turn (and
//! another `result`) when they finish. So the run ends when the process does,
//! and its last `result` is the one that counts. Answers and fixes are new runs that `--resume` the same
//! session. Every transcript step is stored and emitted as it happens.
//!
//! Locks: the database mutex is never held across git, process spawning or
//! I/O waits, only around the individual reads and writes.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::Mutex;

use tauri::{AppHandle, Manager};
use tauri_specta::Event;

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::prompt::{self, PriorWork};
use crate::stream::StreamParser;
use crate::{git, run_store, store};

/// Live processes, by run id.
#[derive(Default)]
pub struct Runner {
    procs: Mutex<HashMap<String, Proc>>,
    /// The latest plan usage seen from any run.
    pub rate_limit: Mutex<Option<RateLimit>>,
}

struct Proc {
    pid: u32,
    card_id: String,
    project_id: String,
    /// Taken (and so closed) at the run's first result. Not the run's end:
    /// see the module docs.
    stdin: Option<ChildStdin>,
    stop_requested: bool,
    /// Everything the agent started. Dropped (so all of it ends) when the
    /// run is finalised, or straight away on Stop.
    job: Option<RunJob>,
}

impl Runner {
    /// Live runs per project, for the scheduler's limits.
    pub fn running_by_project(&self) -> HashMap<String, i32> {
        let mut counts = HashMap::new();
        if let Ok(procs) = self.procs.lock() {
            for p in procs.values() {
                *counts.entry(p.project_id.clone()).or_insert(0) += 1;
            }
        }
        counts
    }

    fn running_for_card(&self, card_id: &str) -> Option<String> {
        let procs = self.procs.lock().ok()?;
        procs.iter().find(|(_, p)| p.card_id == card_id).map(|(id, _)| id.clone())
    }
}

/// What to send: the card's full prompt, or a message into its session.
pub enum Instruction {
    Initial,
    Resume { kind: RunKind, message: String },
}

/// Start a run on a card. Returns once the process is up; the run carries on
/// in the background and reports through events.
pub fn start(app: &AppHandle, card_id: &str, instruction: Instruction) -> AppResult<Run> {
    let state = app.state::<AppState>();
    if state.runner.running_for_card(card_id).is_some() {
        return Err(AppError::Invalid("An agent is already working on this card.".into()));
    }

    // Gather everything under one short lock.
    let (project, card, settings, checkpoint, prior, (deps, waiting), holder) = {
        let db = state.db()?;
        let card = store::get_card(&db, card_id)?;
        let project = store::get_project(&db, &card.project_id)?;
        let settings = run_store::get_settings(&db)?;
        let checkpoints = store::list_checkpoints(&db, &project.id)?;
        let checkpoint = card.checkpoint_id.as_ref().and_then(|id| checkpoints.iter().find(|c| &c.id == id)).cloned();
        let prior = prior_work(&db, &project.id, checkpoint.as_ref(), &checkpoints)?;
        let deps = dependency_work(&db, &card)?;
        let cards = store::list_cards(&db, &project.id)?;
        let holder = crate::scheduler::folder_holder(&project, &cards).filter(|h| h.id != card.id).map(|h| h.code.clone());
        (project, card, settings, checkpoint, prior, deps, holder)
    };

    let (kind, prompt_text, resume) = match instruction {
        Instruction::Initial => {
            if let Some(cp) = &checkpoint {
                let db = state.db()?;
                if let Some(blocker) = closed_gate(&db, &project.id, cp)? {
                    return Err(AppError::Invalid(format!(
                        "{} can't start yet: its checkpoint waits for “{blocker}”, which isn't complete.",
                        card.code
                    )));
                }
            }
            if !waiting.is_empty() {
                return Err(AppError::Invalid(format!(
                    "{} can't start yet: it waits on {}, which isn't done.",
                    card.code,
                    waiting.join(", ")
                )));
            }
            let attachments_dir = attachments_dir(&state.data_dir, &card.id);
            let text = prompt::initial_prompt(
                &project,
                &card,
                checkpoint.as_ref(),
                &prior,
                &deps,
                attachments_dir.as_deref().map(|p| p.to_str().unwrap_or_default()),
            );
            (RunKind::Initial, text, None)
        }
        Instruction::Resume { kind, message } => {
            let session = card
                .session_id
                .clone()
                .ok_or_else(|| AppError::Invalid("This card has no agent session to continue. Start it fresh instead.".into()))?;
            (kind, message, Some(session))
        }
    };

    let api_key = api_key_for(&project)?;

    // The project budget is a ceiling across all its runs: refuse at it, and
    // cap this run at what's left: the CLI only checks between turns, so a
    // per-run cap is what keeps one run from blowing through it.
    let remaining = budget_remaining(&state, &project)?;
    let run_cap = match (card.budget_usd, remaining) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };

    // The card's worktree and branch. A card keeps the place it started in;
    // a new one follows its own choice, else the project's setting: its own
    // worktree, or the project folder itself.
    let branch = card.branch.clone().unwrap_or_else(|| git::card_branch(&card.code, &card.id));
    let worktree = card.worktree_path.clone().map(PathBuf::from).unwrap_or_else(|| {
        if crate::scheduler::uses_folder(&project, &card) {
            PathBuf::from(&project.repo_path)
        } else {
            state.data_dir.join("worktrees").join(&project.id).join(card.code.to_lowercase())
        }
    });
    let in_main = worktree == Path::new(&project.repo_path);
    if in_main {
        if let Some(code) = holder {
            return Err(AppError::Invalid(crate::scheduler::folder_held(&code)));
        }
        git::ensure_main_on_branch(&worktree, &branch, &project.base_branch)?;
    } else {
        git::ensure_worktree(Path::new(&project.repo_path), &worktree, &branch, &project.base_branch)?;
    }

    let model = card.model.clone().unwrap_or_else(|| project.default_model.clone());
    let effort = card.effort.clone().unwrap_or_else(|| project.default_effort.clone());
    let claude = resolve_claude(&settings)?;

    let mut cmd = Command::new(&claude);
    cmd.current_dir(&worktree)
        .args(["-p", "--output-format", "stream-json", "--verbose", "--input-format", "stream-json"])
        .args(["--model", &model, "--effort", &effort])
        .args(["--json-schema", prompt::REPORT_SCHEMA])
        .args(["--append-system-prompt", &prompt::working_rules(&project, &branch, !in_main, crate::docs::has_docs(&worktree))]);
    if let Some(session) = &resume {
        cmd.args(["--resume", session]);
    }
    if let Some(cap) = run_cap {
        // Two decimals would round a tiny remainder to $0.00; keep four.
        cmd.args(["--max-budget-usd", &format!("{cap:.4}")]);
    }
    if let Some(dir) = attachments_dir(&state.data_dir, &card.id) {
        cmd.arg("--add-dir").arg(dir);
    }
    if let Some(mcp) = project.mcp_config_path.as_deref().filter(|p| !p.trim().is_empty()) {
        cmd.args(["--mcp-config", mcp]);
    }
    match project.permission_mode {
        PermissionMode::AcceptEdits => {
            cmd.args(["--permission-mode", "acceptEdits"]);
            if !project.allowed_tools.is_empty() {
                // Variadic, so it goes last: everything after it is a tool rule.
                cmd.arg("--allowedTools").args(&project.allowed_tools);
            }
        }
        PermissionMode::Auto => {
            cmd.args(["--permission-mode", "auto"]);
        }
        PermissionMode::BypassPermissions => {
            cmd.args(["--permission-mode", "bypassPermissions"]);
        }
    }
    set_billing_env(&mut cmd, api_key.as_deref());
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    // Record the run and move the card before spawning, so a failure to spawn
    // still leaves a visible, explained run behind.
    let run = {
        let db = state.db()?;
        let run = run_store::insert_run(
            &db,
            run_store::NewRun {
                card_id: &card.id,
                project_id: &project.id,
                kind,
                model: &model,
                effort: &effort,
                prompt: &prompt_text,
                session_id: resume.as_deref(),
            },
        )?;
        run_store::set_card_work(&db, &card.id, Some(&branch), Some(&worktree.to_string_lossy()), card.session_id.as_deref())?;
        run_store::set_card_status(&db, &card.id, CardStatus::Running)?;
        run
    };
    card_changed(app, &project.id, &card.id);

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => {
            let message = format!("Couldn't start Claude Code ({}): {e}", claude.display());
            fail_before_start(app, &run, &message);
            return Err(AppError::Other(message));
        }
    };

    // Into the run's own job object: when the run ends, or the app does,
    // Windows ends this agent and everything it started.
    let job = RunJob::new();
    job.assign(&child);

    let mut stdin = child.stdin.take();
    let stdout = child.stdout.take().expect("stdout is piped");
    let stderr = child.stderr.take().expect("stderr is piped");

    // The first message: the prompt itself.
    if let Some(input) = stdin.as_mut() {
        if let Err(e) = write_user_message(input, &prompt_text) {
            let _ = kill_tree(child.id());
            let message = format!("Couldn't send the prompt to Claude Code: {e}");
            fail_before_start(app, &run, &message);
            return Err(AppError::Other(message));
        }
    }

    state.runner.procs.lock().map_err(poisoned)?.insert(
        run.id.clone(),
        Proc {
            pid: child.id(),
            card_id: card.id.clone(),
            project_id: project.id.clone(),
            stdin,
            stop_requested: false,
            job: Some(job),
        },
    );

    // stderr: keep the tail, for explaining a crash.
    let stderr_tail = std::sync::Arc::new(Mutex::new(String::new()));
    {
        let tail = stderr_tail.clone();
        std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = BufReader::new(stderr).read_to_string(&mut buf);
            if let Ok(mut t) = tail.lock() {
                *t = crate::stream::truncate(buf.trim(), 2000);
            }
        });
    }

    let app2 = app.clone();
    let run2 = run.clone();
    let initial_item = TranscriptItem::UserMessage { text: prompt_text.clone() };
    std::thread::spawn(move || {
        let mut seq = 0;
        let mut finished: Option<TranscriptItem> = None;
        record(&app2, &run2, &mut seq, initial_item);

        let mut parser = StreamParser::new();
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            for item in parser.parse_line(&line) {
                on_item(&app2, &run2, &item);
                if matches!(item, TranscriptItem::Finished { .. }) {
                    // The latest wins: background work can bring more turns.
                    finished = Some(item.clone());
                    // No more messages; the process exits once its work is done.
                    close_stdin(&app2, &run2.id);
                }
                record(&app2, &run2, &mut seq, item);
            }
        }
        let status = child.wait();
        // Give the stderr reader a moment to finish its last read.
        std::thread::sleep(std::time::Duration::from_millis(50));
        let exit = status.ok().and_then(|s| s.code());
        let tail = stderr_tail.lock().map(|t| t.clone()).unwrap_or_default();
        finalize(&app2, &run2, finished, exit, &tail, &mut seq);
    });

    Ok(run)
}

/// Send a message into a live run.
pub fn send_message(app: &AppHandle, run_id: &str, text: &str) -> AppResult<()> {
    let text = text.trim();
    if text.is_empty() {
        return Err(AppError::Invalid("The message is empty.".into()));
    }
    let state = app.state::<AppState>();
    {
        let mut procs = state.runner.procs.lock().map_err(poisoned)?;
        let proc = procs.get_mut(run_id).ok_or_else(|| AppError::Invalid("That run has already finished.".into()))?;
        let stdin =
            proc.stdin.as_mut().ok_or_else(|| AppError::Invalid("That run is wrapping up and can't take messages.".into()))?;
        write_user_message(stdin, text)?;
    }
    let run = run_store::get_run(&*state.db()?, run_id)?;
    let seq = next_seq(app, run_id);
    let mut seq = seq;
    record(app, &run, &mut seq, TranscriptItem::UserMessage { text: text.to_string() });
    Ok(())
}

/// Stop a run: kill its whole process tree. The reader thread finalises it.
pub fn stop(app: &AppHandle, run_id: &str) -> AppResult<()> {
    let state = app.state::<AppState>();
    let (pid, job) = {
        let mut procs = state.runner.procs.lock().map_err(poisoned)?;
        let proc = procs.get_mut(run_id).ok_or_else(|| AppError::Invalid("That run isn't running.".into()))?;
        proc.stop_requested = true;
        proc.stdin = None;
        (proc.pid, proc.job.take())
    };
    let killed = kill_tree(pid);
    // Then whatever outlived its parent, which the tree kill can't see.
    drop(job);
    killed
}

/// Stop whatever is running on a card (before deleting it, say).
pub fn stop_card(app: &AppHandle, card_id: &str) {
    if let Some(run_id) = app.state::<AppState>().runner.running_for_card(card_id) {
        let _ = stop(app, &run_id);
    }
}

/// Approve a card in Review: commit anything left, merge its branch into the
/// base branch, clean up. On a conflict, the agent is asked to rebase.
pub fn approve(app: &AppHandle, card_id: &str) -> AppResult<()> {
    let state = app.state::<AppState>();
    let (card, project) = {
        let db = state.db()?;
        let card = store::get_card(&db, card_id)?;
        let project = store::get_project(&db, &card.project_id)?;
        (card, project)
    };
    if card.status != CardStatus::Review {
        return Err(AppError::Invalid("Only cards in Review can be approved.".into()));
    }
    let repo = Path::new(&project.repo_path);

    let (Some(branch), Some(worktree)) = (card.branch.clone(), card.worktree_path.clone()) else {
        // Nothing was ever branched (shouldn't happen for Review); just accept it.
        let db = state.db()?;
        run_store::set_card_status(&db, card_id, CardStatus::Done)?;
        drop(db);
        card_changed(app, &project.id, card_id);
        return Ok(());
    };
    let worktree = PathBuf::from(worktree);
    // A dev server running from the worktree would hold its files open, or
    // rewrite them while they're committed.
    crate::profile_runner::stop_card(app, card_id);

    let leftovers = format!("{}: changes left uncommitted at approval", card.code);
    if worktree == repo {
        // It ran in the project folder: commit there, and go back to the base
        // branch to merge.
        git::leave_card_branch(repo, &branch, &project.base_branch, &leftovers)?;
    } else if git::is_worktree(repo, &worktree) {
        // A folder git no longer knows (left by an approval that merged but
        // couldn't delete it) has nothing to commit.
        git::commit_leftovers(&worktree, &leftovers)?;
    }
    let message = format!("Merge {}: {}", card.code, card.title);
    match git::merge_into_base(repo, &project.base_branch, &branch, &message)? {
        outcome @ (git::MergeOutcome::Merged | git::MergeOutcome::NothingToMerge) => {
            let merged = finish_approval(&state.db, repo, &project, card_id, &branch, &worktree, &outcome)?;
            card_changed(app, &project.id, card_id);
            // Done can complete a checkpoint, and open the gate after it.
            crate::scheduler::kick();
            if project.push_after_merge && merged.is_some() {
                push_after_merge(app, &project, card_id);
            }
            Ok(())
        }
        git::MergeOutcome::Conflict(files) => {
            {
                let db = state.db()?;
                run_store::add_thread(
                    &db,
                    card_id,
                    None,
                    ThreadKind::System,
                    &format!(
                        "Merging into `{}` conflicted in {}. Asked the agent to rebase and resolve.",
                        project.base_branch,
                        files.iter().map(|f| format!("`{f}`")).collect::<Vec<_>>().join(", ")
                    ),
                    None,
                )?;
            }
            start(
                app,
                card_id,
                Instruction::Resume { kind: RunKind::Rebase, message: prompt::rebase_prompt(&project.base_branch, &files) },
            )?;
            Ok(())
        }
    }
}

/// The merge is in: record it, take the card's worktree down and mark it
/// Done. From here nothing fails the approval: a worktree folder that can't
/// be deleted is noted on the card and left behind. A card that ran in the
/// project folder (`worktree` is `repo`) only loses its branch; the folder
/// stays. Returns the merge commit.
pub fn finish_approval(
    db: &Mutex<rusqlite::Connection>,
    repo: &Path,
    project: &Project,
    card_id: &str,
    branch: &str,
    worktree: &Path,
    outcome: &git::MergeOutcome,
) -> AppResult<Option<String>> {
    // Remember the merge commit: the branch is about to go, and this is how
    // the card's changes stay viewable afterwards. Nothing to merge can mean
    // an earlier approval merged it already; find that merge.
    let merged = match outcome {
        git::MergeOutcome::Merged => git::rev_parse(repo, "HEAD").ok(),
        _ => git::merge_commit_for(repo, &project.base_branch, branch).ok().flatten(),
    };
    let removed = if worktree == repo {
        // Merged by now, so `-d` takes it; if not, the branch just stays.
        let _ = git::delete_merged_branch(repo, branch);
        Ok(())
    } else {
        remove_worktree_retrying(repo, worktree, branch)
    };
    let db = db.lock().map_err(poisoned)?;
    crate::profile_store::forget_setups(&db, card_id)?;
    run_store::set_merged_commit(&db, card_id, merged.as_deref())?;
    run_store::set_card_work(&db, card_id, None, None, None)?;
    run_store::set_card_status(&db, card_id, CardStatus::Done)?;
    run_store::add_thread(
        &db,
        card_id,
        None,
        ThreadKind::System,
        &format!("Approved and merged into `{}`.", project.base_branch),
        None,
    )?;
    if let Err(e) = removed {
        run_store::add_thread(
            &db,
            card_id,
            None,
            ThreadKind::System,
            &format!("Couldn't delete the worktree folder `{}`: {e}", worktree.display()),
            None,
        )?;
    }
    Ok(merged)
}

/// Revert a Done card: undo its merge on the base branch with a new commit,
/// then push if the project pushes after approving.
pub fn revert(app: &AppHandle, card_id: &str) -> AppResult<()> {
    let state = app.state::<AppState>();
    let project = revert_merged(&state.db, card_id)?;
    card_changed(app, &project.id, card_id);
    // Leaving Done can reopen a checkpoint and hold back the cards after it.
    crate::scheduler::kick();
    if project.push_after_merge {
        push_after_merge(app, &project, card_id);
    }
    Ok(())
}

/// The revert itself: a revert commit for the card's merge on the base
/// branch, then the card goes back to Backlog to be run again, with no merge
/// commit (nothing of it is merged now). Returns the card's project.
pub fn revert_merged(db: &Mutex<rusqlite::Connection>, card_id: &str) -> AppResult<Project> {
    let (card, project, merged) = {
        let db = db.lock().map_err(poisoned)?;
        let card = store::get_card(&db, card_id)?;
        let project = store::get_project(&db, &card.project_id)?;
        let merged = run_store::merged_commit(&db, card_id)?;
        (card, project, merged)
    };
    if card.status != CardStatus::Done {
        return Err(AppError::Invalid("Only Done cards can be reverted.".into()));
    }
    let Some(merged) = merged else {
        return Err(AppError::Invalid(format!("{} has no merge to revert.", card.code)));
    };
    let repo = Path::new(&project.repo_path);
    let message = format!("Revert {}: {}", card.code, card.title);
    git::revert_merge(repo, &project.base_branch, &merged, &message)?;
    let commit = git::rev_parse(repo, "HEAD").unwrap_or_default();

    let db = db.lock().map_err(poisoned)?;
    run_store::set_merged_commit(&db, card_id, None)?;
    store::move_card(&db, card_id, CardStatus::Backlog, i32::MAX)?;
    run_store::add_thread(
        &db,
        card_id,
        None,
        ThreadKind::System,
        &format!("Reverted on `{}` in {}. Back to Backlog.", project.base_branch, &commit[..commit.len().min(7)]),
        None,
    )?;
    Ok(project)
}

/// Discard a started card's work: stop its agent if one is still going, throw
/// away its changes and branch, and send it back to Backlog to start fresh.
pub fn discard(app: &AppHandle, card_id: &str) -> AppResult<()> {
    let state = app.state::<AppState>();
    stop_card(app, card_id);
    crate::profile_runner::stop_card(app, card_id);
    wait_for_runs_to_end(&state, card_id);
    let project = discard_work(&state.db, card_id)?;
    card_changed(app, &project.id, card_id);
    // The project folder (or an agent slot) may be free now.
    crate::scheduler::kick();
    Ok(())
}

/// A stopped run is finalised on its reader thread, which moves the card to
/// Needs input. Wait for that, so it can't land after the card is discarded.
fn wait_for_runs_to_end(state: &AppState, card_id: &str) {
    for _ in 0..50 {
        let running = state.runner.running_for_card(card_id).is_some()
            || state
                .db()
                .ok()
                .and_then(|db| run_store::list_card_runs(&db, card_id).ok())
                .is_some_and(|runs| runs.iter().any(|r| r.status == RunStatus::Running));
        if !running {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

/// The discard itself, once nothing runs on the card. A card in the project
/// folder sends it back to the base branch with the card's changes gone; a
/// card in a worktree has its worktree removed. Either way its branch is force
/// deleted and the card returns to the end of Backlog with no branch,
/// worktree or session, so the next start is fresh from its prompt. Its
/// prompt, attachments and run history stay. Returns the card's project.
pub fn discard_work(db: &Mutex<rusqlite::Connection>, card_id: &str) -> AppResult<Project> {
    let (card, project) = {
        let db = db.lock().map_err(poisoned)?;
        let card = store::get_card(&db, card_id)?;
        let project = store::get_project(&db, &card.project_id)?;
        (card, project)
    };
    // A card shelved to Backlog or Queued keeps its work, so it can go too.
    let started = card.worktree_path.is_some() || card.branch.is_some();
    match card.status {
        CardStatus::NeedsInput | CardStatus::Review => {}
        CardStatus::Backlog | CardStatus::Queued if started => {}
        CardStatus::Running => {
            return Err(AppError::Invalid(format!("{}'s agent hasn't stopped yet. Try again in a moment.", card.code)))
        }
        CardStatus::Done => return Err(AppError::Invalid("Done cards can't be discarded. Use Revert instead.".into())),
        _ => return Err(AppError::Invalid(format!("{} hasn't started, so there's nothing to discard.", card.code))),
    }
    let repo = Path::new(&project.repo_path);
    let branch = card.branch.clone().unwrap_or_else(|| git::card_branch(&card.code, &card.id));
    match card.worktree_path.as_deref().map(Path::new) {
        Some(wt) if wt == repo => git::discard_card_branch(repo, &branch, &project.base_branch)?,
        Some(wt) => {
            // If the folder can't go, stop here: a later start would reuse it.
            remove_worktree_retrying(repo, wt, &branch)?;
            git::force_delete_branch(repo, &branch)?;
        }
        // Never got a place to work (it failed before starting): only a stray branch, if any.
        None => git::force_delete_branch(repo, &branch)?,
    }

    let db = db.lock().map_err(poisoned)?;
    crate::profile_store::forget_setups(&db, card_id)?;
    run_store::set_card_work(&db, card_id, None, None, None)?;
    store::move_card(&db, card_id, CardStatus::Backlog, i32::MAX)?;
    run_store::add_thread(
        &db,
        card_id,
        None,
        ThreadKind::System,
        &format!("Discarded its changes and deleted `{branch}`. Back to Backlog."),
        None,
    )?;
    Ok(project)
}

/// Remove a card's worktree, giving a just-stopped run profile a moment to let
/// go of its files.
fn remove_worktree_retrying(repo: &Path, worktree: &Path, branch: &str) -> AppResult<()> {
    let mut tries = 0;
    loop {
        match git::remove_worktree(repo, worktree, branch) {
            Err(_) if tries < 4 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
            result => return result,
        }
    }
}

/// Push the base branch after an approved merge, off the approving thread (a
/// push can take seconds). A failure is noted on the card; the merge stands.
fn push_after_merge(app: &AppHandle, project: &Project, card_id: &str) {
    let (app, project, card_id) = (app.clone(), project.clone(), card_id.to_string());
    std::thread::spawn(move || {
        let note = match crate::github::push(Path::new(&project.repo_path), &project.base_branch) {
            Ok(()) => format!("Pushed `{}` to origin.", project.base_branch),
            Err(e) => format!("Couldn't push `{}` to origin: {e}", project.base_branch),
        };
        let state = app.state::<AppState>();
        if let Ok(db) = state.db() {
            let _ = run_store::add_thread(&db, &card_id, None, ThreadKind::System, &note, None);
        }
        card_changed(&app, &project.id, &card_id);
    });
}

// ------------------------------------------------- shared with card_maker

/// The API key to run with, for projects that bill one.
pub(crate) fn api_key_for(project: &Project) -> AppResult<Option<String>> {
    match project.billing {
        Billing::ApiKey => {
            Ok(Some(crate::secrets::KeyStore::app().get()?.ok_or_else(|| {
                AppError::Invalid("This project bills an API key, but none is set. Add one in Settings.".into())
            })?))
        }
        Billing::Subscription => Ok(None),
    }
}

pub(crate) fn set_billing_env(cmd: &mut Command, api_key: Option<&str>) {
    match api_key {
        // API-key billing: the key from the credential store, for this process only.
        Some(key) => {
            cmd.env("ANTHROPIC_API_KEY", key);
        }
        // Subscription billing: the CLI's own login, never a stray key from the environment.
        None => {
            cmd.env_remove("ANTHROPIC_API_KEY");
        }
    }
}

/// What's left of the project's budget (None: no budget). Refuses once it's spent.
pub(crate) fn budget_remaining(state: &AppState, project: &Project) -> AppResult<Option<f64>> {
    let Some(budget) = project.budget_usd else { return Ok(None) };
    let spent = run_store::project_spend(&*state.db()?, &project.id)?;
    if spent >= budget {
        return Err(AppError::Invalid(format!(
            "{} has used its ${budget:.2} budget (${spent:.2} spent). Raise it in the project's settings to keep going.",
            project.name
        )));
    }
    Ok(Some(budget - spent))
}

// ---------------------------------------------------------------- internals

fn on_item(app: &AppHandle, run: &Run, item: &TranscriptItem) {
    let state = app.state::<AppState>();
    match item {
        TranscriptItem::Started { session_id, .. } if !session_id.is_empty() => {
            if let Ok(db) = state.db() {
                let _ = run_store::set_run_session(&db, &run.id, session_id);
                let _ = run_store::set_card_session(&db, &run.card_id, session_id);
            }
        }
        TranscriptItem::RateLimit { limit } => {
            if let Ok(mut latest) = state.runner.rate_limit.lock() {
                *latest = Some(limit.clone());
            }
            let _ = RateLimitChanged(limit.clone()).emit(app);
        }
        _ => {}
    }
}

/// Store a transcript item and push it to the UI.
fn record(app: &AppHandle, run: &Run, seq: &mut i32, item: TranscriptItem) {
    let state = app.state::<AppState>();
    let stored = state.db().and_then(|db| run_store::append_event(&db, &run.id, *seq, &item));
    *seq += 1;
    if let Ok(record) = stored {
        let _ = RunEvent { run_id: run.id.clone(), card_id: run.card_id.clone(), project_id: run.project_id.clone(), record }
            .emit(app);
    }
}

fn next_seq(app: &AppHandle, run_id: &str) -> i32 {
    app.state::<AppState>()
        .db()
        .ok()
        .and_then(|db| {
            db.query_row("SELECT COALESCE(MAX(seq), -1) + 1 FROM run_events WHERE run_id = ?1", [run_id], |r| r.get(0)).ok()
        })
        .unwrap_or(0)
}

fn close_stdin(app: &AppHandle, run_id: &str) {
    if let Ok(mut procs) = app.state::<AppState>().runner.procs.lock() {
        if let Some(p) = procs.get_mut(run_id) {
            p.stdin = None;
        }
    }
}

/// The run is over: decide what it means for the card.
fn finalize(app: &AppHandle, run: &Run, finished: Option<TranscriptItem>, exit: Option<i32>, stderr: &str, seq: &mut i32) {
    let state = app.state::<AppState>();
    // Removing the process drops its job: anything the agent left running
    // (a dev server, a watcher) ends here.
    let stop_requested =
        state.runner.procs.lock().ok().and_then(|mut p| p.remove(&run.id)).map(|p| p.stop_requested).unwrap_or(false);

    let Ok(db) = state.db() else { return };

    let (status, card_status, usage, report, error, thread): (
        RunStatus,
        CardStatus,
        Option<RunUsage>,
        Option<AgentReport>,
        Option<String>,
        (ThreadKind, String),
    ) = match (&finished, stop_requested) {
        (_, true) => (
            RunStatus::Stopped,
            CardStatus::NeedsInput,
            finished_usage(&finished),
            None,
            Some("Stopped by you.".into()),
            (
                ThreadKind::System,
                "You stopped the agent. Its work so far is on the card's branch. Resume it with a message, or shelve the card."
                    .into(),
            ),
        ),
        (Some(TranscriptItem::Finished { is_error: false, usage, report: Some(report), permission_denials, .. }), _) => {
            let note = denials_note(permission_denials);
            match report.status {
                ReportStatus::Complete => (
                    RunStatus::Complete,
                    CardStatus::Review,
                    Some(usage.clone()),
                    Some(report.clone()),
                    None,
                    (ThreadKind::Report, format!("{}{note}", report.summary)),
                ),
                ReportStatus::NeedsInput => (
                    RunStatus::NeedsInput,
                    CardStatus::NeedsInput,
                    Some(usage.clone()),
                    Some(report.clone()),
                    None,
                    (ThreadKind::Report, format!("{}{note}", report.summary)),
                ),
            }
        }
        (Some(TranscriptItem::Finished { outcome, errors, usage, permission_denials, .. }), _) => {
            let reason = failure_reason(outcome, errors);
            (
                RunStatus::Failed,
                CardStatus::NeedsInput,
                Some(usage.clone()),
                None,
                Some(reason.clone()),
                (ThreadKind::System, format!("The run ended without finishing: {reason}{}", denials_note(permission_denials))),
            )
        }
        _ => {
            let reason = match (exit, stderr.is_empty()) {
                (Some(code), false) => format!("Claude Code exited with code {code}:\n\n```\n{stderr}\n```"),
                (Some(code), true) => format!("Claude Code exited with code {code} before finishing."),
                (None, _) => "Claude Code ended unexpectedly.".to_string(),
            };
            (RunStatus::Failed, CardStatus::NeedsInput, None, None, Some(reason.clone()), (ThreadKind::System, reason))
        }
    };

    let _ = run_store::finish_run(&db, &run.id, status, usage.as_ref(), report.as_ref(), error.as_deref());
    let _ = run_store::set_card_status(&db, &run.card_id, card_status);
    let _ = run_store::add_thread(&db, &run.card_id, Some(&run.id), thread.0, &thread.1, report.as_ref());
    let project = store::get_project(&db, &run.project_id).ok();
    let project_name = project.as_ref().map(|p| p.name.clone()).unwrap_or_default();
    drop(db);

    if finished.is_none() && !stop_requested {
        record(app, run, seq, TranscriptItem::Notice { text: error.unwrap_or_default(), is_error: true });
    }
    card_changed(app, &run.project_id, &run.card_id);
    // A person stopping it doesn't need telling.
    if !stop_requested {
        notify_attention(app, run, status, report.as_ref(), &project_name);
        sound_attention(app, status);
    }
    if card_status == CardStatus::Review && project.is_some_and(|p| p.auto_review) {
        crate::reviewer::auto_review_in_background(app, &run.card_id);
    }
    // A slot just freed up, and a card reaching Review can complete nothing,
    // but approval (which can) kicks too.
    crate::scheduler::kick();
}

/// The sound for a card reaching Review or Needs input, if it's switched on.
fn sound_attention(app: &AppHandle, status: RunStatus) {
    let kind = match status {
        RunStatus::Complete => SoundKind::Review,
        RunStatus::NeedsInput | RunStatus::Failed => SoundKind::Input,
        _ => return,
    };
    let on = app.state::<AppState>().db().and_then(|db| run_store::get_settings(&db)).map(|s| crate::sound::enabled(&s, kind));
    if on.unwrap_or(false) {
        crate::sound::play(kind);
    }
}

/// An OS notification when a card needs a person. Agents run unattended; this
/// is how you find out they're waiting.
fn notify_attention(app: &AppHandle, run: &Run, status: RunStatus, report: Option<&AgentReport>, project: &str) {
    use tauri_plugin_notification::NotificationExt;
    let card = format!("{} · {project}", run.card_title);
    let (title, body) = match status {
        RunStatus::Complete => (format!("{} is ready to test", run.card_code), card),
        RunStatus::NeedsInput => {
            // The question itself, so you can tell from the toast whether it's urgent.
            let questions = report.map(|r| r.questions.as_slice()).unwrap_or_default();
            let title = match questions.len() {
                0 | 1 => format!("{} has a question", run.card_code),
                n => format!("{} has {n} questions", run.card_code),
            };
            let body = match questions.first() {
                Some(q) => format!("{}\n{card}", crate::stream::truncate(q.question.trim(), 160)),
                None => card,
            };
            (title, body)
        }
        RunStatus::Failed => (format!("{} stopped with a problem", run.card_code), card),
        _ => return,
    };
    if let Err(e) = app.notification().builder().title(&title).body(&body).show() {
        eprintln!("[hitbox-factory] couldn't show notification \"{title}\": {e}");
    }
}

fn finished_usage(finished: &Option<TranscriptItem>) -> Option<RunUsage> {
    match finished {
        Some(TranscriptItem::Finished { usage, .. }) => Some(usage.clone()),
        _ => None,
    }
}

pub(crate) fn failure_reason(outcome: &str, errors: &[String]) -> String {
    let what = match outcome {
        "error_max_budget_usd" => "it reached the card's budget".to_string(),
        "error_max_turns" => "it reached the turn limit".to_string(),
        "error_during_execution" => "an error during execution".to_string(),
        "success" => "it finished without sending its report".to_string(),
        other => other.replace('_', " "),
    };
    if errors.is_empty() {
        what
    } else {
        format!("{what} ({})", errors.join("; "))
    }
}

fn denials_note(denials: &[String]) -> String {
    if denials.is_empty() {
        return String::new();
    }
    format!(
        "\n\nThe permission profile blocked: {}. Allow them in the project's settings if the agent needs them.",
        denials.iter().map(|d| format!("`{d}`")).collect::<Vec<_>>().join(", ")
    )
}

fn fail_before_start(app: &AppHandle, run: &Run, message: &str) {
    let state = app.state::<AppState>();
    if let Ok(db) = state.db() {
        let _ = run_store::finish_run(&db, &run.id, RunStatus::Failed, None, None, Some(message));
        let _ = run_store::set_card_status(&db, &run.card_id, CardStatus::NeedsInput);
        let _ = run_store::add_thread(&db, &run.card_id, Some(&run.id), ThreadKind::System, message, None);
    }
    card_changed(app, &run.project_id, &run.card_id);
}

pub fn card_changed(app: &AppHandle, project_id: &str, card_id: &str) {
    let _ = CardChanged { project_id: project_id.to_string(), card_id: card_id.to_string() }.emit(app);
}

pub(crate) fn write_user_message(stdin: &mut ChildStdin, text: &str) -> std::io::Result<()> {
    let msg = serde_json::json!({ "type": "user", "message": { "role": "user", "content": text } });
    writeln!(stdin, "{msg}")?;
    stdin.flush()
}

/// Kill a process and everything it started: the shell commands an agent
/// runs are its children, and must not outlive it.
pub(crate) fn kill_tree(pid: u32) -> AppResult<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let out = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).creation_flags(0x0800_0000).output()?;
        if !out.status.success() {
            let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
            // Already gone is fine.
            if !msg.contains("not found") {
                return Err(AppError::Other(format!("Couldn't stop the agent: {msg}")));
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-TERM", &format!("-{pid}")]).status();
        let _ = Command::new("kill").args(["-TERM", &pid.to_string()]).status();
    }
    Ok(())
}

/// A kill-on-close job object for one run (an agent run, or a profile run and
/// all its steps). Dropping it ends everything still in it, including what was
/// started in the background and outlived its parent, so nothing a run starts
/// outlives the run.
///
/// Not nested in the app-wide job: its only handle lives in this process, so
/// when the app ends, however it ends, Windows closes it and the run dies with
/// it, as with the app-wide job. A no-op elsewhere, where `kill_tree` reaches
/// the process group.
pub struct RunJob {
    #[cfg(windows)]
    job: Option<win32job::Job>,
}

impl RunJob {
    pub fn new() -> Self {
        #[cfg(windows)]
        {
            let mut info = win32job::ExtendedLimitInfo::new();
            info.limit_kill_on_job_close();
            RunJob { job: win32job::Job::create_with_limit_info(&info).ok() }
        }
        #[cfg(not(windows))]
        RunJob {}
    }

    /// Put a just-spawned process (and so everything it starts) in the job.
    /// Falls back to the app-wide job, so an app crash still ends it.
    pub fn assign(&self, child: &std::process::Child) {
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            let handle = child.as_raw_handle() as isize;
            if !self.job.as_ref().is_some_and(|j| j.assign_process(handle).is_ok()) {
                if let Some(job) = agent_job() {
                    let _ = job.assign_process(handle);
                }
            }
        }
        #[cfg(not(windows))]
        let _ = child;
    }
}

impl Default for RunJob {
    fn default() -> Self {
        Self::new()
    }
}

/// One job object for the card maker's processes (and any run whose own job
/// couldn't be made), set to kill its members when its last handle closes,
/// which happens when the app's process ends, however it ends. Without it, an
/// app crash would leave agents running (and spending) with nobody watching.
/// Child processes join automatically.
#[cfg(windows)]
pub(crate) fn agent_job() -> Option<&'static win32job::Job> {
    static JOB: std::sync::OnceLock<Option<win32job::Job>> = std::sync::OnceLock::new();
    JOB.get_or_init(|| {
        let mut info = win32job::ExtendedLimitInfo::new();
        info.limit_kill_on_job_close();
        win32job::Job::create_with_limit_info(&info).ok()
    })
    .as_ref()
}

/// The `claude` executable: the configured path, else PATH, else the
/// installer's default location.
pub fn resolve_claude(settings: &Settings) -> AppResult<PathBuf> {
    if !settings.claude_path.trim().is_empty() {
        let p = PathBuf::from(settings.claude_path.trim());
        return if p.is_file() {
            Ok(p)
        } else {
            Err(AppError::Invalid(format!("Claude Code isn't at {} (set in Settings).", p.display())))
        };
    }
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            for name in names {
                let candidate = dir.join(name);
                // .cmd shims can't be spawned directly; only accept real executables.
                if candidate.is_file() && !name.ends_with(".cmd") {
                    return Ok(candidate);
                }
            }
        }
    }
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let candidate = PathBuf::from(home).join(".local").join("bin").join(names[0]);
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Err(AppError::Invalid("Couldn't find Claude Code. Install it (claude.com/claude-code), or set its path in Settings.".into()))
}

fn attachments_dir(data_dir: &Path, card_id: &str) -> Option<PathBuf> {
    let dir = data_dir.join("attachments").join(card_id);
    dir.is_dir().then_some(dir)
}

/// The first checkpoint up `cp`'s chain that isn't complete, by name.
fn closed_gate(db: &rusqlite::Connection, project_id: &str, cp: &Checkpoint) -> AppResult<Option<String>> {
    let checkpoints = store::list_checkpoints(db, project_id)?;
    let cards = store::list_cards(db, project_id)?;
    let by_id: HashMap<&str, &Checkpoint> = checkpoints.iter().map(|c| (c.id.as_str(), c)).collect();
    let complete = |c: &Checkpoint| crate::scheduler::checkpoint_complete(c, &cards);
    let mut cur = cp.after_checkpoint_id.as_deref();
    let mut steps = 0;
    while let Some(id) = cur {
        let Some(prev) = by_id.get(id) else { break };
        if !complete(prev) {
            return Ok(Some(prev.name.clone()));
        }
        cur = prev.after_checkpoint_id.as_deref();
        steps += 1;
        if steps > 1000 {
            break;
        }
    }
    Ok(None)
}

/// Done cards in every checkpoint up the chain, with their agents' summaries.
fn prior_work(
    db: &rusqlite::Connection,
    project_id: &str,
    checkpoint: Option<&Checkpoint>,
    checkpoints: &[Checkpoint],
) -> AppResult<Vec<PriorWork>> {
    let Some(cp) = checkpoint else { return Ok(vec![]) };
    let cards = store::list_cards(db, project_id)?;
    let by_id: HashMap<&str, &Checkpoint> = checkpoints.iter().map(|c| (c.id.as_str(), c)).collect();
    let mut out = Vec::new();
    let mut cur = cp.after_checkpoint_id.as_deref();
    let mut steps = 0;
    while let Some(id) = cur {
        let Some(prev) = by_id.get(id) else { break };
        let mut done = Vec::new();
        for c in cards.iter().filter(|c| c.checkpoint_id.as_deref() == Some(id) && c.status == CardStatus::Done) {
            done.push((c.code.clone(), c.title.clone(), done_summary(db, &c.id)?));
        }
        out.push(PriorWork { checkpoint: prev.name.clone(), description: prev.description.clone(), cards: done });
        cur = prev.after_checkpoint_id.as_deref();
        steps += 1;
        if steps > 1000 {
            break;
        }
    }
    out.reverse(); // earliest first
    Ok(out)
}

/// The cards this one depends on: the Done ones with their agents' summaries
/// (for the prompt), and the codes of any still unfinished.
fn dependency_work(db: &rusqlite::Connection, card: &Card) -> AppResult<(Vec<(String, String, Option<String>)>, Vec<String>)> {
    if card.depends_on.is_empty() {
        return Ok((vec![], vec![]));
    }
    let (mut done, mut waiting) = (Vec::new(), Vec::new());
    for c in store::list_cards(db, &card.project_id)?.iter().filter(|c| card.depends_on.contains(&c.id)) {
        if c.status == CardStatus::Done {
            done.push((c.code.clone(), c.title.clone(), done_summary(db, &c.id)?));
        } else {
            waiting.push(c.code.clone());
        }
    }
    Ok((done, waiting))
}

/// The summary from a card's latest complete report.
fn done_summary(db: &rusqlite::Connection, card_id: &str) -> AppResult<Option<String>> {
    Ok(run_store::list_card_runs(db, card_id)?
        .into_iter()
        .find_map(|r| r.report.filter(|rep| rep.status == ReportStatus::Complete).map(|rep| rep.summary)))
}

fn poisoned<T>(_: T) -> AppError {
    AppError::Other("Internal state lock was poisoned.".into())
}
