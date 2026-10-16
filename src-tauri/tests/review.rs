//! The AI reviewer: its prompt, its answer, and saved reviews.

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::reviewer::{not_merged, parse_checks, parse_findings, tick_passed};
use hitbox_factory_lib::run_store::{self, NewRun, ReviewOutcome};
use hitbox_factory_lib::store::*;
use rusqlite::Connection;
use serde_json::json;

fn setup(db: &Connection) -> (Project, Card) {
    let p = create_project(
        db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    let c = create_card(
        db,
        &p.id,
        NewCard {
            title: "Dash ability".into(),
            kind: None,
            priority: None,
            prompt: Some("Add a dash on Shift.".into()),
            details: None,
            acceptance: Some(vec![ChecklistItem { id: "a".into(), text: "Dash covers 3 units".into(), done: false }]),
            tags: None,
            checkpoint_id: None,
            depends_on: None,
            model: None,
            effort: None,
            use_worktree: None,
            budget_usd: None,
            status: None,
        },
    )
    .unwrap();
    (p, c)
}

fn used(cost: f64) -> RunUsage {
    RunUsage { cost_usd: cost, input_tokens: 10, output_tokens: 20, ..Default::default() }
}

fn finish(db: &Connection, id: &str, status: ReviewStatus, findings: &[ReviewFinding], usage: Option<&RunUsage>) -> CardReview {
    run_store::finish_review(db, id, ReviewOutcome { status, summary: "Two problems.", findings, checks: &[], not_merged: None, usage, error: None }).unwrap()
}

#[test]
fn extra_instructions_are_appended_to_the_reviewer_rules() {
    let plain = prompt::reviewer_rules("");
    assert!(plain.contains("independent"));
    assert!(plain.contains("Dead code"));
    assert!(!plain.contains("as the project asks"), "no extra section without instructions");
    assert_eq!(prompt::reviewer_rules("   \n"), plain, "blank instructions add nothing");

    let extra = prompt::reviewer_rules("  Check for SQL injection.\nFlag any new dependency.  ");
    assert!(extra.starts_with(&plain));
    assert!(extra.ends_with("as the project asks:\nCheck for SQL injection.\nFlag any new dependency."));
}

#[test]
fn the_reviewer_prompt_names_the_card_and_where_its_changes_are() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let changes = CardDiff {
        source: DiffSource::Worktree,
        base: "main".into(),
        branch: Some("factory/fgt-1".into()),
        commits: vec![],
        files: vec![FileDiff {
            path: "Assets/Dash.cs".into(),
            old_path: None,
            change: FileChange::Added,
            additions: 40,
            deletions: 0,
            binary: false,
            truncated: false,
            hunks: vec![],
        }],
        additions: 40,
        deletions: 0,
        uncommitted: false,
    };
    let p = prompt::reviewer_prompt(&card, "main", "abc123", &changes);
    assert!(p.contains("FGT-1: Dash ability"));
    assert!(p.contains("Add a dash on Shift."));
    assert!(p.contains("1. Dash covers 3 units"));
    assert!(p.contains("Judge each acceptance criterion too."));
    assert!(p.contains("`git diff abc123`"));
    assert!(p.contains("- Assets/Dash.cs (added, +40 -0)"));
}

#[test]
fn findings_are_tidied() {
    let answer = json!({
        "summary": "One bug.",
        "findings": [
            { "file": "src\\dash.rs", "line": 12, "issue": " Unwraps a missing key. ", "blocking": true },
            { "file": "", "issue": "No tests for the new path." },
            { "file": "a.rs", "line": 0, "issue": "Line zero is no line." },
            { "file": "b.rs", "issue": "   " }
        ]
    });
    let f = parse_findings(&answer);
    assert_eq!(
        f,
        vec![
            ReviewFinding { file: "src/dash.rs".into(), line: Some(12), issue: "Unwraps a missing key.".into(), blocking: true },
            ReviewFinding { file: "".into(), line: None, issue: "No tests for the new path.".into(), blocking: false },
            ReviewFinding { file: "a.rs".into(), line: None, issue: "Line zero is no line.".into(), blocking: false },
        ]
    );
    assert!(parse_findings(&json!({ "summary": "Nothing found." })).is_empty());
}

