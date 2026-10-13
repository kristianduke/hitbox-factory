//! The project's cards as files, for Ask: an `index.md` with one line per
//! card, and one `<CODE>.md` per card with its full text and latest run.
//!
//! Written fresh before each question to a temp folder outside the
//! repository, handed to the agent with `--add-dir`, and removed when the
//! question settles (the snapshot's `Drop`). The agent reads it only when a
//! question is about the cards, so card text never goes in the prompt and
//! the prompt doesn't grow with the board.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use chrono::{Local, TimeZone};
use rusqlite::Connection;

use crate::error::AppResult;
use crate::models::*;
use crate::{run_store, store};

/// Done cards past this many (the most recently updated stay) are left out
/// of the index, to keep it short. Their own files are still written.
pub const DONE_IN_INDEX: usize = 100;

/// Where every project's snapshot goes.
pub fn root() -> PathBuf {
    std::env::temp_dir().join("hitbox-factory-cards")
}

/// A written snapshot. Removed from disk when dropped.
pub struct CardsSnapshot {
    dir: PathBuf,
}

impl CardsSnapshot {
    pub fn dir(&self) -> &Path {
        &self.dir
    }
}

impl Drop for CardsSnapshot {
    fn drop(&mut self) {
        remove(&self.dir);
    }
}

/// Snapshot `project_id`'s cards under `root()`. One folder per project, so
/// its path (named in Ask's rules) stays the same from question to question.
pub fn write(db: &Connection, project_id: &str) -> AppResult<CardsSnapshot> {
    write_in(db, project_id, &root())
}

/// `write`, under `root`.
pub fn write_in(db: &Connection, project_id: &str, root: &Path) -> AppResult<CardsSnapshot> {
    let project = store::get_project(db, project_id)?;
    let cards = store::list_cards(db, project_id)?;
    let checkpoints: HashMap<String, String> =
        store::list_checkpoints(db, project_id)?.into_iter().map(|c| (c.id, c.name)).collect();
    // Most recent first, so a card's first is its latest.
    let mut runs: HashMap<String, (Run, usize)> = HashMap::new();
    for run in run_store::list_runs(db, Some(project_id), i32::MAX)? {
        runs.entry(run.card_id.clone()).or_insert_with(|| (run, 0)).1 += 1;
    }

    sweep(root);
    let dir = root.join(project_id);
    remove(&dir);
    std::fs::create_dir_all(&dir)?;
    // From here on, a failure takes the half-written folder with it.
    let snapshot = CardsSnapshot { dir };

    let codes: HashMap<&str, &Card> = cards.iter().map(|c| (c.id.as_str(), c)).collect();
    std::fs::write(snapshot.dir.join("index.md"), index(&project, &cards, &codes))?;
    for card in &cards {
        let text = card_file(card, &codes, &checkpoints, runs.get(&card.id));
        std::fs::write(snapshot.dir.join(format!("{}.md", card.code)), text)?;
    }
    // Belt and braces: Edit mode is denied the folder, and its files are read-only too.
    for entry in std::fs::read_dir(&snapshot.dir)?.flatten() {
        set_readonly(&entry.path(), true);
    }
    Ok(snapshot)
}

/// The permission rule path for `dir` and everything in it, as Claude Code
/// matches paths: absolute ones start `//`, and a Windows drive `C:\` is `/c/`.
pub fn rule_path(dir: &Path) -> String {
    let s = dir.to_string_lossy().replace('\\', "/");
    let s = s.trim_end_matches('/');
    let s = match s.as_bytes() {
        [d, b':', ..] if d.is_ascii_alphabetic() => format!("/{}{}", (*d as char).to_ascii_lowercase(), &s[2..]),
        _ => s.to_string(),
    };
    format!("/{s}/**")
}

