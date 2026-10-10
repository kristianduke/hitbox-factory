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
    let result = card_maker::ask(
        app,
        &project,
        Some(prompt::PROFILE_SCHEMA),
        &prompt::profile_maker_rules(),
        &text,
        request_id,
        crate::run_store::SpendSource::ProfileMaker,
    )?;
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
    steps: Vec<RawStep>,
    /// The shape before steps: one command.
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

#[derive(Deserialize)]
struct RawStep {
    #[serde(default)]
    kind: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    command: String,
    #[serde(default)]
    prompt: String,
    #[serde(default)]
    options: Vec<String>,
}

/// The agent's answer, tidied into something the editor (and then the
/// store's rules) will take: no name or command is no draft; a path outside
/// the repository, a PORT variable, or a duplicate is dropped rather than
/// failing the whole draft, and so is a step with nothing to run. Step names
/// are made valid and unique. A choice step keeps its distinct options, and
/// is dropped with fewer than two. A Claude step reads only, on Sonnet, with no
/// budget of its own. An answer with one `command` instead of `steps` is one
/// command step.
pub fn parse_profile(v: &Value) -> Option<RunProfileInput> {
    let raw: RawProfile = serde_json::from_value(v.clone()).ok()?;
    let name = raw.name.trim().to_string();
    let mut steps: Vec<ProfileStep> = Vec::new();
    let mut raw_steps = raw.steps;
    if raw_steps.is_empty() {
        raw_steps.push(RawStep {
            kind: "command".into(),
            name: "run".into(),
            command: raw.command,
            prompt: String::new(),
            options: Vec::new(),
        });
    }
    for step in raw_steps {
        let (command, prompt) = (step.command.trim().to_string(), step.prompt.trim().to_string());
        let mut options: Vec<String> = Vec::new();
        for o in &step.options {
            let o = o.trim().to_string();
            if !o.is_empty() && !options.contains(&o) {
                options.push(o);
            }
        }
        let kind = match step.kind.trim() {
            "approve" => "approve",
            "choice" if options.len() >= 2 => "choice",
            "claude" if !prompt.is_empty() => "claude",
            _ if !command.is_empty() => "command",
            _ => continue,
        };
        let name = step_name(&step.name, &steps);
        steps.push(match kind {
            "approve" => ProfileStep::Approve { name },
            "choice" => ProfileStep::Choice { name, options },
            "claude" => ProfileStep::Claude { name, prompt, model: "sonnet".into(), budget_usd: None, allow_edits: false },
            _ => ProfileStep::Command { name, command },
        });
    }
    // Something to run, not just pauses.
    if name.is_empty() || steps.iter().all(|s| matches!(s, ProfileStep::Approve { .. } | ProfileStep::Choice { .. })) {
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
        steps,
        working_dir: profile_store::relative_path(&raw.working_dir, "The working folder").unwrap_or_default(),
        env,
        url: optional(raw.url),
        setup_command: optional(raw.setup_command),
        copy_files,
    })
}

/// A valid step name from what the agent wrote (`Build it` is `build-it`),
/// not used by an earlier step.
fn step_name(raw: &str, taken: &[ProfileStep]) -> String {
    let mut base: String =
        raw.trim().chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' { c.to_ascii_lowercase() } else { '-' }).collect();
    base = base.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    base.truncate(28);
    if !base.starts_with(|c: char| c.is_ascii_alphabetic()) {
        base = if base.is_empty() { "step".into() } else { format!("step-{base}") };
        base.truncate(28);
    }
    let used = |n: &str| taken.iter().any(|s| s.name().eq_ignore_ascii_case(n));
    let mut name = base.clone();
    let mut n = 2;
    while used(&name) {
        name = format!("{base}-{n}");
        n += 1;
    }
    name
}
