//! The AI reviewer: its prompt, its answer, and saved reviews.

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::reviewer::parse_findings;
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
    run_store::finish_review(db, id, ReviewOutcome { status, summary: "Two problems.", findings, usage, error: None }).unwrap()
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
    assert!(p.contains("- Dash covers 3 units"));
    assert!(p.contains("`git diff abc123`"));
    assert!(p.contains("- Assets/Dash.cs (added, +40 -0)"));
}

#[test]
fn findings_are_tidied() {
    let answer = json!({
        "summary": "One bug.",
        "findings": [
            { "file": "src\\dash.rs", "line": 12, "issue": " Unwraps a missing key. " },
            { "file": "", "issue": "No tests for the new path." },
            { "file": "a.rs", "line": 0, "issue": "Line zero is no line." },
            { "file": "b.rs", "issue": "   " }
        ]
    });
    let f = parse_findings(&answer);
    assert_eq!(
        f,
        vec![
            ReviewFinding { file: "src/dash.rs".into(), line: Some(12), issue: "Unwraps a missing key.".into() },
            ReviewFinding { file: "".into(), line: None, issue: "No tests for the new path.".into() },
            ReviewFinding { file: "a.rs".into(), line: None, issue: "Line zero is no line.".into() },
        ]
    );
    assert!(parse_findings(&json!({ "summary": "Nothing found." })).is_empty());
}

#[test]
fn the_latest_review_is_saved_and_loaded() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    assert!(run_store::latest_review(&db, &card.id).unwrap().is_none());

    let first = run_store::insert_review(&db, &card.id, "sonnet").unwrap();
    assert_eq!((first.status, first.findings.len(), first.ended_at), (ReviewStatus::Running, 0, None));
    finish(&db, &first.id, ReviewStatus::Done, &[], Some(&used(0.05)));

    let second = run_store::insert_review(&db, &card.id, "sonnet").unwrap();
    let findings = vec![ReviewFinding { file: "src/dash.rs".into(), line: Some(3), issue: "Debug print left in.".into() }];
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
    let review = run_store::insert_review(&db, &card.id, "sonnet").unwrap();
    finish(&db, &review.id, ReviewStatus::Done, &[], Some(&used(0.10)));
    // Cancelled before it reported usage: nothing to count.
    let cancelled = run_store::insert_review(&db, &card.id, "sonnet").unwrap();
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
    let r = run_store::insert_review(&db, &card.id, "sonnet").unwrap();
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
    let review = run_store::insert_review(&db, &card.id, "sonnet").unwrap();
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
