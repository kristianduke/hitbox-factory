//! GitHub helpers: parsing what people paste, and a project's origin against
//! a real `git` (a local bare repo stands in for GitHub).

use std::path::{Path, PathBuf};

use hitbox_factory_lib::git::git;
use hitbox_factory_lib::github::{parse_repo, push, remote_info};

#[test]
fn parses_pasted_repositories() {
    for input in [
        "kristianduke/hitbox-factory",
        "https://github.com/kristianduke/hitbox-factory",
        "https://github.com/kristianduke/hitbox-factory.git",
        "https://github.com/kristianduke/hitbox-factory/tree/main/src",
        "git@github.com:kristianduke/hitbox-factory.git",
        "  github.com/kristianduke/hitbox-factory/ ",
    ] {
        assert_eq!(parse_repo(input).as_deref(), Some("kristianduke/hitbox-factory"), "{input}");
    }
    for input in ["", "hitbox-factory", "https://gitlab.com/a/b", "a/b c", "user@host:a/b"] {
        assert_eq!(parse_repo(input), None, "{input}");
    }
}

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("hf-gh-{name}-{}", hitbox_factory_lib::store::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn sh(dir: &Path, args: &[&str]) {
    let out = git(dir).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
}

fn commit(dir: &Path, file: &str) {
    std::fs::write(dir.join(file), file).unwrap();
    sh(dir, &["add", "-A"]);
    sh(dir, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", file]);
}

#[test]
fn reports_and_pushes_to_origin() {
    let repo = temp("repo");
    let remote = temp("remote");
    sh(&repo, &["init", "-b", "main"]);
    commit(&repo, "a.txt");

    // Local only.
    let info = remote_info(&repo, "main");
    assert_eq!(info.url, None);
    assert_eq!(info.unpushed, None);
    assert!(push(&repo, "main").is_err());

    // An origin that doesn't have main yet.
    sh(&remote, &["init", "--bare", "-b", "main"]);
    sh(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    let info = remote_info(&repo, "main");
    assert!(info.url.is_some());
    assert_eq!(info.github, None);
    assert_eq!(info.unpushed, None);

    push(&repo, "main").unwrap();
    assert_eq!(remote_info(&repo, "main").unpushed, Some(0));

    commit(&repo, "b.txt");
    commit(&repo, "c.txt");
    assert_eq!(remote_info(&repo, "main").unpushed, Some(2));
    push(&repo, "main").unwrap();
    assert_eq!(remote_info(&repo, "main").unpushed, Some(0));

    let _ = std::fs::remove_dir_all(&repo);
    let _ = std::fs::remove_dir_all(&remote);
}
