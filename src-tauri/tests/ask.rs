//! Ask: what it's asked, how its agent is started, and how its answer is read.

use std::path::Path;

use hitbox_factory_lib::ask::parse_answer;
use hitbox_factory_lib::card_maker::{read_only_command, read_only_command_in, Session};
use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::store::create_project;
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

    let rules = prompt::ask_rules();
    for needle in ["path:line", "Don't edit files or run commands"] {
        assert!(rules.contains(needle), "missing {needle:?} in:\n{rules}");
    }
    assert!(!rules.contains('—'));
}

#[test]
fn the_agent_only_reads() {
    let project = project();
    let cmd = read_only_command(Path::new("claude"), &project, None, &prompt::ask_rules(), Some(1.5));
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
