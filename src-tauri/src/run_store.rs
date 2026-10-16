//! Storage for agent work: runs, their transcripts, the card conversation,
//! app settings, and the status changes only the runner may make.

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::store::{get_card, new_id, now};

fn enc<T: serde::Serialize>(v: &T) -> String {
    match serde_json::to_value(v) {
        Ok(serde_json::Value::String(s)) => s,
        Ok(other) => other.to_string(),
        Err(_) => String::new(),
    }
}
fn dec<T: serde::de::DeserializeOwned>(s: String) -> rusqlite::Result<T> {
    serde_json::from_value(serde_json::Value::String(s))
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
}
fn dec_json<T: serde::de::DeserializeOwned>(s: String) -> rusqlite::Result<T> {
    serde_json::from_str(&s).map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
}
fn dec_json_opt<T: serde::de::DeserializeOwned>(s: Option<String>) -> rusqlite::Result<Option<T>> {
    s.map(|s| serde_json::from_str(&s))
        .transpose()
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
}

// -------------------------------------------------------------------- runs

const RUN_COLS: &str = "r.id, r.card_id, r.project_id, p.key || '-' || c.number, c.title, r.kind, r.status, r.session_id, \
     r.model, r.effort, r.started_at, r.ended_at, r.usage, r.report, r.error";
const RUN_FROM: &str = "FROM runs r JOIN cards c ON c.id = r.card_id JOIN projects p ON p.id = r.project_id";

fn run_row(r: &Row) -> rusqlite::Result<Run> {
    Ok(Run {
        id: r.get(0)?,
        card_id: r.get(1)?,
        project_id: r.get(2)?,
        card_code: r.get(3)?,
        card_title: r.get(4)?,
        kind: dec(r.get(5)?)?,
        status: dec(r.get(6)?)?,
        session_id: r.get(7)?,
        model: r.get(8)?,
        effort: r.get(9)?,
        started_at: r.get(10)?,
        ended_at: r.get(11)?,
        usage: dec_json_opt(r.get(12)?)?,
        report: dec_json_opt(r.get(13)?)?,
        error: r.get(14)?,
    })
}

pub struct NewRun<'a> {
    pub card_id: &'a str,
    pub project_id: &'a str,
    pub kind: RunKind,
    pub model: &'a str,
    pub effort: &'a str,
    pub prompt: &'a str,
    pub session_id: Option<&'a str>,
}

pub fn insert_run(db: &Connection, r: NewRun) -> AppResult<Run> {
    let id = new_id();
    db.execute(
        "INSERT INTO runs (id, card_id, project_id, kind, status, session_id, model, effort, prompt, started_at)
         VALUES (?1, ?2, ?3, ?4, 'running', ?5, ?6, ?7, ?8, ?9)",
        params![id, r.card_id, r.project_id, enc(&r.kind), r.session_id, r.model, r.effort, r.prompt, now()],
    )?;
    get_run(db, &id)
}

