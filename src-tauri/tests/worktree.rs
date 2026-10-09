//! Card worktrees and merging, against a real `git` in a temp repo.

use std::path::{Path, PathBuf};

use hitbox_factory_lib::git::{self, git, MergeOutcome};

fn sh(dir: &Path, args: &[&str]) -> String {
    let out = git(dir).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

struct Repo {
    root: PathBuf,
    repo: PathBuf,
}

impl Repo {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("hf-wt-{}", hitbox_factory_lib::store::new_id()));
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        sh(&repo, &["init", "-b", "main"]);
        std::fs::write(repo.join("Player.cs"), "class Player {}\n").unwrap();
        sh(&repo, &["add", "-A"]);
        sh(&repo, &["commit", "-m", "init"]);
        Repo { root, repo }
    }
    fn worktree(&self, code: &str) -> PathBuf {
        self.root.join("worktrees").join(code)
    }
}

impl Drop for Repo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn worktree_commit_merge_cleanup() {
    let r = Repo::new();
    let wt = r.worktree("fgt-1");
    let branch = git::card_branch("FGT-1", "01ddd039-5fbf-4e62");
    assert_eq!(branch, "factory/fgt-1-01ddd0");
    // Same code, different card: a different branch.
    assert_ne!(branch, git::card_branch("FGT-1", "9a507d81-2a1d"));

    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();
    assert!(wt.join("Player.cs").exists());
    // Idempotent: a second call reuses it.
    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();

    // The agent forgot to commit: approval commits for it.
    std::fs::write(wt.join("Dash.cs"), "class Dash {}\n").unwrap();
    assert!(git::commit_leftovers(&wt, "FGT-1: leftovers").unwrap());
    assert!(!git::commit_leftovers(&wt, "FGT-1: leftovers").unwrap(), "nothing left the second time");
    assert_eq!(git::commits_ahead(&r.repo, "main", &branch).unwrap(), 1);

    let outcome = git::merge_into_base(&r.repo, "main", &branch, "Merge FGT-1: Dash").unwrap();
    assert!(matches!(outcome, MergeOutcome::Merged));
    assert!(r.repo.join("Dash.cs").exists(), "merged into the main checkout");
    assert!(sh(&r.repo, &["log", "-1", "--format=%s"]).contains("Merge FGT-1"));

    git::remove_worktree(&r.repo, &wt, &branch).unwrap();
    assert!(!wt.exists());
    assert!(sh(&r.repo, &["branch", "--list", &branch]).is_empty(), "merged branch deleted");
}

#[test]
fn reopened_card_reuses_its_branch() {
    let r = Repo::new();
    let wt = r.worktree("fgt-2");
    let branch = git::card_branch("FGT-2", "b");
    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();
    std::fs::write(wt.join("A.cs"), "a\n").unwrap();
    git::commit_leftovers(&wt, "work").unwrap();

    // The worktree folder goes away (deleted by hand); the branch survives.
    sh(&r.repo, &["worktree", "remove", "--force", wt.to_str().unwrap()]);
    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();
    assert!(wt.join("A.cs").exists(), "work on the branch came back");
}

#[test]
fn conflicts_abort_cleanly() {
    let r = Repo::new();
    let wt = r.worktree("fgt-3");
    let branch = git::card_branch("FGT-3", "c");
    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();

    std::fs::write(wt.join("Player.cs"), "class Player { int hp; }\n").unwrap();
    git::commit_leftovers(&wt, "agent edit").unwrap();
    std::fs::write(r.repo.join("Player.cs"), "class Player { float speed; }\n").unwrap();
    sh(&r.repo, &["commit", "-am", "someone else's edit"]);

    let outcome = git::merge_into_base(&r.repo, "main", &branch, "Merge").unwrap();
    let MergeOutcome::Conflict(files) = outcome else { panic!("expected a conflict") };
    assert_eq!(files, vec!["Player.cs".to_string()]);
    // Aborted: the main checkout is exactly as it was.
    assert!(sh(&r.repo, &["status", "--porcelain"]).is_empty());
    assert_eq!(std::fs::read_to_string(r.repo.join("Player.cs")).unwrap().trim(), "class Player { float speed; }");
}

#[test]
fn refuses_to_merge_over_the_users_work() {
    let r = Repo::new();
    let wt = r.worktree("fgt-4");
    let branch = git::card_branch("FGT-4", "d");
    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();
    std::fs::write(wt.join("B.cs"), "b\n").unwrap();
    git::commit_leftovers(&wt, "work").unwrap();

    // Uncommitted edits in the user's checkout: refuse.
    std::fs::write(r.repo.join("Player.cs"), "edited, not committed\n").unwrap();
    let err = git::merge_into_base(&r.repo, "main", &branch, "Merge").err().expect("should refuse");
    assert!(err.to_string().contains("uncommitted"), "{err}");
    sh(&r.repo, &["checkout", "--", "Player.cs"]);

    // Another branch checked out: refuse.
    sh(&r.repo, &["checkout", "-b", "experiment"]);
    let err = git::merge_into_base(&r.repo, "main", &branch, "Merge").err().expect("should refuse");
    assert!(err.to_string().contains("experiment"), "{err}");
}

