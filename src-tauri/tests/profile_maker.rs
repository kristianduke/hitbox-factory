//! The Profile Maker: what it's asked, and how its answer is read.

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::profile_maker::parse_profile;
use hitbox_factory_lib::profile_store::create_run_profile;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::store::create_project;
use serde_json::json;

fn var(key: &str, value: &str) -> EnvVar {
    EnvVar { key: key.into(), value: value.into() }
}

#[test]
fn a_dev_server() {
    let p = parse_profile(&json!({
        "name": " Dev server ",
        "command": "npm run dev -- --port $PORT\n",
        "workingDir": "",
        "env": [{ "key": "BROWSER", "value": "none" }],
        "url": "http://localhost:$PORT",
        "setupCommand": "npm ci",
        "copyFiles": [".env.local"]
    }))
    .unwrap();
    assert_eq!(
        p,
        RunProfileInput {
            name: "Dev server".into(),
            steps: vec![ProfileStep::command("npm run dev -- --port $PORT")],
            working_dir: "".into(),
            env: vec![var("BROWSER", "none")],
            url: Some("http://localhost:$PORT".into()),
            setup_command: Some("npm ci".into()),
            copy_files: vec![".env.local".into()],
        }
    );
}

#[test]
fn blanks_are_none_and_paths_are_tidied() {
    let p = parse_profile(&json!({
        "name": "Game",
        "command": "cargo run",
        "workingDir": "./game\\client/",
        "env": [],
        "url": "  ",
        "setupCommand": "",
        "copyFiles": ["config\\local.toml", "./config/local.toml", "  "]
    }))
    .unwrap();
    assert_eq!(p.working_dir, "game/client");
    assert_eq!((p.url, p.setup_command), (None, None));
    assert_eq!(p.copy_files, vec!["config/local.toml"]);
}

#[test]
fn what_the_store_would_refuse_is_dropped() {
    let p = parse_profile(&json!({
        "name": "Web",
        "command": "npm start",
        "workingDir": "C:/elsewhere",
        "env": [
            { "key": "PORT", "value": "3000" },
            { "key": "NODE_ENV", "value": "development" },
            { "key": "node_env", "value": "production" },
            { "key": "BAD KEY", "value": "x" },
            { "key": " ", "value": "y" }
        ],
        "copyFiles": ["../secrets.env", "/etc/hosts", ".", "web/.env.local"]
    }))
    .unwrap();
    // Outside the repository: the root instead.
    assert_eq!(p.working_dir, "");
    // $PORT is the app's to set; duplicates and bad names go.
    assert_eq!(p.env, vec![var("NODE_ENV", "development")]);
    assert_eq!(p.copy_files, vec!["web/.env.local"]);

    // What's left saves.
    let db = open_in_memory().unwrap();
    let project = create_project(
        &db,
        NewProject { name: "Web".into(), key: "WEB".into(), repo_path: "C:/web".into(), base_branch: "main".into() },
        false,
    )
    .unwrap();
    create_run_profile(&db, &project.id, p).unwrap();
}

#[test]
fn odd_answers_fall_back_or_fail() {
    // Snake case and missing fields: read, with empty defaults.
    let p = parse_profile(&json!({ "name": "Tests", "command": "npm test", "setup_command": "npm ci" })).unwrap();
    assert_eq!(p.setup_command.as_deref(), Some("npm ci"));
    assert!(p.env.is_empty() && p.copy_files.is_empty() && p.url.is_none());

    // No name or no command: nothing usable.
    assert!(parse_profile(&json!(null)).is_none());
    assert!(parse_profile(&json!({ "name": "Dev", "command": "  " })).is_none());
    assert!(parse_profile(&json!({ "name": "", "command": "npm run dev" })).is_none());
}

#[test]
fn steps_are_read_and_named() {
    let p = parse_profile(&json!({
        "name": "Web",
        "steps": [
            { "name": "Build it", "command": "npm run build" },
            { "name": "", "command": "  " },
            { "name": "build-it", "command": "npm run lint" },
            { "name": "2nd", "command": "npm run dev" },
            { "command": "npm test" }
        ]
    }))
    .unwrap();
    let names: Vec<&str> = p.steps.iter().map(|s| s.name()).collect();
    // Made valid and unique; blank commands dropped.
    assert_eq!(names, ["build-it", "build-it-2", "step-2nd", "step"]);

    // Steps win over the old single command; no steps at all is one "run" step.
    let p = parse_profile(&json!({ "name": "Web", "command": "old", "steps": [{ "name": "dev", "command": "new" }] })).unwrap();
    assert_eq!(p.steps, vec![ProfileStep::Command { name: "dev".into(), command: "new".into() }]);
    let p = parse_profile(&json!({ "name": "Web", "command": "npm start" })).unwrap();
    assert_eq!(p.steps, vec![ProfileStep::command("npm start")]);
    assert!(parse_profile(&json!({ "name": "Web", "steps": [{ "name": "dev", "command": " " }] })).is_none());
}

