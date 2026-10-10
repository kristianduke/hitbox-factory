//! Clearing uncommitted changes out of the project folder so approved work
//! can merge, by hand or by the AI resolution, against a real `git` in a
//! temp repo.

use std::path::{Path, PathBuf};

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::diff::main_diff;
use hitbox_factory_lib::error::AppError;
use hitbox_factory_lib::git::{self, git, MergeOutcome};
use hitbox_factory_lib::main_resolver::what_changed;
use hitbox_factory_lib::models::{CleanFor, DiffSource, FileChange, NewProject};
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::store::create_project;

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
        assert!(main_diff(&self.repo, "main", CleanFor::Merge).unwrap().files.is_empty());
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

    let diff = main_diff(&d.repo, "main", CleanFor::Merge).unwrap();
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
    assert!(matches!(git::commit_main(&d.repo, "main", CleanFor::Merge, "  "), Err(AppError::Invalid(_))), "a message is needed");

    git::commit_main(&d.repo, "main", CleanFor::Merge, "Tune speed").unwrap();
    assert_eq!(sh(&d.repo, &["log", "-1", "--format=%s|%an"]), "Tune speed|Tester");
    assert_eq!(d.player(), "class Player { float speed; }\n", "the edit is kept");
    assert!(d.repo.join("Untracked.cs").exists());
    assert!(!sh(&d.repo, &["ls-files"]).contains("Untracked.cs"), "untracked files aren't committed");
    d.assert_clean_and_mergeable();
}

#[test]
fn stash_sets_main_aside_under_the_factorys_name() {
    let d = Dirty::new();
    git::stash_main(&d.repo, "main", CleanFor::Merge).unwrap();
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

    git::discard_main(&d.repo, "main", CleanFor::Merge).unwrap();
    assert_eq!(d.player(), "class Player {}\n");
    assert!(!d.repo.join("Staged.cs").exists(), "staged files were shown, so they go too");
    assert!(d.repo.join("Untracked.cs").exists(), "untracked files weren't shown; they stay");
    d.assert_clean_and_mergeable();
}

#[test]
fn clearing_main_needs_the_base_branch_checked_out() {
    let d = Dirty::new();
    sh(&d.repo, &["checkout", "-b", "experiment"]);
    assert!(git::commit_main(&d.repo, "main", CleanFor::Merge, "msg").is_err());
    assert!(git::stash_main(&d.repo, "main", CleanFor::Merge).is_err());
    assert!(git::discard_main(&d.repo, "main", CleanFor::Merge).is_err());
    assert_eq!(d.player(), "class Player { float speed; }\n", "nothing touched");
}

// ------------------------------------------------------------ AI resolution

/// After the agent commits part and stashes the rest, git says so: the new
/// commit, a new stash entry, nothing left.
#[test]
fn what_the_agent_did_is_read_back_from_git() {
    let d = Dirty::new();
    std::fs::write(d.repo.join("Enemy.cs"), "class Enemy { int hp; }\n").unwrap();
    let head = git::rev_parse(&d.repo, "HEAD").unwrap();
    let stash = git::stash_top(&d.repo);
    assert!(stash.is_none());

    let nothing = what_changed(&d.repo, "main", CleanFor::Merge, &head, stash.as_deref(), String::new()).unwrap();
    assert!(nothing.commits.is_empty() && !nothing.stashed);
    assert_eq!(nothing.left.files.len(), 2);

    sh(&d.repo, &["add", "Player.cs"]);
    sh(&d.repo, &["commit", "-m", "Give the player a speed"]);
    sh(&d.repo, &["stash", "push", "-m", "Hitbox Factory: enemy hp, half done", "--", "Enemy.cs"]);
    let r =
        what_changed(&d.repo, "main", CleanFor::Merge, &head, stash.as_deref(), "Committed one, stashed one.".into()).unwrap();
    assert_eq!(r.summary, "Committed one, stashed one.");
    assert_eq!(r.commits.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), vec!["Give the player a speed"]);
    assert!(r.stashed);
    assert!(r.left.files.is_empty());
    assert_eq!(d.player(), "class Player { float speed; }\n", "the commit kept the edit");
    d.assert_clean_and_mergeable();

    // An older stash entry isn't this run's.
    let stash = git::stash_top(&d.repo);
    let head = git::rev_parse(&d.repo, "HEAD").unwrap();
    let again = what_changed(&d.repo, "main", CleanFor::Merge, &head, stash.as_deref(), String::new()).unwrap();
    assert!(!again.stashed && again.commits.is_empty());
}