#[test]
fn unborn_base_branch_is_explained() {
    let root = std::env::temp_dir().join(format!("hf-wt-{}", hitbox_factory_lib::store::new_id()));
    std::fs::create_dir_all(&root).unwrap();
    sh(&root, &["init", "-b", "main"]);
    let err = git::ensure_worktree(&root, &root.join("wt"), "factory/x-1", "main").err().expect("no commits yet");
    assert!(err.to_string().contains("no commits"), "{err}");
    let _ = std::fs::remove_dir_all(&root);
}

/// What an approval that merged but couldn't delete every file leaves
/// behind: the folder, with git's record of it gone.
fn forget_worktree(repo: &Path, code: &str) {
    std::fs::remove_dir_all(repo.join(".git").join("worktrees").join(code)).unwrap();
}

#[test]
fn removes_a_folder_git_has_let_go_of() {
    let r = Repo::new();
    let wt = r.worktree("fgt-5");
    let branch = git::card_branch("FGT-5", "e");
    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();
    assert!(git::is_worktree(&r.repo, &wt));

    forget_worktree(&r.repo, "fgt-5");
    assert!(!git::is_worktree(&r.repo, &wt));
    assert!(wt.exists());

    git::remove_worktree(&r.repo, &wt, &branch).unwrap();
    assert!(!wt.exists(), "folder deleted by hand");
    assert!(sh(&r.repo, &["branch", "--list", &branch]).is_empty(), "unworked branch deleted");
}

#[test]
fn finds_the_merge_of_an_already_merged_branch() {
    let r = Repo::new();
    let wt = r.worktree("fgt-6");
    let branch = git::card_branch("FGT-6", "f");
    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();
    // No work yet: nothing merged it.
    assert_eq!(git::merge_commit_for(&r.repo, "main", &branch).unwrap(), None);

    std::fs::write(wt.join("C.cs"), "c\n").unwrap();
    git::commit_leftovers(&wt, "work").unwrap();
    assert!(matches!(git::merge_into_base(&r.repo, "main", &branch, "Merge FGT-6").unwrap(), MergeOutcome::Merged));
    let merge = git::rev_parse(&r.repo, "HEAD").unwrap();
    // Later work on main doesn't hide it.
    std::fs::write(r.repo.join("D.cs"), "d\n").unwrap();
    sh(&r.repo, &["add", "-A"]);
    sh(&r.repo, &["commit", "-m", "later"]);

    assert!(matches!(git::merge_into_base(&r.repo, "main", &branch, "Merge FGT-6").unwrap(), MergeOutcome::NothingToMerge));
    assert_eq!(git::merge_commit_for(&r.repo, "main", &branch).unwrap(), Some(merge));
    assert_eq!(git::merge_commit_for(&r.repo, "main", "factory/gone-1").unwrap(), None, "no such branch");
}

/// HF-37: a dev build run from the worktree rewrote files with nothing new in
/// them but line endings and timestamps. Status lists them, staging them comes
/// to nothing, and approving must still go through.
#[test]
fn leftovers_with_no_real_changes_commit_nothing() {
    let r = Repo::new();
    // Checkouts get CRLF whatever this machine's git says, as on Windows.
    sh(&r.repo, &["config", "core.autocrlf", "true"]);
    let wt = r.worktree("fgt-7");
    let branch = git::card_branch("FGT-7", "g");
    git::ensure_worktree(&r.repo, &wt, &branch, "main").unwrap();
    assert_eq!(std::fs::read(wt.join("Player.cs")).unwrap(), b"class Player {}\r\n");
    std::fs::write(wt.join("Dash.cs"), "class Dash {}\n").unwrap();
    assert!(git::commit_leftovers(&wt, "work").unwrap());

    // The churn: LF where the checkout wrote CRLF, and a file rewritten as it was.
    std::fs::write(wt.join("Player.cs"), "class Player {}\n").unwrap();
    std::fs::write(wt.join("Dash.cs"), std::fs::read(wt.join("Dash.cs")).unwrap()).unwrap();
    assert!(!sh(&wt, &["status", "--porcelain"]).is_empty(), "status sees a change");

    assert!(!git::commit_leftovers(&wt, "FGT-7: leftovers").unwrap(), "but there's nothing to commit");
    assert_eq!(git::commits_ahead(&r.repo, "main", &branch).unwrap(), 1);
    assert!(matches!(git::merge_into_base(&r.repo, "main", &branch, "Merge FGT-7").unwrap(), MergeOutcome::Merged));
}

/// A git failure always says something: stdout when stderr is empty, else
/// which command failed.
#[test]
fn git_failures_are_never_blank() {
    let r = Repo::new();
    // "nothing to commit" goes to stdout only.
    let args = ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "empty"];
    let out = git(&r.repo).args(args).output().unwrap();
    assert!(!out.status.success() && out.stderr.is_empty());
    assert!(git::failure(&args, &out).to_string().contains("nothing to commit"));

    // A diff that finds a change exits 1 and prints nothing at all.
    std::fs::write(r.repo.join("Player.cs"), "class Player { }\n").unwrap();
    let args = ["-c", "core.autocrlf=false", "diff", "--quiet"];
    let out = git(&r.repo).args(args).output().unwrap();
    assert!(!out.status.success() && out.stdout.is_empty() && out.stderr.is_empty());
    assert_eq!(git::failure(&args, &out).to_string(), "“git diff” failed without saying why.");
}