pub fn get_run(db: &Connection, id: &str) -> AppResult<Run> {
    db.query_row(&format!("SELECT {RUN_COLS} {RUN_FROM} WHERE r.id = ?1"), [id], run_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That run no longer exists.".into()))
}

/// Most recent first. `project_id` narrows to one project.
pub fn list_runs(db: &Connection, project_id: Option<&str>, limit: i32) -> AppResult<Vec<Run>> {
    let mut stmt = db.prepare(&format!(
        "SELECT {RUN_COLS} {RUN_FROM} WHERE (?1 IS NULL OR r.project_id = ?1) ORDER BY r.started_at DESC LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![project_id, limit], run_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn list_card_runs(db: &Connection, card_id: &str) -> AppResult<Vec<Run>> {
    let mut stmt = db.prepare(&format!("SELECT {RUN_COLS} {RUN_FROM} WHERE r.card_id = ?1 ORDER BY r.started_at DESC"))?;
    let rows = stmt.query_map([card_id], run_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn set_run_session(db: &Connection, run_id: &str, session_id: &str) -> AppResult<()> {
    db.execute("UPDATE runs SET session_id = ?1 WHERE id = ?2", params![session_id, run_id])?;
    Ok(())
}

pub fn finish_run(
    db: &Connection,
    run_id: &str,
    status: RunStatus,
    usage: Option<&RunUsage>,
    report: Option<&AgentReport>,
    error: Option<&str>,
) -> AppResult<Run> {
    db.execute(
        "UPDATE runs SET status = ?1, ended_at = ?2, usage = COALESCE(?3, usage), report = COALESCE(?4, report), error = ?5
         WHERE id = ?6",
        params![
            enc(&status),
            now(),
            usage.map(serde_json::to_string).transpose()?,
            report.map(serde_json::to_string).transpose()?,
            error,
            run_id
        ],
    )?;
    get_run(db, run_id)
}

/// Runs left `running` by a previous app session can't be reattached to,
/// their processes went with it. Mark them stopped and free their cards.
pub fn sweep_orphaned_runs(db: &Connection) -> AppResult<Vec<(String, String)>> {
    let mut stmt = db.prepare("SELECT id, card_id FROM runs WHERE status = 'running'")?;
    let orphans: Vec<(String, String)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    for (run_id, card_id) in &orphans {
        finish_run(db, run_id, RunStatus::Stopped, None, None, Some("The app closed while this run was working."))?;
        set_card_status(db, card_id, CardStatus::NeedsInput)?;
        add_thread(
            db,
            card_id,
            Some(run_id),
            ThreadKind::System,
            "The app closed while the agent was working. Its changes so far are on the card's branch. Resume or shelve it.",
            None,
        )?;
    }
    Ok(orphans)
}

// ------------------------------------------------------------- transcripts

pub fn append_event(db: &Connection, run_id: &str, seq: i32, item: &TranscriptItem) -> AppResult<RunEventRecord> {
    let at = now();
    db.execute(
        "INSERT INTO run_events (run_id, seq, at, item) VALUES (?1, ?2, ?3, ?4)",
        params![run_id, seq, at, serde_json::to_string(item)?],
    )?;
    Ok(RunEventRecord { run_id: run_id.to_string(), seq, at, item: item.clone() })
}

pub fn list_events(db: &Connection, run_id: &str) -> AppResult<Vec<RunEventRecord>> {
    let mut stmt = db.prepare("SELECT run_id, seq, at, item FROM run_events WHERE run_id = ?1 ORDER BY seq")?;
    let rows = stmt.query_map([run_id], |r| {
        let item: String = r.get(3)?;
        Ok(RunEventRecord {
            run_id: r.get(0)?,
            seq: r.get(1)?,
            at: r.get(2)?,
            item: serde_json::from_str(&item)
                .map_err(|e| rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, Box::new(e)))?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

// ------------------------------------------------------------------ thread

pub fn add_thread(
    db: &Connection,
    card_id: &str,
    run_id: Option<&str>,
    kind: ThreadKind,
    body: &str,
    report: Option<&AgentReport>,
) -> AppResult<ThreadEntry> {
    let id = new_id();
    let at = now();
    db.execute(
        "INSERT INTO card_thread (id, card_id, run_id, kind, body, report, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, card_id, run_id, enc(&kind), body, report.map(serde_json::to_string).transpose()?, at],
    )?;
    Ok(ThreadEntry {
        id,
        card_id: card_id.to_string(),
        run_id: run_id.map(str::to_string),
        kind,
        body: body.to_string(),
        report: report.cloned(),
        created_at: at,
    })
}

pub fn list_thread(db: &Connection, card_id: &str) -> AppResult<Vec<ThreadEntry>> {
    let mut stmt = db.prepare(
        "SELECT id, card_id, run_id, kind, body, report, created_at FROM card_thread WHERE card_id = ?1 ORDER BY created_at",
    )?;
    let rows = stmt.query_map([card_id], |r| {
        Ok(ThreadEntry {
            id: r.get(0)?,
            card_id: r.get(1)?,
            run_id: r.get(2)?,
            kind: dec(r.get(3)?)?,
            body: r.get(4)?,
            report: dec_json_opt(r.get(5)?)?,
            created_at: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

// ------------------------------------------------------------ card status

/// The runner's status change; none of the manual-move rules apply. The
/// card goes to the end of its new column.
pub fn set_card_status(db: &Connection, card_id: &str, status: CardStatus) -> AppResult<()> {
    let card = get_card(db, card_id)?;
    if card.status == status {
        return Ok(());
    }
    let pos: i32 = db.query_row(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM cards WHERE project_id = ?1 AND status = ?2",
        params![card.project_id, enc(&status)],
        |r| r.get(0),
    )?;
    db.execute(
        // Only Done cards are batched: leaving Done leaves the batch.
        "UPDATE cards SET status = ?1, position = ?2, batch_id = NULL, updated_at = ?3 WHERE id = ?4",
        params![enc(&status), pos, now(), card_id],
    )?;
    Ok(())
}

pub fn set_card_work(
    db: &Connection,
    card_id: &str,
    branch: Option<&str>,
    worktree_path: Option<&str>,
    session_id: Option<&str>,
) -> AppResult<()> {
    db.execute(
        "UPDATE cards SET branch = ?1, worktree_path = ?2, session_id = ?3, updated_at = ?4 WHERE id = ?5",
        params![branch, worktree_path, session_id, now(), card_id],
    )?;
    Ok(())
}

pub fn set_card_session(db: &Connection, card_id: &str, session_id: &str) -> AppResult<()> {
    db.execute("UPDATE cards SET session_id = ?1 WHERE id = ?2", params![session_id, card_id])?;
    Ok(())
}

// ---------------------------------------------------------------- settings

pub fn get_settings(db: &Connection) -> AppResult<Settings> {
    let get = |k: &str| -> AppResult<Option<String>> {
        Ok(db.query_row("SELECT value FROM settings WHERE key = ?1", [k], |r| r.get(0)).optional()?)
    };
    Ok(Settings {
        claude_path: get("claude_path")?.unwrap_or_default(),
        max_concurrent: get("max_concurrent")?.and_then(|v| v.parse().ok()).unwrap_or(4),
        close_to_tray: get("close_to_tray")?.and_then(|v| v.parse().ok()).unwrap_or(true),
        sound_on_review: get("sound_on_review")?.and_then(|v| v.parse().ok()).unwrap_or(true),
        sound_on_input: get("sound_on_input")?.and_then(|v| v.parse().ok()).unwrap_or(true),
    })
}

pub fn update_settings(db: &Connection, p: SettingsPatch) -> AppResult<Settings> {
    let set = |k: &str, v: String| -> AppResult<()> {
        db.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![k, v],
        )?;
        Ok(())
    };
    if let Some(v) = p.claude_path {
        set("claude_path", v.trim().to_string())?;
    }
    if let Some(v) = p.max_concurrent {
        if !(1..=32).contains(&v) {
            return Err(AppError::Invalid("Concurrent agents must be between 1 and 32.".into()));
        }
        set("max_concurrent", v.to_string())?;
    }
    if let Some(v) = p.close_to_tray {
        set("close_to_tray", v.to_string())?;
    }
    if let Some(v) = p.sound_on_review {
        set("sound_on_review", v.to_string())?;
    }
    if let Some(v) = p.sound_on_input {
        set("sound_on_input", v.to_string())?;
    }
    get_settings(db)
}

// ------------------------------------------------------------ merged work

pub fn set_merged_commit(db: &Connection, card_id: &str, sha: Option<&str>) -> AppResult<()> {
    db.execute("UPDATE cards SET merged_commit = ?1 WHERE id = ?2", params![sha, card_id])?;
    Ok(())
}

pub fn merged_commit(db: &Connection, card_id: &str) -> AppResult<Option<String>> {
    Ok(db.query_row("SELECT merged_commit FROM cards WHERE id = ?1", [card_id], |r| r.get(0)).optional()?.flatten())
}

// ------------------------------------------------------------- AI reviews

const REVIEW_COLS: &str =
    "id, card_id, status, summary, findings, model, usage, error, started_at, ended_at, checks, auto, not_merged";

fn review_row(r: &Row) -> rusqlite::Result<CardReview> {
    Ok(CardReview {
        id: r.get(0)?,
        card_id: r.get(1)?,
        status: dec(r.get(2)?)?,
        summary: r.get(3)?,
        findings: dec_json(r.get(4)?)?,
        checks: dec_json(r.get(10)?)?,
        auto: r.get(11)?,
        not_merged: r.get(12)?,
        model: r.get(5)?,
        usage: dec_json_opt(r.get(6)?)?,
        error: r.get(7)?,
        started_at: r.get(8)?,
        ended_at: r.get(9)?,
    })
}

/// A new review, running. `auto`: an Auto-review.
pub fn insert_review(db: &Connection, card_id: &str, model: &str, auto: bool) -> AppResult<CardReview> {
    let card = get_card(db, card_id)?;
    let id = new_id();
    db.execute(
        "INSERT INTO card_reviews (id, card_id, project_id, status, model, started_at, auto)
         VALUES (?1, ?2, ?3, 'running', ?4, ?5, ?6)",
        params![id, card_id, card.project_id, model, now(), auto],
    )?;
    get_review(db, &id)
}

pub fn get_review(db: &Connection, id: &str) -> AppResult<CardReview> {
    db.query_row(&format!("SELECT {REVIEW_COLS} FROM card_reviews WHERE id = ?1"), [id], review_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That review no longer exists.".into()))
}

/// The card's most recent review, if it has had one.
pub fn latest_review(db: &Connection, card_id: &str) -> AppResult<Option<CardReview>> {
    Ok(db
        .query_row(
            &format!("SELECT {REVIEW_COLS} FROM card_reviews WHERE card_id = ?1 ORDER BY started_at DESC, rowid DESC LIMIT 1"),
            [card_id],
            review_row,
        )
        .optional()?)
}

/// How a review ended. `summary`, `findings` and `checks` only for a
/// finished one; `not_merged` only for an Auto-review that didn't merge.
pub struct ReviewOutcome<'a> {
    pub status: ReviewStatus,
    pub summary: &'a str,
    pub findings: &'a [ReviewFinding],
    pub checks: &'a [ReviewCheck],
    pub not_merged: Option<&'a str>,
    pub usage: Option<&'a RunUsage>,
    pub error: Option<&'a str>,
}

pub fn finish_review(db: &Connection, id: &str, o: ReviewOutcome) -> AppResult<CardReview> {
    db.execute(
        "UPDATE card_reviews SET status = ?1, summary = ?2, findings = ?3, usage = COALESCE(?4, usage), error = ?5,
         ended_at = ?6, checks = ?7, not_merged = ?8 WHERE id = ?9",
        params![
            enc(&o.status),
            o.summary,
            serde_json::to_string(o.findings)?,
            o.usage.map(serde_json::to_string).transpose()?,
            o.error,
            now(),
            serde_json::to_string(o.checks)?,
            o.not_merged,
            id
        ],
    )?;
    get_review(db, id)
}

/// Say why an Auto-review that passed didn't merge after all (approving
/// failed, say on uncommitted changes in the project folder).
pub fn set_review_not_merged(db: &Connection, id: &str, not_merged: &str) -> AppResult<CardReview> {
    db.execute("UPDATE card_reviews SET not_merged = ?1 WHERE id = ?2", params![not_merged, id])?;
    get_review(db, id)
}

/// Reviews left running by a previous app session: their processes went with it.
pub fn sweep_orphaned_reviews(db: &Connection) -> AppResult<()> {
    db.execute(
        "UPDATE card_reviews SET status = 'failed', error = 'The app closed while this review was running.', ended_at = ?1
         WHERE status = 'running'",
        [now()],
    )?;
    Ok(())
}

/// Every review that reported usage, as usage records: reviews count toward
/// spend like runs do.
fn review_usage(db: &Connection, project_id: Option<&str>, since: f64) -> AppResult<Vec<UsageRecord>> {
    let mut stmt = db.prepare(
        "SELECT v.id, v.project_id, v.card_id, p.key || '-' || c.number, c.title, v.model, v.status, v.started_at, v.usage
         FROM card_reviews v JOIN cards c ON c.id = v.card_id JOIN projects p ON p.id = v.project_id
         WHERE v.usage IS NOT NULL AND v.started_at >= ?1 AND (?2 IS NULL OR v.project_id = ?2)",
    )?;
    let rows = stmt.query_map(params![since, project_id], |r| {
        let status: ReviewStatus = dec(r.get(6)?)?;
        let usage: Option<RunUsage> = dec_json_opt(r.get(8)?)?;
        let u = usage.unwrap_or_default();
        Ok(UsageRecord {
            run_id: r.get(0)?,
            project_id: r.get(1)?,
            card_id: r.get(2)?,
            card_code: r.get(3)?,
            card_title: r.get(4)?,
            model: r.get(5)?,
            status: match status {
                ReviewStatus::Running => RunStatus::Running,
                ReviewStatus::Done => RunStatus::Complete,
                ReviewStatus::Failed => RunStatus::Failed,
                ReviewStatus::Cancelled => RunStatus::Stopped,
            },
            started_at: r.get(7)?,
            cost_usd: u.cost_usd,
            input_tokens: u.input_tokens.saturating_add(u.cache_read_tokens).saturating_add(u.cache_write_tokens),
            output_tokens: u.output_tokens,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

// ------------------------------------------------------------ other spend

/// Where a Claude call that isn't a card's run or review came from.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum SpendSource {
    CardMaker,
    Ask,
    ProfileMaker,
    Resolve,
}

impl SpendSource {
    fn key(self) -> &'static str {
        match self {
            Self::CardMaker => "card_maker",
            Self::Ask => "ask",
            Self::ProfileMaker => "profile_maker",
            Self::Resolve => "resolve",
        }
    }

    /// How the Usage tab names it.
    fn label(key: &str) -> &'static str {
        match key {
            "card_maker" => "Card Maker",
            "ask" => "Ask",
            "profile_maker" => "Profile Maker",
            _ => "Resolve with AI",
        }
    }
}

/// Record what a Claude call cost against the project, from its `result`
/// event. A result that says nothing about cost isn't recorded.
pub fn record_spend(
    db: &Connection,
    project_id: &str,
    source: SpendSource,
    model: &str,
    result: &serde_json::Value,
) -> AppResult<()> {
    if result["total_cost_usd"].as_f64().is_none() {
        return Ok(());
    }
    let usage = crate::stream::usage_of(result);
    db.execute(
        "INSERT INTO spend_entries (id, project_id, source, model, usage, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![new_id(), project_id, source.key(), model, serde_json::to_string(&usage)?, now()],
    )?;
    Ok(())
}

/// Every recorded call as usage records, with no card: the title says where
/// it came from.
fn spend_usage(db: &Connection, project_id: Option<&str>, since: f64) -> AppResult<Vec<UsageRecord>> {
    let mut stmt = db.prepare(
        "SELECT id, project_id, source, model, usage, created_at FROM spend_entries
         WHERE created_at >= ?1 AND (?2 IS NULL OR project_id = ?2)",
    )?;
    let rows = stmt.query_map(params![since, project_id], |r| {
        let source: String = r.get(2)?;
        let usage: Option<RunUsage> = dec_json_opt(r.get(4)?)?;
        let u = usage.unwrap_or_default();
        Ok(UsageRecord {
            run_id: r.get(0)?,
            project_id: r.get(1)?,
            card_id: String::new(),
            card_code: String::new(),
            card_title: SpendSource::label(&source).to_string(),
            model: r.get(3)?,
            status: RunStatus::Complete,
            started_at: r.get(5)?,
            cost_usd: u.cost_usd,
            input_tokens: u.input_tokens.saturating_add(u.cache_read_tokens).saturating_add(u.cache_write_tokens),
            output_tokens: u.output_tokens,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

// ------------------------------------------------------------------ usage

/// Usage of every run, AI review and other Claude call that reported it,
/// started at or after `since` (ms).
pub fn usage_records(db: &Connection, since: f64) -> AppResult<Vec<UsageRecord>> {
    let mut records: Vec<UsageRecord> = list_runs(db, None, i32::MAX)?
        .into_iter()
        .filter(|r| r.started_at >= since)
        .filter_map(|r| {
            let u = r.usage?;
            Some(UsageRecord {
                run_id: r.id,
                project_id: r.project_id,
                card_id: r.card_id,
                card_code: r.card_code,
                card_title: r.card_title,
                model: r.model,
                status: r.status,
                started_at: r.started_at,
                cost_usd: u.cost_usd,
                input_tokens: u.input_tokens.saturating_add(u.cache_read_tokens).saturating_add(u.cache_write_tokens),
                output_tokens: u.output_tokens,
            })
        })
        .collect();
    records.extend(review_usage(db, None, since)?);
    records.extend(spend_usage(db, None, since)?);
    records.sort_by(|a, b| b.started_at.total_cmp(&a.started_at));
    Ok(records)
}

/// What a project's runs, AI reviews, Card Maker, Ask, Profile Maker and
/// Resolve calls have cost, all time.
pub fn project_spend(db: &Connection, project_id: &str) -> AppResult<f64> {
    let runs: f64 = list_runs(db, Some(project_id), i32::MAX)?.iter().filter_map(|r| r.usage.as_ref()).map(|u| u.cost_usd).sum();
    let reviews: f64 = review_usage(db, Some(project_id), f64::MIN)?.iter().map(|r| r.cost_usd).sum();
    let other: f64 = spend_usage(db, Some(project_id), f64::MIN)?.iter().map(|r| r.cost_usd).sum();
    Ok(runs + reviews + other)
}
