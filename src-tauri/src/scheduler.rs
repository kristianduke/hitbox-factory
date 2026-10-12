//! Starts Queued cards on its own, within the limits.
//!
//! The rules, in one place (`plan_starts`, pure, so they can be tested):
//! - A card starts only if its checkpoint's gate is open: every checkpoint up
//!   its chain is complete. Unlinked chains are independent tracks.
//! - And only once every card it depends on (`Card::depends_on`) is Done.
//! - Order: checkpoint priority first, then position in the Queued column.
//!   Cards with no checkpoint come after checkpointed ones.
//! - At most `project.max_concurrent` agents per project, `max_concurrent`
//!   across the app. Paused projects start nothing.
//! - Each card works in its own worktree or in the project folder
//!   (`uses_folder`: the card's own choice, else the project's Use worktrees).
//!   One folder card at a time: the card whose branch is checked out there
//!   (`folder_holder`) keeps it until it's Done, and no other folder card
//!   starts before then. Worktree cards start alongside it as usual. A folder
//!   card counts toward the project's limit like any other.
//!
//! Start now (`commands::start_card`) checks the same limits (`has_slot`), and
//! queues the card when there's no slot or its dependencies aren't Done. Both paths hold `start_lock` from
//! counting to starting, so they can't race each other past a limit.
//!
//! The scheduler runs on its own thread. Anything that could free a slot or
//! open a gate `kick`s it (a card queued, a run ending, settings changed);
//! it also ticks every few seconds as a safety net. Only the copy of the app
//! that owns the data folder (`instance::Ownership`) starts cards; a copy that
//! started second keeps asking and takes over when the first one lets go.

use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::commands::AppState;
use crate::instance::Ownership;
use crate::models::*;
use crate::runner::{self, Instruction};
use crate::{run_store, store};

static KICK: OnceLock<Mutex<Sender<()>>> = OnceLock::new();
static START: Mutex<()> = Mutex::new(());
const SAFETY_TICK: Duration = Duration::from_secs(15);

