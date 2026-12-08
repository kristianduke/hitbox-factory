//! Run profiles kept in the repository: `.hitbox/run-profiles.json`, saved,
//! loaded on another machine, edited by hand, broken, and left alone.

use std::path::{Path, PathBuf};

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::error::AppError;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::profile_store::*;
use hitbox_factory_lib::store::{create_card, create_project, new_id};
use rusqlite::Connection;

fn repo() -> PathBuf {
    let root = std::env::temp_dir().join(format!("hf-profiles-{}", new_id()));
    std::fs::create_dir_all(&root).unwrap();
    root
}

fn project(db: &Connection, repo: &Path) -> Project {
    create_project(
        db,
        NewProject {
            name: "Web".into(),
            key: "WEB".into(),
            repo_path: repo.to_string_lossy().into_owned(),
            base_branch: "main".into(),
        },
        false,
    )
    .unwrap()
}

fn file(repo: &Path) -> PathBuf {
    repo.join(".hitbox").join("run-profiles.json")
}

fn read(repo: &Path) -> String {
    std::fs::read_to_string(file(repo)).unwrap()
}

fn write(repo: &Path, text: &str) {
    std::fs::create_dir_all(repo.join(".hitbox")).unwrap();
    std::fs::write(file(repo), text).unwrap();
}

fn dev_server() -> RunProfileInput {
    RunProfileInput {
        name: "Dev server".into(),
        steps: vec![ProfileStep::Command { name: "dev".into(), command: "npm run dev -- --port $PORT".into() }],
        working_dir: "web\\".into(),
        env: vec![EnvVar { key: "NODE_ENV".into(), value: "development".into() }],
        url: Some("http://localhost:$PORT".into()),
        setup_command: Some("npm install".into()),
        copy_files: vec!["web\\.env.local".into()],
    }
}

fn release() -> RunProfileInput {
    RunProfileInput {
        name: "Release".into(),
        steps: vec![
            ProfileStep::Choice { name: "bump".into(), options: vec!["patch".into(), "minor".into(), "major".into()] },
            ProfileStep::Claude {
                name: "notes".into(),
                prompt: "Write release notes.".into(),
                model: "sonnet".into(),
                budget_usd: Some(0.5),
                allow_edits: false,
            },
            ProfileStep::Approve { name: "check".into() },
            ProfileStep::Command { name: "tag".into(), command: "npm version {{bump}}".into() },
        ],
        ..Default::default()
    }
}

fn tests() -> RunProfileInput {
    RunProfileInput { name: "Tests".into(), steps: vec![ProfileStep::command("npm test")], ..Default::default() }
}

fn portable(p: &RunProfile) -> RunProfileInput {
    RunProfileInput {
        name: p.name.clone(),
        steps: p.steps.clone(),
        working_dir: p.working_dir.clone(),
        env: p.env.clone(),
        url: p.url.clone(),
        setup_command: p.setup_command.clone(),
        copy_files: p.copy_files.clone(),
    }
}

fn keys(v: &serde_json::Value) -> Vec<String> {
    let mut keys: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    keys
}

fn names(db: &Connection, project: &Project) -> Vec<String> {
    list_run_profiles(db, &project.id).unwrap().into_iter().map(|p| p.name).collect()
}

