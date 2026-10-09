//! Clearing uncommitted changes out of the project folder so approved work
//! can merge, against a real `git` in a temp repo.

use std::path::{Path, PathBuf};

use hitbox_factory_lib::diff::main_diff;
use hitbox_factory_lib::error::AppError;
use hitbox_factory_lib::git::{self, git, MergeOutcome};
use hitbox_factory_lib::models::{DiffSource, FileChange};

fn sh(dir: &Path, args: &[&str]) -> String {
    let out = git(dir).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// A repo with a card branch one commit ahead of `main`, and the user's
/// uncommitted edit to `Player.cs` in the main checkout.
struct Dirty {
    root: PathBuf,
    repo: PathBuf,
    branch: String,
}

impl Dirty {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("hf-main-{}", hitbox_factory_lib::store::new_id()));
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        sh(&repo, &["init", "-b", "main"]);
        // Commits made by the app need an identity; a test machine may have none.
        sh(&repo, &["config", "user.name", "Tester"]);
        sh(&repo, &["config", "user.email", "tester@example.com"]);
        std::fs::write(repo.join("Player.cs"), "class Player {}\n").unwrap();
        std::fs::write(repo.join("Enemy.cs"), "class Enemy {}\n").unwrap();
        sh(&repo, &["add", "-A"]);
        sh(&repo, &["commit", "-m", "init"]);

        let wt = root.join("worktrees").join("fgt-1");
        let branch = git::card_branch("FGT-1", "a");
        git::ensure_worktree(&repo, &wt, &branch, "main").unwrap();
        std::fs::write(wt.join("Dash.cs"), "class Dash {}\n").unwrap();
        git::commit_leftovers(&wt, "Dash").unwrap();

        std::fs::write(repo.join("Player.cs"), "class Player { float speed; }\n").unwrap();
        Dirty { root, repo, branch }
    }

    fn assert_clean_and_mergeable(&self) {
        assert!(git::main_is_clean(&self.repo).unwrap());
        assert!(main_diff(&self.repo, "main").unwrap().files.is_empty());
        let outcome = git::merge_into_base(&self.repo, "main", &self.branch, "Merge FGT-1: Dash").unwrap();
        assert!(matches!(outcome, MergeOutcome::Merged));
        assert!(self.repo.join("Dash.cs").exists(), "merged into the main checkout");
    }

    fn player(&self) -> String {
        std::fs::read_to_string(self.repo.join("Player.cs")).unwrap().replace("\r\n", "\n")
    }
}

impl Drop for Dirty {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn a_dirty_main_is_its_own_error() {
    let d = Dirty::new();
    let err = git::merge_into_base(&d.repo, "main", &d.branch, "Merge").err().expect("should refuse");
    assert!(matches!(err, AppError::MainDirty(_)), "{err:?}");
    assert!(err.to_string().contains("uncommitted"), "{err}");

    // Another branch checked out is still the plain error, checked first.
    sh(&d.repo, &["stash"]);
    sh(&d.repo, &["checkout", "-b", "experiment"]);
    std::fs::write(d.repo.join("Player.cs"), "dirty on experiment\n").unwrap();
    let err = git::merge_into_base(&d.repo, "main", &d.branch, "Merge").err().expect("should refuse");
    assert!(matches!(err, AppError::Invalid(_)), "{err:?}");
}

#[test]
fn main_diff_shows_tracked_changes_staged_or_not() {
    let d = Dirty::new();
    std::fs::remove_file(d.repo.join("Enemy.cs")).unwrap();
    std::fs::write(d.repo.join("Staged.cs"), "class Staged {}\n").unwrap();
    sh(&d.repo, &["add", "Staged.cs"]);
    std::fs::write(d.repo.join("Untracked.cs"), "class Untracked {}\n").unwrap();

    let diff = main_diff(&d.repo, "main").unwrap();
    assert_eq!(diff.source, DiffSource::Main);
    assert!(diff.uncommitted);
    let files: Vec<(&str, FileChange)> = diff.files.iter().map(|f| (f.path.as_str(), f.change)).collect();
    assert_eq!(
        files,
        vec![("Enemy.cs", FileChange::Deleted), ("Player.cs", FileChange::Modified), ("Staged.cs", FileChange::Added)],
        "untracked files aren't shown: the merge ignores them"
    );
    let player = &diff.files[1];
    assert_eq!((player.additions, player.deletions), (1, 1));
}

#[test]
fn commit_clears_main_as_the_user() {
    let d = Dirty::new();
    std::fs::write(d.repo.join("Untracked.cs"), "class Untracked {}\n").unwrap();
    assert!(matches!(git::commit_main(&d.repo, "main", "  "), Err(AppError::Invalid(_))), "a message is needed");

    git::commit_main(&d.repo, "main", "Tune speed").unwrap();
    assert_eq!(sh(&d.repo, &["log", "-1", "--format=%s|%an"]), "Tune speed|Tester");
    assert_eq!(d.player(), "class Player { float speed; }\n", "the edit is kept");
    assert!(d.repo.join("Untracked.cs").exists());
    assert!(!sh(&d.repo, &["ls-files"]).contains("Untracked.cs"), "untracked files aren't committed");
    d.assert_clean_and_mergeable();
}

#[test]
fn stash_sets_main_aside_under_the_factorys_name() {
    let d = Dirty::new();
    git::stash_main(&d.repo, "main", git::MAIN_STASH_MESSAGE).unwrap();
    assert_eq!(d.player(), "class Player {}\n");
    assert!(sh(&d.repo, &["stash", "list"]).contains(git::MAIN_STASH_MESSAGE));
    d.assert_clean_and_mergeable();

    // The edit comes back from the stash.
    sh(&d.repo, &["stash", "pop"]);
    assert_eq!(d.player(), "class Player { float speed; }\n");
}

#[test]
fn discard_throws_away_tracked_changes_only() {
    let d = Dirty::new();
    std::fs::write(d.repo.join("Staged.cs"), "class Staged {}\n").unwrap();
    sh(&d.repo, &["add", "Staged.cs"]);
    std::fs::write(d.repo.join("Untracked.cs"), "class Untracked {}\n").unwrap();

    git::discard_main(&d.repo, "main").unwrap();
    assert_eq!(d.player(), "class Player {}\n");
    assert!(!d.repo.join("Staged.cs").exists(), "staged files were shown, so they go too");
    assert!(d.repo.join("Untracked.cs").exists(), "untracked files weren't shown; they stay");
    d.assert_clean_and_mergeable();
}

#[test]
fn clearing_main_needs_the_base_branch_checked_out() {
    let d = Dirty::new();
    sh(&d.repo, &["checkout", "-b", "experiment"]);
    assert!(git::commit_main(&d.repo, "main", "msg").is_err());
    assert!(git::stash_main(&d.repo, "main", git::MAIN_STASH_MESSAGE).is_err());
    assert!(git::discard_main(&d.repo, "main").is_err());
    assert_eq!(d.player(), "class Player { float speed; }\n", "nothing touched");
}