/// Start the scheduler thread. Call once, at setup. It holds `ownership` for
/// the life of the app, and starts nothing while another copy owns the data
/// folder: it takes over once that copy lets go.
pub fn spawn(app: AppHandle, mut ownership: Ownership) {
    let (tx, rx) = channel::<()>();
    let _ = KICK.set(Mutex::new(tx));
    std::thread::spawn(move || loop {
        match rx.recv_timeout(SAFETY_TICK) {
            Ok(()) | Err(RecvTimeoutError::Timeout) => {
                // Coalesce a burst of kicks into one pass.
                std::thread::sleep(Duration::from_millis(150));
                while rx.try_recv().is_ok() {}
                let was_owner = ownership.is_owner();
                if !ownership.check() {
                    continue;
                }
                if !was_owner {
                    eprintln!("[hitbox-factory] the other copy of the app let go of the data folder: starting queued cards");
                }
                tick(&app);
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    });
}

/// Ask for a scheduling pass soon. Cheap; call it after anything relevant.
pub fn kick() {
    if let Some(tx) = KICK.get().and_then(|m| m.lock().ok()) {
        let _ = tx.send(());
    }
}

/// Held from counting free slots to starting the agent, so two starts can't
/// both take the last slot.
pub fn start_lock() -> MutexGuard<'static, ()> {
    START.lock().unwrap_or_else(|e| e.into_inner())
}

/// One pass: work out what to start, then start it.
pub fn tick(app: &AppHandle) {
    let state = app.state::<AppState>();
    let _slots = start_lock();
    let starts = {
        let Ok(db) = state.db() else { return };
        let Ok(input) = gather(&db, &state.runner.running_by_project()) else { return };
        plan_starts(&input)
    };
    for card_id in starts {
        if let Err(e) = runner::start(app, &card_id, Instruction::Initial) {
            // Couldn't start (no repo, bad billing, Claude missing…): park the
            // card with the reason, rather than retrying it on every tick.
            if let Ok(db) = state.db() {
                let _ = run_store::set_card_status(&db, &card_id, CardStatus::NeedsInput);
                let _ = run_store::add_thread(
                    &db,
                    &card_id,
                    None,
                    ThreadKind::System,
                    &format!("Couldn't start automatically: {e}"),
                    None,
                );
                if let Ok(card) = store::get_card(&db, &card_id) {
                    runner::card_changed(app, &card.project_id, &card_id);
                }
            }
        }
    }
}

/// Everything `plan_starts` decides from.
pub struct SchedulerInput {
    pub max_concurrent: i32,
    pub projects: Vec<Project>,
    pub checkpoints: Vec<Checkpoint>,
    /// All cards of the active projects (gates need the Done ones too).
    pub cards: Vec<Card>,
    /// Live runs per project id.
    pub running: HashMap<String, i32>,
    /// What each project has spent, for its budget.
    pub spend: HashMap<String, f64>,
}

fn gather(db: &rusqlite::Connection, running: &HashMap<String, i32>) -> crate::error::AppResult<SchedulerInput> {
    let settings = run_store::get_settings(db)?;
    let projects: Vec<Project> = store::list_projects(db)?;
    let mut checkpoints = Vec::new();
    let mut cards = Vec::new();
    let mut spend = HashMap::new();
    for p in projects.iter().filter(|p| p.active) {
        checkpoints.extend(store::list_checkpoints(db, &p.id)?);
        cards.extend(store::list_cards(db, &p.id)?);
        if p.budget_usd.is_some() {
            spend.insert(p.id.clone(), run_store::project_spend(db, &p.id)?);
        }
    }
    Ok(SchedulerInput { max_concurrent: settings.max_concurrent, projects, checkpoints, cards, running: running.clone(), spend })
}

/// Agent slots left across the app (`max_concurrent` in settings).
pub fn global_free(max_concurrent: i32, running: &HashMap<String, i32>) -> i32 {
    max_concurrent - running.values().sum::<i32>()
}

/// Agent slots left in one project. Folder cards count too; that only one of
/// them runs at a time is `folder_free`'s rule.
pub fn project_free(project: &Project, running: &HashMap<String, i32>) -> i32 {
    project.max_concurrent - running.get(&project.id).copied().unwrap_or(0)
}

/// Whether a card works in the project folder rather than its own worktree.
/// A started card keeps the place it started in; a new one follows its own
/// choice, or the project's Use worktrees.
pub fn uses_folder(project: &Project, card: &Card) -> bool {
    match card.worktree_path.as_deref() {
        Some(path) => path == project.repo_path,
        None => !card.use_worktree.unwrap_or(project.use_worktrees),
    }
}

/// The card whose branch is checked out in the project folder (it ran there,
/// without a worktree) and isn't Done yet. No other card may start in the
/// folder until it's approved, moved to Done, discarded or deleted. Any card
/// can hold it, whatever the project's default.
pub fn folder_holder<'a>(project: &Project, cards: &'a [Card]) -> Option<&'a Card> {
    cards.iter().find(|c| {
        c.project_id == project.id
            && c.status != CardStatus::Done
            && c.worktree_path.as_deref() == Some(project.repo_path.as_str())
    })
}

/// Why a card can't have the project folder yet, and how to free it.
pub fn folder_held(holder: &str) -> String {
    format!("{holder} is using the project folder. Approve it, move it to Done or discard its changes first.")
}

/// Whether `card` may start as far as the project folder goes: it works in
/// its own worktree, or nobody else holds the folder.
pub fn folder_free(project: &Project, card: &Card, cards: &[Card]) -> bool {
    !uses_folder(project, card) || folder_holder(project, cards).is_none_or(|h| h.id == card.id)
}

/// Whether one more agent may start in this project now, within both limits.
pub fn has_slot(max_concurrent: i32, project: &Project, running: &HashMap<String, i32>) -> bool {
    global_free(max_concurrent, running) > 0 && project_free(project, running) > 0
}