#[test]
fn claude_and_approve_steps_are_read() {
    let p = parse_profile(&json!({
        "name": "Release",
        "steps": [
            { "kind": "command", "name": "check", "command": "npm run check", "prompt": "" },
            { "kind": "claude", "name": "notes", "command": "", "prompt": " Write release notes. " },
            { "kind": "approve", "name": "edit-notes", "command": "", "prompt": "" },
            { "kind": "claude", "name": "empty", "command": "", "prompt": " " },
            { "kind": "command", "name": "release", "command": "npm run release -- --notes-file {{notes.file}}", "prompt": "" }
        ]
    }))
    .unwrap();
    assert_eq!(
        p.steps,
        vec![
            ProfileStep::Command { name: "check".into(), command: "npm run check".into() },
            // Reading only, on Sonnet, with no budget of its own.
            ProfileStep::Claude {
                name: "notes".into(),
                prompt: "Write release notes.".into(),
                model: "sonnet".into(),
                budget_usd: None,
                allow_edits: false,
            },
            ProfileStep::Approve { name: "edit-notes".into() },
            ProfileStep::Command { name: "release".into(), command: "npm run release -- --notes-file {{notes.file}}".into() },
        ]
    );

    // Only pauses: nothing to run.
    assert!(parse_profile(&json!({ "name": "Wait", "steps": [{ "kind": "approve", "name": "check" }] })).is_none());

    // The rules show the way, with the Release example.
    let rules = prompt::profile_maker_rules();
    for needle in ["`{{name}}`", "`{{name.file}}`", "--notes-file {{notes.file}}", "Write release notes from git log"] {
        assert!(rules.contains(needle), "missing {needle:?} in:\n{rules}");
    }
}

#[test]
fn choice_steps_are_read() {
    let p = parse_profile(&json!({
        "name": "Release",
        "steps": [
            { "kind": "choice", "name": "bump", "options": [" patch", "minor", "", "patch", "major"] },
            { "kind": "choice", "name": "lonely", "options": ["only"] },
            { "kind": "command", "name": "release", "command": "npm version {{bump}}" }
        ]
    }))
    .unwrap();
    assert_eq!(
        p.steps,
        vec![
            ProfileStep::Choice { name: "bump".into(), options: vec!["patch".into(), "minor".into(), "major".into()] },
            ProfileStep::Command { name: "release".into(), command: "npm version {{bump}}".into() },
        ]
    );

    // Only a choice: nothing to run.
    let only = json!({ "name": "Pick", "steps": [{ "kind": "choice", "name": "c", "options": ["a", "b"] }] });
    assert!(parse_profile(&only).is_none());

    let rules = prompt::profile_maker_rules();
    assert!(
        rules.contains("`choice`"),
        "missing choice in:
{rules}"
    );
    assert!(prompt::PROFILE_SCHEMA.contains("\"choice\""));
}

#[test]
fn the_hint_comes_with_the_project_around_it() {
    let db = open_in_memory().unwrap();
    let mut project = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    project.brief = "A 2D fighter with a web launcher.".into();
    let existing = create_run_profile(
        &db,
        &project.id,
        RunProfileInput {
            name: "Launcher".into(),
            steps: vec![
                ProfileStep::Command { name: "build".into(), command: "npm run build".into() },
                ProfileStep::Approve { name: "check".into() },
                ProfileStep::Command { name: "dev".into(), command: "npm run dev -- --port $PORT".into() },
            ],
            ..Default::default()
        },
    )
    .unwrap();

    let p = prompt::profile_prompt(&project, &[existing.clone()], "  the game build ");
    for needle in [
        "A 2D fighter with a web launcher.",
        "- Launcher: `npm run build`, then `npm run dev -- --port $PORT`",
        "# Request\n\nA profile for: the game build\n",
    ] {
        assert!(p.contains(needle), "missing {needle:?} in:\n{p}");
    }
    let p = prompt::profile_prompt(&project, &[], " ");
    assert!(p.contains("No hint: pick the most likely way"), "{p}");
    assert!(!p.contains("Existing run profiles"));

    // The schema is valid JSON with the fields parse_profile reads.
    let schema: serde_json::Value = serde_json::from_str(prompt::PROFILE_SCHEMA).unwrap();
    for f in ["name", "steps", "workingDir", "env", "url", "setupCommand", "copyFiles"] {
        assert!(schema["properties"][f].is_object(), "schema lacks {f}");
    }
    let rules = prompt::profile_maker_rules();
    assert!(rules.contains("$PORT") && !rules.contains('—'));
}
