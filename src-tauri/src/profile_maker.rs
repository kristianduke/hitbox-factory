//! The Profile Maker: an agent reads the project's repository and drafts a
//! run profile (a dev server, the game, a test watcher), from a short hint or
//! none.
//!
//! Asked the way the Card Maker asks (`card_maker::ask`): one short, read-only
//! `claude -p` in the repository, cancellable by request id. One profile per
//! draft. Nothing is saved here: the draft opens in the profile editor, and
//! the person saves it from there.

use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::card_maker;
use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::{profile_store, prompt, store};

/// Draft a profile. Blocks until the agent answers (tens of seconds);
/// `cancel` from another call stops it.
pub fn draft(app: &AppHandle, project_id: &str, hint: &str, request_id: &str) -> AppResult<RunProfileInput> {
    card_maker::tracked(request_id, || write(app, project_id, hint.trim(), request_id))
}

/// Stop a draft in flight. Unknown or finished ids are fine.
pub fn cancel(request_id: &str) -> AppResult<()> {
    card_maker::cancel(request_id)
}

fn write(app: &AppHandle, project_id: &str, hint: &str, request_id: &str) -> AppResult<RunProfileInput> {
    let state = app.state::<AppState>();
    let (project, profiles) = {
        let db = state.db()?;
        (store::get_project(&db, project_id)?, profile_store::list_run_profiles(&db, project_id)?)
    };
    let text = prompt::profile_prompt(&project, &profiles, hint);
    let result = card_maker::ask(app, &project, Some(prompt::PROFILE_SCHEMA), &prompt::profile_maker_rules(), &text, request_id)?;
    let answer = &result["structured_output"];
    parse_profile(answer).ok_or_else(|| {
        let why = if answer.is_object() { "its draft had no name or command".into() } else { card_maker::failure(&result) };
        AppError::Other(format!("The Profile Maker didn't draft a profile: {why}."))
    })
}

// ------------------------------------------------------------------ parsing

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawProfile {
    #[serde(default)]
    name: String,
    #[serde(default)]
    command: String,
    #[serde(default, alias = "working_dir")]
    working_dir: String,
    #[serde(default)]
    env: Vec<EnvVar>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default, alias = "setup_command")]
    setup_command: Option<String>,
    #[serde(default, alias = "copy_files")]
    copy_files: Vec<String>,
}

/// The agent's answer, tidied into something the editor (and then the
/// store's rules) will take: no name or command is no draft; a path outside
/// the repository, a PORT variable, or a duplicate is dropped rather than
/// failing the whole draft.
pub fn parse_profile(v: &Value) -> Option<RunProfileInput> {
    let raw: RawProfile = serde_json::from_value(v.clone()).ok()?;
    let name = raw.name.trim().to_string();
    let command = raw.command.trim().to_string();
    if name.is_empty() || command.is_empty() {
        return None;
    }

    let mut env: Vec<EnvVar> = Vec::new();
    for var in raw.env {
        let key = var.key.trim().to_string();
        let valid = !key.is_empty() && !key.contains('=') && !key.chars().any(char::is_whitespace);
        if valid && !key.eq_ignore_ascii_case("PORT") && !env.iter().any(|v| v.key.eq_ignore_ascii_case(&key)) {
            env.push(EnvVar { key, value: var.value.trim().to_string() });
        }
    }

    let mut copy_files: Vec<String> = Vec::new();
    for f in raw.copy_files {
        if let Ok(f) = profile_store::relative_path(&f, "A file to copy") {
            if !f.is_empty() && !copy_files.contains(&f) {
                copy_files.push(f);
            }
        }
    }

    let optional = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    Some(RunProfileInput {
        name,
        command,
        working_dir: profile_store::relative_path(&raw.working_dir, "The working folder").unwrap_or_default(),
        env,
        url: optional(raw.url),
        setup_command: optional(raw.setup_command),
        copy_files,
    })
}
