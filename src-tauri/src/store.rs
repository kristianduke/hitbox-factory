//! Reads and writes, as plain functions over a `&Connection`.
//!
//! No Tauri in here: commands lock the shared connection and call these, and
//! tests call them against an in-memory database.

use rusqlite::{params, Connection, OptionalExtension, Row};
use std::collections::HashMap;
use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::project_type::ProjectType;

pub fn now() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

// Enums are stored as their serde names, so the DB reads the same as the API.
fn enc<T: serde::Serialize>(v: &T) -> String {
    match serde_json::to_value(v) {
        Ok(serde_json::Value::String(s)) => s,
        Ok(other) => other.to_string(),
        Err(_) => String::new(),
    }
}
fn dec<T: serde::de::DeserializeOwned>(s: String) -> rusqlite::Result<T> {
    serde_json::from_value(serde_json::Value::String(s.clone()))
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
}
fn dec_json<T: serde::de::DeserializeOwned>(s: String) -> rusqlite::Result<T> {
    serde_json::from_str(&s).map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
}

fn required(value: &str, what: &str) -> AppResult<String> {
    let v = value.trim();
    if v.is_empty() {
        return Err(AppError::Invalid(format!("{what} can't be empty.")));
    }
    Ok(v.to_string())
}

/// Project keys prefix card codes: 2–6 letters or digits, upper-cased.
fn project_key(value: &str) -> AppResult<String> {
    let key = value.trim().to_uppercase();
    let ok = (2..=6).contains(&key.len()) && key.chars().all(|c| c.is_ascii_alphanumeric());
    if !ok {
        return Err(AppError::Invalid("The key must be 2–6 letters or digits, like HB.".into()));
    }
    Ok(key)
}

// ---------------------------------------------------------------- projects

const PROJECT_COLS: &str = "id, name, key, repo_path, base_branch, billing, permission_mode, allowed_tools, \
     default_model, default_effort, max_concurrent, mcp_config_path, brief, budget_usd, active, \
     created_at, updated_at, push_after_merge, use_worktrees, review_instructions, favourite, \
     card_maker_folder, auto_review";

fn project_row(r: &Row) -> rusqlite::Result<Project> {
    Ok(Project {
        id: r.get(0)?,
        name: r.get(1)?,
        key: r.get(2)?,
        repo_path: r.get(3)?,
        base_branch: r.get(4)?,
        billing: dec(r.get(5)?)?,
        permission_mode: dec(r.get(6)?)?,
        allowed_tools: dec_json(r.get(7)?)?,
        default_model: r.get(8)?,
        default_effort: r.get(9)?,
        max_concurrent: r.get(10)?,
        mcp_config_path: r.get(11)?,
        brief: r.get(12)?,
        budget_usd: r.get(13)?,
        active: r.get(14)?,
        created_at: r.get(15)?,
        updated_at: r.get(16)?,
        push_after_merge: r.get(17)?,
        use_worktrees: r.get(18)?,
        review_instructions: r.get(19)?,
        favourite: r.get(20)?,
        card_maker_folder: r.get(21)?,
        auto_review: r.get(22)?,
    })
}

pub fn list_projects(db: &Connection) -> AppResult<Vec<Project>> {
    let mut stmt = db.prepare(&format!("SELECT {PROJECT_COLS} FROM projects ORDER BY name COLLATE NOCASE"))?;
    let rows = stmt.query_map([], project_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get_project(db: &Connection, id: &str) -> AppResult<Project> {
    db.query_row(&format!("SELECT {PROJECT_COLS} FROM projects WHERE id = ?1"), [id], project_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That project no longer exists.".into()))
}

/// Per-status card counts for every project, in one grouped query.
pub fn project_summaries(db: &Connection) -> AppResult<Vec<ProjectSummary>> {
    let mut by_project: HashMap<String, StatusCounts> = HashMap::new();
    let mut activity: HashMap<String, f64> = HashMap::new();
    let mut types: HashMap<String, Option<ProjectType>> = HashMap::new();
    for p in list_projects(db)? {
        types.insert(p.id.clone(), crate::project_type::detect(Path::new(&p.repo_path)));
        activity.insert(p.id.clone(), p.updated_at);
        by_project.insert(p.id, StatusCounts::default());
    }
    let mut newest = |sql: &str| -> AppResult<()> {
        let mut stmt = db.prepare(sql)?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<f64>>(1)?)))?;
        for row in rows {
            let (project_id, at) = row?;
            if let (Some(at), Some(last)) = (at, activity.get_mut(&project_id)) {
                *last = last.max(at);
            }
        }
        Ok(())
    };
    newest("SELECT project_id, MAX(updated_at) FROM cards GROUP BY project_id")?;
    newest("SELECT project_id, MAX(MAX(started_at), COALESCE(MAX(ended_at), 0)) FROM runs GROUP BY project_id")?;
    let mut stmt = db.prepare("SELECT project_id, status, COUNT(*) FROM cards GROUP BY project_id, status")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i32>(2)?)))?;
    for row in rows {
        let (project_id, status, n) = row?;
        let Some(c) = by_project.get_mut(&project_id) else { continue };
        match dec::<CardStatus>(status)? {
            CardStatus::Backlog => c.backlog = n,
            CardStatus::Queued => c.queued = n,
            CardStatus::Running => c.running = n,
            CardStatus::NeedsInput => c.needs_input = n,
            CardStatus::Review => c.review = n,
            CardStatus::Done => c.done = n,
        }
    }
    Ok(by_project
        .into_iter()
        .map(|(project_id, counts)| {
            let last_activity = activity.get(&project_id).copied().unwrap_or_default();
            let project_type = types.get(&project_id).copied().flatten();
            ProjectSummary { project_id, counts, last_activity, project_type }
        })
        .collect())
}

