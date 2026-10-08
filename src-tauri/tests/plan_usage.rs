//! Reading `claude -p /usage`'s text into usage windows.

use chrono::{Local, TimeZone};
use hitbox_factory_lib::plan_usage::parse;

const SAMPLE: &str = "You are currently using your subscription to power your Claude Code usage

Current session: 12% used · resets Oct 9, 2:19am (Europe/London)
Current week (all models): 33% used · resets Oct 13, 2:59am (Europe/London)
Current week (Fable): 0% used · resets Oct 13, 3am (Europe/London)

What's contributing to your limits usage?";

#[test]
fn reads_session_and_week() {
    let now = Local.with_ymd_and_hms(2026, 10, 8, 23, 0, 0).unwrap();
    let limit = parse(SAMPLE, now).unwrap();
    let five = limit.five_hour.unwrap();
    let week = limit.seven_day.unwrap();
    assert_eq!(five.utilization, 0.12);
    assert_eq!(week.utilization, 0.33);
    assert_eq!(five.resets_at, Local.with_ymd_and_hms(2026, 10, 9, 2, 19, 0).unwrap().timestamp() as f64);
    assert_eq!(week.resets_at, Local.with_ymd_and_hms(2026, 10, 13, 2, 59, 0).unwrap().timestamp() as f64);
}

#[test]
fn time_only_means_today_and_january_rolls_the_year() {
    let now = Local.with_ymd_and_hms(2026, 12, 30, 9, 0, 0).unwrap();
    let text = "Current session: 50% used · resets 1pm (Europe/London)\nCurrent week (all models): 90% used · resets Jan 2, 12am (Europe/London)";
    let limit = parse(text, now).unwrap();
    assert_eq!(limit.five_hour.unwrap().resets_at, Local.with_ymd_and_hms(2026, 12, 30, 13, 0, 0).unwrap().timestamp() as f64);
    assert_eq!(limit.seven_day.unwrap().resets_at, Local.with_ymd_and_hms(2027, 1, 2, 0, 0, 0).unwrap().timestamp() as f64);
}

#[test]
fn nothing_to_read_is_none() {
    let now = Local::now();
    assert!(parse("You are currently using an API key.", now).is_none());
    // A reset it can't read still gives the percentage.
    let limit = parse("Current session: 7% used · resets soon", now).unwrap();
    assert_eq!(limit.five_hour.unwrap().resets_at, 0.0);
}