fn index(project: &Project, cards: &[Card], codes: &HashMap<&str, &Card>) -> String {
    let mut order: Vec<&Card> = cards.iter().collect();
    order.sort_by_key(|c| (column(c.status), c.position));
    let mut done: Vec<&Card> = order.iter().copied().filter(|c| c.status == CardStatus::Done).collect();
    done.sort_by(|a, b| b.updated_at.total_cmp(&a.updated_at));
    let left_out = done.len().saturating_sub(DONE_IN_INDEX);
    let shown_done: Vec<&str> = done.iter().take(DONE_IN_INDEX).map(|c| c.id.as_str()).collect();

    let mut p = format!(
        "# Cards in {}\n\nTaken {}. Board order. Each card's prompt, details, acceptance and latest run are in `<code>.md` beside this file, for example `{}-1.md`.\n\n",
        project.name,
        when(store::now()),
        project.key
    );
    p.push_str("| Code | Title | Status | Kind | Priority | Tags | Depends on |\n|---|---|---|---|---|---|---|\n");
    for c in order.iter().filter(|c| c.status != CardStatus::Done || shown_done.contains(&c.id.as_str())) {
        let _ = writeln!(
            p,
            "| {} | {} | {} | {} | {} | {} | {} |",
            c.code,
            cell(&c.title),
            status_label(c.status),
            kind_label(c.kind),
            priority_label(c.priority),
            cell(&c.tags.iter().map(|t| t.label.as_str()).collect::<Vec<_>>().join(", ")),
            depends_on(c, codes),
        );
    }
    if left_out > 0 {
        let _ = writeln!(p, "\n{left_out} older Done cards are left out of this list. Their files are here too.");
    }
    if cards.is_empty() {
        p.push_str("\nThe project has no cards yet.\n");
    }
    p
}

fn card_file(
    card: &Card,
    codes: &HashMap<&str, &Card>,
    checkpoints: &HashMap<String, String>,
    run: Option<&(Run, usize)>,
) -> String {
    let mut p = format!("# {} {}\n\n", card.code, card.title);
    let mut facts = vec![
        format!("Status: {}", status_label(card.status)),
        format!("Kind: {}", kind_label(card.kind)),
        format!("Priority: {}", priority_label(card.priority)),
    ];
    if !card.tags.is_empty() {
        facts.push(format!("Tags: {}", card.tags.iter().map(|t| t.label.as_str()).collect::<Vec<_>>().join(", ")));
    }
    if !card.depends_on.is_empty() {
        facts.push(format!("Depends on: {}", depends_on(card, codes)));
    }
    if let Some(name) = card.checkpoint_id.as_ref().and_then(|id| checkpoints.get(id)) {
        facts.push(format!("Checkpoint: {name}"));
    }
    if card.batch_id.is_some() {
        facts.push("In a batch".into());
    }
    if let Some(model) = &card.model {
        facts.push(format!("Model: {model}"));
    }
    if let Some(branch) = &card.branch {
        facts.push(format!("Branch: {branch}"));
    }
    if let Some(sha) = &card.merged_commit {
        facts.push(format!("Merged as: {sha}"));
    }
    facts.push(format!("Created: {}", when(card.created_at)));
    facts.push(format!("Updated: {}", when(card.updated_at)));
    for f in facts {
        let _ = writeln!(p, "- {f}");
    }

    section(&mut p, "Prompt", &card.prompt);
    section(&mut p, "Details", &card.details);
    if !card.acceptance.is_empty() {
        p.push_str("\n## Acceptance\n\n");
        for a in &card.acceptance {
            let _ = writeln!(p, "- [{}] {}", if a.done { "x" } else { " " }, a.text.trim());
        }
    }

    p.push_str("\n## Latest run\n\n");
    let Some((run, count)) = run else {
        p.push_str("Never run.\n");
        return p;
    };
    let _ = writeln!(
        p,
        "- Runs so far: {count}\n- This one: {}, {}\n- Model: {}\n- Started: {}",
        run_kind_label(run.kind),
        run_status_label(run.status),
        run.model,
        when(run.started_at)
    );
    if let Some(ended) = run.ended_at {
        let _ = writeln!(p, "- Ended: {}", when(ended));
    }
    if let Some(error) = run.error.as_deref().filter(|e| !e.trim().is_empty()) {
        let _ = writeln!(p, "- Why it ended: {}", error.trim());
    }
    if let Some(report) = &run.report {
        section(&mut p, "Summary", &report.summary);
        if !report.questions.is_empty() {
            p.push_str("\n### Questions it asked\n\n");
            for q in &report.questions {
                let _ = writeln!(p, "- {}", q.question.trim());
                if !q.options.is_empty() {
                    let _ = writeln!(p, "  Options: {}", q.options.join("; "));
                }
            }
        }
        if let Some(notes) = &report.testing_notes {
            section(&mut p, "Testing notes", notes);
        }
        if !report.follow_ups.is_empty() {
            p.push_str("\n### Follow-ups\n\n");
            for f in &report.follow_ups {
                let _ = writeln!(p, "- {}", f.trim());
            }
        }
    }
    p
}

