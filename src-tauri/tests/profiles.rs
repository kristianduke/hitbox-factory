//! Run profiles: storage, rules, setup tracking, and the runner's text helpers.

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::error::AppError;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::profile_runner::{strip_ansi, url_addr, with_port};
use hitbox_factory_lib::profile_store::*;
use hitbox_factory_lib::store::{create_card, create_project, delete_card, delete_project};
use rusqlite::Connection;

fn project(db: &Connection, key: &str) -> Project {
    create_project(
        db,
        NewProject { name: key.into(), key: key.into(), repo_path: "C:/web".into(), base_branch: "main".into() },
        false,
    )
    .unwrap()
}

fn card(db: &Connection, p: &Project) -> Card {
    create_card(
        db,
        &p.id,
        NewCard {
            title: "Login page".into(),
            kind: None,
            priority: None,
            prompt: None,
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
        },
    )
    .unwrap()
}

fn dev_server() -> RunProfileInput {
    RunProfileInput {
        name: " Dev server ".into(),
        steps: vec![ProfileStep::Command { name: " dev ".into(), command: "npm run dev -- --port $PORT ".into() }],
        working_dir: ".\\web\\".into(),
        env: vec![
            EnvVar { key: "NODE_ENV".into(), value: "development".into() },
            // A blank row from the editor is dropped, not an error.
            EnvVar { key: " ".into(), value: "".into() },
        ],
        url: Some("http://localhost:$PORT".into()),
        setup_command: Some("npm install".into()),
        copy_files: vec![".env.local".into(), "web\\.env".into(), ".env.local".into(), "".into()],
    }
}

