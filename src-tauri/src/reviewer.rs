//! The AI reviewer: an independent agent reads a card's changes, on a card in
//! Review, and reports code smells and problems for the person approving.
//!
//! One short `claude -p` in the card's worktree (or the project folder, with
//! the card's branch checked out, for cards that work there), started
//! and cancelled the way the Card Maker's are (`card_maker::tracked`,
//! `cancel`, `run`), keyed on the card. It reads only: files, and the git
//! commands that read history. It doesn't keep a session, so the card's own
//! agent session is untouched. It also judges each acceptance item. A plain
//! review is advice, never a gate: approving and requesting changes don't
//! look at it. An Auto-review acts on it: it ticks the items that passed and,
//! when every one did and nothing blocking was found, approves the card the
//! way Approve & merge does.
//!
//! Every review is saved (`run_store`), with what it cost, so it counts
//! toward the project's spend; the card shows its latest.

use std::path::Path;
use std::sync::Mutex;

use tauri::{AppHandle, Manager};
use tauri_specta::Event;

use crate::card_maker::{self, Call};
use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::run_store::ReviewOutcome;
use crate::stream::StreamParser;
use crate::{diff, git, prompt, run_store, runner, store};

/// Reading a diff for smells doesn't need the biggest model.
pub const MODEL: &str = "sonnet";

/// Auto-reviews merge one at a time: with Auto-review on for the project,
/// several can pass at once.
static MERGING: Mutex<()> = Mutex::new(());

/// The id a card's review is tracked under, for `cancel`.
fn request_id(card_id: &str) -> String {
    format!("review:{card_id}")
}

/// Review the card's changes. Blocks until the reviewer is done (a minute or
/// so); `cancel` from another call stops it. Answers with the saved review,
/// whatever its outcome; an error only when it couldn't start.
pub fn review(app: &AppHandle, card_id: &str) -> AppResult<CardReview> {
    run_review(app, card_id, false)
}

/// Review the card's changes, then act on it: tick the acceptance items that
/// passed and, when nothing holds it back (`not_merged`), approve the card
/// with `runner::approve`. Its blockers are its own: uncommitted changes in
/// the project folder are an error, a conflict starts a rebase. A review
/// that's cancelled, fails or is cut short by the app closing never merges.
pub fn auto_review(app: &AppHandle, card_id: &str) -> AppResult<AutoReview> {
    let review = run_review(app, card_id, true)?;
    if review.status != ReviewStatus::Done || review.not_merged.is_some() {
        return Ok(AutoReview { review, outcome: AutoReviewOutcome::NotMerged });
    }
    let _one_at_a_time = MERGING.lock().unwrap_or_else(|e| e.into_inner());
    runner::approve(app, card_id)?;
    let status = store::get_card(&*app.state::<AppState>().db()?, card_id)?.status;
    let outcome = if status == CardStatus::Done { AutoReviewOutcome::Merged } else { AutoReviewOutcome::Rebasing };
    Ok(AutoReview { review, outcome })
}

/// Auto-review a card that just landed in Review, on its own thread, for a
/// project with Auto-review on. What stops it shows where a manual one's
/// would: a review that didn't pass says why itself; one that passed but
/// couldn't merge says why on the review; one that couldn't start says why
/// in the card's thread.
pub fn auto_review_in_background(app: &AppHandle, card_id: &str) {
    let (app, card_id) = (app.clone(), card_id.to_string());
    std::thread::spawn(move || {
        if let Err(e) = auto_review(&app, &card_id) {
            note_blocked(&app, &card_id, &e);
        }
    });
}

fn note_blocked(app: &AppHandle, card_id: &str, e: &AppError) {
    let state = app.state::<AppState>();
    let Ok(db) = state.db() else { return };
    let Ok(card) = store::get_card(&db, card_id) else { return };
    let passed = run_store::latest_review(&db, card_id)
        .ok()
        .flatten()
        .filter(|r| r.auto && r.status == ReviewStatus::Done && r.not_merged.is_none());
    let _ = match passed {
        Some(r) => run_store::set_review_not_merged(&db, &r.id, &format!("Not merged. {e}")).map(drop),
        None => run_store::add_thread(&db, card_id, None, ThreadKind::System, &format!("Auto-review didn't run. {e}"), None)
            .map(drop),
    };
    drop(db);
    changed(app, &card);
}