#[test]
fn the_resolver_is_told_to_keep_every_change() {
    let d = Dirty::new();
    let db = open_in_memory().unwrap();
    let mut project = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    project.brief = "A 2D fighter in Unity 6.".into();

    let changes = main_diff(&d.repo, "main", CleanFor::Merge).unwrap();
    let p = prompt::main_resolver_prompt(&project, "main", CleanFor::Merge, &changes);
    for needle in ["A 2D fighter", "Uncommitted changes on `main`", "- Player.cs (modified, +1 -1)", "commit or stash"] {
        assert!(p.contains(needle), "missing {needle:?} in:\n{p}");
    }

    let rules = prompt::main_resolver_rules("main", CleanFor::Merge);
    for needle in ["git commit -m", "git stash push", "Never discard, revert or edit", "Leave untracked files alone", "on `main`"]
    {
        assert!(rules.contains(needle), "missing {needle:?} in:\n{rules}");
    }
    assert!(rules.contains("one plain git command per call"));
    for chained in ["`cd`", "`-C`", "`&&`", "`;`", "pipes", "`$(...)`", "redirects"] {
        assert!(rules.contains(chained), "{chained} isn't ruled out");
    }
    assert!(rules.contains("another `-m`") && rules.contains("retry it as one plain git command"));
    assert!(!rules.contains('—') && !p.contains('—'), "no em dashes");
}

// ------------------------------------------------- starting without worktrees

impl Dirty {
    /// A new file next to the edit: a start must clear it too.
    fn with_new_file(self) -> Self {
        std::fs::write(self.repo.join("Untracked.cs"), "class Untracked {}\n").unwrap();
        self
    }

    /// What starting a card without a worktree does: checks out its branch.
    fn assert_startable(&self) {
        assert!(git::main_is_clean_for(&self.repo, CleanFor::Start).unwrap());
        assert!(main_diff(&self.repo, "main", CleanFor::Start).unwrap().files.is_empty());
        let card = git::card_branch("FGT-9", "start1");
        git::ensure_main_on_branch(&self.repo, &card, "main").unwrap();
        assert_eq!(git::current_branch(&self.repo).as_deref(), Some(card.as_str()));
    }
}

#[test]
fn a_dirty_folder_blocks_a_start_with_its_own_error() {
    let d = Dirty::new();
    let card = git::card_branch("FGT-9", "start1");
    let err = git::ensure_main_on_branch(&d.repo, &card, "main").err().expect("should refuse");
    assert!(matches!(err, AppError::MainDirty(_)), "{err:?}");
    assert_eq!(err.to_string(), "The project folder has uncommitted changes. Commit or stash them, then start the card.");

    // A new file alone blocks it too, though it wouldn't block a merge.
    sh(&d.repo, &["add", "Player.cs"]);
    sh(&d.repo, &["commit", "-m", "speed"]);
    std::fs::write(d.repo.join("Untracked.cs"), "class Untracked {}\n").unwrap();
    assert!(git::main_is_clean(&d.repo).unwrap());
    let err = git::ensure_main_on_branch(&d.repo, &card, "main").err().expect("should refuse");
    assert!(matches!(err, AppError::MainDirty(_)), "{err:?}");
    assert_eq!(git::current_branch(&d.repo).as_deref(), Some("main"), "nothing checked out");
}

#[test]
fn main_diff_for_a_start_shows_new_files_and_the_branch() {
    let d = Dirty::new().with_new_file();
    sh(&d.repo, &["checkout", "-b", "experiment"]);
    let merge: Vec<String> = main_diff(&d.repo, "main", CleanFor::Merge).unwrap().files.into_iter().map(|f| f.path).collect();
    assert_eq!(merge, vec!["Player.cs"]);

    let start = main_diff(&d.repo, "main", CleanFor::Start).unwrap();
    assert_eq!(start.branch.as_deref(), Some("experiment"));
    let files: Vec<(&str, FileChange)> = start.files.iter().map(|f| (f.path.as_str(), f.change)).collect();
    assert_eq!(files, vec![("Player.cs", FileChange::Modified), ("Untracked.cs", FileChange::Added)]);
}

#[test]
fn commit_for_a_start_takes_new_files_on_the_checked_out_branch() {
    let d = Dirty::new().with_new_file();
    sh(&d.repo, &["checkout", "-b", "experiment"]);
    git::commit_main(&d.repo, "main", CleanFor::Start, "Speed and a new class").unwrap();
    assert_eq!(sh(&d.repo, &["log", "-1", "--format=%s", "experiment"]), "Speed and a new class");
    assert!(sh(&d.repo, &["ls-files"]).contains("Untracked.cs"), "the new file is committed");
    assert_eq!(sh(&d.repo, &["log", "-1", "--format=%s", "main"]), "init", "main is untouched");
    d.assert_startable();
}

