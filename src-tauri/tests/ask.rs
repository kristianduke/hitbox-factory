//! Ask: what it's asked, how its agent is started, and how its answer is read.

use std::path::Path;

use hitbox_factory_lib::ask::parse_answer;
use hitbox_factory_lib::card_maker::{command, discard_rules_file, read_only_command, read_only_command_in, Call, Session};
use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::store::{self, create_project};
use serde_json::json;

fn project() -> Project {
    let db = open_in_memory().unwrap();
    let mut project = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    project.brief = "A 2D fighter in Unity 6.".into();
    project
}

#[test]
fn the_question_comes_with_the_brief() {
    let p = prompt::ask_prompt(&project(), "  how does the runner pick a worktree?\n");
    assert_eq!(p, "# Project\n\nA 2D fighter in Unity 6.\n\n# Question\n\nhow does the runner pick a worktree?");

    let rules = prompt::ask_rules(false, None);
    for needle in ["path:line", "Don't edit files or run commands"] {
        assert!(rules.contains(needle), "missing {needle:?} in:\n{rules}");
    }
    assert!(!rules.contains('—'));
}

#[test]
fn edit_mode_has_its_own_rules() {
    let rules = prompt::ask_rules(true, None);
    for needle in ["Edit mode is on", "you don't commit", "listing the files you changed"] {
        assert!(
            rules.contains(needle),
            "missing {needle:?} in:
{rules}"
        );
    }
    assert!(!rules.contains("Don't edit files"));
    assert!(!rules.contains('—'));
}

#[test]
fn the_agent_only_reads() {
    let project = project();
    let cmd = read_only_command(Path::new("claude"), &project, None, &prompt::ask_rules(false, None), Some(1.5));
    let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
    let after = |flag: &str| args.iter().position(|a| a == flag).map(|i| args[i + 1].as_str());

    assert_eq!(cmd.get_current_dir(), Some(Path::new("C:/game")));
    assert_eq!(after("--permission-mode"), Some("dontAsk"));
    assert_eq!(after("--max-budget-usd"), Some("1.5000"));
    // A free-text answer: no schema.
    assert!(!args.iter().any(|a| a == "--json-schema"));
    // Edits and the shell are off, and the list is last (it's variadic).
    let denied = args.iter().position(|a| a == "--disallowedTools").unwrap();
    assert_eq!(args[denied + 1..], ["Bash", "PowerShell", "Edit", "Write", "NotebookEdit"]);

    // The Card Maker's and Profile Maker's schemas still go through.
    let cmd = read_only_command(Path::new("claude"), &project, Some("{}"), "rules", None);
    let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
    let schema = args.iter().position(|a| a == "--json-schema").unwrap();
    assert_eq!(args[schema + 1], "{}");
    assert!(!args.iter().any(|a| a == "--max-budget-usd"));
}

#[test]
fn the_answer_is_the_result_text() {
    let answer = parse_answer(&json!({
        "type": "result",
        "subtype": "success",
        "is_error": false,
        "result": "\nIt picks one per card: `src/runner.rs:120`.\n"
    }));
    assert_eq!(answer.as_deref(), Some("It picks one per card: `src/runner.rs:120`."));

    // Failed, errored or empty: no answer.
    assert!(parse_answer(&json!({ "subtype": "error_max_budget_usd", "result": "partial" })).is_none());
    assert!(parse_answer(&json!({ "subtype": "success", "is_error": true, "result": "API error" })).is_none());
    assert!(parse_answer(&json!({ "subtype": "success", "result": "  " })).is_none());
    assert!(parse_answer(&json!({ "subtype": "success" })).is_none());
}

#[test]
fn a_thread_keeps_its_session() {
    let project = project();
    let args = |session| {
        let cmd = read_only_command_in(Path::new("claude"), &project, None, "rules", None, session);
        cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<String>>()
    };

    // One-off asks (Generate, Profile Maker) save nothing.
    let once = args(Session::None);
    assert!(once.iter().any(|a| a == "--no-session-persistence"));
    assert!(!once.iter().any(|a| a == "--resume"));

    // The first question of a thread keeps its session; the next resumes it.
    let first = args(Session::Keep(None));
    assert!(!first.iter().any(|a| a == "--no-session-persistence" || a == "--resume"));
    let next = args(Session::Keep(Some("abc")));
    let at = next.iter().position(|a| a == "--resume").unwrap();
    assert_eq!(next[at + 1], "abc");
    assert!(!next.iter().any(|a| a == "--no-session-persistence"));
}

