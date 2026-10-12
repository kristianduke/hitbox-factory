//! Run bookkeeping and prompt assembly.

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::prompt::{self, PriorWork};
use hitbox_factory_lib::run_store::{self, NewRun};
use hitbox_factory_lib::store::*;
use rusqlite::Connection;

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
            details: Some("Use the new Input System.".into()),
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

fn run(db: &Connection, c: &Card) -> Run {
    run_store::insert_run(
        db,
        NewRun {
            card_id: &c.id,
            project_id: &c.project_id,
            kind: RunKind::Initial,
            model: "haiku",
            effort: "high",
            prompt: "p",
            session_id: None,
        },
    )
    .unwrap()
}

#[test]
fn a_run_records_report_usage_and_events() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let r = run(&db, &card);
    assert_eq!((r.status, r.card_code.as_str()), (RunStatus::Running, "FGT-1"));

    run_store::append_event(&db, &r.id, 0, &TranscriptItem::Text { text: "Working on it.".into() }).unwrap();
    run_store::append_event(&db, &r.id, 1, &TranscriptItem::Notice { text: "x".into(), is_error: false }).unwrap();
    assert_eq!(run_store::list_events(&db, &r.id).unwrap().len(), 2);

    let report = AgentReport {
        status: ReportStatus::Complete,
        summary: "Added Dash.cs.".into(),
        questions: vec![],
        testing_notes: Some("Press Shift.".into()),
        follow_ups: vec![],
    };
    let usage = RunUsage { cost_usd: 0.12, output_tokens: 900, num_turns: 6, ..Default::default() };
    let done = run_store::finish_run(&db, &r.id, RunStatus::Complete, Some(&usage), Some(&report), None).unwrap();
    assert_eq!(done.status, RunStatus::Complete);
    assert_eq!(done.usage.unwrap().cost_usd, 0.12);
    assert_eq!(done.report.unwrap().testing_notes.as_deref(), Some("Press Shift."));
    assert!(done.ended_at.is_some());

    assert_eq!(run_store::list_runs(&db, None, 10).unwrap().len(), 1);
    assert_eq!(run_store::list_runs(&db, Some("other-project"), 10).unwrap().len(), 0);
}

#[test]
fn runner_status_changes_bypass_the_manual_rules() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    // A person can't drag into Running; the runner can.
    run_store::set_card_status(&db, &card.id, CardStatus::Running).unwrap();
    assert_eq!(get_card(&db, &card.id).unwrap().status, CardStatus::Running);
    run_store::set_card_status(&db, &card.id, CardStatus::Review).unwrap();
    assert_eq!(get_card(&db, &card.id).unwrap().status, CardStatus::Review);
}

#[test]
fn startup_sweep_settles_orphaned_runs() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let r = run(&db, &card);
    run_store::set_card_status(&db, &card.id, CardStatus::Running).unwrap();

    let swept = run_store::sweep_orphaned_runs(&db).unwrap();
    assert_eq!(swept.len(), 1);
    assert_eq!(run_store::get_run(&db, &r.id).unwrap().status, RunStatus::Stopped);
    assert_eq!(get_card(&db, &card.id).unwrap().status, CardStatus::NeedsInput);
    let thread = run_store::list_thread(&db, &card.id).unwrap();
    assert!(thread[0].body.contains("app closed"));
}

#[test]
fn settings_default_and_validate() {
    let db = open_in_memory().unwrap();
    let s = run_store::get_settings(&db).unwrap();
    assert_eq!((s.claude_path.as_str(), s.max_concurrent), ("", 4));
    let s = run_store::update_settings(&db, SettingsPatch { max_concurrent: Some(8), ..Default::default() }).unwrap();
    assert_eq!(s.max_concurrent, 8);
    assert!(run_store::update_settings(&db, SettingsPatch { max_concurrent: Some(0), ..Default::default() }).is_err());
}

#[test]
fn sounds_default_on_and_persist() {
    let db = open_in_memory().unwrap();
    let s = run_store::get_settings(&db).unwrap();
    assert!(s.sound_on_review && s.sound_on_input);
    let s = run_store::update_settings(&db, SettingsPatch { sound_on_review: Some(false), ..Default::default() }).unwrap();
    assert!(!s.sound_on_review && s.sound_on_input);
    let s = run_store::get_settings(&db).unwrap();
    assert!(!s.sound_on_review && s.sound_on_input);
}

#[test]
fn close_to_tray_defaults_on_and_persists() {
    let db = open_in_memory().unwrap();
    assert!(run_store::get_settings(&db).unwrap().close_to_tray);
    let s = run_store::update_settings(&db, SettingsPatch { close_to_tray: Some(false), ..Default::default() }).unwrap();
    assert!(!s.close_to_tray);
    // Untouched by a patch that doesn't mention it.
    let s = run_store::update_settings(&db, SettingsPatch { max_concurrent: Some(3), ..Default::default() }).unwrap();
    assert!(!s.close_to_tray);
}

