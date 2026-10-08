//! Repository inspection against a real `git`.

use hitbox_factory_lib::git::{git, inspect_repo};

#[test]
fn inspects_a_fresh_repo() {
    let dir = std::env::temp_dir().join(format!("hf-git-{}", hitbox_factory_lib::store::new_id()));
    std::fs::create_dir_all(dir.join("Assets")).unwrap();
    std::fs::create_dir_all(dir.join("ProjectSettings")).unwrap();
    assert!(git(&dir).args(["init", "-b", "main"]).status().unwrap().success());

    let info = inspect_repo(dir.to_str().unwrap()).unwrap();
    assert_eq!(info.current_branch.as_deref(), Some("main"));
    assert!(info.is_unity);
    assert!(info.branches.is_empty()); // unborn until the first commit

    assert!(inspect_repo(std::env::temp_dir().join("hf-definitely-missing").to_str().unwrap()).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn inits_a_plain_folder_with_a_first_commit() {
    use hitbox_factory_lib::error::AppError;
    use hitbox_factory_lib::git::init_repo;
    let dir = std::env::temp_dir().join(format!("hf-init-{}", hitbox_factory_lib::store::new_id()));
    std::fs::create_dir_all(dir.join("Assets")).unwrap();
    std::fs::create_dir_all(dir.join("ProjectSettings")).unwrap();
    std::fs::create_dir_all(dir.join("Library")).unwrap();
    std::fs::write(dir.join("Assets/Player.cs"), "class Player {}").unwrap();
    std::fs::write(dir.join("Library/cache.bin"), "junk").unwrap();
    let path = dir.to_str().unwrap();

    assert!(matches!(inspect_repo(path), Err(AppError::NotARepo(_))));
    let info = init_repo(path).unwrap();
    assert_eq!(info.current_branch.as_deref(), Some("main"));
    assert_eq!(info.branches, vec!["main".to_string()]); // committed, so main exists
    assert!(info.is_unity);

    let tracked = String::from_utf8(git(&dir).args(["ls-files"]).output().unwrap().stdout).unwrap();
    assert!(tracked.contains("Assets/Player.cs"));
    assert!(tracked.contains(".gitignore"));
    assert!(!tracked.contains("Library/"), "Unity's Library is ignored");
    // Twice is refused.
    assert!(init_repo(path).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}
