//! Ask: what it's asked, how its agent is started, and how its answer is read.

use std::path::Path;

use hitbox_factory_lib::ask::parse_answer;
use hitbox_factory_lib::card_maker::{discard_rules_file, read_only_command, read_only_command_in, Session};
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

    let rules = prompt::ask_rules(false);
    for needle in ["path:line", "Don't edit files or run commands"] {
        assert!(rules.contains(needle), "missing {needle:?} in:\n{rules}");
    }
    assert!(!rules.contains('—'));
}

#[test]
fn edit_mode_has_its_own_rules() {
    let rules = prompt::ask_rules(true);
    for needle in ["Edit mode is on", "you don't commit", "listing the files you changed"] {
        assert!(rules.contains(needle), "missing {needle:?} in:
{rules}");
    }
    assert!(!rules.contains("Don't edit files"));
    assert!(!rules.contains('—'));
}

#[test]
fn the_agent_only_reads() {
    let project = project();
    let cmd = read_only_command(Path::new("claude"), &project, None, &prompt::ask_rules(false), Some(1.5));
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
    AskTurn {
        id: id.into(),
        question: question.into(),
        answer: answer.map(Into::into),
        error: error.map(Into::into),
        asked_at,
    }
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

    store::save_ask_turn(&db, "c1", &turn("t1", "Which file handles input?", Some("Input.cs"), None, 1.0), Some("s1"))
        .unwrap();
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
    let rules = prompt::ask_rules(false);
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
    let rules = prompt::ask_rules(false);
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
