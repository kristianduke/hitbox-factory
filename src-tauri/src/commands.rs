//! The Tauri commands: thin wrappers that lock the database and call `store`.
//! Every one is `#[specta::specta]`, so `src/bindings.ts` stays in step.
//!
//! Every one is also `async`. A plain `#[tauri::command]` runs on the main
//! thread, the one that pumps the window, so a git merge or an agent start
//! froze the whole window (dragging, closing, every other command) until it
//! finished. `(async)` runs them on Tauri's thread pool instead; the database
//! mutex still serialises what needs it.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::Connection;
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::profile_runner::{self, ProfileRunner};
use crate::runner::{self, Instruction, Runner};
use crate::{git, profile_store, prompt, run_store, store};

pub struct AppState {
    pub db: Mutex<Connection>,
    /// The app data dir: the database, `attachments/<card id>/`, `worktrees/`.
    pub data_dir: PathBuf,
    pub runner: Runner,
    /// Run profiles running in cards' worktrees.
    pub profiles: ProfileRunner,
}

impl AppState {
    pub fn db(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.db.lock().map_err(|_| AppError::Other("The database lock was poisoned.".into()))
    }
}

// ---------------------------------------------------------------- projects

#[tauri::command(async)]
#[specta::specta]
pub fn list_projects(state: State<AppState>) -> AppResult<Vec<Project>> {
    store::list_projects(&*state.db()?)
}

#[tauri::command(async)]
#[specta::specta]
pub fn project_summaries(state: State<AppState>) -> AppResult<Vec<ProjectSummary>> {
    store::project_summaries(&*state.db()?)
}