// ----------------------------------------------------------- conversations

fn turn(id: &str, question: &str, answer: Option<&str>, error: Option<&str>, asked_at: f64) -> AskTurn {
    AskTurn { id: id.into(), question: question.into(), answer: answer.map(Into::into), error: error.map(Into::into), asked_at }
}

fn two_projects() -> rusqlite::Connection {
    let db = open_in_memory().unwrap();
    for (name, key) in [("Fighter", "FGT"), ("Tools", "TLS")] {
        create_project(
            &db,
            NewProject { name: name.into(), key: key.into(), repo_path: "C:/game".into(), base_branch: "main".into() },
            true,
        )
        .unwrap();
    }
    db
}

fn project_id(db: &rusqlite::Connection, name: &str) -> String {
    store::list_projects(db).unwrap().into_iter().find(|p| p.name == name).unwrap().id
}

#[test]
fn a_conversation_is_made_by_its_first_question_and_keeps_its_turns() {
    let db = two_projects();
    let fighter = project_id(&db, "Fighter");

    // New: made, titled after the question, no session yet.
    assert_eq!(store::start_ask_turn(&db, &fighter, "c1", "  Which file handles input?\nMore detail").unwrap(), None);
    let c = store::get_ask_conversation(&db, "c1").unwrap();
    assert_eq!(c.title, "Which file handles input?");
    assert_eq!(c.project_id, fighter);
    assert!(store::list_ask_turns(&db, "c1").unwrap().is_empty());

    store::save_ask_turn(&db, "c1", &turn("t1", "Which file handles input?", Some("Input.cs"), None, 1.0), Some("s1")).unwrap();
    // A failed and a cancelled one keep the session that stands.
    store::save_ask_turn(&db, "c1", &turn("t2", "And jumps?", None, Some("It broke."), 2.0), None).unwrap();
    store::save_ask_turn(&db, "c1", &turn("t3", "And dashes?", None, None, 3.0), None).unwrap();
    assert_eq!(store::start_ask_turn(&db, &fighter, "c1", "Next?").unwrap().as_deref(), Some("s1"));

    let turns = store::list_ask_turns(&db, "c1").unwrap();
    assert_eq!(
        turns,
        vec![
            turn("t1", "Which file handles input?", Some("Input.cs"), None, 1.0),
            turn("t2", "And jumps?", None, Some("It broke."), 2.0),
            turn("t3", "And dashes?", None, None, 3.0),
        ]
    );
    // The title stays the first question's.
    assert_eq!(store::get_ask_conversation(&db, "c1").unwrap().title, "Which file handles input?");
}

#[test]
fn conversations_list_per_project_last_asked_first() {
    let db = two_projects();
    let fighter = project_id(&db, "Fighter");
    let tools = project_id(&db, "Tools");

    store::start_ask_turn(&db, &fighter, "old", "Old?").unwrap();
    store::start_ask_turn(&db, &fighter, "new", "New?").unwrap();
    store::start_ask_turn(&db, &tools, "other", "Other?").unwrap();
    let ids = |p: &str| store::list_ask_conversations(&db, p).unwrap().into_iter().map(|c| c.id).collect::<Vec<_>>();
    assert_eq!(ids(&fighter), ["new", "old"]);
    assert_eq!(ids(&tools), ["other"]);

    // Asking in the older one brings it to the top.
    std::thread::sleep(std::time::Duration::from_millis(5));
    store::save_ask_turn(&db, "old", &turn("t1", "Old?", Some("Yes."), None, 1.0), None).unwrap();
    assert_eq!(ids(&fighter), ["old", "new"]);

    // Another project's conversation can't be asked in.
    assert!(store::start_ask_turn(&db, &tools, "old", "Mine?").is_err());
}

