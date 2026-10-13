//! Ask: a person asks a question about the project ("how does the runner
//! pick a worktree?") and an agent answers by reading the repository.
//!
//! Asked the way the Card Maker asks (`card_maker::ask`): one short, read-only
//! (unless Edit is on) `claude -p` in the repository, cancellable by request id. No schema: the
//! answer is markdown. Each question belongs to a saved conversation
//! (`store::start_ask_turn`); the conversation keeps the agent's session, and
//! the next question `--resume`s it, so the agent sees the thread. Each turn
//! is saved once it settles, cancelled and failed ones included.
//!
//! The project's cards aren't in the prompt: each question gets a fresh
//! snapshot of them as files (`cards_snapshot`) that the agent reads only
//! when the question is about the cards.

use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::models::{AskTurn, Project};
use crate::{card_maker, cards_snapshot};
use crate::{prompt, store};

/// Answer `question` in `conversation_id`, made if it's new, continuing its
/// session. Blocks until the agent answers (tens of seconds); `cancel` from
/// another call stops it. The turn is saved under `request_id` whatever comes
/// of it; with `edit` the agent may change files in the repository (never
/// commit). A cancelled or failed one keeps no session, so the last good one
/// stands.
pub fn ask(
    app: &AppHandle,
    project_id: &str,
    conversation_id: &str,
    question: &str,
    request_id: &str,
    edit: bool,
) -> AppResult<AskTurn> {
    let question = question.trim();
    if question.is_empty() {
        return Err(AppError::Invalid("Type a question first.".into()));
    }
    let (project, session_id) = {
        let state = app.state::<AppState>();
        let db = state.db()?;
        let session_id = store::start_ask_turn(&db, project_id, conversation_id, question)?;
        (store::get_project(&db, project_id)?, session_id)
    };
    let asked_at = store::now();
    let result = card_maker::tracked(request_id, || answer(app, &project, question, request_id, session_id.as_deref(), edit));

    let (answer, error, session_id) = match &result {
        Ok((answer, session_id)) => (Some(answer.clone()), None, session_id.clone()),
        Err(e) if cancelled(e) => (None, None, None),
        Err(e) => (None, Some(e.to_string()), None),
    };
    let turn = AskTurn { id: request_id.to_string(), question: question.to_string(), answer, error, asked_at };
    {
        let state = app.state::<AppState>();
        let db = state.db()?;
        store::save_ask_turn(&db, conversation_id, &turn, session_id.as_deref())?;
    }
    result.map(|_| turn)
}

/// Stop a question in flight. Unknown or finished ids are fine.
pub fn cancel(request_id: &str) -> AppResult<()> {
    card_maker::cancel(request_id)
}

/// What `card_maker::tracked` answers for a stopped question.
fn cancelled(e: &AppError) -> bool {
    matches!(e, AppError::Invalid(m) if m == "Cancelled.")
}

/// The answer, and the session to resume next.
fn answer(
    app: &AppHandle,
    project: &Project,
    question: &str,
    request_id: &str,
    session_id: Option<&str>,
    edit: bool,
) -> AppResult<(String, Option<String>)> {
    let text = prompt::ask_prompt(project, question);
    // Fresh for each question, gone when it settles. Without one (temp folder
    // unwritable) Ask still answers about the code.
    let cards = {
        let state = app.state::<AppState>();
        let db = state.db()?;
        cards_snapshot::write(&db, &project.id).ok()
    };
    let cards_dir = cards.as_ref().map(|c| c.dir());
    let session = card_maker::Session::Keep(session_id.filter(|s| !s.is_empty()));
    let result = card_maker::ask_in_session(
        app,
        project,
        None,
        &prompt::ask_rules(edit, cards_dir),
        &text,
        request_id,
        session,
        crate::run_store::SpendSource::Ask,
        edit,
        cards_dir,
    )?;
    let answer = answer_or_why(&result).map_err(|why| AppError::Other(format!("Claude didn't answer: {why}.")))?;
    let session_id = result["session_id"].as_str().filter(|s| !s.is_empty()).map(str::to_string);
    Ok((answer, session_id))
}

/// The answer in a `result` event, or why there isn't one.
pub(crate) fn answer_or_why(result: &Value) -> Result<String, String> {
    parse_answer(result).ok_or_else(|| match result["subtype"].as_str() {
        Some("success") => "it finished without an answer".into(),
        _ => card_maker::failure(result),
    })
}

/// The answer in a `result` event: its text, when the run succeeded and
/// said something.
pub fn parse_answer(result: &Value) -> Option<String> {
    if result["subtype"] != "success" || result["is_error"] == true {
        return None;
    }
    let text = result["result"].as_str()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}