#[test]
fn profiles_are_created_listed_edited_and_deleted() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "WEB");

    let dev = create_run_profile(&db, &p.id, dev_server()).unwrap();
    assert_eq!(dev.name, "Dev server");
    assert_eq!(dev.steps, vec![ProfileStep::Command { name: "dev".into(), command: "npm run dev -- --port $PORT".into() }]);
    assert_eq!(dev.working_dir, "web");
    assert_eq!(dev.env, vec![EnvVar { key: "NODE_ENV".into(), value: "development".into() }]);
    assert_eq!(dev.url.as_deref(), Some("http://localhost:$PORT"));
    assert_eq!(dev.setup_command.as_deref(), Some("npm install"));
    assert_eq!(dev.copy_files, vec![".env.local".to_string(), "web/.env".to_string()]);

    let tests = create_run_profile(
        &db,
        &p.id,
        RunProfileInput {
            name: "Tests".into(),
            steps: vec![ProfileStep::command("npm test")],
            setup_command: Some("  ".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(tests.working_dir, "");
    assert_eq!(tests.setup_command, None);
    assert_eq!(tests.url, None);

    let list = list_run_profiles(&db, &p.id).unwrap();
    assert_eq!(list.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["Dev server", "Tests"]);
    // Another project's profiles stay its own.
    let other = project(&db, "API");
    create_run_profile(
        &db,
        &other.id,
        RunProfileInput { name: "Api".into(), steps: vec![ProfileStep::command("cargo run")], ..Default::default() },
    )
    .unwrap();
    assert_eq!(list_run_profiles(&db, &p.id).unwrap().len(), 2);

    let edited = update_run_profile(
        &db,
        &dev.id,
        RunProfileInput {
            name: "Vite".into(),
            steps: vec![
                ProfileStep::Command { name: "build".into(), command: "npm run build".into() },
                ProfileStep::Approve { name: "look".into() },
                ProfileStep::command("npx vite --port $PORT"),
            ],
            ..dev_server()
        },
    )
    .unwrap();
    assert_eq!(edited.name, "Vite");
    assert_eq!(edited.steps.len(), 3);
    assert_eq!(edited.steps[1], ProfileStep::Approve { name: "look".into() });
    assert_eq!(get_run_profile(&db, &dev.id).unwrap().steps, edited.steps);
    assert_eq!(edited.sort_order, dev.sort_order);

    delete_run_profile(&db, &dev.id).unwrap();
    assert!(matches!(get_run_profile(&db, &dev.id), Err(AppError::NotFound(_))));
    assert!(matches!(update_run_profile(&db, &dev.id, dev_server()), Err(AppError::NotFound(_))));
    assert_eq!(list_run_profiles(&db, &p.id).unwrap().len(), 1);

    // They go with their project.
    delete_project(&db, &p.id).unwrap();
    assert!(matches!(get_run_profile(&db, &tests.id), Err(AppError::NotFound(_))));
}

#[test]
fn profiles_are_checked() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "WEB");
    let bad = |input: RunProfileInput| matches!(create_run_profile(&db, &p.id, input), Err(AppError::Invalid(_)));

    assert!(bad(RunProfileInput { name: " ".into(), ..dev_server() }));
    let cmd = |name: &str, command: &str| ProfileStep::Command { name: name.into(), command: command.into() };
    let approve = |name: &str| ProfileStep::Approve { name: name.into() };
    assert!(bad(RunProfileInput { steps: vec![], ..dev_server() }));
    assert!(bad(RunProfileInput { steps: vec![cmd("dev", " ")], ..dev_server() }));
    assert!(bad(RunProfileInput { steps: vec![cmd(" ", "npm start")], ..dev_server() }));
    // Names are short identifiers, unique whatever their case.
    assert!(bad(RunProfileInput { steps: vec![cmd("run it", "npm start")], ..dev_server() }));
    assert!(bad(RunProfileInput { steps: vec![cmd("2fast", "npm start")], ..dev_server() }));
    assert!(bad(RunProfileInput { steps: vec![cmd(&"a".repeat(33), "npm start")], ..dev_server() }));
    assert!(bad(RunProfileInput { steps: vec![cmd("build", "npm run build"), approve("Build")], ..dev_server() }));
    assert!(bad(RunProfileInput { working_dir: "../elsewhere".into(), ..dev_server() }));
    assert!(bad(RunProfileInput { working_dir: "C:\\elsewhere".into(), ..dev_server() }));
    assert!(bad(RunProfileInput { working_dir: "/etc".into(), ..dev_server() }));
    assert!(bad(RunProfileInput { copy_files: vec!["web/../../secrets".into()], ..dev_server() }));
    assert!(bad(RunProfileInput { copy_files: vec![".".into()], ..dev_server() }));
    assert!(bad(RunProfileInput { env: vec![EnvVar { key: "A=B".into(), value: "x".into() }], ..dev_server() }));
    assert!(bad(RunProfileInput { env: vec![EnvVar { key: "".into(), value: "x".into() }], ..dev_server() }));
    assert!(bad(RunProfileInput { env: vec![EnvVar { key: "port".into(), value: "1".into() }], ..dev_server() }));
    assert!(bad(RunProfileInput {
        env: vec![EnvVar { key: "A".into(), value: "1".into() }, EnvVar { key: "a".into(), value: "2".into() }],
        ..dev_server()
    }));
    assert!(matches!(create_run_profile(&db, "nope", dev_server()), Err(AppError::NotFound(_))));
    assert!(list_run_profiles(&db, &p.id).unwrap().is_empty());
    assert!(!bad(RunProfileInput { steps: vec![cmd("build_1", "npm run build"), approve("check-it")], ..dev_server() }));
}

#[test]
fn setup_is_tracked_per_profile_card_and_worktree() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "WEB");
    let a = card(&db, &p);
    let b = card(&db, &p);
    let dev = create_run_profile(&db, &p.id, dev_server()).unwrap();
    let tests = create_run_profile(
        &db,
        &p.id,
        RunProfileInput { name: "Tests".into(), steps: vec![ProfileStep::command("npm test")], ..Default::default() },
    )
    .unwrap();
    let wt = "C:/worktrees/web-1";

    assert!(!setup_ran(&db, &dev.id, &a.id, wt).unwrap());
    mark_setup_ran(&db, &dev.id, &a.id, wt).unwrap();
    assert!(setup_ran(&db, &dev.id, &a.id, wt).unwrap());
    // Marking again (Run setup again) is fine.
    mark_setup_ran(&db, &dev.id, &a.id, wt).unwrap();
    assert_eq!(card_setups(&db, &a.id, wt).unwrap(), vec![dev.id.clone()]);

    // Not the other profile, nor the other card, nor a worktree somewhere else.
    assert!(!setup_ran(&db, &tests.id, &a.id, wt).unwrap());
    assert!(!setup_ran(&db, &dev.id, &b.id, wt).unwrap());
    assert!(!setup_ran(&db, &dev.id, &a.id, "C:/worktrees/moved").unwrap());
    assert!(card_setups(&db, &a.id, "C:/worktrees/moved").unwrap().is_empty());

    // Approval removes the worktree: a new one sets up again.
    forget_setups(&db, &a.id).unwrap();
    assert!(!setup_ran(&db, &dev.id, &a.id, wt).unwrap());

    // Deleting a profile or a card takes its records with it.
    mark_setup_ran(&db, &dev.id, &a.id, wt).unwrap();
    mark_setup_ran(&db, &tests.id, &b.id, wt).unwrap();
    delete_run_profile(&db, &dev.id).unwrap();
    assert!(card_setups(&db, &a.id, wt).unwrap().is_empty());
    delete_card(&db, &b.id).unwrap();
    let left: i32 = db.query_row("SELECT COUNT(*) FROM run_profile_setups", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 0);
}