#[test]
fn deleting_a_conversation_takes_its_turns() {
    let db = two_projects();
    let fighter = project_id(&db, "Fighter");
    store::start_ask_turn(&db, &fighter, "c1", "Q?").unwrap();
    store::save_ask_turn(&db, "c1", &turn("t1", "Q?", Some("A."), None, 1.0), None).unwrap();

    store::delete_ask_conversation(&db, "c1").unwrap();
    assert!(store::list_ask_conversations(&db, &fighter).unwrap().is_empty());
    assert!(store::list_ask_turns(&db, "c1").unwrap().is_empty());
    let left: i64 = db.query_row("SELECT COUNT(*) FROM ask_turns", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 0);

    // A question settling after its conversation went isn't saved, nor an error.
    store::save_ask_turn(&db, "c1", &turn("t2", "Late?", Some("A."), None, 2.0), None).unwrap();
    assert!(store::list_ask_conversations(&db, &fighter).unwrap().is_empty());
    assert!(store::delete_ask_conversation(&db, "c1").is_err());
}

#[test]
fn a_long_first_question_is_cut_short() {
    assert_eq!(store::ask_title("Short?"), "Short?");
    let long = "word ".repeat(40);
    let title = store::ask_title(&long);
    assert_eq!(title.chars().count(), 80);
    assert!(title.ends_with('…'));
}

#[test]
fn ask_knows_factory_but_not_its_source_paths() {
    let rules = prompt::ask_rules(false, None);
    assert!(rules.contains("# Run profiles"), "{rules}");
    assert!(rules.contains("# Factory"));
    assert!(!rules.contains("Where it lives"));
    assert!(!rules.contains("src-tauri/src"));
    assert!(!rules.contains("src/pages"));
    assert!(!rules.contains('—'));
}

#[test]
fn the_rules_go_by_file_not_on_the_command_line() {
    let project = project();
    let rules = prompt::ask_rules(false, None);
    assert!(rules.len() > 30_000, "Ask's rules should be the long case");
    let cmd = read_only_command(Path::new("claude"), &project, None, &rules, None);
    let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();

    // Windows refuses a command line over 32,767 characters.
    assert!(args.iter().all(|a| a.len() < 4_000));
    assert!(!args.iter().any(|a| a == "--append-system-prompt"));
    let at = args.iter().position(|a| a == "--append-system-prompt-file").unwrap();
    let path = Path::new(&args[at + 1]);
    assert_eq!(std::fs::read_to_string(path).unwrap(), rules);

    // Gone once the command has been used.
    discard_rules_file(&cmd);
    assert!(!path.exists());
}

// ------------------------------------------------------------------- cards

fn new_card(title: &str, prompt: &str) -> NewCard {
    NewCard {
        title: title.into(),
        kind: None,
        priority: None,
        prompt: Some(prompt.into()),
        details: None,
        acceptance: None,
        tags: None,
        checkpoint_id: None,
        depends_on: None,
        model: None,
        effort: None,
        use_worktree: None,
        budget_usd: None,
        status: None,
    }
}