#[test]
fn profiles_round_trip_through_the_file_to_another_machine() {
    let repo = repo();
    let db = open_in_memory().unwrap();
    let p = project(&db, &repo);
    create_run_profile(&db, &p.id, dev_server()).unwrap();
    create_run_profile(&db, &p.id, release()).unwrap();
    create_run_profile(&db, &p.id, tests()).unwrap();
    // Not kept in the repository yet: nothing is written.
    assert!(!file(&repo).exists());
    let status = sync_profiles_file(&db, &p.id).unwrap().file;
    assert_eq!(
        status,
        RunProfilesFile {
            path: ".hitbox/run-profiles.json".into(),
            in_repo: false,
            exists: false,
            count: None,
            error: None,
            in_sync: false
        }
    );

    let saved = save_profiles_file(&db, &p.id).unwrap();
    assert!(saved.in_repo && saved.exists && saved.in_sync && saved.error.is_none());
    assert_eq!(saved.count, Some(3));
    let text = read(&repo);
    // Pretty, with the portable fields, paths as the app keeps them.
    assert!(text.starts_with("{\n  \"version\": 1,\n  \"profiles\": [\n"), "{text}");
    assert!(text.ends_with("}\n"));
    for want in [
        "\"name\": \"Dev server\"",
        "\"command\": \"npm run dev -- --port $PORT\"",
        "\"workingDir\": \"web\"",
        "\"url\": \"http://localhost:$PORT\"",
        "\"setupCommand\": \"npm install\"",
        "\"key\": \"NODE_ENV\"",
        "\"copyFiles\": [\n        \"web/.env.local\"",
        "\"kind\": \"choice\"",
    ] {
        assert!(text.contains(want), "missing {want} in {text}");
    }
    // Empty fields are left out, so a simple profile stays short.
    let parsed: serde_json::Value = serde_json::from_str(&text).unwrap();
    let simple = &parsed["profiles"][2];
    assert_eq!(keys(simple), ["name", "steps"]);

    // Another machine: a new database, the same repository.
    let other = open_in_memory().unwrap();
    let q = project(&other, &repo);
    adopt_profiles_file(&other, &q.id).unwrap();
    let synced = sync_profiles_file(&other, &q.id).unwrap();
    assert!(synced.file.in_repo && synced.file.in_sync && synced.removed.is_empty());
    let mine: Vec<_> = list_run_profiles(&db, &p.id).unwrap().iter().map(portable).collect();
    let theirs: Vec<_> = list_run_profiles(&other, &q.id).unwrap().iter().map(portable).collect();
    assert_eq!(mine, theirs);
    assert_eq!(theirs[0].working_dir, "web");
    assert_eq!(theirs[0].copy_files, vec!["web/.env.local".to_string()]);
    // Listing again changes nothing.
    let before = list_run_profiles(&other, &q.id).unwrap();
    sync_profiles_file(&other, &q.id).unwrap();
    assert_eq!(list_run_profiles(&other, &q.id).unwrap(), before);
    // Saving again writes the same text.
    save_profiles_file(&other, &q.id).unwrap();
    assert_eq!(read(&repo), text);
}