#[test]
fn stash_for_a_start_takes_new_files_too() {
    let d = Dirty::new().with_new_file();
    git::stash_main(&d.repo, "main", CleanFor::Start).unwrap();
    assert!(!d.repo.join("Untracked.cs").exists());
    assert!(sh(&d.repo, &["stash", "list"]).contains(git::START_STASH_MESSAGE));
    d.assert_startable();

    // Both come back from the stash.
    sh(&d.repo, &["checkout", "main"]);
    sh(&d.repo, &["stash", "pop"]);
    assert_eq!(d.player(), "class Player { float speed; }\n");
    assert!(d.repo.join("Untracked.cs").exists());
}

#[test]
fn discard_for_a_start_removes_new_files_but_not_ignored_ones() {
    let d = Dirty::new().with_new_file();
    std::fs::write(d.repo.join(".gitignore"), "Library/\n").unwrap();
    sh(&d.repo, &["add", ".gitignore"]);
    sh(&d.repo, &["commit", "-m", "ignore"]);
    std::fs::create_dir_all(d.repo.join("Library")).unwrap();
    std::fs::write(d.repo.join("Library").join("cache.bin"), "x").unwrap();

    git::discard_main(&d.repo, "main", CleanFor::Start).unwrap();
    assert_eq!(d.player(), "class Player {}\n");
    assert!(!d.repo.join("Untracked.cs").exists());
    assert!(d.repo.join("Library").join("cache.bin").exists(), "ignored files stay");
    d.assert_startable();
}

#[test]
fn clearing_for_a_start_needs_a_branch() {
    let d = Dirty::new();
    let head = git::rev_parse(&d.repo, "HEAD").unwrap();
    sh(&d.repo, &["checkout", "--detach", &head]);
    assert!(matches!(git::commit_main(&d.repo, "main", CleanFor::Start, "msg"), Err(AppError::Invalid(_))));
    assert!(git::stash_main(&d.repo, "main", CleanFor::Start).is_err());
    assert!(git::discard_main(&d.repo, "main", CleanFor::Start).is_err());
    assert_eq!(d.player(), "class Player { float speed; }\n", "nothing touched");
}

/// What the agent may run (add, commit, stash push) is enough to clear the
/// folder for a start, new files included.
#[test]
fn what_the_agent_did_for_a_start_leaves_it_startable() {
    let d = Dirty::new().with_new_file();
    std::fs::write(d.repo.join("Debug.log"), "noise\n").unwrap();
    let head = git::rev_parse(&d.repo, "HEAD").unwrap();
    let stash = git::stash_top(&d.repo);
    assert_eq!(what_changed(&d.repo, "main", CleanFor::Start, &head, None, String::new()).unwrap().left.files.len(), 3);

    sh(&d.repo, &["add", "Player.cs", "Untracked.cs"]);
    sh(&d.repo, &["commit", "-m", "Give the player a speed"]);
    sh(&d.repo, &["stash", "push", "--include-untracked", "-m", "Hitbox Factory: debug log", "--", "Debug.log"]);
    let r = what_changed(&d.repo, "main", CleanFor::Start, &head, stash.as_deref(), String::new()).unwrap();
    assert_eq!(r.commits.len(), 1);
    assert!(r.stashed);
    assert!(r.left.files.is_empty());
    d.assert_startable();
}

#[test]
fn the_resolver_for_a_start_clears_new_files_on_the_checked_out_branch() {
    let d = Dirty::new().with_new_file();
    let db = open_in_memory().unwrap();
    let project = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        false,
    )
    .unwrap();
    let changes = main_diff(&d.repo, "main", CleanFor::Start).unwrap();
    let p = prompt::main_resolver_prompt(&project, "experiment", CleanFor::Start, &changes);
    for needle in ["Uncommitted changes on `experiment`", "- Untracked.cs (added, +1 -0)", "new files too", "a card can start"] {
        assert!(p.contains(needle), "missing {needle:?} in:\n{p}");
    }

    let rules = prompt::main_resolver_rules("experiment", CleanFor::Start);
    for needle in [
        "on `experiment`",
        "can't start",
        "--include-untracked",
        "`git status --porcelain` prints",
        "Never discard, revert or edit",
    ] {
        assert!(rules.contains(needle), "missing {needle:?} in:\n{rules}");
    }
    assert!(!rules.contains("Leave untracked files alone") && !rules.contains("--untracked-files=no"));
    assert!(!rules.contains('—') && !p.contains('—'), "no em dashes");
}