fn item(id: &str, text: &str) -> ChecklistItem {
    ChecklistItem { id: id.into(), text: text.into(), done: false }
}

fn check(id: &str, passed: bool) -> ReviewCheck {
    ReviewCheck { item_id: id.into(), text: format!("Item {id}"), passed, reason: "Because.".into() }
}

fn finding(blocking: bool) -> ReviewFinding {
    ReviewFinding { file: "a.rs".into(), line: None, issue: "Something.".into(), blocking }
}

#[test]
fn acceptance_verdicts_are_matched_to_the_numbered_items() {
    let (a, b, c) = (item("a", " Dash covers 3 units "), item("b", "Cooldown of 1s"), item("c", "Plays a sound"));
    let answer = json!({
        "summary": "Mostly there.",
        "findings": [],
        "checks": [
            { "item": 2, "passed": false, "reason": " No cooldown at all. " },
            { "item": 1, "passed": true, "reason": "Dash.cs moves 3 units." },
            { "item": 1, "passed": false, "reason": "A repeat is ignored." },
            { "item": 9, "passed": true, "reason": "No such item." }
        ]
    });
    let checks = parse_checks(&answer, &[&a, &b, &c]);
    assert_eq!(
        checks,
        vec![
            ReviewCheck {
                item_id: "a".into(),
                text: "Dash covers 3 units".into(),
                passed: true,
                reason: "Dash.cs moves 3 units.".into()
            },
            ReviewCheck { item_id: "b".into(), text: "Cooldown of 1s".into(), passed: false, reason: "No cooldown at all.".into() },
            ReviewCheck {
                item_id: "c".into(),
                text: "Plays a sound".into(),
                passed: false,
                reason: "The reviewer didn't judge this one.".into()
            },
        ]
    );
    assert!(parse_checks(&json!({ "summary": "Fine." }), &[]).is_empty());
    assert!(!parse_checks(&json!({ "summary": "Fine." }), &[&a])[0].passed, "no verdict is a fail");
}

#[test]
fn blank_acceptance_items_are_not_judged() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let card = update_card(
        &db,
        &card.id,
        CardPatch { acceptance: Some(vec![item("x", "  "), item("a", "Dash covers 3 units")]), ..Default::default() },
    )
    .unwrap();
    let items = prompt::acceptance_items(&card);
    assert_eq!(items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["a"]);
}

#[test]
fn auto_review_merges_only_when_every_check_passes_and_nothing_blocks() {
    let done = ReviewStatus::Done;
    assert_eq!(not_merged(done, &[check("a", true), check("b", true)], &[]), None);
    assert_eq!(not_merged(done, &[check("a", true)], &[finding(false)]), None, "cleanups don't block");
    assert_eq!(not_merged(done, &[check("a", true), check("b", false)], &[]).as_deref(), Some("Not merged: 1 check failed."));
    assert_eq!(
        not_merged(done, &[check("a", false), check("b", false)], &[finding(true)]).as_deref(),
        Some("Not merged: 2 checks failed, 1 serious problem found.")
    );
    assert_eq!(
        not_merged(done, &[check("a", true)], &[finding(true), finding(true)]).as_deref(),
        Some("Not merged: 2 serious problems found.")
    );
    assert_eq!(not_merged(done, &[], &[]).as_deref(), Some("Not merged: this card has no checks to verify."));
    // Cancelled, failed or cut short by the app closing: never merges.
    let all_pass = [check("a", true)];
    assert_eq!(not_merged(ReviewStatus::Cancelled, &all_pass, &[]).as_deref(), Some("Not merged: cancelled."));
    assert!(not_merged(ReviewStatus::Failed, &all_pass, &[]).is_some());
    assert!(not_merged(ReviewStatus::Running, &all_pass, &[]).is_some());
}

#[test]
fn an_auto_review_saves_its_checks_and_why_it_did_not_merge() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let r = run_store::insert_review(&db, &card.id, "sonnet", true).unwrap();
    assert!(r.auto);
    let checks = vec![check("a", false)];
    let saved = run_store::finish_review(
        &db,
        &r.id,
        ReviewOutcome {
            status: ReviewStatus::Done,
            summary: "Close.",
            findings: &[finding(true)],
            checks: &checks,
            not_merged: Some("Not merged: 1 check failed."),
            usage: None,
            error: None,
        },
    )
    .unwrap();
    let latest = run_store::latest_review(&db, &card.id).unwrap().unwrap();
    assert_eq!(latest, saved);
    assert_eq!(latest.checks, checks);
    assert!(latest.findings[0].blocking);
    assert_eq!(latest.not_merged.as_deref(), Some("Not merged: 1 check failed."));

    // A plain review has none of that.
    let plain = run_store::insert_review(&db, &card.id, "sonnet", false).unwrap();
    assert!(!plain.auto && plain.checks.is_empty() && plain.not_merged.is_none());
}