#[test]
fn machine_specific_state_stays_out_of_the_file() {
    let repo = repo();
    let db = open_in_memory().unwrap();
    let p = project(&db, &repo);
    let dev = create_run_profile(&db, &p.id, dev_server()).unwrap();
    let card = create_card(
        &db,
        &p.id,
        NewCard {
            title: "Login".into(),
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
    .unwrap();
    mark_setup_ran(&db, &dev.id, &card.id, "C:/worktrees/web-1").unwrap();
    mark_main_setup_ran(&db, &dev.id, &repo.to_string_lossy()).unwrap();
    save_profiles_file(&db, &p.id).unwrap();

    let text = read(&repo);
    for leak in [&dev.id, &p.id, &card.id, "projectId", "sortOrder", "createdAt", "updatedAt", "ran", "worktree"] {
        assert!(!text.contains(leak), "{leak} leaked into {text}");
    }
    let parsed: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(keys(&parsed), ["profiles", "version"]);
    assert_eq!(keys(&parsed["profiles"][0]), ["copyFiles", "env", "name", "setupCommand", "steps", "url", "workingDir"]);

    // A sync keeps the profile's id, and so this machine's setup state.
    sync_profiles_file(&db, &p.id).unwrap();
    assert!(setup_ran(&db, &dev.id, &card.id, "C:/worktrees/web-1").unwrap());
    assert!(main_setup_ran(&db, &dev.id, &repo.to_string_lossy()).unwrap());
}

#[test]
fn hand_edits_to_the_file_are_picked_up_by_name() {
    let repo = repo();
    let db = open_in_memory().unwrap();
    let p = project(&db, &repo);
    let dev = create_run_profile(&db, &p.id, dev_server()).unwrap();
    let t = create_run_profile(&db, &p.id, tests()).unwrap();
    save_profiles_file(&db, &p.id).unwrap();

    // Change a command, reorder, drop Tests, add Lint.
    let mut edited = vec![
        RunProfileInput { name: "Lint".into(), steps: vec![ProfileStep::command("npm run lint")], ..Default::default() },
        RunProfileInput {
            steps: vec![ProfileStep::Command { name: "dev".into(), command: "npx vite --port $PORT".into() }],
            ..dev_server()
        },
    ];
    write(&repo, &render_profiles_file(&edited).unwrap());
    let synced = sync_profiles_file(&db, &p.id).unwrap();
    assert_eq!(synced.removed, vec![t.id.clone()]);
    assert!(synced.file.in_sync);
    assert_eq!(names(&db, &p), ["Lint", "Dev server"]);
    let dev_now = get_run_profile(&db, &dev.id).unwrap();
    assert_eq!(dev_now.steps, vec![ProfileStep::Command { name: "dev".into(), command: "npx vite --port $PORT".into() }]);
    assert_eq!(dev_now.sort_order, 1);

    // A name changed only in case is the same profile.
    edited[1].name = "DEV SERVER".into();
    write(&repo, &render_profiles_file(&edited).unwrap());
    let synced = sync_profiles_file(&db, &p.id).unwrap();
    assert!(synced.removed.is_empty());
    assert_eq!(get_run_profile(&db, &dev.id).unwrap().name, "DEV SERVER");

    // Values are cleaned as the editor's are.
    write(
        &repo,
        r#"{ "version": 1, "profiles": [ { "name": "  Tests ", "steps": [ { "kind": "command", "name": "run", "command": " npm test " } ], "workingDir": "./app/" } ] }"#,
    );
    sync_profiles_file(&db, &p.id).unwrap();
    let only = &list_run_profiles(&db, &p.id).unwrap()[0];
    assert_eq!((only.name.as_str(), only.working_dir.as_str()), ("Tests", "app"));
    assert_eq!(only.steps, vec![ProfileStep::command("npm test")]);
}

#[test]
fn a_broken_file_says_what_is_wrong_and_is_not_written_over() {
    let repo = repo();
    let db = open_in_memory().unwrap();
    let p = project(&db, &repo);
    create_run_profile(&db, &p.id, dev_server()).unwrap();
    create_run_profile(&db, &p.id, tests()).unwrap();
    save_profiles_file(&db, &p.id).unwrap();
    let before = list_run_profiles(&db, &p.id).unwrap();

    let check = |text: &str, says: &str| {
        write(&repo, text);
        let synced = sync_profiles_file(&db, &p.id).unwrap();
        let error = synced.file.error.clone().unwrap_or_default();
        assert!(error.contains(says), "“{error}” should say “{says}”");
        assert!(synced.file.exists && synced.file.in_repo && !synced.file.in_sync);
        assert_eq!(synced.file.count, None);
        // The profiles stay as they were loaded last.
        assert!(synced.removed.is_empty());
        assert_eq!(list_run_profiles(&db, &p.id).unwrap(), before);
        // Edits are refused rather than writing over the person's file.
        let refused = create_run_profile(&db, &p.id, release());
        assert!(matches!(&refused, Err(AppError::Invalid(m)) if m.contains("Fix the file")), "{refused:?}");
        assert_eq!(read(&repo), text);
        assert_eq!(list_run_profiles(&db, &p.id).unwrap(), before);
    };
    let one = |profile: &str| {
        format!(
            r#"{{ "version": 1, "profiles": [ {{ "name": "Dev", "steps": [{{ "kind": "command", "name": "dev", "command": "npm start" }}] }}, {profile} ] }}"#
        )
    };

    check("{ \"version\": 1, \"profiles\": [", ".hitbox/run-profiles.json isn't valid");
    check(r#"{ "version": 2, "profiles": [] }"#, "version 2");
    check(
        &one(r#"{ "name": "Tests", "steps": [{ "kind": "command", "name": "run", "command": " " }] }"#),
        "Profile 2 (“Tests”) in .hitbox/run-profiles.json: Step 1 needs a command.",
    );
    check(&one(r#"{ "name": "Tests" }"#), "Profile 2 (“Tests”) in .hitbox/run-profiles.json: missing field `steps`");
    check(&one(r#"{ "name": "Tests", "steps": [], "comand": "x" }"#), "unknown field `comand`");
    check(
        &one(r#"{ "name": "Tests", "id": "abc", "steps": [{ "kind": "command", "name": "run", "command": "x" }] }"#),
        "unknown field `id`",
    );
    check(
        &one(r#"{ "name": "Tests", "steps": [{ "kind": "command", "name": "run", "command": "x" }], "workingDir": "../up" }"#),
        "The working folder must be inside the repository",
    );
    check(
        &one(
            r#"{ "name": "Tests", "steps": [{ "kind": "command", "name": "run", "command": "x" }], "env": [{ "key": "PORT", "value": "1" }] }"#,
        ),
        "PORT is set for each run",
    );
    check(
        &one(r#"{ "name": "dev", "steps": [{ "kind": "command", "name": "run", "command": "x" }] }"#),
        "Two profiles in .hitbox/run-profiles.json are named “dev”",
    );

    // Fixed, it loads.
    write(&repo, &one(r#"{ "name": "Tests", "steps": [{ "kind": "command", "name": "run", "command": "npm test" }] }"#));
    let synced = sync_profiles_file(&db, &p.id).unwrap();
    assert!(synced.file.error.is_none() && synced.file.in_sync);
    assert_eq!(names(&db, &p), ["Dev", "Tests"]);
    assert!(load_profiles_file(&db, &p.id).is_ok());
    write(&repo, "nope");
    assert!(matches!(load_profiles_file(&db, &p.id), Err(AppError::Invalid(_))));
}

#[test]
fn edits_write_through_to_the_file_only_when_kept_there() {
    let repo = repo();
    let db = open_in_memory().unwrap();
    let p = project(&db, &repo);
    let dev = create_run_profile(&db, &p.id, dev_server()).unwrap();
    save_profiles_file(&db, &p.id).unwrap();

    // Add, edit and delete: each lands in the file.
    let t = create_run_profile(&db, &p.id, tests()).unwrap();
    assert!(read(&repo).contains("\"name\": \"Tests\""));
    update_run_profile(&db, &t.id, RunProfileInput { steps: vec![ProfileStep::command("npm run test:ci")], ..tests() }).unwrap();
    assert!(read(&repo).contains("npm run test:ci"));
    delete_run_profile(&db, &dev.id).unwrap();
    assert!(!read(&repo).contains("Dev server"));
    assert!(sync_profiles_file(&db, &p.id).unwrap().file.in_sync);

    // A change made in the file meanwhile isn't lost by an edit in the app.
    let mut text = read(&repo).replace("npm run test:ci", "vitest run");
    write(&repo, &text);
    create_run_profile(&db, &p.id, dev_server()).unwrap();
    text = read(&repo);
    assert!(text.contains("vitest run") && text.contains("Dev server"), "{text}");

    // Names are how the file matches profiles, so they must differ.
    let dup = create_run_profile(&db, &p.id, RunProfileInput { name: "tests".into(), ..tests() });
    assert!(matches!(dup, Err(AppError::Invalid(m)) if m.contains("Two profiles are named")));
    assert_eq!(names(&db, &p), ["Tests", "Dev server"]);
    assert_eq!(read(&repo), text);

    // The file gone (another branch checked out): the app keeps its profiles,
    // and the next edit writes it again.
    std::fs::remove_file(file(&repo)).unwrap();
    let status = sync_profiles_file(&db, &p.id).unwrap().file;
    assert!(status.in_repo && !status.exists && !status.in_sync && status.error.is_none());
    assert_eq!(names(&db, &p), ["Tests", "Dev server"]);
    create_run_profile(&db, &p.id, release()).unwrap();
    assert!(read(&repo).contains("Release"));

    // Stop keeping them there: the file is left alone from then on.
    let status = unlink_profiles_file(&db, &p.id).unwrap();
    assert!(!status.in_repo && status.exists && status.in_sync);
    let kept = read(&repo);
    create_run_profile(&db, &p.id, RunProfileInput { name: "Lint".into(), ..tests() }).unwrap();
    assert_eq!(read(&repo), kept);
    let status = sync_profiles_file(&db, &p.id).unwrap().file;
    assert!(!status.in_sync && status.count == Some(3));
    // Edits in the file aren't picked up either.
    write(&repo, &render_profiles_file(&[tests()]).unwrap());
    sync_profiles_file(&db, &p.id).unwrap();
    assert_eq!(names(&db, &p).len(), 4);
}

#[test]
fn loading_replaces_the_apps_profiles_with_the_files() {
    let repo = repo();
    let db = open_in_memory().unwrap();
    let p = project(&db, &repo);
    let dev = create_run_profile(&db, &p.id, dev_server()).unwrap();
    let old = create_run_profile(&db, &p.id, RunProfileInput { name: "Old".into(), ..tests() }).unwrap();
    write(&repo, &render_profiles_file(&[tests(), dev_server()]).unwrap());

    // Not kept in the repository: the file is noticed, not loaded.
    let status = sync_profiles_file(&db, &p.id).unwrap().file;
    assert!(!status.in_repo && status.exists && !status.in_sync && status.count == Some(2));
    assert_eq!(names(&db, &p), ["Dev server", "Old"]);

    let loaded = load_profiles_file(&db, &p.id).unwrap();
    assert_eq!(loaded.removed, vec![old.id]);
    assert!(loaded.file.in_repo && loaded.file.in_sync);
    assert_eq!(names(&db, &p), ["Tests", "Dev server"]);
    // Dev server is matched by name: same profile.
    assert!(get_run_profile(&db, &dev.id).is_ok());

    // Nothing to load.
    std::fs::remove_file(file(&repo)).unwrap();
    assert!(matches!(load_profiles_file(&db, &p.id), Err(AppError::NotFound(_))));
}

#[test]
fn a_new_project_adopts_the_file_only_if_its_there() {
    let db = open_in_memory().unwrap();
    let bare = repo();
    let p = project(&db, &bare);
    adopt_profiles_file(&db, &p.id).unwrap();
    assert!(!sync_profiles_file(&db, &p.id).unwrap().file.in_repo);
    assert!(!file(&bare).exists());

    let with = repo();
    // Even broken, it's adopted, so the card shows what's wrong.
    write(&with, "{");
    let q = project(&db, &with);
    adopt_profiles_file(&db, &q.id).unwrap();
    let status = sync_profiles_file(&db, &q.id).unwrap().file;
    assert!(status.in_repo && status.error.is_some());
    assert!(list_run_profiles(&db, &q.id).unwrap().is_empty());
}