/// Defaults that suit a Unity project: the usual CLIs pre-allowed.
pub fn default_allowed_tools(is_unity: bool) -> Vec<String> {
    let mut tools = vec!["Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git add:*)", "Bash(git commit:*)"];
    if is_unity {
        tools.extend(["Bash(dotnet build:*)", "Bash(dotnet test:*)"]);
    }
    tools.into_iter().map(String::from).collect()
}

pub fn create_project(db: &Connection, input: NewProject, is_unity: bool) -> AppResult<Project> {
    let name = required(&input.name, "The name")?;
    let key = project_key(&input.key)?;
    let repo_path = required(&input.repo_path, "The repository folder")?;
    let base_branch = required(&input.base_branch, "The base branch")?;
    let id = new_id();
    let t = now();
    db.execute(
        "INSERT INTO projects (id, name, key, repo_path, base_branch, allowed_tools, brief, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
        params![
            id,
            name,
            key,
            repo_path,
            base_branch,
            serde_json::to_string(&default_allowed_tools(is_unity))?,
            if is_unity { "A Unity project." } else { "" },
            t
        ],
    )?;
    get_project(db, &id)
}

pub fn update_project(db: &Connection, id: &str, p: ProjectPatch) -> AppResult<Project> {
    let mut sets: Vec<(&str, rusqlite::types::Value)> = Vec::new();
    use rusqlite::types::Value as V;
    if let Some(v) = p.name {
        sets.push(("name", V::Text(required(&v, "The name")?)))
    }
    if let Some(v) = p.key {
        sets.push(("key", V::Text(project_key(&v)?)))
    }
    if let Some(v) = p.repo_path {
        sets.push(("repo_path", V::Text(required(&v, "The repository folder")?)))
    }
    if let Some(v) = p.base_branch {
        sets.push(("base_branch", V::Text(required(&v, "The base branch")?)))
    }
    if let Some(v) = p.billing {
        sets.push(("billing", V::Text(enc(&v))))
    }
    if let Some(v) = p.permission_mode {
        sets.push(("permission_mode", V::Text(enc(&v))))
    }
    if let Some(v) = p.allowed_tools {
        let cleaned: Vec<String> = v.into_iter().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect();
        sets.push(("allowed_tools", V::Text(serde_json::to_string(&cleaned)?)))
    }
    if let Some(v) = p.default_model {
        sets.push(("default_model", V::Text(required(&v, "The default model")?)))
    }
    if let Some(v) = p.default_effort {
        sets.push(("default_effort", V::Text(required(&v, "The default effort")?)))
    }
    if let Some(v) = p.max_concurrent {
        if !(1..=16).contains(&v) {
            return Err(AppError::Invalid("Concurrent agents must be between 1 and 16.".into()));
        }
        sets.push(("max_concurrent", V::Integer(v as i64)))
    }
    if let Some(v) = p.mcp_config_path {
        sets.push(("mcp_config_path", v.map(V::Text).unwrap_or(V::Null)))
    }
    if let Some(v) = p.brief {
        sets.push(("brief", V::Text(v)))
    }
    if let Some(v) = p.budget_usd {
        sets.push(("budget_usd", v.map(V::Real).unwrap_or(V::Null)))
    }
    if let Some(v) = p.active {
        sets.push(("active", V::Integer(v as i64)))
    }
    if let Some(v) = p.push_after_merge {
        sets.push(("push_after_merge", V::Integer(v as i64)))
    }
    if let Some(v) = p.use_worktrees {
        sets.push(("use_worktrees", V::Integer(v as i64)))
    }
    if let Some(v) = p.review_instructions {
        sets.push(("review_instructions", V::Text(v.trim().to_string())))
    }
    if let Some(v) = p.card_maker_folder {
        sets.push(("card_maker_folder", V::Integer(v as i64)))
    }
    if let Some(v) = p.auto_review {
        sets.push(("auto_review", V::Integer(v as i64)))
    }
    if let Some(v) = p.favourite {
        sets.push(("favourite", V::Integer(v as i64)))
    }
    apply_patch(db, "projects", id, sets)?;
    get_project(db, id)
}

pub fn delete_project(db: &Connection, id: &str) -> AppResult<()> {
    db.execute("DELETE FROM projects WHERE id = ?1", [id])?;
    Ok(())
}

/// `UPDATE <table> SET a = ?, b = ?, updated_at = ? WHERE id = ?`, for patches.
fn apply_patch(db: &Connection, table: &str, id: &str, mut sets: Vec<(&str, rusqlite::types::Value)>) -> AppResult<()> {
    // Starring a project isn't an edit: its last modified time stays.
    let star_only = sets.len() == 1 && sets[0].0 == "favourite";
    if !matches!(table, "checkpoints" | "batches") && !star_only {
        sets.push(("updated_at", rusqlite::types::Value::Real(now())));
    }
    if sets.is_empty() {
        return Ok(());
    }
    let assignments: Vec<String> = sets.iter().enumerate().map(|(i, (c, _))| format!("{c} = ?{}", i + 1)).collect();
    let sql = format!("UPDATE {table} SET {} WHERE id = ?{}", assignments.join(", "), sets.len() + 1);
    let mut values: Vec<rusqlite::types::Value> = sets.into_iter().map(|(_, v)| v).collect();
    values.push(rusqlite::types::Value::Text(id.to_string()));
    let changed = db.execute(&sql, rusqlite::params_from_iter(values))?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("It no longer exists.")));
    }
    Ok(())
}