fn run_review(app: &AppHandle, card_id: &str, auto: bool) -> AppResult<CardReview> {
    let state = app.state::<AppState>();
    let (card, project, settings) = {
        let db = state.db()?;
        let card = store::get_card(&db, card_id)?;
        if card.status != CardStatus::Review {
            return Err(AppError::Invalid("Only a card in Review can be reviewed.".into()));
        }
        let project = store::get_project(&db, &card.project_id)?;
        (card, project, run_store::get_settings(&db)?)
    };
    let (Some(wt), Some(branch)) = (&card.worktree_path, &card.branch) else {
        return Err(AppError::Invalid("This card has no changes to review.".into()));
    };
    let (repo, wt) = (Path::new(&project.repo_path), Path::new(wt));
    // In the project folder, the card's branch has to be the one checked out.
    let in_place =
        if git::same_dir(wt, repo) { git::current_branch(repo).as_deref() == Some(branch.as_str()) } else { wt.exists() };
    if !in_place {
        return Err(AppError::Invalid("The card's branch isn't checked out, so there's nothing to review.".into()));
    }
    let merge_base = git::merge_base(repo, &project.base_branch, branch)?;
    let changes = diff::worktree_diff(repo, wt, &project.base_branch, branch)?;

    let api_key = runner::api_key_for(&project)?;
    let remaining = runner::budget_remaining(&state, &project)?;
    let claude = runner::resolve_claude(&settings)?;

    let saved = {
        let db = state.db()?;
        if run_store::latest_review(&db, card_id)?.is_some_and(|r| r.status == ReviewStatus::Running) {
            return Err(AppError::Invalid("A review is already running on this card.".into()));
        }
        run_store::insert_review(&db, card_id, MODEL, auto)?
    };
    changed(app, &card);

    let rules = prompt::reviewer_rules(&project.review_instructions);
    let mut cmd = card_maker::command(
        &claude,
        &Call {
            cwd: wt,
            model: MODEL,
            schema: Some(prompt::REVIEW_SCHEMA),
            rules: &rules,
            budget_cap: remaining,
            allow_edits: false,
            git_reads: true,
            read_only_dir: None,
        },
    );
    runner::set_billing_env(&mut cmd, api_key.as_deref());
    // Reading git must never wait on a prompt no one can see.
    cmd.env("GIT_TERMINAL_PROMPT", "0");

    let text = prompt::reviewer_prompt(&card, &project.base_branch, &merge_base, &changes);
    let mut usage: Option<RunUsage> = None;
    let mut parser = StreamParser::new();
    let mut on_line = |line: &str| {
        for item in parser.parse_line(line) {
            if let TranscriptItem::Finished { usage: u, .. } = item {
                usage = Some(u);
            }
        }
    };
    let id = request_id(card_id);
    let result = card_maker::tracked(&id, || card_maker::run(cmd, &text, &id, &mut on_line));

    let outcome = match &result {
        Ok(result) => {
            let answer = &result["structured_output"];
            let summary = answer["summary"].as_str().map(str::trim).unwrap_or_default();
            if result["is_error"].as_bool().unwrap_or(false) || summary.is_empty() {
                let reason = format!("The review didn't finish: {}.", card_maker::failure(result));
                (ReviewStatus::Failed, String::new(), vec![], vec![], Some(reason))
            } else {
                let checks = parse_checks(answer, &prompt::acceptance_items(&card));
                (ReviewStatus::Done, summary.to_string(), parse_findings(answer), checks, None)
            }
        }
        Err(AppError::Invalid(m)) if m == "Cancelled." => {
            (ReviewStatus::Cancelled, String::new(), vec![], vec![], None)
        }
        Err(e) => (ReviewStatus::Failed, String::new(), vec![], vec![], Some(e.to_string())),
    };
    let (status, summary, findings, checks, error) = outcome;
    let not_merged = if auto { not_merged(status, &checks, &findings) } else { None };
    let saved = {
        let db = state.db()?;
        if auto {
            tick_passed(&db, card_id, &checks)?;
        }
        run_store::finish_review(
            &db,
            &saved.id,
            ReviewOutcome {
                status,
                summary: &summary,
                findings: &findings,
                checks: &checks,
                not_merged: not_merged.as_deref(),
                usage: usage.as_ref(),
                error: error.as_deref(),
            },
        )?
    };
    changed(app, &card);
    Ok(saved)
}