#[tauri::command(async)]
#[specta::specta]
pub fn get_project(state: State<AppState>, id: String) -> AppResult<Project> {
    store::get_project(&*state.db()?, &id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn create_project(state: State<AppState>, input: NewProject) -> AppResult<Project> {
    let repo = git::inspect_repo(&input.repo_path)?;
    let input = NewProject { repo_path: repo.path, ..input };
    let db = state.db()?;
    let project = store::create_project(&db, input, repo.is_unity)?;
    // A repository that brings its run profiles keeps them there.
    profile_store::adopt_profiles_file(&db, &project.id)?;
    Ok(project)
}

#[tauri::command(async)]
#[specta::specta]
pub fn update_project(state: State<AppState>, id: String, patch: ProjectPatch) -> AppResult<Project> {
    let result = store::update_project(&*state.db()?, &id, patch);
    crate::scheduler::kick();
    result
}

/// Open a terminal at the project's folder: Windows Terminal if it's
/// installed, a plain console window if not.
#[tauri::command(async)]
#[specta::specta]
pub fn open_in_terminal(state: State<AppState>, id: String) -> AppResult<()> {
    let project = store::get_project(&*state.db()?, &id)?;
    let dir = Path::new(&project.repo_path);
    if !dir.is_dir() {
        return Err(AppError::Invalid("The project's folder no longer exists.".into()));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        match std::process::Command::new("wt.exe").arg("-d").arg(dir).spawn() {
            Ok(_) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(AppError::Io(e)),
        }
        std::process::Command::new("cmd.exe").current_dir(dir).creation_flags(CREATE_NEW_CONSOLE).spawn()?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err(AppError::Invalid("Opening a terminal is only supported on Windows.".into()))
    }
}

#[tauri::command(async)]
#[specta::specta]
pub fn delete_project(app: AppHandle, state: State<AppState>, id: String) -> AppResult<()> {
    let cards = store::list_cards(&*state.db()?, &id)?;
    // Agents working on its cards go first; nothing should outlive its project.
    let project = store::get_project(&*state.db()?, &id)?;
    profile_runner::stop_project(&app, &id);
    for card in &cards {
        runner::stop_card(&app, &card.id);
        profile_runner::stop_card(&app, &card.id);
        remove_card_worktree(&project, card);
    }
    store::delete_project(&*state.db()?, &id)?;
    for card in cards {
        remove_card_files(&state.data_dir, &card.id);
    }
    Ok(())
}

#[tauri::command(async)]
#[specta::specta]
pub fn inspect_repo(path: String) -> AppResult<RepoInfo> {
    git::inspect_repo(&path)
}

/// `git init` a folder for a new project, with a first commit.
#[tauri::command(async)]
#[specta::specta]
pub fn init_repo(path: String) -> AppResult<RepoInfo> {
    git::init_repo(&path)
}

// ------------------------------------------------------------- checkpoints

#[tauri::command(async)]
#[specta::specta]
pub fn list_checkpoints(state: State<AppState>, project_id: String) -> AppResult<Vec<Checkpoint>> {
    store::list_checkpoints(&*state.db()?, &project_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn create_checkpoint(state: State<AppState>, project_id: String, input: NewCheckpoint) -> AppResult<Checkpoint> {
    let result = store::create_checkpoint(&*state.db()?, &project_id, input);
    crate::scheduler::kick();
    result
}

#[tauri::command(async)]
#[specta::specta]
pub fn update_checkpoint(state: State<AppState>, id: String, patch: CheckpointPatch) -> AppResult<Checkpoint> {
    let result = store::update_checkpoint(&*state.db()?, &id, patch);
    crate::scheduler::kick();
    result
}

#[tauri::command(async)]
#[specta::specta]
pub fn delete_checkpoint(state: State<AppState>, id: String) -> AppResult<()> {
    let result = store::delete_checkpoint(&*state.db()?, &id);
    crate::scheduler::kick();
    result
}

#[tauri::command(async)]
#[specta::specta]
pub fn reorder_checkpoints(state: State<AppState>, project_id: String, ids: Vec<String>) -> AppResult<Vec<Checkpoint>> {
    let result = store::reorder_checkpoints(&*state.db()?, &project_id, &ids);
    crate::scheduler::kick();
    result
}

// ----------------------------------------------------------------- batches

#[tauri::command(async)]
#[specta::specta]
pub fn list_batches(state: State<AppState>, project_id: String) -> AppResult<Vec<Batch>> {
    store::list_batches(&*state.db()?, &project_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn create_batch(state: State<AppState>, project_id: String, input: NewBatch) -> AppResult<Batch> {
    store::create_batch(&*state.db()?, &project_id, input)
}

#[tauri::command(async)]
#[specta::specta]
pub fn update_batch(state: State<AppState>, id: String, patch: BatchPatch) -> AppResult<Batch> {
    store::update_batch(&*state.db()?, &id, patch)
}

/// Its cards go back to Done.
#[tauri::command(async)]
#[specta::specta]
pub fn delete_batch(state: State<AppState>, id: String) -> AppResult<()> {
    store::delete_batch(&*state.db()?, &id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn add_to_batch(state: State<AppState>, id: String, card_ids: Vec<String>) -> AppResult<Batch> {
    store::add_to_batch(&*state.db()?, &id, &card_ids)
}

/// Back to Done.
#[tauri::command(async)]
#[specta::specta]
pub fn remove_from_batch(state: State<AppState>, card_ids: Vec<String>) -> AppResult<()> {
    store::remove_from_batch(&*state.db()?, &card_ids)
}

// ------------------------------------------------------------------- cards

#[tauri::command(async)]
#[specta::specta]
pub fn list_cards(state: State<AppState>, project_id: String) -> AppResult<Vec<Card>> {
    store::list_cards(&*state.db()?, &project_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn create_card(state: State<AppState>, project_id: String, input: NewCard) -> AppResult<Card> {
    store::create_card(&*state.db()?, &project_id, input)
}

#[tauri::command(async)]
#[specta::specta]
pub fn update_card(state: State<AppState>, id: String, patch: CardPatch) -> AppResult<Card> {
    let deps_changed = patch.depends_on.is_some();
    let card = store::update_card(&*state.db()?, &id, patch)?;
    if deps_changed {
        // Dropping a dependency can let a queued card start.
        crate::scheduler::kick();
    }
    Ok(card)
}

/// Returns the project's cards after the move, so the board can settle in one round trip.
#[tauri::command(async)]
#[specta::specta]
pub fn move_card(state: State<AppState>, id: String, status: CardStatus, index: i32) -> AppResult<Vec<Card>> {
    let result = store::move_card(&*state.db()?, &id, status, index);
    crate::scheduler::kick();
    result
}

#[tauri::command(async)]
#[specta::specta]
pub fn delete_card(app: AppHandle, state: State<AppState>, id: String) -> AppResult<()> {
    runner::stop_card(&app, &id);
    profile_runner::stop_card(&app, &id);
    {
        let db = state.db()?;
        let card = store::get_card(&db, &id)?;
        let project = store::get_project(&db, &card.project_id)?;
        drop(db);
        remove_card_worktree(&project, &card);
    }
    store::delete_card(&*state.db()?, &id)?;
    remove_card_files(&state.data_dir, &id);
    // A deleted card can complete its checkpoint (all the rest were done).
    crate::scheduler::kick();
    Ok(())
}

/// The Card Maker: write a card (or a split into several) from a short
/// description. Nothing is saved; the UI creates the cards the person picks.
/// `request_id` is the UI's own, for `cancel_card_draft`.
#[tauri::command(async)]
#[specta::specta]
pub fn draft_cards(
    app: AppHandle,
    project_id: String,
    checkpoint_id: Option<String>,
    request: String,
    request_id: String,
) -> AppResult<CardDrafts> {
    crate::card_maker::draft(&app, &project_id, checkpoint_id.as_deref(), &request, &request_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn cancel_card_draft(request_id: String) -> AppResult<()> {
    crate::card_maker::cancel(&request_id)
}

/// The Profile Maker: draft a run profile by reading the repository. `hint`
/// (may be empty) says which way of running it. Nothing is saved; the UI
/// opens the draft in the profile editor. `request_id` is the UI's own, for
/// `cancel_profile_draft`.
#[tauri::command(async)]
#[specta::specta]
pub fn draft_run_profile(app: AppHandle, project_id: String, hint: String, request_id: String) -> AppResult<RunProfileInput> {
    crate::profile_maker::draft(&app, &project_id, &hint, &request_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn cancel_profile_draft(request_id: String) -> AppResult<()> {
    crate::profile_maker::cancel(&request_id)
}

/// Ask: answer a question about the project by reading its repository, in
/// markdown. Read-only, unless `edit` lets the agent change files (never commit). The question goes in `conversation_id`, made if it's
/// new (the UI picks its id), and continues that conversation's session. The
/// turn is saved, answered or not. `request_id` is the UI's own, for
/// `cancel_question`, and becomes the turn's id.
#[tauri::command(async)]
#[specta::specta]
pub fn ask_project(
    app: AppHandle,
    project_id: String,
    conversation_id: String,
    question: String,
    request_id: String,
    edit: bool,
) -> AppResult<AskTurn> {
    crate::ask::ask(&app, &project_id, &conversation_id, &question, &request_id, edit)
}

#[tauri::command(async)]
#[specta::specta]
pub fn cancel_question(request_id: String) -> AppResult<()> {
    crate::ask::cancel(&request_id)
}

/// The project's saved Ask conversations, the one asked in last first.
#[tauri::command(async)]
#[specta::specta]
pub fn list_ask_conversations(state: State<AppState>, project_id: String) -> AppResult<Vec<AskConversation>> {
    store::list_ask_conversations(&*state.db()?, &project_id)
}

/// A saved Ask conversation's turns, oldest first.
#[tauri::command(async)]
#[specta::specta]
pub fn list_ask_turns(state: State<AppState>, conversation_id: String) -> AppResult<Vec<AskTurn>> {
    store::list_ask_turns(&*state.db()?, &conversation_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn delete_ask_conversation(state: State<AppState>, id: String) -> AppResult<()> {
    store::delete_ask_conversation(&*state.db()?, &id)
}

// ------------------------------------------------------------- attachments

/// Copy files into the card's attachment folder. Ours are copies on purpose:
/// the agent gets a stable path, and the user can move or delete the original.
#[tauri::command(async)]
#[specta::specta]
pub fn add_attachments(state: State<AppState>, card_id: String, paths: Vec<String>) -> AppResult<Vec<Attachment>> {
    store::get_card(&*state.db()?, &card_id)?;
    let dir = card_dir(&state.data_dir, &card_id);
    std::fs::create_dir_all(&dir)?;

    let mut added = Vec::new();
    for src in paths {
        let src = Path::new(&src);
        if !src.is_file() {
            return Err(AppError::Invalid(format!("{} isn't a file.", src.display())));
        }
        let file_name = src.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
        let dest = unique_path(&dir, &file_name);
        let size = std::fs::copy(src, &dest)? as f64;
        let attachment = Attachment {
            id: store::new_id(),
            card_id: card_id.clone(),
            kind: store::attachment_kind(&file_name),
            file_name: dest.file_name().unwrap().to_string_lossy().to_string(),
            stored_path: dest.to_string_lossy().to_string(),
            size_bytes: size,
            created_at: store::now(),
        };
        store::insert_attachment(&*state.db()?, &attachment)?;
        added.push(attachment);
    }
    Ok(added)
}

#[tauri::command(async)]
#[specta::specta]
pub fn delete_attachment(state: State<AppState>, id: String) -> AppResult<()> {
    let path = store::delete_attachment(&*state.db()?, &id)?;
    let _ = std::fs::remove_file(path);
    Ok(())
}

/// A deleted card's worktree goes with it. Its branch goes only if it's fully
/// merged (`git branch -d`); unmerged work stays in the repo, never discarded.
/// A card that ran in the project folder leaves the folder in place: anything
/// uncommitted is committed on its branch, and the folder goes back to the
/// base branch.
fn remove_card_worktree(project: &Project, card: &Card) {
    if let (Some(wt), Some(branch)) = (&card.worktree_path, &card.branch) {
        let repo = Path::new(&project.repo_path);
        if Path::new(wt) == repo {
            let message = format!("{}: changes left uncommitted when the card was deleted", card.code);
            if git::leave_card_branch(repo, branch, &project.base_branch, &message).is_ok() {
                let _ = git::delete_merged_branch(repo, branch);
            }
            return;
        }
        // A run that was just stopped may still hold files open for a moment.
        for _ in 0..5 {
            if git::remove_worktree(Path::new(&project.repo_path), Path::new(wt), branch).is_ok() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
    }
}

fn card_dir(data_dir: &Path, card_id: &str) -> PathBuf {
    data_dir.join("attachments").join(card_id)
}

fn remove_card_files(data_dir: &Path, card_id: &str) {
    let _ = std::fs::remove_dir_all(card_dir(data_dir, card_id));
}

/// `name.png`, or `name (2).png` if that's taken.
fn unique_path(dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match file_name.rfind('.') {
        Some(i) if i > 0 => (&file_name[..i], &file_name[i..]),
        _ => (file_name, ""),
    };
    (2..).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap()
}

// -------------------------------------------------------------------- runs

/// Hand a card to an agent now. A card with a session (shelved mid-way)
/// picks up where it left off; otherwise it starts fresh from its prompt.
///
/// Start now keeps to the same agent limits as the scheduler. With no free
/// slot, a Backlog card goes to Queued and starts when a slot frees up. A
/// Needs input card is refused instead: the scheduler starts cards fresh, so
/// queuing it would drop its session.
///
/// A Backlog or Queued card whose dependencies aren't all Done is queued too,
/// and the scheduler starts it once they are.
#[tauri::command(async)]
#[specta::specta]
pub fn start_card(app: AppHandle, state: State<AppState>, card_id: String) -> AppResult<StartOutcome> {
    let _slots = crate::scheduler::start_lock();
    let (card, has_slot, holder, waiting_on) = {
        let db = state.db()?;
        let card = store::get_card(&db, &card_id)?;
        let project = store::get_project(&db, &card.project_id)?;
        let settings = run_store::get_settings(&db)?;
        let has_slot = crate::scheduler::has_slot(settings.max_concurrent, &project, &state.runner.running_by_project());
        let cards = store::list_cards(&db, &card.project_id)?;
        // A folder card waits while another card still holds the project folder.
        let holder = (!crate::scheduler::folder_free(&project, &card, &cards))
            .then(|| crate::scheduler::folder_holder(&project, &cards).map(|h| h.code.clone()))
            .flatten();
        let waiting_on: Vec<String> = crate::scheduler::waiting_on(&card, &cards).iter().map(|c| c.code.clone()).collect();
        (card, has_slot, holder, waiting_on)
    };
    if !matches!(card.status, CardStatus::Backlog | CardStatus::Queued | CardStatus::NeedsInput) {
        return Err(AppError::Invalid("Only cards in Backlog, Queued or Needs input can be started.".into()));
    }
    if !waiting_on.is_empty() && card.status != CardStatus::NeedsInput {
        run_store::set_card_status(&*state.db()?, &card_id, CardStatus::Queued)?;
        runner::card_changed(&app, &card.project_id, &card_id);
        return Ok(StartOutcome::Queued { waiting_on, holder: None });
    }
    if !has_slot || holder.is_some() {
        if card.status == CardStatus::NeedsInput {
            return Err(AppError::Invalid(match holder {
                Some(code) => crate::scheduler::folder_held(&code),
                None => "Agent limit reached. Try again when an agent finishes.".into(),
            }));
        }
        run_store::set_card_status(&*state.db()?, &card_id, CardStatus::Queued)?;
        runner::card_changed(&app, &card.project_id, &card_id);
        crate::scheduler::kick();
        return Ok(StartOutcome::Queued { waiting_on: vec![], holder });
    }
    let resumable = card.session_id.is_some() && card.worktree_path.as_deref().is_some_and(|p| Path::new(p).exists());
    let instruction = if resumable {
        Instruction::Resume { kind: RunKind::Answer, message: "Continue the card from where you left off, then report.".into() }
    } else {
        Instruction::Initial
    };
    runner::start(&app, &card_id, instruction).map(|run| StartOutcome::Started { run })
}

/// Answer the agent's questions and resume its session.
#[tauri::command(async)]
#[specta::specta]
pub fn answer_card(app: AppHandle, state: State<AppState>, card_id: String, answers: String) -> AppResult<Run> {
    if answers.trim().is_empty() {
        return Err(AppError::Invalid("Write an answer first.".into()));
    }
    let (questions, has_session) = {
        let db = state.db()?;
        let card = store::get_card(&db, &card_id)?;
        if card.status != CardStatus::NeedsInput {
            return Err(AppError::Invalid("This card isn't waiting for input.".into()));
        }
        let questions =
            run_store::list_card_runs(&db, &card_id)?.into_iter().find_map(|r| r.report).map(|r| r.questions).unwrap_or_default();
        run_store::add_thread(&db, &card_id, None, ThreadKind::Answer, answers.trim(), None)?;
        (questions, card.session_id.is_some())
    };
    if !has_session {
        // The run failed before its session began: start over.
        return runner::start(&app, &card_id, Instruction::Initial);
    }
    runner::start(
        &app,
        &card_id,
        Instruction::Resume { kind: RunKind::Answer, message: prompt::answer_prompt(&questions, &answers) },
    )
}

/// Throw away a started card's work (its changes and branch) and send it
/// back to Backlog, to start fresh from its prompt.
#[tauri::command(async)]
#[specta::specta]
pub fn discard_card(app: AppHandle, card_id: String) -> AppResult<()> {
    runner::discard(&app, &card_id)
}

/// Send work back from Review with the issues found in testing.
#[tauri::command(async)]
#[specta::specta]
pub fn request_changes(app: AppHandle, state: State<AppState>, card_id: String, issues: String) -> AppResult<Run> {
    if issues.trim().is_empty() {
        return Err(AppError::Invalid("Describe what needs fixing first.".into()));
    }
    {
        let db = state.db()?;
        let card = store::get_card(&db, &card_id)?;
        if card.status != CardStatus::Review {
            return Err(AppError::Invalid("Only cards in Review can be sent back.".into()));
        }
        run_store::add_thread(&db, &card_id, None, ThreadKind::Review, issues.trim(), None)?;
    }
    runner::start(&app, &card_id, Instruction::Resume { kind: RunKind::Fix, message: prompt::fix_prompt(&issues) })
}

/// Accept a card in Review: merge its branch into the base branch, then Done.
#[tauri::command(async)]
#[specta::specta]
pub fn approve_card(app: AppHandle, card_id: String) -> AppResult<()> {
    runner::approve(&app, &card_id)
}

/// Undo a Done card's merge on the base branch with a new commit; the card
/// goes back to Backlog.
#[tauri::command(async)]
#[specta::specta]
pub fn revert_card(app: AppHandle, card_id: String) -> AppResult<()> {
    runner::revert(&app, &card_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn stop_run(app: AppHandle, run_id: String) -> AppResult<()> {
    runner::stop(&app, &run_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn send_run_message(app: AppHandle, run_id: String, text: String) -> AppResult<()> {
    runner::send_message(&app, &run_id, &text)
}

/// Recent runs, newest first; all projects unless one is given.
#[tauri::command(async)]
#[specta::specta]
pub fn list_runs(state: State<AppState>, project_id: Option<String>, limit: i32) -> AppResult<Vec<Run>> {
    run_store::list_runs(&*state.db()?, project_id.as_deref(), limit.clamp(1, 500))
}

#[tauri::command(async)]
#[specta::specta]
pub fn list_card_runs(state: State<AppState>, card_id: String) -> AppResult<Vec<Run>> {
    run_store::list_card_runs(&*state.db()?, &card_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn list_run_events(state: State<AppState>, run_id: String) -> AppResult<Vec<RunEventRecord>> {
    run_store::list_events(&*state.db()?, &run_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn list_card_thread(state: State<AppState>, card_id: String) -> AppResult<Vec<ThreadEntry>> {
    run_store::list_thread(&*state.db()?, &card_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn get_rate_limit(state: State<AppState>) -> AppResult<Option<RateLimit>> {
    Ok(state.runner.rate_limit.lock().ok().and_then(|r| r.clone()))
}

// ------------------------------------------------------------ run profiles

#[tauri::command(async)]
#[specta::specta]
pub fn list_run_profiles(app: AppHandle, state: State<AppState>, project_id: String) -> AppResult<Vec<RunProfile>> {
    sync_profiles(&app, &state, &project_id)?;
    profile_store::list_run_profiles(&*state.db()?, &project_id)
}

/// Bring the project's profiles up to date with its repository file, when it
/// keeps them there, stopping runs of profiles the file no longer has.
fn sync_profiles(app: &AppHandle, state: &AppState, project_id: &str) -> AppResult<RunProfilesFile> {
    let synced = profile_store::sync_profiles_file(&*state.db()?, project_id)?;
    for id in &synced.removed {
        profile_runner::stop_profile(app, id);
    }
    Ok(synced.file)
}

/// The project's run profiles file (`.hitbox/run-profiles.json`) and how it
/// stands. Kept in the repository, the profiles are loaded from it first.
#[tauri::command(async)]
#[specta::specta]
pub fn run_profiles_file(app: AppHandle, state: State<AppState>, project_id: String) -> AppResult<RunProfilesFile> {
    sync_profiles(&app, &state, &project_id)
}

/// Write the project's profiles to its repository file and keep them there.
/// Nothing is committed.
#[tauri::command(async)]
#[specta::specta]
pub fn save_run_profiles_file(state: State<AppState>, project_id: String) -> AppResult<RunProfilesFile> {
    profile_store::save_profiles_file(&*state.db()?, &project_id)
}

/// Replace the project's profiles with its repository file's and keep them
/// there. Runs of profiles that went are stopped.
#[tauri::command(async)]
#[specta::specta]
pub fn load_run_profiles_file(app: AppHandle, state: State<AppState>, project_id: String) -> AppResult<RunProfilesFile> {
    let synced = profile_store::load_profiles_file(&*state.db()?, &project_id)?;
    for id in &synced.removed {
        profile_runner::stop_profile(&app, id);
    }
    Ok(synced.file)
}

/// Stop keeping the project's profiles in its repository. The file stays.
#[tauri::command(async)]
#[specta::specta]
pub fn unlink_run_profiles_file(state: State<AppState>, project_id: String) -> AppResult<RunProfilesFile> {
    profile_store::unlink_profiles_file(&*state.db()?, &project_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn create_run_profile(
    app: AppHandle,
    state: State<AppState>,
    project_id: String,
    input: RunProfileInput,
) -> AppResult<RunProfile> {
    sync_profiles(&app, &state, &project_id)?;
    profile_store::create_run_profile(&*state.db()?, &project_id, input)
}

#[tauri::command(async)]
#[specta::specta]
pub fn update_run_profile(app: AppHandle, state: State<AppState>, id: String, input: RunProfileInput) -> AppResult<RunProfile> {
    let project_id = profile_store::get_run_profile(&*state.db()?, &id)?.project_id;
    sync_profiles(&app, &state, &project_id)?;
    profile_store::update_run_profile(&*state.db()?, &id, input)
}

#[tauri::command(async)]
#[specta::specta]
pub fn delete_run_profile(app: AppHandle, state: State<AppState>, id: String) -> AppResult<()> {
    profile_runner::stop_profile(&app, &id);
    let project_id = profile_store::get_run_profile(&*state.db()?, &id).ok().map(|p| p.project_id);
    if let Some(project_id) = project_id {
        sync_profiles(&app, &state, &project_id)?;
    }
    profile_store::delete_run_profile(&*state.db()?, &id)
}

/// Run a profile in a card's worktree. `rerun_setup` runs its setup command
/// (and copies its local files) again first.
#[tauri::command(async)]
#[specta::specta]
pub fn start_profile_run(app: AppHandle, card_id: String, profile_id: String, rerun_setup: bool) -> AppResult<ProfileRun> {
    profile_runner::start(&app, &card_id, &profile_id, rerun_setup)
}

/// Run a profile in the project's own folder (its main checkout), from the
/// project bar. `rerun_setup` runs its setup command again first.
#[tauri::command(async)]
#[specta::specta]
pub fn start_project_profile_run(
    app: AppHandle,
    project_id: String,
    profile_id: String,
    rerun_setup: bool,
) -> AppResult<ProfileRun> {
    profile_runner::start_main(&app, &project_id, &profile_id, rerun_setup)
}

/// Stop a profile run and everything it started.
#[tauri::command(async)]
#[specta::specta]
pub fn stop_profile_run(app: AppHandle, run_id: String) -> AppResult<()> {
    profile_runner::stop(&app, &run_id)
}

/// Answer a profile run waiting at an approve step: `proceed` is Continue,
/// with `edited` as the previous step's result if given; otherwise Cancel
/// (the run ends cancelled).
#[tauri::command(async)]
#[specta::specta]
pub fn answer_profile_step(app: AppHandle, run_id: String, proceed: bool, edited: Option<String>) -> AppResult<()> {
    profile_runner::answer(&app, &run_id, proceed, edited)
}

/// Answer a profile run waiting at a choice step with one of its options,
/// which becomes the step's result. Cancel is `answer_profile_step`.
#[tauri::command(async)]
#[specta::specta]
pub fn choose_profile_step(app: AppHandle, run_id: String, option: String) -> AppResult<()> {
    profile_runner::choose(&app, &run_id, &option)
}

/// This session's profile runs, newest first: one card's, or all of them.
#[tauri::command(async)]
#[specta::specta]
pub fn list_profile_runs(state: State<AppState>, card_id: Option<String>) -> AppResult<Vec<ProfileRun>> {
    Ok(state.profiles.list(card_id.as_deref()))
}

/// This session's profile runs in the project's own folder, newest first.
#[tauri::command(async)]
#[specta::specta]
pub fn list_project_profile_runs(state: State<AppState>, project_id: String) -> AppResult<Vec<ProfileRun>> {
    Ok(state.profiles.list_main(&project_id))
}

/// A profile run's output so far; the rest arrives as `ProfileOutput` events.
#[tauri::command(async)]
#[specta::specta]
pub fn profile_run_output(state: State<AppState>, run_id: String) -> AppResult<Vec<OutputLine>> {
    state.profiles.output(&run_id)
}

/// The profiles whose setup has run in the card's current worktree.
#[tauri::command(async)]
#[specta::specta]
pub fn card_profile_setups(state: State<AppState>, card_id: String) -> AppResult<Vec<String>> {
    let db = state.db()?;
    let card = store::get_card(&db, &card_id)?;
    match card.worktree_path {
        Some(wt) => profile_store::card_setups(&db, &card_id, &wt),
        None => Ok(vec![]),
    }
}

// ---------------------------------------------------------------- settings

#[tauri::command(async)]
#[specta::specta]
pub fn get_settings(state: State<AppState>) -> AppResult<Settings> {
    run_store::get_settings(&*state.db()?)
}

#[tauri::command(async)]
#[specta::specta]
pub fn update_settings(state: State<AppState>, patch: SettingsPatch) -> AppResult<Settings> {
    let result = run_store::update_settings(&*state.db()?, patch);
    crate::scheduler::kick();
    result
}

/// Where Claude Code was found (or why it wasn't), for the settings screen.
#[tauri::command(async)]
#[specta::specta]
pub fn locate_claude(state: State<AppState>) -> AppResult<String> {
    let settings = run_store::get_settings(&*state.db()?)?;
    runner::resolve_claude(&settings).map(|p| p.to_string_lossy().to_string())
}

/// Move several cards to one status (multi-select). Cards that can't make
/// that move by hand are left where they are and counted.
#[tauri::command(async)]
#[specta::specta]
pub fn move_cards(state: State<AppState>, ids: Vec<String>, status: CardStatus) -> AppResult<BulkMoveResult> {
    let result = store::move_cards(&*state.db()?, &ids, status)?;
    crate::scheduler::kick();
    Ok(result)
}

/// Cards waiting on a person: questions or a testing pass, across projects.
#[tauri::command(async)]
#[specta::specta]
pub fn list_attention_cards(state: State<AppState>) -> AppResult<Vec<AttentionCard>> {
    store::list_attention_cards(&*state.db()?)
}

/// Everything the agent changed on a card: its worktree while in flight, its
/// merge commit once approved.
#[tauri::command(async)]
#[specta::specta]
pub fn card_diff(state: State<AppState>, card_id: String) -> AppResult<CardDiff> {
    let (card, project, merged) = {
        let db = state.db()?;
        let card = store::get_card(&db, &card_id)?;
        let project = store::get_project(&db, &card.project_id)?;
        let merged = run_store::merged_commit(&db, &card_id)?;
        (card, project, merged)
    };
    let repo = Path::new(&project.repo_path);
    if let (Some(wt), Some(branch)) = (&card.worktree_path, &card.branch) {
        // A card that ran in the project folder: only while its branch is
        // checked out there (approving switches back to the base to merge).
        let in_place = if Path::new(wt) == repo {
            git::current_branch(repo).as_deref() == Some(branch.as_str())
        } else {
            Path::new(wt).exists()
        };
        if in_place {
            return crate::diff::worktree_diff(repo, Path::new(wt), &project.base_branch, branch);
        }
    }
    if let Some(sha) = merged {
        return crate::diff::merged_diff(repo, &project.base_branch, &sha);
    }
    Ok(CardDiff {
        source: DiffSource::None,
        base: project.base_branch,
        branch: card.branch,
        commits: vec![],
        files: vec![],
        additions: 0,
        deletions: 0,
        uncommitted: false,
    })
}

// ----------------------------------------------- the project folder (main)

/// The project folder's uncommitted changes that are in the way of
/// `purpose`: what blocks merging approved work, or starting a card.
#[tauri::command(async)]
#[specta::specta]
pub fn main_changes(state: State<AppState>, project_id: String, purpose: CleanFor) -> AppResult<CardDiff> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    crate::diff::main_diff(Path::new(&project.repo_path), &project.base_branch, purpose)
}

/// Commit the project folder's changes. Returns what's left (nothing).
#[tauri::command(async)]
#[specta::specta]
pub fn commit_main_changes(
    state: State<AppState>,
    project_id: String,
    purpose: CleanFor,
    message: String,
) -> AppResult<CardDiff> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    let repo = Path::new(&project.repo_path);
    git::commit_main(repo, &project.base_branch, purpose, &message)?;
    crate::diff::main_diff(repo, &project.base_branch, purpose)
}

/// Stash the project folder's changes. Returns what's left (nothing).
#[tauri::command(async)]
#[specta::specta]
pub fn stash_main_changes(state: State<AppState>, project_id: String, purpose: CleanFor) -> AppResult<CardDiff> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    let repo = Path::new(&project.repo_path);
    git::stash_main(repo, &project.base_branch, purpose)?;
    crate::diff::main_diff(repo, &project.base_branch, purpose)
}

/// Throw away the project folder's changes. The UI asks first.
#[tauri::command(async)]
#[specta::specta]
pub fn discard_main_changes(state: State<AppState>, project_id: String, purpose: CleanFor) -> AppResult<CardDiff> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    let repo = Path::new(&project.repo_path);
    git::discard_main(repo, &project.base_branch, purpose)?;
    crate::diff::main_diff(repo, &project.base_branch, purpose)
}

/// AI resolution: an agent reviews the project folder's changes and commits
/// or stashes them, never discarding. Blocks until it's done; `request_id` is
/// the UI's own, for `cancel_main_resolution`.
#[tauri::command(async)]
#[specta::specta]
pub fn resolve_main_changes(
    app: AppHandle,
    project_id: String,
    purpose: CleanFor,
    request_id: String,
) -> AppResult<MainResolution> {
    crate::main_resolver::resolve(&app, &project_id, purpose, &request_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn cancel_main_resolution(request_id: String) -> AppResult<()> {
    crate::main_resolver::cancel(&request_id)
}

// --------------------------------------------------------------- AI review

/// An independent agent reviews a card in Review and reports problems. Blocks
/// until it's done; answers with the saved review, cancelled or failed too.
#[tauri::command(async)]
#[specta::specta]
pub fn review_card(app: AppHandle, card_id: String) -> AppResult<CardReview> {
    crate::reviewer::review(&app, &card_id)
}

/// Review a card in Review, then approve and merge it when every acceptance
/// item passed and nothing blocking was found. Blocks like `review_card`.
/// Approving's blockers are Approve & merge's: uncommitted changes in the
/// project folder are a `main_dirty` error, a conflict starts a rebase.
#[tauri::command(async)]
#[specta::specta]
pub fn auto_review_card(app: AppHandle, card_id: String) -> AppResult<AutoReview> {
    crate::reviewer::auto_review(&app, &card_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn cancel_card_review(card_id: String) -> AppResult<()> {
    crate::reviewer::cancel(&card_id)
}

/// The card's latest AI review, if it has had one.
#[tauri::command(async)]
#[specta::specta]
pub fn card_review(state: State<AppState>, card_id: String) -> AppResult<Option<CardReview>> {
    run_store::latest_review(&*state.db()?, &card_id)
}

// ------------------------------------------------------------------- usage

#[tauri::command(async)]
#[specta::specta]
pub fn usage_records(state: State<AppState>, since: f64) -> AppResult<Vec<UsageRecord>> {
    run_store::usage_records(&*state.db()?, since)
}

/// All-time spend per project, for budgets.
#[tauri::command(async)]
#[specta::specta]
pub fn project_spend(state: State<AppState>, project_id: String) -> AppResult<f64> {
    run_store::project_spend(&*state.db()?, &project_id)
}

#[tauri::command(async)]
#[specta::specta]
pub fn api_key_status() -> AppResult<crate::secrets::ApiKeyStatus> {
    crate::secrets::KeyStore::app().status()
}

#[tauri::command(async)]
#[specta::specta]
pub fn set_api_key(key: String) -> AppResult<crate::secrets::ApiKeyStatus> {
    let status = crate::secrets::KeyStore::app().set(&key)?;
    // Cards parked because no key was set can be retried by the person; the
    // scheduler may also have queued work that can now start.
    crate::scheduler::kick();
    Ok(status)
}

#[tauri::command(async)]
#[specta::specta]
pub fn clear_api_key() -> AppResult<()> {
    crate::secrets::KeyStore::app().clear()
}

// ------------------------------------------------------------------ github

#[tauri::command(async)]
#[specta::specta]
pub fn github_status() -> AppResult<crate::github::GithubStatus> {
    crate::github::status()
}

/// Start signing in to GitHub; returns the code to enter at github.com.
#[tauri::command(async)]
#[specta::specta]
pub fn github_login_start(app: AppHandle) -> AppResult<crate::github::GithubLogin> {
    crate::github::login_start(&app)
}

#[tauri::command(async)]
#[specta::specta]
pub fn github_login_cancel() -> AppResult<()> {
    crate::github::cancel_login();
    Ok(())
}

#[tauri::command(async)]
#[specta::specta]
pub fn github_logout() -> AppResult<()> {
    crate::github::logout()
}

#[tauri::command(async)]
#[specta::specta]
pub fn github_repos() -> AppResult<Vec<crate::github::GithubRepo>> {
    crate::github::list_repos()
}

/// Clone a GitHub repository into a new folder under `parent`; returns its path.
#[tauri::command(async)]
#[specta::specta]
pub fn github_clone(repo: String, parent: String) -> AppResult<String> {
    crate::github::clone(&repo, &parent)
}

#[tauri::command(async)]
#[specta::specta]
pub fn project_remote(state: State<AppState>, project_id: String) -> AppResult<crate::github::RemoteInfo> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    Ok(crate::github::remote_info(Path::new(&project.repo_path), &project.base_branch))
}

/// Put a local-only project on GitHub as a new repository.
#[tauri::command(async)]
#[specta::specta]
pub fn publish_project(
    state: State<AppState>,
    project_id: String,
    name: String,
    is_private: bool,
) -> AppResult<crate::github::RemoteInfo> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    crate::github::publish(Path::new(&project.repo_path), &project.base_branch, &name, is_private)
}

/// Push the project's base branch to `origin`.
#[tauri::command(async)]
#[specta::specta]
pub fn push_project(state: State<AppState>, project_id: String) -> AppResult<crate::github::RemoteInfo> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    let repo = Path::new(&project.repo_path);
    crate::github::push(repo, &project.base_branch)?;
    Ok(crate::github::remote_info(repo, &project.base_branch))
}

// -------------------------------------------------------------------- docs

/// The project's docs tree, from the main checkout. Empty without a docs folder.
#[tauri::command(async)]
#[specta::specta]
pub fn list_docs(state: State<AppState>, project_id: String) -> AppResult<Vec<crate::docs::DocNode>> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    crate::docs::tree(Path::new(&project.repo_path))
}

/// One docs page, by its path in the docs folder.
#[tauri::command(async)]
#[specta::specta]
pub fn read_doc(state: State<AppState>, project_id: String, path: String) -> AppResult<crate::docs::DocPage> {
    let project = store::get_project(&*state.db()?, &project_id)?;
    crate::docs::read(Path::new(&project.repo_path), &path)
}

// ----------------------------------------------------------------- updates

#[tauri::command(async)]
#[specta::specta]
pub fn app_version(app: AppHandle) -> AppResult<crate::updates::AppVersion> {
    Ok(crate::updates::version(&app))
}

/// A newer version, if the update feed has one.
#[tauri::command]
#[specta::specta]
pub async fn update_check(app: AppHandle) -> AppResult<Option<crate::updates::UpdateInfo>> {
    crate::updates::check(&app).await
}

/// Download and install the newer version, then restart.
#[tauri::command]
#[specta::specta]
pub async fn update_install(app: AppHandle) -> AppResult<()> {
    crate::updates::install(&app).await
}

/// Play an attention sound, for the preview buttons in Settings.
#[tauri::command(async)]
#[specta::specta]
pub fn play_sound(kind: crate::models::SoundKind) {
    crate::sound::play(kind);
}