#[test]
fn the_auto_review_setting_is_saved_and_off_by_default() {
    let db = open_in_memory().unwrap();
    let (p, _) = setup(&db);
    assert!(!p.auto_review);
    let p = update_project(&db, &p.id, ProjectPatch { auto_review: Some(true), ..Default::default() }).unwrap();
    assert!(p.auto_review);
    assert!(get_project(&db, &p.id).unwrap().auto_review);
    // Other changes leave it be.
    let p = update_project(&db, &p.id, ProjectPatch { favourite: Some(true), ..Default::default() }).unwrap();
    assert!(p.auto_review);
}

#[test]
fn a_passed_auto_review_that_could_not_merge_says_why() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let r = run_store::insert_review(&db, &card.id, "sonnet", true).unwrap();
    let saved = run_store::set_review_not_merged(&db, &r.id, "Not merged. The project folder has uncommitted changes.").unwrap();
    assert_eq!(saved.not_merged.as_deref(), Some("Not merged. The project folder has uncommitted changes."));
}

#[test]
fn findings_saved_before_blocking_existed_still_load() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let r = run_store::insert_review(&db, &card.id, "sonnet", false).unwrap();
    db.execute("UPDATE card_reviews SET findings = ?1 WHERE id = ?2", [r#"[{"file":"a.rs","line":null,"issue":"Old."}]"#, &r.id])
        .unwrap();
    let r = run_store::get_review(&db, &r.id).unwrap();
    assert_eq!(r.findings, vec![ReviewFinding { file: "a.rs".into(), line: None, issue: "Old.".into(), blocking: false }]);
}

#[test]
fn the_latest_review_is_saved_and_loaded() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    assert!(run_store::latest_review(&db, &card.id).unwrap().is_none());

    let first = run_store::insert_review(&db, &card.id, "sonnet", false).unwrap();
    assert_eq!((first.status, first.findings.len(), first.ended_at), (ReviewStatus::Running, 0, None));
    finish(&db, &first.id, ReviewStatus::Done, &[], Some(&used(0.05)));

    let second = run_store::insert_review(&db, &card.id, "sonnet", false).unwrap();
    let findings = vec![ReviewFinding { file: "src/dash.rs".into(), line: Some(3), issue: "Debug print left in.".into(), blocking: false }];
    finish(&db, &second.id, ReviewStatus::Done, &findings, Some(&used(0.07)));

    let latest = run_store::latest_review(&db, &card.id).unwrap().expect("a review");
    assert_eq!(latest.id, second.id);
    assert_eq!(latest.status, ReviewStatus::Done);
    assert_eq!(latest.summary, "Two problems.");
    assert_eq!(latest.findings, findings);
    assert_eq!(latest.model, "sonnet");
    assert_eq!(latest.usage.as_ref().map(|u| u.cost_usd), Some(0.07));
    assert!(latest.ended_at.is_some());
}

#[test]
fn reviews_count_toward_spend_but_not_runs() {
    let db = open_in_memory().unwrap();
    let (project, card) = setup(&db);
    let run = run_store::insert_run(
        &db,
        NewRun {
            card_id: &card.id,
            project_id: &project.id,
            kind: RunKind::Initial,
            model: "haiku",
            effort: "high",
            prompt: "p",
            session_id: None,
        },
    )
    .unwrap();
    run_store::finish_run(&db, &run.id, RunStatus::Complete, Some(&used(0.25)), None, None).unwrap();
    let review = run_store::insert_review(&db, &card.id, "sonnet", false).unwrap();
    finish(&db, &review.id, ReviewStatus::Done, &[], Some(&used(0.10)));
    // Cancelled before it reported usage: nothing to count.
    let cancelled = run_store::insert_review(&db, &card.id, "sonnet", false).unwrap();
    finish(&db, &cancelled.id, ReviewStatus::Cancelled, &[], None);

    assert!((run_store::project_spend(&db, &project.id).unwrap() - 0.35).abs() < 1e-9);
    let records = run_store::usage_records(&db, 0.0).unwrap();
    assert_eq!(records.len(), 2);
    let r = records.iter().find(|r| r.run_id == review.id).expect("the review's usage");
    assert_eq!((r.card_code.as_str(), r.model.as_str(), r.status), ("FGT-1", "sonnet", RunStatus::Complete));
    assert_eq!(run_store::list_card_runs(&db, &card.id).unwrap().len(), 1, "a review isn't one of the card's runs");
}