#[test]
fn initial_prompt_has_everything_the_agent_needs() {
    let db = open_in_memory().unwrap();
    let (mut project, card) = setup(&db);
    project.brief = "A 2D fighter in Unity 6.".into();
    let cp = create_checkpoint(
        &db,
        &project.id,
        NewCheckpoint { name: "Combat".into(), description: Some("Attacks exist.".into()), after_checkpoint_id: None },
    )
    .unwrap();
    let prior = vec![PriorWork {
        checkpoint: "Movement".into(),
        description: "Walking and running.".into(),
        cards: vec![("FGT-0".into(), "Walk".into(), Some("Added CharacterController movement.\n\nMore detail.".into()))],
    }];
    let deps = vec![("FGT-2".to_string(), "Stamina bar".to_string(), Some("Added a stamina meter.".to_string()))];
    let p = prompt::initial_prompt(&project, &card, Some(&cp), &prior, &deps, Some("C:/data/attachments/x"));

    for needle in [
        "A 2D fighter in Unity 6.",
        "# Card FGT-1: Dash ability",
        "Checkpoint: Combat: Attacks exist.",
        "Add a dash on Shift.",
        "## Details",
        "- Dash covers 3 units",
        "## Already built",
        "- FGT-0 Walk: Added CharacterController movement.",
        "This card depends on these cards",
        "- FGT-2 Stamina bar: Added a stamina meter.",
    ] {
        assert!(p.contains(needle), "missing {needle:?} in:\n{p}");
    }
    assert!(!p.contains("More detail."), "prior summaries are trimmed to their first paragraph");
    assert!(!p.contains("## Attachments"), "no attachments, no section");

    let rules = prompt::working_rules(&project, "factory/fgt-1", true, false);
    assert!(rules.contains("factory/fgt-1") && rules.contains("needs_input") && rules.contains("Unity"));

    // The schema is valid JSON with the fields AgentReport reads.
    let schema: serde_json::Value = serde_json::from_str(prompt::REPORT_SCHEMA).unwrap();
    for f in ["status", "summary", "questions", "testingNotes", "followUps"] {
        assert!(schema["properties"][f].is_object(), "schema lacks {f}");
    }
}

#[test]
fn resume_prompts() {
    let a = prompt::answer_prompt(&[AgentQuestion { question: "Local or cloud saves?".into(), options: vec![] }], "Local JSON.");
    assert!(a.contains("Local or cloud saves?") && a.contains("Local JSON."));
    assert!(prompt::fix_prompt("Dash goes through walls.").contains("Dash goes through walls."));
    let r = prompt::rebase_prompt("main", &["Player.cs".into()]);
    assert!(r.contains("git rebase main") && r.contains("- Player.cs"));
}

#[test]
fn usage_and_project_spend() {
    let db = open_in_memory().unwrap();
    let (project, card) = setup(&db);
    let used = |cost: f64| RunUsage {
        cost_usd: cost,
        input_tokens: 10,
        cache_read_tokens: 1000,
        cache_write_tokens: 100,
        output_tokens: 50,
        ..Default::default()
    };
    let a = run(&db, &card);
    run_store::finish_run(&db, &a.id, RunStatus::Complete, Some(&used(0.25)), None, None).unwrap();
    let b = run(&db, &card);
    run_store::finish_run(&db, &b.id, RunStatus::Failed, Some(&used(0.10)), None, None).unwrap();
    run(&db, &card); // still running: no usage yet, not counted

    let records = run_store::usage_records(&db, 0.0).unwrap();
    assert_eq!(records.len(), 2);
    assert_eq!(records[0].input_tokens, 1110, "input counts cache reads and writes");
    assert!((run_store::project_spend(&db, &project.id).unwrap() - 0.35).abs() < 1e-9);
    assert!(run_store::usage_records(&db, f64::MAX).unwrap().is_empty(), "since filters by start time");
}

#[test]
fn attention_cards_say_what_they_wait_for() {
    let db = open_in_memory().unwrap();
    let (_, card) = setup(&db);
    let r = run(&db, &card);
    run_store::set_card_status(&db, &card.id, CardStatus::NeedsInput).unwrap();
    run_store::add_thread(&db, &card.id, Some(&r.id), ThreadKind::System, "You stopped the agent.", None).unwrap();

    let list = list_attention_cards(&db).unwrap();
    let waiting = list[0].waiting.as_ref().expect("a reason");
    assert_eq!((waiting.kind, waiting.body.as_str()), (ThreadKind::System, "You stopped the agent."));

    // Your answer after it doesn't hide why the card stopped.
    run_store::add_thread(&db, &card.id, None, ThreadKind::Answer, "Go on.", None).unwrap();
    assert_eq!(list_attention_cards(&db).unwrap()[0].waiting.as_ref().unwrap().kind, ThreadKind::System);

    // Review cards carry no reason.
    run_store::set_card_status(&db, &card.id, CardStatus::Review).unwrap();
    assert!(list_attention_cards(&db).unwrap()[0].waiting.is_none());
}