/// Stop the card's review, if one is running. Nothing running is fine.
pub fn cancel(card_id: &str) -> AppResult<()> {
    card_maker::cancel(&request_id(card_id))
}

/// The findings in the reviewer's answer, tidied: blank issues go, paths use
/// forward slashes, and a line below 1 isn't one.
pub fn parse_findings(answer: &serde_json::Value) -> Vec<ReviewFinding> {
    let Some(items) = answer["findings"].as_array() else { return vec![] };
    items
        .iter()
        .filter_map(|f| {
            let issue = f["issue"].as_str().map(str::trim).filter(|s| !s.is_empty())?;
            Some(ReviewFinding {
                file: f["file"].as_str().unwrap_or_default().trim().replace('\\', "/"),
                line: f["line"].as_i64().filter(|&n| n >= 1).and_then(|n| i32::try_from(n).ok()),
                issue: issue.to_string(),
                blocking: f["blocking"].as_bool().unwrap_or(false),
            })
        })
        .collect()
}

/// A verdict for each of `items` (the acceptance items the prompt numbered
/// from 1), in order. One the reviewer skipped is a fail; a repeat of a
/// number is ignored.
pub fn parse_checks(answer: &serde_json::Value, items: &[&ChecklistItem]) -> Vec<ReviewCheck> {
    let given = answer["checks"].as_array().map(Vec::as_slice).unwrap_or_default();
    items
        .iter()
        .enumerate()
        .map(|(i, item)| {
            let verdict = given.iter().find(|c| c["item"].as_u64() == Some(i as u64 + 1));
            ReviewCheck {
                item_id: item.id.clone(),
                text: item.text.trim().to_string(),
                passed: verdict.and_then(|c| c["passed"].as_bool()).unwrap_or(false),
                reason: match verdict {
                    Some(c) => c["reason"].as_str().unwrap_or_default().trim().to_string(),
                    None => "The reviewer didn't judge this one.".into(),
                },
            }
        })
        .collect()
}

/// Why an Auto-review that ended this way doesn't merge, as a short line;
/// None when it does. It merges only a finished review of a card with
/// acceptance items, every one passed, and no blocking finding. Findings
/// that aren't blocking (cleanups) don't hold it back.
pub fn not_merged(status: ReviewStatus, checks: &[ReviewCheck], findings: &[ReviewFinding]) -> Option<String> {
    match status {
        ReviewStatus::Done => {}
        ReviewStatus::Cancelled => return Some("Not merged: cancelled.".into()),
        ReviewStatus::Running | ReviewStatus::Failed => return Some("Not merged: the review didn't finish.".into()),
    }
    if checks.is_empty() {
        return Some("Not merged: this card has no checks to verify.".into());
    }
    let count = |n: usize, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
    let failed = checks.iter().filter(|c| !c.passed).count();
    let blocking = findings.iter().filter(|f| f.blocking).count();
    let mut why = vec![];
    if failed > 0 {
        why.push(count(failed, "check failed", "checks failed"));
    }
    if blocking > 0 {
        why.push(count(blocking, "serious problem found", "serious problems found"));
    }
    (!why.is_empty()).then(|| format!("Not merged: {}.", why.join(", ")))
}

/// Tick the card's acceptance items that passed. Ones that failed are left
/// as they were.
pub fn tick_passed(db: &rusqlite::Connection, card_id: &str, checks: &[ReviewCheck]) -> AppResult<()> {
    let card = store::get_card(db, card_id)?;
    let passed = |a: &ChecklistItem| checks.iter().any(|c| c.passed && c.item_id == a.id);
    if !card.acceptance.iter().any(|a| !a.done && passed(a)) {
        return Ok(());
    }
    let acceptance = card.acceptance.iter().map(|a| ChecklistItem { done: a.done || passed(a), ..a.clone() }).collect();
    store::update_card(db, card_id, CardPatch { acceptance: Some(acceptance), ..Default::default() })?;
    Ok(())
}

fn changed(app: &AppHandle, card: &Card) {
    let _ = CardChanged { project_id: card.project_id.clone(), card_id: card.id.clone() }.emit(app);
}
