//! Run profiles: their rows, their rules, and which folders have run their
//! setup. Plain functions over a `&Connection`, like `store`; the processes
//! themselves are `profile_runner`'s.

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::store::{get_project, new_id, now};

const COLS: &str = "id, project_id, name, steps, working_dir, env, url, setup_command, copy_files, sort_order, \
     created_at, updated_at";

fn json<T: serde::de::DeserializeOwned>(s: String) -> rusqlite::Result<T> {
    serde_json::from_str(&s).map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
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
    write_through(db, project_id, |db| insert(db, project_id, &p, None))
}

/// Add a clean profile: last, or at `order`.
fn insert(db: &Connection, project_id: &str, p: &RunProfileInput, order: Option<i32>) -> AppResult<RunProfile> {
    let order: i32 = match order {
        Some(o) => o,
        None => {
            db.query_row("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM run_profiles WHERE project_id = ?1", [project_id], |r| {
                r.get(0)
            })?
        }
    };
    let id = new_id();
    db.execute(
        "INSERT INTO run_profiles (id, project_id, name, steps, working_dir, env, url, setup_command, copy_files,
                                   sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
        params![
            id,
            project_id,
            p.name,
            serde_json::to_string(&p.steps)?,
            p.working_dir,
            serde_json::to_string(&p.env)?,
            p.url,
            p.setup_command,
            serde_json::to_string(&p.copy_files)?,
            order,
            now()
        ],
    )?;
    get_run_profile(db, &id)
}

pub fn update_run_profile(db: &Connection, id: &str, input: RunProfileInput) -> AppResult<RunProfile> {
    let p = clean(input)?;
    let project_id = get_run_profile(db, id)?.project_id;
    write_through(db, &project_id, |db| {
        replace(db, id, &p, None)?;
        get_run_profile(db, id)
    })
}

/// Replace a profile's fields with clean ones, and its place if `order` is given.
fn replace(db: &Connection, id: &str, p: &RunProfileInput, order: Option<i32>) -> AppResult<()> {
    let changed = db.execute(
        "UPDATE run_profiles SET name = ?1, steps = ?2, working_dir = ?3, env = ?4, url = ?5, setup_command = ?6,
                                 copy_files = ?7, sort_order = COALESCE(?8, sort_order), updated_at = ?9
         WHERE id = ?10",
        params![
            p.name,
            serde_json::to_string(&p.steps)?,
            p.working_dir,
            serde_json::to_string(&p.env)?,
            p.url,
            p.setup_command,
            serde_json::to_string(&p.copy_files)?,
            order,
            now(),
            id
        ],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("That run profile no longer exists.".into()));
    }
    Ok(())
}

pub fn delete_run_profile(db: &Connection, id: &str) -> AppResult<()> {
    let Some(project_id) = get_run_profile(db, id).ok().map(|p| p.project_id) else { return Ok(()) };
    write_through(db, &project_id, |db| {
        db.execute("DELETE FROM run_profiles WHERE id = ?1", [id])?;
        Ok(())
    })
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
    let mut stmt =
        db.prepare("SELECT profile_id FROM run_profile_setups WHERE card_id = ?1 AND worktree_path = ?2 ORDER BY ran_at")?;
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

// ------------------------------------------------------ the repository file
//
// A project may keep its profiles in its own repository, so they travel with
// it: `.hitbox/run-profiles.json`, holding each profile's portable fields. Once
// a project keeps them there (`run_profiles_in_repo`), the file is the source
// of truth: listing profiles makes the app's the file's, and every edit is
// written back to it. Profiles are matched by name, so one keeps its id, and
// with it the setup state and active choice this machine has for it. The app
// never commits the file; the person does.

/// Where a project keeps its run profiles, from its repository root.
pub const PROFILES_FILE: &str = ".hitbox/run-profiles.json";
/// The file format this app reads and writes.
const FILE_VERSION: u32 = 1;

/// A profile as the file holds it: no ids, project, order (the list's own)
/// or timestamps. Unknown fields are an error, so a typo is caught.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FileProfile {
    name: String,
    steps: Vec<ProfileStep>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    working_dir: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    setup_command: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    env: Vec<EnvVar>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    copy_files: Vec<String>,
}

impl From<FileProfile> for RunProfileInput {
    fn from(f: FileProfile) -> Self {
        RunProfileInput {
            name: f.name,
            steps: f.steps,
            working_dir: f.working_dir,
            env: f.env,
            url: f.url,
            setup_command: f.setup_command,
            copy_files: f.copy_files,
        }
    }
}