#[test]
fn the_cards_snapshot_has_an_index_and_a_file_per_card() {
    use hitbox_factory_lib::cards_snapshot;
    use hitbox_factory_lib::run_store::{self, NewRun};

    let db = two_projects();
    let fighter = project_id(&db, "Fighter");
    let dash = store::create_card(&db, &fighter, new_card("Dash ability", "Add a dash on Shift.")).unwrap();
    store::create_card(
        &db,
        &fighter,
        NewCard {
            details: Some("Chain three hits.".into()),
            acceptance: Some(vec![ChecklistItem { id: "a".into(), text: "Three hits chain".into(), done: false }]),
            tags: Some(vec![Tag { label: "combat".into(), tone: None }]),
            depends_on: Some(vec![dash.id.clone()]),
            priority: Some(CardPriority::High),
            ..new_card("Combo | system", "Add combos.")
        },
    )
    .unwrap();
    let run = run_store::insert_run(
        &db,
        NewRun {
            card_id: &dash.id,
            project_id: &fighter,
            kind: RunKind::Initial,
            model: "opus",
            effort: "high",
            prompt: "p",
            session_id: None,
        },
    )
    .unwrap();
    let report = AgentReport {
        status: ReportStatus::NeedsInput,
        summary: "Added Dash.cs but stopped.".into(),
        questions: vec![AgentQuestion { question: "Which key dashes?".into(), options: vec!["Shift".into(), "Space".into()] }],
        testing_notes: None,
        follow_ups: vec![],
    };
    run_store::finish_run(&db, &run.id, RunStatus::NeedsInput, None, Some(&report), None).unwrap();

    let root = std::env::temp_dir().join(format!("hf-cards-test-{}", std::process::id()));
    let snapshot = cards_snapshot::write_in(&db, &fighter, &root).unwrap();
    let dir = snapshot.dir().to_path_buf();
    assert!(dir.starts_with(&root));

    let index = std::fs::read_to_string(dir.join("index.md")).unwrap();
    assert!(index.contains("| FGT-1 | Dash ability | Backlog | feature | normal |  |  |"), "{index}");
    assert!(index.contains("| FGT-2 | Combo / system | Backlog | feature | high | combat | FGT-1 (Backlog) |"), "{index}");

    let one = std::fs::read_to_string(dir.join("FGT-1.md")).unwrap();
    for needle in [
        "# FGT-1 Dash ability",
        "Add a dash on Shift.",
        "needs input",
        "Added Dash.cs but stopped.",
        "Which key dashes?",
        "Shift; Space",
    ] {
        assert!(one.contains(needle), "missing {needle:?} in:\n{one}");
    }
    let two = std::fs::read_to_string(dir.join("FGT-2.md")).unwrap();
    for needle in ["Chain three hits.", "- [ ] Three hits chain", "Depends on: FGT-1", "Never run."] {
        assert!(two.contains(needle), "missing {needle:?} in:\n{two}");
    }
    assert!(!index.contains('—') && !one.contains('—') && !two.contains('—'));
    // Read-only on disk, and gone once the question settles.
    assert!(std::fs::metadata(dir.join("FGT-1.md")).unwrap().permissions().readonly());
    drop(snapshot);
    assert!(!dir.exists());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn cards_reach_the_agent_as_files_not_prompt_text() {
    let dir = Path::new("C:/Temp/hitbox-factory-cards/p1");
    let rules = prompt::ask_rules(false, Some(dir));
    for needle in ["C:/Temp/hitbox-factory-cards/p1", "index.md", "only for such questions", "can't create, move or change cards"]
    {
        assert!(rules.contains(needle), "missing {needle:?}");
    }
    assert!(!prompt::ask_rules(false, None).contains("index.md"));
    // The question carries no cards, however many there are.
    let p = prompt::ask_prompt(&project(), "what's in Backlog?");
    assert_eq!(p, "# Project\n\nA 2D fighter in Unity 6.\n\n# Question\n\nwhat's in Backlog?");
}

#[test]
fn the_cards_folder_is_readable_and_never_writable() {
    let dir = Path::new(r"C:\Temp\hitbox-factory-cards\p1");
    assert_eq!(hitbox_factory_lib::cards_snapshot::rule_path(dir), "//c/Temp/hitbox-factory-cards/p1/**");
    assert_eq!(hitbox_factory_lib::cards_snapshot::rule_path(Path::new("/tmp/cards/")), "//tmp/cards/**");

    let args = |allow_edits| {
        let call = Call {
            cwd: Path::new("C:/game"),
            model: "sonnet",
            schema: None,
            rules: "rules",
            budget_cap: None,
            allow_edits,
            git_reads: false,
            read_only_dir: Some(dir),
        };
        let cmd = command(Path::new("claude"), &call);
        discard_rules_file(&cmd);
        cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<String>>()
    };

    let read = args(false);
    let at = read.iter().position(|a| a == "--add-dir").unwrap();
    assert_eq!(read[at + 1], dir.to_string_lossy());
    let denied = read.iter().position(|a| a == "--disallowedTools").unwrap();
    assert_eq!(read[denied + 1..], ["Bash", "PowerShell", "Edit", "Write", "NotebookEdit"]);

    // Edit mode: the repository is writable, the cards folder isn't.
    let edit = args(true);
    assert!(edit.iter().any(|a| a == "--add-dir"));
    let denied = edit.iter().position(|a| a == "--disallowedTools").unwrap();
    assert_eq!(edit[denied + 1..], ["Bash", "PowerShell", "Edit(//c/Temp/hitbox-factory-cards/p1/**)"]);
}