/// `## title` (or `###` under the run) and `body`, when there is one.
fn section(p: &mut String, title: &str, body: &str) {
    let body = body.trim();
    if body.is_empty() {
        return;
    }
    let level = if matches!(title, "Prompt" | "Details") { "##" } else { "###" };
    let _ = write!(p, "\n{level} {title}\n\n{body}\n");
}

fn depends_on(card: &Card, codes: &HashMap<&str, &Card>) -> String {
    card.depends_on
        .iter()
        .filter_map(|id| codes.get(id.as_str()))
        .map(|c| format!("{} ({})", c.code, status_label(c.status)))
        .collect::<Vec<_>>()
        .join(", ")
}

/// A table cell: one line, no column breaks.
fn cell(s: &str) -> String {
    s.replace(['\r', '\n'], " ").replace('|', "/")
}

fn when(ms: f64) -> String {
    Local.timestamp_millis_opt(ms as i64).single().map(|t| t.format("%Y-%m-%d %H:%M").to_string()).unwrap_or_default()
}

fn column(status: CardStatus) -> u8 {
    use CardStatus::*;
    match status {
        Backlog => 0,
        Queued => 1,
        Running => 2,
        NeedsInput => 3,
        Review => 4,
        Done => 5,
    }
}

fn status_label(status: CardStatus) -> &'static str {
    use CardStatus::*;
    match status {
        Backlog => "Backlog",
        Queued => "Queued",
        Running => "Running",
        NeedsInput => "Needs input",
        Review => "Review",
        Done => "Done",
    }
}

fn kind_label(kind: CardKind) -> &'static str {
    use CardKind::*;
    match kind {
        Feature => "feature",
        System => "system",
        Bug => "bug",
        Task => "task",
        Research => "research",
    }
}

fn priority_label(priority: CardPriority) -> &'static str {
    use CardPriority::*;
    match priority {
        Low => "low",
        Normal => "normal",
        High => "high",
        Urgent => "urgent",
    }
}

fn run_kind_label(kind: RunKind) -> &'static str {
    use RunKind::*;
    match kind {
        Initial => "first run",
        Answer => "resumed with answers",
        Fix => "resumed to fix review issues",
        Rebase => "resumed to rebase",
    }
}

fn run_status_label(status: RunStatus) -> &'static str {
    use RunStatus::*;
    match status {
        Running => "still running",
        Complete => "complete",
        NeedsInput => "needs input",
        Failed => "failed",
        Stopped => "stopped",
    }
}

fn set_readonly(path: &Path, readonly: bool) {
    if let Ok(meta) = std::fs::metadata(path) {
        let mut perms = meta.permissions();
        perms.set_readonly(readonly);
        let _ = std::fs::set_permissions(path, perms);
    }
}

/// Remove a snapshot folder, read-only files and all.
fn remove(dir: &Path) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            set_readonly(&entry.path(), false);
        }
    }
    let _ = std::fs::remove_dir_all(dir);
}

/// Snapshots a crash left behind, a day on.
fn sweep(root: &Path) {
    let day = std::time::Duration::from_secs(24 * 60 * 60);
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for old in entries.flatten() {
        let stale = old.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
        if stale.is_some_and(|age| age > day) {
            remove(&old.path());
        }
    }
}
