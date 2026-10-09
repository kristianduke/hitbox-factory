//! Schema migrations.

#[test]
fn migrations_apply_to_a_fresh_database() {
    hitbox_factory_lib::db::open_in_memory().unwrap();
}

#[test]
fn run_profiles_become_one_command_step() {
    use hitbox_factory_lib::models::ProfileStep;
    use hitbox_factory_lib::profile_store::get_run_profile;

    // The schema just before steps, with a profile saved the old way.
    let migrations = hitbox_factory_lib::db::migrations();
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    migrations.to_version(&mut db, 9).unwrap();
    db.execute_batch(
        r#"
        INSERT INTO projects (id, name, key, repo_path, created_at, updated_at) VALUES ('p', 'Web', 'WEB', 'C:/web', 0, 0);
        INSERT INTO run_profiles (id, project_id, name, command, working_dir, env, url, setup_command, copy_files,
                                  sort_order, created_at, updated_at)
        VALUES ('dev', 'p', 'Dev server', 'npm run dev -- --port $PORT', 'web', '[{"key":"A","value":"1"}]',
                'http://localhost:$PORT', 'npm ci', '[".env.local"]', 0, 1, 2);
        "#,
    )
    .unwrap();

    migrations.to_latest(&mut db).unwrap();
    let dev = get_run_profile(&db, "dev").unwrap();
    assert_eq!(dev.steps, vec![ProfileStep::Command { name: "run".into(), command: "npm run dev -- --port $PORT".into() }]);
    // Everything else as it was.
    assert_eq!(
        (dev.name.as_str(), dev.working_dir.as_str(), dev.url.as_deref(), dev.setup_command.as_deref()),
        ("Dev server", "web", Some("http://localhost:$PORT"), Some("npm ci"))
    );
    assert_eq!((dev.env.len(), dev.copy_files.len(), dev.created_at, dev.updated_at), (1, 1, 1.0, 2.0));
}