impl From<RunProfileInput> for FileProfile {
    fn from(p: RunProfileInput) -> Self {
        FileProfile {
            name: p.name,
            steps: p.steps,
            working_dir: p.working_dir,
            url: p.url,
            setup_command: p.setup_command,
            env: p.env,
            copy_files: p.copy_files,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawFile {
    version: u32,
    profiles: Vec<serde_json::Value>,
}

#[derive(Serialize)]
struct FileOut {
    version: u32,
    profiles: Vec<FileProfile>,
}

/// The file's profiles, each cleaned as the editor's are. The first problem
/// is the error, saying which profile it's in.
pub fn parse_profiles_file(text: &str) -> AppResult<Vec<RunProfileInput>> {
    let raw: RawFile = serde_json::from_str(text).map_err(|e| AppError::Invalid(format!("{PROFILES_FILE} isn't valid: {e}.")))?;
    if raw.version != FILE_VERSION {
        return Err(AppError::Invalid(format!(
            "{PROFILES_FILE} is version {}; this app reads version {FILE_VERSION}. Update Hitbox Factory.",
            raw.version
        )));
    }
    let mut out: Vec<RunProfileInput> = Vec::new();
    for (i, value) in raw.profiles.into_iter().enumerate() {
        let which = match value.get("name").and_then(|n| n.as_str()).map(str::trim) {
            Some(name) if !name.is_empty() => format!("Profile {} (“{name}”) in {PROFILES_FILE}", i + 1),
            _ => format!("Profile {} in {PROFILES_FILE}", i + 1),
        };
        let entry: FileProfile = serde_json::from_value(value).map_err(|e| AppError::Invalid(format!("{which}: {e}.")))?;
        let p = clean(entry.into()).map_err(|e| AppError::Invalid(format!("{which}: {e}")))?;
        if out.iter().any(|o| o.name.eq_ignore_ascii_case(&p.name)) {
            return Err(AppError::Invalid(format!("Two profiles in {PROFILES_FILE} are named “{}”.", p.name)));
        }
        out.push(p);
    }
    Ok(out)
}

/// The file's text for `profiles`, in order: pretty JSON, so diffs read well.
pub fn render_profiles_file(profiles: &[RunProfileInput]) -> AppResult<String> {
    let out = FileOut { version: FILE_VERSION, profiles: profiles.iter().cloned().map(FileProfile::from).collect() };
    let mut text = serde_json::to_string_pretty(&out)?;
    text.push('\n');
    Ok(text)
}

/// A profile's portable fields, as the file holds them.
fn portable(p: RunProfile) -> RunProfileInput {
    RunProfileInput {
        name: p.name,
        steps: p.steps,
        working_dir: p.working_dir,
        env: p.env,
        url: p.url,
        setup_command: p.setup_command,
        copy_files: p.copy_files,
    }
}

fn portable_list(db: &Connection, project_id: &str) -> AppResult<Vec<RunProfileInput>> {
    Ok(list_run_profiles(db, project_id)?.into_iter().map(portable).collect())
}

fn file_path(project: &Project) -> PathBuf {
    Path::new(&project.repo_path).join(PROFILES_FILE)
}

/// The file's profiles, or None if it isn't there.
fn read_file(project: &Project) -> AppResult<Option<Vec<RunProfileInput>>> {
    match std::fs::read_to_string(file_path(project)) {
        Ok(text) => parse_profiles_file(&text).map(Some),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(AppError::Invalid(format!("{PROFILES_FILE} can't be read: {e}"))),
    }
}

/// Write `profiles` to the file, creating `.hitbox/` if needed. Left alone
/// when it already says exactly that.
fn write_file(project: &Project, profiles: &[RunProfileInput]) -> AppResult<()> {
    if !Path::new(&project.repo_path).is_dir() {
        return Err(AppError::Invalid("The project's folder no longer exists.".into()));
    }
    if let Some(p) = profiles
        .iter()
        .enumerate()
        .find_map(|(i, p)| profiles[..i].iter().any(|o| o.name.eq_ignore_ascii_case(&p.name)).then_some(p))
    {
        return Err(AppError::Invalid(format!(
            "Two profiles are named “{}”. Names must differ to keep profiles in the repository.",
            p.name
        )));
    }
    let path = file_path(project);
    let text = render_profiles_file(profiles)?;
    if std::fs::read_to_string(&path).is_ok_and(|old| old == text) {
        return Ok(());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&path, text)?;
    Ok(())
}

fn in_repo(db: &Connection, project_id: &str) -> AppResult<bool> {
    db.query_row("SELECT run_profiles_in_repo FROM projects WHERE id = ?1", [project_id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| AppError::NotFound("That project no longer exists.".into()))
}

fn set_in_repo(db: &Connection, project_id: &str, on: bool) -> AppResult<()> {
    db.execute("UPDATE projects SET run_profiles_in_repo = ?1 WHERE id = ?2", params![on, project_id])?;
    Ok(())
}

/// Make the project's profiles `file`'s, in its order. Matched by name
/// (ignoring case), so a profile keeps its id; unchanged ones aren't touched.
/// Returns the ids of profiles that went.
fn apply(db: &Connection, project_id: &str, file: &[RunProfileInput]) -> AppResult<Vec<String>> {
    let mut rows = list_run_profiles(db, project_id)?;
    for (i, want) in file.iter().enumerate() {
        let order = i as i32;
        match rows.iter().position(|r| r.name.eq_ignore_ascii_case(&want.name)) {
            Some(at) => {
                let row = rows.remove(at);
                if row.sort_order != order || &portable(row.clone()) != want {
                    replace(db, &row.id, want, Some(order))?;
                }
            }
            None => {
                insert(db, project_id, want, Some(order))?;
            }
        }
    }
    let gone: Vec<String> = rows.into_iter().map(|r| r.id).collect();
    for id in &gone {
        db.execute("DELETE FROM run_profiles WHERE id = ?1", [id])?;
    }
    Ok(gone)
}

/// An edit to a project's profiles. Kept in the repository, the file is read
/// first (so changes made there aren't lost, and a broken file isn't written
/// over), then the edit is written back to it; if that fails, the edit is
/// undone.
fn write_through<T>(db: &Connection, project_id: &str, edit: impl FnOnce(&Connection) -> AppResult<T>) -> AppResult<T> {
    if !in_repo(db, project_id)? {
        return edit(db);
    }
    let project = get_project(db, project_id)?;
    match read_file(&project) {
        Ok(Some(file)) => {
            apply(db, project_id, &file)?;
        }
        Ok(None) => {}
        Err(e) => return Err(AppError::Invalid(format!("{e} Fix the file, then try again."))),
    }
    let tx = db.unchecked_transaction()?;
    let out = edit(&tx)?;
    write_file(&project, &portable_list(&tx, project_id)?)?;
    tx.commit()?;
    Ok(out)
}

/// The file's state, and the ids of profiles a sync removed (their runs
/// should stop).
pub struct Synced {
    pub file: RunProfilesFile,
    pub removed: Vec<String>,
}

/// How the project's profiles file stands. Kept in the repository and
/// loading cleanly, the app's profiles are made the file's first.
pub fn sync_profiles_file(db: &Connection, project_id: &str) -> AppResult<Synced> {
    let project = get_project(db, project_id)?;
    let linked = in_repo(db, project_id)?;
    let read = read_file(&project);
    let removed = match (&read, linked) {
        (Ok(Some(file)), true) => apply(db, project_id, file)?,
        _ => Vec::new(),
    };
    let current = portable_list(db, project_id)?;
    let file = RunProfilesFile {
        path: PROFILES_FILE.into(),
        in_repo: linked,
        exists: !matches!(read, Ok(None)),
        count: read.as_ref().ok().and_then(|f| f.as_ref()).map(|f| f.len() as u32),
        in_sync: matches!(&read, Ok(Some(f)) if *f == current),
        error: read.err().map(|e| e.to_string()),
    };
    Ok(Synced { file, removed })
}

/// Save the project's profiles to the file and keep them there from now on.
/// Overwrites whatever the file said.
pub fn save_profiles_file(db: &Connection, project_id: &str) -> AppResult<RunProfilesFile> {
    let project = get_project(db, project_id)?;
    write_file(&project, &portable_list(db, project_id)?)?;
    set_in_repo(db, project_id, true)?;
    Ok(sync_profiles_file(db, project_id)?.file)
}

/// Make the project's profiles the file's and keep them there from now on.
/// Profiles not in the file go.
pub fn load_profiles_file(db: &Connection, project_id: &str) -> AppResult<Synced> {
    let project = get_project(db, project_id)?;
    let file =
        read_file(&project)?.ok_or_else(|| AppError::NotFound(format!("There's no {PROFILES_FILE} in the project folder.")))?;
    let removed = apply(db, project_id, &file)?;
    set_in_repo(db, project_id, true)?;
    Ok(Synced { file: sync_profiles_file(db, project_id)?.file, removed })
}

/// Stop keeping the project's profiles in the repository. The app keeps
/// them as they are; the file is left alone.
pub fn unlink_profiles_file(db: &Connection, project_id: &str) -> AppResult<RunProfilesFile> {
    set_in_repo(db, project_id, false)?;
    Ok(sync_profiles_file(db, project_id)?.file)
}

/// A new project whose repository already has the file keeps its profiles
/// there: they load on the first list. A broken file shows its error then.
pub fn adopt_profiles_file(db: &Connection, project_id: &str) -> AppResult<()> {
    let project = get_project(db, project_id)?;
    if file_path(&project).exists() {
        set_in_repo(db, project_id, true)?;
    }
    Ok(())
}

// ------------------------------------------------------------------- rules

/// A profile as stored: trimmed and checked. The one place the rules live,
/// for the editor and the repository file alike.
fn clean(input: RunProfileInput) -> AppResult<RunProfileInput> {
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
    Ok(RunProfileInput {
        name,
        steps,
        working_dir,
        env,
        url: optional(input.url),
        setup_command: optional(input.setup_command),
        copy_files: files,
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
