//! The AI reviewer: an independent agent reads a card's changes, on a card in
//! Review, and reports code smells and problems for the person approving.
//!
//! One short `claude -p` in the card's worktree (or the project folder, with
//! the card's branch checked out, for cards that work there), started
//! and cancelled the way the Card Maker's are (`card_maker::tracked`,
//! `cancel`, `run`), keyed on the card. It reads only: files, and the git
//! commands that read history. It doesn't keep a session, so the card's own
//! agent session is untouched. Its answer is advice, never a gate: approving
//! and requesting changes don't look at it.
//!
//! Every review is saved (`run_store`), with what it cost, so it counts
//! toward the project's spend; the card shows its latest.

use std::path::Path;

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

/// The id a card's review is tracked under, for `cancel`.
fn request_id(card_id: &str) -> String {
    format!("review:{card_id}")
}

/// Review the card's changes. Blocks until the reviewer is done (a minute or
/// so); `cancel` from another call stops it. Answers with the saved review,
/// whatever its outcome; an error only when it couldn't start.
pub fn review(app: &AppHandle, card_id: &str) -> AppResult<CardReview> {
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
        run_store::insert_review(&db, card_id, MODEL)?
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
                (ReviewStatus::Failed, String::new(), vec![], Some(reason))
            } else {
                (ReviewStatus::Done, summary.to_string(), parse_findings(answer), None)
            }
        }
        Err(AppError::Invalid(m)) if m == "Cancelled." => (ReviewStatus::Cancelled, String::new(), vec![], None),
        Err(e) => (ReviewStatus::Failed, String::new(), vec![], Some(e.to_string())),
    };
    let (status, summary, findings, error) = outcome;
    let saved = run_store::finish_review(
        &*state.db()?,
        &saved.id,
        ReviewOutcome { status, summary: &summary, findings: &findings, usage: usage.as_ref(), error: error.as_deref() },
    )?;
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
            })
        })
        .collect()
}

fn changed(app: &AppHandle, card: &Card) {
    let _ = CardChanged { project_id: card.project_id.clone(), card_id: card.id.clone() }.emit(app);
}