// ------------------------------------------------------------- checkpoints

const CHECKPOINT_COLS: &str =
    "id, project_id, name, description, sort_order, after_checkpoint_id, completed_override, created_at";

fn checkpoint_row(r: &Row) -> rusqlite::Result<Checkpoint> {
    Ok(Checkpoint {
        id: r.get(0)?,
        project_id: r.get(1)?,
        name: r.get(2)?,
        description: r.get(3)?,
        sort_order: r.get(4)?,
        after_checkpoint_id: r.get(5)?,
        completed_override: r.get(6)?,
        created_at: r.get(7)?,
    })
}

pub fn list_checkpoints(db: &Connection, project_id: &str) -> AppResult<Vec<Checkpoint>> {
    let mut stmt = db.prepare(&format!("SELECT {CHECKPOINT_COLS} FROM checkpoints WHERE project_id = ?1 ORDER BY sort_order"))?;
    let rows = stmt.query_map([project_id], checkpoint_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn get_checkpoint(db: &Connection, id: &str) -> AppResult<Checkpoint> {
    db.query_row(&format!("SELECT {CHECKPOINT_COLS} FROM checkpoints WHERE id = ?1"), [id], checkpoint_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That checkpoint no longer exists.".into()))
}

/// A link must point at another checkpoint in the same project, and must not
/// close a loop: a cycle would gate its cards forever.
fn check_link(db: &Connection, project_id: &str, id: Option<&str>, after: &str) -> AppResult<()> {
    let target = get_checkpoint(db, after)?;
    if target.project_id != project_id {
        return Err(AppError::Invalid("A checkpoint can only follow one in the same project.".into()));
    }
    let Some(id) = id else { return Ok(()) };
    let mut cursor = Some(after.to_string());
    let mut steps = 0;
    while let Some(c) = cursor {
        if c == id {
            return Err(AppError::Invalid("That link would make the checkpoint wait on itself.".into()));
        }
        cursor = get_checkpoint(db, &c)?.after_checkpoint_id;
        steps += 1;
        if steps > 10_000 {
            break;
        }
    }
    Ok(())
}

pub fn create_checkpoint(db: &Connection, project_id: &str, input: NewCheckpoint) -> AppResult<Checkpoint> {
    get_project(db, project_id)?;
    let name = required(&input.name, "The name")?;
    if let Some(after) = &input.after_checkpoint_id {
        check_link(db, project_id, None, after)?;
    }
    let order: i32 =
        db.query_row("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM checkpoints WHERE project_id = ?1", [project_id], |r| {
            r.get(0)
        })?;
    let id = new_id();
    db.execute(
        "INSERT INTO checkpoints (id, project_id, name, description, sort_order, after_checkpoint_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, project_id, name, input.description.unwrap_or_default(), order, input.after_checkpoint_id, now()],
    )?;
    get_checkpoint(db, &id)
}

pub fn update_checkpoint(db: &Connection, id: &str, p: CheckpointPatch) -> AppResult<Checkpoint> {
    use rusqlite::types::Value as V;
    let current = get_checkpoint(db, id)?;
    let mut sets: Vec<(&str, V)> = Vec::new();
    if let Some(v) = p.name {
        sets.push(("name", V::Text(required(&v, "The name")?)))
    }
    if let Some(v) = p.description {
        sets.push(("description", V::Text(v)))
    }
    if let Some(v) = p.after_checkpoint_id {
        if let Some(after) = &v {
            check_link(db, &current.project_id, Some(id), after)?;
        }
        sets.push(("after_checkpoint_id", v.map(V::Text).unwrap_or(V::Null)))
    }
    if let Some(v) = p.completed_override {
        sets.push(("completed_override", V::Integer(v as i64)))
    }
    apply_patch(db, "checkpoints", id, sets)?;
    get_checkpoint(db, id)
}

pub fn delete_checkpoint(db: &Connection, id: &str) -> AppResult<()> {
    // Cards fall back to no checkpoint, and checkpoints that followed this one
    // follow whatever it followed: the chain closes over the gap rather than
    // silently splitting into an ungated queue.
    let current = get_checkpoint(db, id)?;
    let tx = db.unchecked_transaction()?;
    tx.execute(
        "UPDATE checkpoints SET after_checkpoint_id = ?1 WHERE after_checkpoint_id = ?2",
        params![current.after_checkpoint_id, id],
    )?;
    tx.execute("DELETE FROM checkpoints WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

/// Set priority: `ids` in their new order. Must be exactly the project's checkpoints.
pub fn reorder_checkpoints(db: &Connection, project_id: &str, ids: &[String]) -> AppResult<Vec<Checkpoint>> {
    let existing = list_checkpoints(db, project_id)?;
    let mut a: Vec<&str> = existing.iter().map(|c| c.id.as_str()).collect();
    let mut b: Vec<&str> = ids.iter().map(String::as_str).collect();
    a.sort_unstable();
    b.sort_unstable();
    if a != b {
        return Err(AppError::Invalid("The checkpoint list changed. Reload and try again.".into()));
    }
    let tx = db.unchecked_transaction()?;
    for (i, id) in ids.iter().enumerate() {
        tx.execute("UPDATE checkpoints SET sort_order = ?1 WHERE id = ?2", params![i as i32, id])?;
    }
    tx.commit()?;
    list_checkpoints(db, project_id)
}

// ------------------------------------------------------------------- cards

const CARD_COLS: &str = "c.id, c.project_id, c.number, p.key, c.title, c.kind, c.prompt, c.details, c.acceptance, c.tags, \
     c.checkpoint_id, c.model, c.effort, c.budget_usd, c.status, c.position, c.branch, c.worktree_path, \
     c.session_id, c.created_at, c.updated_at, c.priority, c.batch_id, c.merged_commit, c.use_worktree";

fn card_row(r: &Row) -> rusqlite::Result<Card> {
    let number: i32 = r.get(2)?;
    let key: String = r.get(3)?;
    Ok(Card {
        id: r.get(0)?,
        project_id: r.get(1)?,
        number,
        code: format!("{key}-{number}"),
        title: r.get(4)?,
        kind: dec(r.get(5)?)?,
        priority: dec(r.get(21)?)?,
        prompt: r.get(6)?,
        details: r.get(7)?,
        acceptance: dec_json(r.get(8)?)?,
        tags: dec_json(r.get(9)?)?,
        checkpoint_id: r.get(10)?,
        depends_on: Vec::new(),
        batch_id: r.get(22)?,
        model: r.get(11)?,
        effort: r.get(12)?,
        use_worktree: r.get(24)?,
        budget_usd: r.get(13)?,
        status: dec(r.get(14)?)?,
        position: r.get(15)?,
        branch: r.get(16)?,
        worktree_path: r.get(17)?,
        session_id: r.get(18)?,
        merged_commit: r.get(23)?,
        attachments: Vec::new(),
        created_at: r.get(19)?,
        updated_at: r.get(20)?,
    })
}

pub fn list_cards(db: &Connection, project_id: &str) -> AppResult<Vec<Card>> {
    let mut stmt = db.prepare(&format!(
        "SELECT {CARD_COLS} FROM cards c JOIN projects p ON p.id = c.project_id
         WHERE c.project_id = ?1 ORDER BY c.status, c.position"
    ))?;
    let mut cards: Vec<Card> = stmt.query_map([project_id], card_row)?.collect::<Result<_, _>>()?;

    // One query for every card's attachments, rather than one per card.
    let mut stmt = db.prepare(&format!(
        "SELECT {ATTACHMENT_COLS} FROM attachments a JOIN cards c ON c.id = a.card_id
         WHERE c.project_id = ?1 ORDER BY a.created_at"
    ))?;
    let mut by_card: HashMap<String, Vec<Attachment>> = HashMap::new();
    for a in stmt.query_map([project_id], attachment_row)? {
        let a = a?;
        by_card.entry(a.card_id.clone()).or_default().push(a);
    }
    // And the same for dependencies.
    let mut stmt = db.prepare(
        "SELECT d.card_id, d.depends_on_card_id FROM card_dependencies d
         JOIN cards c ON c.id = d.card_id JOIN cards dep ON dep.id = d.depends_on_card_id
         WHERE c.project_id = ?1 ORDER BY dep.number",
    )?;
    let mut deps: HashMap<String, Vec<String>> = HashMap::new();
    for row in stmt.query_map([project_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (card, on) = row?;
        deps.entry(card).or_default().push(on);
    }
    for card in &mut cards {
        card.attachments = by_card.remove(&card.id).unwrap_or_default();
        card.depends_on = deps.remove(&card.id).unwrap_or_default();
    }
    Ok(cards)
}

pub fn get_card(db: &Connection, id: &str) -> AppResult<Card> {
    let mut card = db
        .query_row(
            &format!("SELECT {CARD_COLS} FROM cards c JOIN projects p ON p.id = c.project_id WHERE c.id = ?1"),
            [id],
            card_row,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("That card no longer exists.".into()))?;
    card.attachments = list_attachments(db, id)?;
    card.depends_on = list_dependencies(db, id)?;
    Ok(card)
}

fn list_dependencies(db: &Connection, card_id: &str) -> AppResult<Vec<String>> {
    let mut stmt = db.prepare(
        "SELECT d.depends_on_card_id FROM card_dependencies d JOIN cards dep ON dep.id = d.depends_on_card_id
         WHERE d.card_id = ?1 ORDER BY dep.number",
    )?;
    let rows = stmt.query_map([card_id], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Replace what a card depends on. Each must be another card in the same
/// project, and none may already wait on this card, directly or further up:
/// a loop would hold every card in it in Queued forever.
fn set_dependencies(db: &Connection, card_id: &str, project_id: &str, ids: &[String]) -> AppResult<()> {
    let mut wanted: Vec<&str> = Vec::new();
    for id in ids {
        if !wanted.contains(&id.as_str()) {
            wanted.push(id);
        }
    }
    for &id in &wanted {
        if id == card_id {
            return Err(AppError::Invalid("A card can't depend on itself.".into()));
        }
        let dep: Option<(String, String)> = db
            .query_row(
                "SELECT c.project_id, p.key || '-' || c.number FROM cards c JOIN projects p ON p.id = c.project_id WHERE c.id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((dep_project, code)) = dep else {
            return Err(AppError::NotFound("A card it depends on no longer exists.".into()));
        };
        if dep_project != project_id {
            return Err(AppError::Invalid("A card can only depend on cards in the same project.".into()));
        }
        if waits_on(db, id, card_id)? {
            return Err(AppError::Invalid(format!("{code} already waits on this card, so that would make a loop.")));
        }
    }
    db.execute("DELETE FROM card_dependencies WHERE card_id = ?1", [card_id])?;
    for id in wanted {
        db.execute("INSERT INTO card_dependencies (card_id, depends_on_card_id) VALUES (?1, ?2)", params![card_id, id])?;
    }
    Ok(())
}

/// Whether `from` depends on `target`, directly or through other cards.
fn waits_on(db: &Connection, from: &str, target: &str) -> AppResult<bool> {
    let found: Option<i32> = db
        .query_row(
            "WITH RECURSIVE up(id) AS (
                 SELECT depends_on_card_id FROM card_dependencies WHERE card_id = ?1
                 UNION
                 SELECT d.depends_on_card_id FROM card_dependencies d JOIN up ON d.card_id = up.id
             )
             SELECT 1 FROM up WHERE id = ?2 LIMIT 1",
            params![from, target],
            |r| r.get(0),
        )
        .optional()?;
    Ok(found.is_some())
}

fn check_checkpoint_in_project(db: &Connection, project_id: &str, checkpoint_id: &str) -> AppResult<()> {
    if get_checkpoint(db, checkpoint_id)?.project_id != project_id {
        return Err(AppError::Invalid("That checkpoint belongs to a different project.".into()));
    }
    Ok(())
}

pub fn create_card(db: &Connection, project_id: &str, input: NewCard) -> AppResult<Card> {
    get_project(db, project_id)?;
    let title = required(&input.title, "The title")?;
    if let Some(cp) = &input.checkpoint_id {
        check_checkpoint_in_project(db, project_id, cp)?;
    }
    let status = input.status.unwrap_or(CardStatus::Backlog);
    if !matches!(status, CardStatus::Backlog | CardStatus::Queued) {
        return Err(AppError::Invalid("New cards start in Backlog or Queued.".into()));
    }

    let tx = db.unchecked_transaction()?;
    let number: i32 = tx.query_row(
        "UPDATE projects SET next_card_number = next_card_number + 1 WHERE id = ?1 RETURNING next_card_number - 1",
        [project_id],
        |r| r.get(0),
    )?;
    let position: i32 = tx.query_row(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM cards WHERE project_id = ?1 AND status = ?2",
        params![project_id, enc(&status)],
        |r| r.get(0),
    )?;
    let id = new_id();
    let t = now();
    tx.execute(
        "INSERT INTO cards (id, project_id, number, title, kind, prompt, details, acceptance, tags, checkpoint_id,
                            model, effort, budget_usd, status, position, created_at, updated_at, priority, use_worktree)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16, ?17, ?18)",
        params![
            id,
            project_id,
            number,
            title,
            enc(&input.kind.unwrap_or(CardKind::Feature)),
            input.prompt.unwrap_or_default(),
            input.details.unwrap_or_default(),
            serde_json::to_string(&input.acceptance.unwrap_or_default())?,
            serde_json::to_string(&input.tags.unwrap_or_default())?,
            input.checkpoint_id,
            input.model,
            input.effort,
            input.budget_usd,
            enc(&status),
            position,
            t,
            enc(&input.priority.unwrap_or(CardPriority::Normal)),
            input.use_worktree
        ],
    )?;
    if let Some(deps) = &input.depends_on {
        set_dependencies(&tx, &id, project_id, deps)?;
    }
    tx.commit()?;
    get_card(db, &id)
}

pub fn update_card(db: &Connection, id: &str, p: CardPatch) -> AppResult<Card> {
    use rusqlite::types::Value as V;
    let current = get_card(db, id)?;
    let mut sets: Vec<(&str, V)> = Vec::new();
    if let Some(v) = p.title {
        sets.push(("title", V::Text(required(&v, "The title")?)))
    }
    if let Some(v) = p.kind {
        sets.push(("kind", V::Text(enc(&v))))
    }
    if let Some(v) = p.priority {
        sets.push(("priority", V::Text(enc(&v))))
    }
    if let Some(v) = p.prompt {
        sets.push(("prompt", V::Text(v)))
    }
    if let Some(v) = p.details {
        sets.push(("details", V::Text(v)))
    }
    if let Some(v) = p.acceptance {
        sets.push(("acceptance", V::Text(serde_json::to_string(&v)?)))
    }
    if let Some(v) = p.tags {
        sets.push(("tags", V::Text(serde_json::to_string(&v)?)))
    }
    if let Some(v) = p.checkpoint_id {
        if let Some(cp) = &v {
            check_checkpoint_in_project(db, &current.project_id, cp)?;
        }
        sets.push(("checkpoint_id", v.map(V::Text).unwrap_or(V::Null)))
    }
    if let Some(v) = p.model {
        sets.push(("model", v.map(V::Text).unwrap_or(V::Null)))
    }
    if let Some(v) = p.effort {
        sets.push(("effort", v.map(V::Text).unwrap_or(V::Null)))
    }
    if let Some(v) = p.use_worktree {
        // A started card keeps the place it started in, until its work is discarded.
        if v != current.use_worktree && current.worktree_path.is_some() {
            return Err(AppError::Invalid(format!(
                "{} has started, so where it works is fixed. Discard its changes to change it.",
                current.code
            )));
        }
        sets.push(("use_worktree", v.map(|b| V::Integer(b as i64)).unwrap_or(V::Null)))
    }
    if let Some(v) = p.budget_usd {
        sets.push(("budget_usd", v.map(V::Real).unwrap_or(V::Null)))
    }
    let tx = db.unchecked_transaction()?;
    if let Some(deps) = &p.depends_on {
        set_dependencies(&tx, id, &current.project_id, deps)?;
    }
    apply_patch(&tx, "cards", id, sets)?;
    tx.commit()?;
    get_card(db, id)
}

/// Which status changes a person may make by hand. The rest, into Running,
/// out of Running to Needs input / Review, belong to the runner (milestone 2).
/// Review to Done is approving, which merges: that's `runner::approve`.
pub fn manual_move_allowed(from: CardStatus, to: CardStatus) -> bool {
    use CardStatus::*;
    if from == to {
        return true;
    }
    match (from, to) {
        (_, Running) => false,
        (Backlog, Queued) | (Queued, Backlog) => true,
        // Re-opening finished work.
        (Done, Backlog) => true,
        // Shelving anything that isn't mid-run.
        (NeedsInput | Review, Backlog) => true,
        _ => false,
    }
}

/// Move a card to `status` at `index` within that column, renumbering both
/// the column it left and the one it joined.
pub fn move_card(db: &Connection, id: &str, status: CardStatus, index: i32) -> AppResult<Vec<Card>> {
    let card = get_card(db, id)?;
    if !manual_move_allowed(card.status, status) {
        return Err(AppError::Invalid(format!(
            "A card can't be moved from {} to {} by hand.",
            label(card.status),
            label(status)
        )));
    }

    let tx = db.unchecked_transaction()?;
    let mut ids: Vec<String> = {
        let mut stmt = tx.prepare("SELECT id FROM cards WHERE project_id = ?1 AND status = ?2 AND id != ?3 ORDER BY position")?;
        let rows = stmt.query_map(params![card.project_id, enc(&status), id], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<_, _>>()?
    };
    let at = (index.max(0) as usize).min(ids.len());
    ids.insert(at, id.to_string());
    for (i, cid) in ids.iter().enumerate() {
        tx.execute("UPDATE cards SET position = ?1 WHERE id = ?2", params![i as i32, cid])?;
    }
    if card.status != status {
        // Only Done cards are batched: leaving Done leaves the batch.
        tx.execute(
            "UPDATE cards SET status = ?1, batch_id = NULL, updated_at = ?2 WHERE id = ?3",
            params![enc(&status), now(), id],
        )?;
        // Close the gap in the column it left.
        let mut stmt = tx.prepare("SELECT id FROM cards WHERE project_id = ?1 AND status = ?2 ORDER BY position")?;
        let left: Vec<String> =
            stmt.query_map(params![card.project_id, enc(&card.status)], |r| r.get(0))?.collect::<Result<_, _>>()?;
        drop(stmt);
        for (i, cid) in left.iter().enumerate() {
            tx.execute("UPDATE cards SET position = ?1 WHERE id = ?2", params![i as i32, cid])?;
        }
    }
    tx.commit()?;
    list_cards(db, &card.project_id)
}

/// Each allowed card goes to the end of `status`, in the order given.
pub fn move_cards(db: &Connection, ids: &[String], status: CardStatus) -> AppResult<BulkMoveResult> {
    let (mut moved, mut skipped) = (0, 0);
    for id in ids {
        let card = get_card(db, id)?;
        if card.status == status {
            continue;
        }
        if !manual_move_allowed(card.status, status) {
            skipped += 1;
            continue;
        }
        move_card(db, id, status, i32::MAX)?;
        moved += 1;
    }
    Ok(BulkMoveResult { moved, skipped })
}

/// Cards waiting on a person, newest first, across projects.
pub fn list_attention_cards(db: &Connection) -> AppResult<Vec<AttentionCard>> {
    let mut cards = Vec::new();
    for p in list_projects(db)? {
        cards.extend(
            list_cards(db, &p.id)?.into_iter().filter(|c| matches!(c.status, CardStatus::NeedsInput | CardStatus::Review)),
        );
    }
    cards.sort_by(|a, b| b.updated_at.total_cmp(&a.updated_at));
    cards
        .into_iter()
        .map(|card| {
            let waiting = match card.status {
                CardStatus::NeedsInput => waiting_on(db, &card.id)?,
                _ => None,
            };
            Ok(AttentionCard { card, waiting })
        })
        .collect()
}

/// Why a card is in Needs input: the latest entry the agent or the app left
/// on its thread. A report means questions; a system note, a run that ended
/// without finishing.
pub fn waiting_on(db: &Connection, card_id: &str) -> AppResult<Option<ThreadEntry>> {
    Ok(crate::run_store::list_thread(db, card_id)?
        .into_iter()
        .rev()
        .find(|e| matches!(e.kind, ThreadKind::Report | ThreadKind::System)))
}

pub fn delete_card(db: &Connection, id: &str) -> AppResult<Vec<String>> {
    // Return the attachment files so the caller can remove them from disk.
    let files = list_attachments(db, id)?.into_iter().map(|a| a.stored_path).collect();
    db.execute("DELETE FROM cards WHERE id = ?1", [id])?;
    Ok(files)
}

fn label(s: CardStatus) -> &'static str {
    match s {
        CardStatus::Backlog => "Backlog",
        CardStatus::Queued => "Queued",
        CardStatus::Running => "Running",
        CardStatus::NeedsInput => "Needs input",
        CardStatus::Review => "Review",
        CardStatus::Done => "Done",
    }
}

// ----------------------------------------------------------------- batches

const BATCH_COLS: &str =
    "b.id, b.project_id, b.name, b.notes,      (SELECT COUNT(*) FROM cards c WHERE c.batch_id = b.id), b.created_at";

fn batch_row(r: &Row) -> rusqlite::Result<Batch> {
    Ok(Batch {
        id: r.get(0)?,
        project_id: r.get(1)?,
        name: r.get(2)?,
        notes: r.get(3)?,
        card_count: r.get(4)?,
        created_at: r.get(5)?,
    })
}

/// Newest first.
pub fn list_batches(db: &Connection, project_id: &str) -> AppResult<Vec<Batch>> {
    let mut stmt = db.prepare(&format!(
        "SELECT {BATCH_COLS} FROM batches b WHERE b.project_id = ?1 ORDER BY b.created_at DESC, b.rowid DESC"
    ))?;
    let rows = stmt.query_map([project_id], batch_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get_batch(db: &Connection, id: &str) -> AppResult<Batch> {
    db.query_row(&format!("SELECT {BATCH_COLS} FROM batches b WHERE b.id = ?1"), [id], batch_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That batch no longer exists.".into()))
}

pub fn create_batch(db: &Connection, project_id: &str, input: NewBatch) -> AppResult<Batch> {
    get_project(db, project_id)?;
    let name = required(&input.name, "The name")?;
    let tx = db.unchecked_transaction()?;
    let id = new_id();
    tx.execute(
        "INSERT INTO batches (id, project_id, name, notes, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, project_id, name, input.notes.unwrap_or_default(), now()],
    )?;
    put_in_batch(&tx, project_id, &id, &input.card_ids)?;
    tx.commit()?;
    get_batch(db, &id)
}

pub fn update_batch(db: &Connection, id: &str, p: BatchPatch) -> AppResult<Batch> {
    use rusqlite::types::Value as V;
    get_batch(db, id)?;
    let mut sets: Vec<(&str, V)> = Vec::new();
    if let Some(v) = p.name {
        sets.push(("name", V::Text(required(&v, "The name")?)))
    }
    if let Some(v) = p.notes {
        sets.push(("notes", V::Text(v)))
    }
    apply_patch(db, "batches", id, sets)?;
    get_batch(db, id)
}

/// The batch goes; its cards go back to Done, never deleted.
pub fn delete_batch(db: &Connection, id: &str) -> AppResult<()> {
    let batch = get_batch(db, id)?;
    let ids: Vec<String> = {
        let mut stmt = db.prepare("SELECT id FROM cards WHERE batch_id = ?1 ORDER BY position")?;
        let rows = stmt.query_map([id], |r| r.get(0))?;
        rows.collect::<Result<_, _>>()?
    };
    let tx = db.unchecked_transaction()?;
    back_to_done(&tx, &batch.project_id, &ids)?;
    tx.execute("DELETE FROM batches WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

/// Put Done cards in an existing batch (moving them out of any other).
pub fn add_to_batch(db: &Connection, batch_id: &str, card_ids: &[String]) -> AppResult<Batch> {
    let batch = get_batch(db, batch_id)?;
    let tx = db.unchecked_transaction()?;
    put_in_batch(&tx, &batch.project_id, batch_id, card_ids)?;
    tx.commit()?;
    get_batch(db, batch_id)
}

/// Take cards out of their batch: back to the foot of Done.
pub fn remove_from_batch(db: &Connection, card_ids: &[String]) -> AppResult<()> {
    let tx = db.unchecked_transaction()?;
    for id in card_ids {
        let card = get_card(&tx, id)?;
        if card.batch_id.is_some() {
            back_to_done(&tx, &card.project_id, std::slice::from_ref(id))?;
        }
    }
    tx.commit()?;
    Ok(())
}

fn put_in_batch(db: &Connection, project_id: &str, batch_id: &str, card_ids: &[String]) -> AppResult<()> {
    for id in card_ids {
        let card = get_card(db, id)?;
        if card.project_id != project_id {
            return Err(AppError::Invalid("That card belongs to a different project.".into()));
        }
        if card.status != CardStatus::Done {
            return Err(AppError::Invalid(format!("{} isn't done yet. Only Done cards can be batched.", card.code)));
        }
        db.execute("UPDATE cards SET batch_id = ?1 WHERE id = ?2", params![batch_id, id])?;
    }
    Ok(())
}

/// Unbatch `ids`, in order, after the cards showing in Done.
fn back_to_done(db: &Connection, project_id: &str, ids: &[String]) -> AppResult<()> {
    let mut pos: i32 = db.query_row(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM cards WHERE project_id = ?1 AND status = ?2",
        params![project_id, enc(&CardStatus::Done)],
        |r| r.get(0),
    )?;
    for id in ids {
        db.execute("UPDATE cards SET batch_id = NULL, position = ?1 WHERE id = ?2", params![pos, id])?;
        pos += 1;
    }
    Ok(())
}

// --------------------------------------------------------------------- ask

const ASK_CONVERSATION_COLS: &str = "id, project_id, title, created_at, updated_at";

fn ask_conversation_row(r: &Row) -> rusqlite::Result<AskConversation> {
    Ok(AskConversation { id: r.get(0)?, project_id: r.get(1)?, title: r.get(2)?, created_at: r.get(3)?, updated_at: r.get(4)? })
}

/// The project's Ask conversations, the one asked in last first.
pub fn list_ask_conversations(db: &Connection, project_id: &str) -> AppResult<Vec<AskConversation>> {
    let mut stmt = db.prepare(&format!(
        "SELECT {ASK_CONVERSATION_COLS} FROM ask_conversations WHERE project_id = ?1
         ORDER BY updated_at DESC, rowid DESC"
    ))?;
    let rows = stmt.query_map([project_id], ask_conversation_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get_ask_conversation(db: &Connection, id: &str) -> AppResult<AskConversation> {
    db.query_row(&format!("SELECT {ASK_CONVERSATION_COLS} FROM ask_conversations WHERE id = ?1"), [id], ask_conversation_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That conversation no longer exists.".into()))
}

/// A conversation's turns, oldest first.
pub fn list_ask_turns(db: &Connection, conversation_id: &str) -> AppResult<Vec<AskTurn>> {
    let mut stmt = db.prepare(
        "SELECT id, question, answer, error, asked_at FROM ask_turns WHERE conversation_id = ?1
         ORDER BY asked_at, rowid",
    )?;
    let rows = stmt.query_map([conversation_id], |r| {
        Ok(AskTurn { id: r.get(0)?, question: r.get(1)?, answer: r.get(2)?, error: r.get(3)?, asked_at: r.get(4)? })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Ready a conversation for `question`: made, titled after it, if it's new.
/// Returns the session the question resumes, if any.
pub fn start_ask_turn(db: &Connection, project_id: &str, conversation_id: &str, question: &str) -> AppResult<Option<String>> {
    get_project(db, project_id)?;
    let found: Option<(String, Option<String>)> = db
        .query_row("SELECT project_id, session_id FROM ask_conversations WHERE id = ?1", [conversation_id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?;
    match found {
        Some((owner, _)) if owner != project_id => {
            Err(AppError::Invalid("That conversation belongs to a different project.".into()))
        }
        Some((_, session_id)) => Ok(session_id),
        None => {
            let at = now();
            db.execute(
                "INSERT INTO ask_conversations (id, project_id, title, session_id, created_at, updated_at)
                 VALUES (?1, ?2, ?3, NULL, ?4, ?4)",
                params![conversation_id, project_id, ask_title(question), at],
            )?;
            Ok(None)
        }
    }
}

/// Save a settled turn, and the session the next question resumes when it
/// brought one. A conversation deleted meanwhile stays deleted.
pub fn save_ask_turn(db: &Connection, conversation_id: &str, turn: &AskTurn, session_id: Option<&str>) -> AppResult<()> {
    let tx = db.unchecked_transaction()?;
    let updated = tx.execute(
        "UPDATE ask_conversations SET updated_at = ?1, session_id = COALESCE(?2, session_id) WHERE id = ?3",
        params![now(), session_id, conversation_id],
    )?;
    if updated == 0 {
        return Ok(());
    }
    tx.execute(
        "INSERT INTO ask_turns (id, conversation_id, question, answer, error, asked_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![turn.id, conversation_id, turn.question, turn.answer, turn.error, turn.asked_at],
    )?;
    tx.commit()?;
    Ok(())
}

/// The conversation and its turns go.
pub fn delete_ask_conversation(db: &Connection, id: &str) -> AppResult<()> {
    get_ask_conversation(db, id)?;
    db.execute("DELETE FROM ask_conversations WHERE id = ?1", [id])?;
    Ok(())
}

/// A conversation's label: its first question's first line, cut short.
pub fn ask_title(question: &str) -> String {
    const MAX: usize = 80;
    let line = question.trim().lines().next().unwrap_or("").trim();
    if line.chars().count() <= MAX {
        return line.to_string();
    }
    let cut: String = line.chars().take(MAX - 1).collect();
    format!("{}…", cut.trim_end())
}

// ------------------------------------------------------------- attachments

const ATTACHMENT_COLS: &str = "a.id, a.card_id, a.file_name, a.stored_path, a.kind, a.size_bytes, a.created_at";

fn attachment_row(r: &Row) -> rusqlite::Result<Attachment> {
    Ok(Attachment {
        id: r.get(0)?,
        card_id: r.get(1)?,
        file_name: r.get(2)?,
        stored_path: r.get(3)?,
        kind: dec(r.get(4)?)?,
        size_bytes: r.get(5)?,
        created_at: r.get(6)?,
    })
}

pub fn list_attachments(db: &Connection, card_id: &str) -> AppResult<Vec<Attachment>> {
    let mut stmt =
        db.prepare(&format!("SELECT {ATTACHMENT_COLS} FROM attachments a WHERE a.card_id = ?1 ORDER BY a.created_at"))?;
    let rows = stmt.query_map([card_id], attachment_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn insert_attachment(db: &Connection, a: &Attachment) -> AppResult<()> {
    db.execute(
        "INSERT INTO attachments (id, card_id, file_name, stored_path, kind, size_bytes, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![a.id, a.card_id, a.file_name, a.stored_path, enc(&a.kind), a.size_bytes, a.created_at],
    )?;
    Ok(())
}

/// Removes the row and returns the file to delete.
pub fn delete_attachment(db: &Connection, id: &str) -> AppResult<String> {
    let path: String = db
        .query_row("SELECT stored_path FROM attachments WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| AppError::NotFound("That attachment no longer exists.".into()))?;
    db.execute("DELETE FROM attachments WHERE id = ?1", [id])?;
    Ok(path)
}

pub fn attachment_kind(file_name: &str) -> AttachmentKind {
    let ext = file_name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" => AttachmentKind::Image,
        "md" | "txt" | "pdf" | "json" | "yaml" | "yml" | "csv" | "html" => AttachmentKind::Document,
        _ => AttachmentKind::Other,
    }
}