#[test]
fn setup_is_tracked_per_profile_in_the_main_folder() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "WEB");
    let a = card(&db, &p);
    let dev = create_run_profile(&db, &p.id, dev_server()).unwrap();
    let tests = create_run_profile(
        &db,
        &p.id,
        RunProfileInput { name: "Tests".into(), steps: vec![ProfileStep::command("npm test")], ..Default::default() },
    )
    .unwrap();
    let main = "C:/projects/web";

    assert!(!main_setup_ran(&db, &dev.id, main).unwrap());
    mark_main_setup_ran(&db, &dev.id, main).unwrap();
    assert!(main_setup_ran(&db, &dev.id, main).unwrap());
    mark_main_setup_ran(&db, &dev.id, main).unwrap();

    // Not the other profile, a project moved elsewhere, or a card's worktree.
    assert!(!main_setup_ran(&db, &tests.id, main).unwrap());
    assert!(!main_setup_ran(&db, &dev.id, "C:/projects/moved").unwrap());
    assert!(!setup_ran(&db, &dev.id, &a.id, main).unwrap());
    // Nor does a card's setup count for the main folder.
    mark_setup_ran(&db, &tests.id, &a.id, main).unwrap();
    assert!(!main_setup_ran(&db, &tests.id, main).unwrap());

    // Deleting a profile, or its project, takes its records with it.
    mark_main_setup_ran(&db, &tests.id, main).unwrap();
    delete_run_profile(&db, &dev.id).unwrap();
    let left: i32 = db.query_row("SELECT COUNT(*) FROM run_profile_main_setups", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 1);
    delete_project(&db, &p.id).unwrap();
    let left: i32 = db.query_row("SELECT COUNT(*) FROM run_profile_main_setups", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 0);
}

#[test]
fn port_is_filled_in() {
    assert_eq!(with_port("npm run dev -- --port $PORT", 5173), "npm run dev -- --port 5173");
    assert_eq!(with_port("http://localhost:${PORT}/app", 8080), "http://localhost:8080/app");
    assert_eq!(with_port("$PORT:$PORT", 1), "1:1");
    assert_eq!(with_port("$PORTAL stays, $PORT_X too", 9), "$PORTAL stays, $PORT_X too");
    assert_eq!(with_port("no port", 9), "no port");
}

#[test]
fn urls_give_their_host_and_port() {
    assert_eq!(url_addr("http://localhost:5173/"), Some(("localhost".into(), 5173)));
    assert_eq!(url_addr("https://example.test/path?q=1"), Some(("example.test".into(), 443)));
    assert_eq!(url_addr("http://127.0.0.1"), Some(("127.0.0.1".into(), 80)));
    assert_eq!(url_addr("localhost:3000"), Some(("localhost".into(), 3000)));
    assert_eq!(url_addr("http://[::1]:4000/x"), Some(("::1".into(), 4000)));
    assert_eq!(url_addr("http://localhost:notaport"), None);
    assert_eq!(url_addr("http://"), None);
}

#[test]
fn terminal_codes_are_stripped() {
    assert_eq!(strip_ansi("\x1b[32m✓\x1b[39m ready in \x1b[1m312\x1b[22m ms"), "✓ ready in 312 ms");
    assert_eq!(strip_ansi("\x1b]0;title\x07plain"), "plain");
    assert_eq!(strip_ansi("\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\"), "link");
    assert_eq!(strip_ansi("nothing to strip"), "nothing to strip");
}