/// Which queued cards to start now, in the order to start them.
pub fn plan_starts(input: &SchedulerInput) -> Vec<String> {
    let mut global_free = global_free(input.max_concurrent, &input.running);
    if global_free <= 0 {
        return vec![];
    }
    let mut project_free: HashMap<&str, i32> = input
        .projects
        .iter()
        // Paused projects, and projects that have spent their budget, start nothing.
        .filter(|p| p.active && !over_budget(p, &input.spend))
        .map(|p| (p.id.as_str(), project_free(p, &input.running)))
        .collect();

    let projects: HashMap<&str, &Project> = input.projects.iter().map(|p| (p.id.as_str(), p)).collect();
    let by_id: HashMap<&str, &Checkpoint> = input.checkpoints.iter().map(|c| (c.id.as_str(), c)).collect();
    let mut queued: Vec<&Card> = input
        .cards
        .iter()
        .filter(|c| c.status == CardStatus::Queued && project_free.contains_key(c.project_id.as_str()))
        .collect();
    let rank = |c: &Card| -> (i32, i32) {
        let cp = c.checkpoint_id.as_deref().and_then(|id| by_id.get(id)).map(|cp| cp.sort_order).unwrap_or(i32::MAX);
        (cp, c.position)
    };
    queued.sort_by_key(|c| rank(c));

    // Projects whose folder a card in this pass is about to take: it isn't
    // the holder until it starts.
    let mut folder_taken: HashSet<&str> = HashSet::new();
    let mut starts = Vec::new();
    for card in queued {
        if global_free <= 0 {
            break;
        }
        let project = projects[card.project_id.as_str()];
        let in_folder = uses_folder(project, card);
        let free = project_free.get_mut(card.project_id.as_str()).expect("filtered above");
        if *free <= 0
            || (in_folder && folder_taken.contains(project.id.as_str()))
            || !folder_free(project, card, &input.cards)
            || !gate_open(card, &by_id, &input.cards)
            || !waiting_on(card, &input.cards).is_empty()
        {
            continue;
        }
        if in_folder {
            folder_taken.insert(project.id.as_str());
        }
        *free -= 1;
        global_free -= 1;
        starts.push(card.id.clone());
    }
    starts
}

pub fn over_budget(p: &Project, spend: &HashMap<String, f64>) -> bool {
    p.budget_usd.is_some_and(|b| spend.get(&p.id).copied().unwrap_or(0.0) >= b)
}

/// Every checkpoint up the card's chain is complete (or it has none).
pub fn gate_open(card: &Card, by_id: &HashMap<&str, &Checkpoint>, cards: &[Card]) -> bool {
    let Some(mut cur) = card.checkpoint_id.as_deref().and_then(|id| by_id.get(id)).copied() else { return true };
    let mut steps = 0;
    while let Some(prev) = cur.after_checkpoint_id.as_deref().and_then(|id| by_id.get(id)).copied() {
        if !checkpoint_complete(prev, cards) {
            return false;
        }
        cur = prev;
        steps += 1;
        if steps > 1000 {
            return false; // a cycle slipped in: fail closed
        }
    }
    true
}

/// The cards this one depends on that aren't Done yet. Batched cards stay
/// Done, so they count as finished.
pub fn waiting_on<'a>(card: &Card, cards: &'a [Card]) -> Vec<&'a Card> {
    cards.iter().filter(|c| card.depends_on.contains(&c.id) && c.status != CardStatus::Done).collect()
}

pub fn checkpoint_complete(cp: &Checkpoint, cards: &[Card]) -> bool {
    if cp.completed_override {
        return true;
    }
    let mine: Vec<&Card> = cards.iter().filter(|c| c.checkpoint_id.as_deref() == Some(&cp.id)).collect();
    !mine.is_empty() && mine.iter().all(|c| c.status == CardStatus::Done)
}
