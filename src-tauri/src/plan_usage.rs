//! Subscription usage at launch, before any agent has run.
//!
//! Runs report usage in their `rate_limit_event`s, but until one runs the
//! Usage and Agents screens had nothing to show. `claude -p /usage` answers
//! locally (no model call, no cost) with the same windows as text:
//!
//! ```text
//! Current session: 12% used · resets Oct 9, 2:19am (Europe/London)
//! Current week (all models): 33% used · resets Oct 13, 2:59am (Europe/London)
//! ```
//!
//! Times are in the machine's own time zone, the one this app runs in.

use std::path::Path;
use std::process::{Command, Stdio};

use chrono::{DateTime, Datelike, Local, NaiveDate, NaiveTime, TimeZone};
use tauri::{AppHandle, Manager};
use tauri_specta::Event;

use crate::commands::AppState;
use crate::models::{RateLimit, RateLimitChanged, UsageWindow};
use crate::{run_store, runner};

/// Fetch usage in the background and publish it, unless a run got there first.
pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let Ok(settings) = state.db().and_then(|db| run_store::get_settings(&db)) else { return };
        let Ok(claude) = runner::resolve_claude(&settings) else { return };
        let Some(limit) = fetch(&claude, &state.data_dir) else { return };
        let Ok(mut latest) = state.runner.rate_limit.lock() else { return };
        if latest.is_none() {
            *latest = Some(limit.clone());
            drop(latest);
            let _ = RateLimitChanged(limit).emit(&app);
        }
    });
}

fn fetch(claude: &Path, dir: &Path) -> Option<RateLimit> {
    let mut cmd = Command::new(claude);
    cmd.current_dir(dir)
        .args(["-p", "/usage", "--output-format", "json"])
        // The subscription's usage: the CLI's own login, never a stray key.
        .env_remove("ANTHROPIC_API_KEY")
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().ok()?;
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    parse(json["result"].as_str()?, Local::now())
}

/// The session (5-hour) and weekly windows from `/usage`'s text. None when it
/// has neither (signed out, or billed to an API key).
pub fn parse(text: &str, now: DateTime<Local>) -> Option<RateLimit> {
    let mut limit = RateLimit { status: "allowed".into(), five_hour: None, seven_day: None };
    for line in text.lines().map(str::trim) {
        let slot = if line.starts_with("Current session") {
            &mut limit.five_hour
        } else if line.starts_with("Current week (all models)") {
            &mut limit.seven_day
        } else {
            continue;
        };
        *slot = window(line, now);
    }
    (limit.five_hour.is_some() || limit.seven_day.is_some()).then_some(limit)
}

/// `…: 33% used · resets Oct 13, 2:59am (Europe/London)`
fn window(line: &str, now: DateTime<Local>) -> Option<UsageWindow> {
    let after = line.split_once(": ")?.1;
    let pct: f64 = after.split_once('%')?.0.trim().parse().ok()?;
    let resets_at = after.split_once("resets ").and_then(|(_, r)| reset(r, now)).map(|t| t.timestamp() as f64).unwrap_or(0.0);
    Some(UsageWindow { utilization: pct / 100.0, resets_at })
}

/// `Oct 13, 2:59am (Europe/London)` or `2:59am (Europe/London)` (today).
fn reset(text: &str, now: DateTime<Local>) -> Option<DateTime<Local>> {
    let text = text.split(" (").next()?.trim();
    let (date, time) = match text.rsplit_once(", ") {
        Some((d, t)) => (Some(d), t),
        None => (None, text),
    };
    let time = parse_time(time)?;
    let today = now.date_naive();
    let day = match date {
        None => today,
        Some(d) => {
            let (month, day) = d.split_once(' ')?;
            let month = MONTHS.iter().position(|m| month.starts_with(m))? as u32 + 1;
            let day: u32 = day.trim().parse().ok()?;
            // No year given: this year, unless that's well past (a reset in early January).
            let this_year = NaiveDate::from_ymd_opt(today.year(), month, day)?;
            if this_year < today - chrono::Duration::days(1) {
                NaiveDate::from_ymd_opt(today.year() + 1, month, day)?
            } else {
                this_year
            }
        }
    };
    Local.from_local_datetime(&day.and_time(time)).earliest()
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// `2:59am`, `3am`, `14:00`.
fn parse_time(t: &str) -> Option<NaiveTime> {
    let t = t.trim().to_ascii_lowercase();
    let (clock, pm) = match (t.strip_suffix("am"), t.strip_suffix("pm")) {
        (Some(c), _) => (c, Some(false)),
        (_, Some(c)) => (c, Some(true)),
        _ => (t.as_str(), None),
    };
    let (h, m) = match clock.trim().split_once(':') {
        Some((h, m)) => (h.parse::<u32>().ok()?, m.parse::<u32>().ok()?),
        None => (clock.trim().parse::<u32>().ok()?, 0),
    };
    let h = match pm {
        Some(true) if h < 12 => h + 12,
        Some(false) if h == 12 => 0,
        _ => h,
    };
    NaiveTime::from_hms_opt(h, m, 0)
}
