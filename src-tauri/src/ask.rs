//! Ask: a person asks a question about the project ("how does the runner
//! pick a worktree?") and an agent answers by reading the repository.
//!
//! Asked the way the Card Maker asks (`card_maker::ask`): one short, read-only
//! `claude -p` in the repository, cancellable by request id. No schema: the
//! answer is markdown. One question per ask, no thread and nothing saved.

use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::card_maker;
use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::{prompt, store};

/// Answer `question`. Blocks until the agent answers (tens of seconds);
/// `cancel` from another call stops it.
pub fn ask(app: &AppHandle, project_id: &str, question: &str, request_id: &str) -> AppResult<String> {
    let question = question.trim();
    if question.is_empty() {
        return Err(AppError::Invalid("Type a question first.".into()));
    }
    card_maker::tracked(request_id, || answer(app, project_id, question, request_id))
}

/// Stop a question in flight. Unknown or finished ids are fine.
pub fn cancel(request_id: &str) -> AppResult<()> {
    card_maker::cancel(request_id)
}

fn answer(app: &AppHandle, project_id: &str, question: &str, request_id: &str) -> AppResult<String> {
    let project = {
        let state = app.state::<AppState>();
        let db = state.db()?;
        store::get_project(&db, project_id)?
    };
    let text = prompt::ask_prompt(&project, question);
    let result = card_maker::ask(app, &project, None, &prompt::ask_rules(), &text, request_id)?;
    answer_or_why(&result).map_err(|why| AppError::Other(format!("Claude didn't answer: {why}.")))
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
