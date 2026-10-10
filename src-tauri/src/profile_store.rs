//! Run profiles: their rows, their rules, and which folders have run their
//! setup. Plain functions over a `&Connection`, like `store`; the processes
//! themselves are `profile_runner`'s.

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::store::{get_project, new_id, now};

const COLS: &str = "id, project_id, name, steps, working_dir, env, url, setup_command, copy_files, sort_order, \
     created_at, updated_at";

fn json<T: serde::de::DeserializeOwned>(s: String) -> rusqlite::Result<T> {
    serde_json::from_str(&s)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
}

fn profile_row(r: &Row) -> rusqlite::Result<RunProfile> {
    Ok(RunProfile {
        id: r.get(0)?,
        project_id: r.get(1)?,
        name: r.get(2)?,
        steps: json(r.get(3)?)?,
        working_dir: r.get(4)?,
        env: json(r.get(5)?)?,
        url: r.get(6)?,
        setup_command: r.get(7)?,
        copy_files: json(r.get(8)?)?,
        sort_order: r.get(9)?,
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

pub fn list_run_profiles(db: &Connection, project_id: &str) -> AppResult<Vec<RunProfile>> {
    let mut stmt = db.prepare(&format!("SELECT {COLS} FROM run_profiles WHERE project_id = ?1 ORDER BY sort_order"))?;
    let rows = stmt.query_map([project_id], profile_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get_run_profile(db: &Connection, id: &str) -> AppResult<RunProfile> {
    db.query_row(&format!("SELECT {COLS} FROM run_profiles WHERE id = ?1"), [id], profile_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That run profile no longer exists.".into()))
}

pub fn create_run_profile(db: &Connection, project_id: &str, input: RunProfileInput) -> AppResult<RunProfile> {
    get_project(db, project_id)?;
    let p = clean(input)?;
    let order: i32 = db.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM run_profiles WHERE project_id = ?1",
        [project_id],
        |r| r.get(0),
    )?;
    let id = new_id();
    db.execute(
        "INSERT INTO run_profiles (id, project_id, name, steps, working_dir, env, url, setup_command, copy_files,
                                   sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
        params![id, project_id, p.name, p.steps, p.working_dir, p.env, p.url, p.setup_command, p.copy_files, order, now()],
    )?;
    get_run_profile(db, &id)
}

pub fn update_run_profile(db: &Connection, id: &str, input: RunProfileInput) -> AppResult<RunProfile> {
    let p = clean(input)?;
    let changed = db.execute(
        "UPDATE run_profiles SET name = ?1, steps = ?2, working_dir = ?3, env = ?4, url = ?5, setup_command = ?6,
                                 copy_files = ?7, updated_at = ?8
         WHERE id = ?9",
        params![p.name, p.steps, p.working_dir, p.env, p.url, p.setup_command, p.copy_files, now(), id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("That run profile no longer exists.".into()));
    }
    get_run_profile(db, id)
}

pub fn delete_run_profile(db: &Connection, id: &str) -> AppResult<()> {
    db.execute("DELETE FROM run_profiles WHERE id = ?1", [id])?;
    Ok(())
}

// ------------------------------------------------------------------- setup

/// Whether `profile_id`'s setup has run in the card's worktree at `worktree`.
pub fn setup_ran(db: &Connection, profile_id: &str, card_id: &str, worktree: &str) -> AppResult<bool> {
    let ran = db
        .query_row(
            "SELECT 1 FROM run_profile_setups WHERE profile_id = ?1 AND card_id = ?2 AND worktree_path = ?3",
            params![profile_id, card_id, worktree],
            |_| Ok(()),
        )
        .optional()?;
    Ok(ran.is_some())
}

pub fn mark_setup_ran(db: &Connection, profile_id: &str, card_id: &str, worktree: &str) -> AppResult<()> {
    db.execute(
        "INSERT OR REPLACE INTO run_profile_setups (profile_id, card_id, worktree_path, ran_at) VALUES (?1, ?2, ?3, ?4)",
        params![profile_id, card_id, worktree, now()],
    )?;
    Ok(())
}

/// The profiles whose setup has run in the card's worktree at `worktree`.
pub fn card_setups(db: &Connection, card_id: &str, worktree: &str) -> AppResult<Vec<String>> {
    let mut stmt = db.prepare(
        "SELECT profile_id FROM run_profile_setups WHERE card_id = ?1 AND worktree_path = ?2 ORDER BY ran_at",
    )?;
    let rows = stmt.query_map(params![card_id, worktree], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The card's worktree is gone (approved and merged): a new one, even at the
/// same path, starts without its dependencies installed.
pub fn forget_setups(db: &Connection, card_id: &str) -> AppResult<()> {
    db.execute("DELETE FROM run_profile_setups WHERE card_id = ?1", [card_id])?;
    Ok(())
}

/// Whether `profile_id`'s setup has run in its project's own folder at `folder`.
pub fn main_setup_ran(db: &Connection, profile_id: &str, folder: &str) -> AppResult<bool> {
    let ran = db
        .query_row(
            "SELECT 1 FROM run_profile_main_setups WHERE profile_id = ?1 AND folder_path = ?2",
            params![profile_id, folder],
            |_| Ok(()),
        )
        .optional()?;
    Ok(ran.is_some())
}

pub fn mark_main_setup_ran(db: &Connection, profile_id: &str, folder: &str) -> AppResult<()> {
    db.execute(
        "INSERT OR REPLACE INTO run_profile_main_setups (profile_id, folder_path, ran_at) VALUES (?1, ?2, ?3)",
        params![profile_id, folder, now()],
    )?;
    Ok(())
}

// ------------------------------------------------------------------- rules

/// A profile as stored: trimmed, checked, lists as JSON.
struct Clean {
    name: String,
    steps: String,
    working_dir: String,
    env: String,
    url: Option<String>,
    setup_command: Option<String>,
    copy_files: String,
}

fn clean(input: RunProfileInput) -> AppResult<Clean> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Invalid("The name can't be empty.".into()));
    }
    let steps = clean_steps(input.steps)?;
    let working_dir = relative_path(&input.working_dir, "The working folder")?;

    let mut env: Vec<EnvVar> = Vec::new();
    for var in input.env {
        let key = var.key.trim().to_string();
        if key.is_empty() && var.value.trim().is_empty() {
            continue;
        }
        if key.is_empty() || key.contains('=') || key.chars().any(char::is_whitespace) {
            return Err(AppError::Invalid(format!("“{key}” isn't a valid environment variable name.")));
        }
        if key.eq_ignore_ascii_case("PORT") {
            return Err(AppError::Invalid("PORT is set for each run (a free port). Use $PORT instead.".into()));
        }
        if env.iter().any(|v| v.key.eq_ignore_ascii_case(&key)) {
            return Err(AppError::Invalid(format!("{key} is set twice.")));
        }
        env.push(EnvVar { key, value: var.value });
    }

    let mut files: Vec<String> = Vec::new();
    for f in input.copy_files {
        if f.trim().is_empty() {
            continue;
        }
        let f = relative_path(&f, "A file to copy")?;
        if f.is_empty() {
            return Err(AppError::Invalid("A file to copy can't be the whole repository.".into()));
        }
        if !files.contains(&f) {
            files.push(f);
        }
    }

    let optional = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    Ok(Clean {
        name,
        steps: serde_json::to_string(&steps)?,
        working_dir,
        env: serde_json::to_string(&env)?,
        url: optional(input.url),
        setup_command: optional(input.setup_command),
        copy_files: serde_json::to_string(&files)?,
    })
}

/// The models a Claude step may run on.
pub const CLAUDE_MODELS: [&str; 2] = ["sonnet", "opus"];

/// Steps as stored: at least one, names trimmed and unique, commands and
/// prompts not empty, a choice's options trimmed, two or more and unique.
fn clean_steps(steps: Vec<ProfileStep>) -> AppResult<Vec<ProfileStep>> {
    if steps.is_empty() {
        return Err(AppError::Invalid("A profile needs at least one step.".into()));
    }
    let mut out: Vec<ProfileStep> = Vec::new();
    for (i, step) in steps.into_iter().enumerate() {
        let step = match step {
            ProfileStep::Command { name, command } => {
                let command = command.trim().to_string();
                if command.is_empty() {
                    return Err(AppError::Invalid(format!("Step {} needs a command.", i + 1)));
                }
                ProfileStep::Command { name: name.trim().to_string(), command }
            }
            ProfileStep::Approve { name } => ProfileStep::Approve { name: name.trim().to_string() },
            ProfileStep::Choice { name, options } => {
                let options: Vec<String> = options.iter().map(|o| o.trim().to_string()).filter(|o| !o.is_empty()).collect();
                if options.len() < 2 {
                    return Err(AppError::Invalid(format!("Step {} needs at least two options.", i + 1)));
                }
                if let Some(o) = options.iter().enumerate().find_map(|(j, o)| options[..j].contains(o).then_some(o)) {
                    return Err(AppError::Invalid(format!("Step {} has “{o}” twice.", i + 1)));
                }
                ProfileStep::Choice { name: name.trim().to_string(), options }
            }
            ProfileStep::Claude { name, prompt, model, budget_usd, allow_edits } => {
                let prompt = prompt.trim().to_string();
                if prompt.is_empty() {
                    return Err(AppError::Invalid(format!("Step {} needs a prompt.", i + 1)));
                }
                let model = model.trim().to_lowercase();
                if !CLAUDE_MODELS.contains(&model.as_str()) {
                    return Err(AppError::Invalid(format!("Step {} runs on Sonnet or Opus.", i + 1)));
                }
                if budget_usd.is_some_and(|b| !(b > 0.0)) {
                    return Err(AppError::Invalid(format!("Step {}'s budget must be more than $0.", i + 1)));
                }
                ProfileStep::Claude { name: name.trim().to_string(), prompt, model, budget_usd, allow_edits }
            }
        };
        let name = step.name();
        if name.is_empty() {
            return Err(AppError::Invalid(format!("Step {} needs a name.", i + 1)));
        }
        if !step_name_ok(name) {
            return Err(AppError::Invalid(format!(
                "“{name}” isn't a valid step name. Use letters, digits, - and _, starting with a letter."
            )));
        }
        if out.iter().any(|s| s.name().eq_ignore_ascii_case(name)) {
            return Err(AppError::Invalid(format!("Two steps are named “{name}”.")));
        }
        out.push(step);
    }
    Ok(out)
}

/// A step name: a short identifier, like `build` or `run-tests`.
pub fn step_name_ok(name: &str) -> bool {
    name.len() <= 32
        && name.starts_with(|c: char| c.is_ascii_alphabetic())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// A path inside the repository: forward slashes, no `./`, never absolute or
/// climbing out with `..`. Empty means the repository root.
pub fn relative_path(value: &str, what: &str) -> AppResult<String> {
    let v = value.trim().replace('\\', "/");
    let absolute = v.starts_with('/') || v.as_bytes().get(1) == Some(&b':');
    let parts: Vec<&str> = v.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
    if absolute || parts.contains(&"..") {
        return Err(AppError::Invalid(format!("{what} must be inside the repository, like “web” or “.env.local”.")));
    }
    Ok(parts.join("/"))
}