#[test]
fn reviews_left_running_are_failed_on_start() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let r = run_store::insert_review(&db, &card.id, "sonnet", false).unwrap();
    run_store::sweep_orphaned_reviews(&db).unwrap();
    let r = run_store::get_review(&db, &r.id).unwrap();
    assert_eq!(r.status, ReviewStatus::Failed);
    assert!(r.error.unwrap().contains("app closed"));
}

#[test]
fn review_instructions_are_saved_trimmed() {
    let db = open_in_memory().unwrap();
    let (p, _) = setup(&db);
    assert_eq!(p.review_instructions, "");
    let p = update_project(
        &db,
        &p.id,
        ProjectPatch { review_instructions: Some("  Flag any new dependency.\n".into()), ..Default::default() },
    )
    .unwrap();
    assert_eq!(p.review_instructions, "Flag any new dependency.");
    assert_eq!(get_project(&db, &p.id).unwrap().review_instructions, "Flag any new dependency.");
}

#[test]
fn other_claude_calls_count_toward_spend_and_usage() {
    use hitbox_factory_lib::run_store::{record_spend, SpendSource};
    let db = open_in_memory().unwrap();
    let (project, card) = setup(&db);
    let run = run_store::insert_run(
        &db,
        NewRun {
            card_id: &card.id,
            project_id: &project.id,
            kind: RunKind::Initial,
            model: "haiku",
            effort: "high",
            prompt: "p",
            session_id: None,
        },
    )
    .unwrap();
    run_store::finish_run(&db, &run.id, RunStatus::Complete, Some(&used(0.25)), None, None).unwrap();
    let review = run_store::insert_review(&db, &card.id, "sonnet", false).unwrap();
    finish(&db, &review.id, ReviewStatus::Done, &[], Some(&used(0.10)));

    let result =
        |cost: f64| json!({ "type": "result", "total_cost_usd": cost, "usage": { "input_tokens": 5, "output_tokens": 7 } });
    for (source, cost) in [
        (SpendSource::CardMaker, 0.01),
        (SpendSource::Ask, 0.02),
        (SpendSource::ProfileMaker, 0.04),
        (SpendSource::Resolve, 0.08),
    ] {
        record_spend(&db, &project.id, source, "sonnet", &result(cost)).unwrap();
    }
    // No cost in the event: nothing to record.
    record_spend(&db, &project.id, SpendSource::Ask, "sonnet", &json!({ "type": "result" })).unwrap();

    assert!((run_store::project_spend(&db, &project.id).unwrap() - 0.50).abs() < 1e-9);
    let records = run_store::usage_records(&db, 0.0).unwrap();
    assert_eq!(records.len(), 6);
    let titles: Vec<&str> = records.iter().filter(|r| r.card_id.is_empty()).map(|r| r.card_title.as_str()).collect();
    for t in ["Card Maker", "Ask", "Profile Maker", "Resolve with AI"] {
        assert!(titles.contains(&t), "{t} is listed");
    }
}

#[test]
fn passed_items_are_ticked_and_failed_ones_left_alone() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let mut ticked = item("t", "Already ticked");
    ticked.done = true;
    update_card(
        &db,
        &card.id,
        CardPatch { acceptance: Some(vec![item("a", "Dash"), item("b", "Cooldown"), ticked]), ..Default::default() },
    )
    .unwrap();
    tick_passed(&db, &card.id, &[check("a", true), check("b", false), check("t", false)]).unwrap();
    let done: Vec<bool> = get_card(&db, &card.id).unwrap().acceptance.iter().map(|a| a.done).collect();
    assert_eq!(done, [true, false, true]);
}
