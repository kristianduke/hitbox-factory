//! What happens after an approved merge, against a real `git` in a temp repo,
//! and the job objects that end what a run started.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::git::{self, git, MergeOutcome};
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::runner::{finish_approval, revert_merged};
use hitbox_factory_lib::{run_store, store};
use rusqlite::Connection;

fn sh(dir: &Path, args: &[&str]) -> String {
    let out = git(dir).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// A repo, and a card in Review whose worktree holds one committed change.
struct Fixture {
    root: PathBuf,
    repo: PathBuf,
    worktree: PathBuf,
    branch: String,
    db: Mutex<Connection>,
    project: Project,
    card: Card,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("hf-ap-{}", store::new_id()));
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        sh(&repo, &["init", "-b", "main"]);
        std::fs::write(repo.join("Player.cs"), "class Player {}\n").unwrap();
        sh(&repo, &["add", "-A"]);
        sh(&repo, &["commit", "-m", "init"]);

        let db = open_in_memory().unwrap();
        let project = store::create_project(
            &db,
            NewProject {
                name: "Fighter".into(),
                key: "FGT".into(),
                repo_path: repo.to_string_lossy().into(),
                base_branch: "main".into(),
            },
            false,
        )
        .unwrap();
        let card = store::create_card(
            &db,
            &project.id,
            NewCard {
                title: "Dash".into(),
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

        let worktree = root.join("worktrees").join("fgt-1");
        let branch = git::card_branch(&card.code, &card.id);
        git::ensure_worktree(&repo, &worktree, &branch, "main").unwrap();
        std::fs::write(worktree.join("Dash.cs"), "class Dash {}\n").unwrap();
        git::commit_leftovers(&worktree, "Dash").unwrap();
        run_store::set_card_work(&db, &card.id, Some(&branch), Some(&worktree.to_string_lossy()), None).unwrap();
        run_store::set_card_status(&db, &card.id, CardStatus::Review).unwrap();

        Fixture { root, repo, worktree, branch, db: Mutex::new(db), project, card }
    }

    fn merge(&self) -> MergeOutcome {
        git::merge_into_base(&self.repo, "main", &self.branch, "Merge FGT-1: Dash").unwrap()
    }

    fn finish(&self, outcome: &MergeOutcome) -> Option<String> {
        finish_approval(&self.db, &self.repo, &self.project, &self.card.id, &self.branch, &self.worktree, outcome).unwrap()
    }

    fn card(&self) -> Card {
        store::get_card(&self.db.lock().unwrap(), &self.card.id).unwrap()
    }

    fn notes(&self) -> Vec<String> {
        run_store::list_thread(&self.db.lock().unwrap(), &self.card.id).unwrap().into_iter().map(|t| t.body).collect()
    }

    fn merged_commit(&self) -> Option<String> {
        run_store::merged_commit(&self.db.lock().unwrap(), &self.card.id).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn approval_cleans_up_after_a_merge() {
    let f = Fixture::new();
    assert!(matches!(f.merge(), MergeOutcome::Merged));
    let merged = f.finish(&MergeOutcome::Merged);

    assert_eq!(merged, Some(git::rev_parse(&f.repo, "HEAD").unwrap()));
    assert_eq!(f.merged_commit(), merged);
    let card = f.card();
    assert_eq!(card.status, CardStatus::Done);
    assert_eq!((card.branch, card.worktree_path), (None, None));
    assert!(!f.worktree.exists());
    assert_eq!(f.notes().len(), 1, "{:?}", f.notes());
    assert!(f.notes()[0].contains("Approved and merged"));
}

/// A file something still holds open (a dev server the agent left running)
/// stops the folder going, but the approval still finishes.
#[cfg(windows)]
#[test]
fn approval_finishes_when_the_worktree_cant_be_deleted() {
    use std::os::windows::fs::OpenOptionsExt;

    let f = Fixture::new();
    // Open with no sharing: nothing else can delete it while this is held.
    let locked = std::fs::OpenOptions::new().read(true).share_mode(0).open(f.worktree.join("Dash.cs")).unwrap();

    assert!(matches!(f.merge(), MergeOutcome::Merged));
    let merged = f.finish(&MergeOutcome::Merged);

    assert_eq!(merged, Some(git::rev_parse(&f.repo, "HEAD").unwrap()));
    assert_eq!(f.merged_commit(), merged);
    assert_eq!(f.card().status, CardStatus::Done);
    let notes = f.notes();
    assert!(notes.iter().any(|n| n.contains("Approved and merged")), "{notes:?}");
    assert!(
        notes.iter().any(|n| n.contains("Couldn't delete the worktree folder") && n.contains(&*f.worktree.to_string_lossy())),
        "{notes:?}"
    );

    // Once it's let go, cleaning up works (as deleting the card would).
    drop(locked);
    git::remove_worktree(&f.repo, &f.worktree, &f.branch).unwrap();
    assert!(!f.worktree.exists());
}

/// The HF-15 case: an earlier approval merged, git dropped the worktree's
/// record, the folder stayed and the card stayed in Review. Approving again
/// finds the merge and finishes.
#[test]
fn reapproval_after_a_half_finished_one_records_the_merge() {
    let f = Fixture::new();
    assert!(matches!(f.merge(), MergeOutcome::Merged));
    let merge = git::rev_parse(&f.repo, "HEAD").unwrap();
    std::fs::remove_dir_all(f.repo.join(".git").join("worktrees").join("fgt-1")).unwrap();
    assert!(f.worktree.exists() && !git::is_worktree(&f.repo, &f.worktree));

    let outcome = f.merge();
    assert!(matches!(outcome, MergeOutcome::NothingToMerge));
    let merged = f.finish(&outcome);

    assert_eq!(merged.as_deref(), Some(merge.as_str()));
    assert_eq!(f.merged_commit().as_deref(), Some(merge.as_str()));
    assert_eq!(f.card().status, CardStatus::Done);
    assert!(!f.worktree.exists(), "left-over folder deleted");
    assert!(!f.notes().iter().any(|n| n.contains("Couldn't delete")), "{:?}", f.notes());
}

#[test]
fn approving_a_branch_with_no_work_records_no_merge() {
    let f = Fixture::new();
    sh(&f.worktree, &["reset", "--hard", "main"]);
    let outcome = f.merge();
    assert!(matches!(outcome, MergeOutcome::NothingToMerge));
    assert_eq!(f.finish(&outcome), None);
    assert_eq!(f.merged_commit(), None);
    assert_eq!(f.card().status, CardStatus::Done);
}

/// What a run starts in the background (a dev server) outlives its parent,
/// but not the run's job. Here `cmd` starts a `ping` and exits; the ping
/// writes a line a second until the job closes.
#[cfg(windows)]
#[test]
fn closing_a_run_job_ends_what_the_run_left_running() {
    use std::os::windows::process::CommandExt;
    use std::time::{Duration, Instant};

    let dir = std::env::temp_dir().join(format!("hf-job-{}", store::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let out = dir.join("ping.txt");
    let size = || std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);

    let job = hitbox_factory_lib::runner::RunJob::new();
    let mut child = std::process::Command::new("cmd")
        .raw_arg(format!("/d /s /c \"start \"\" /b ping -n 60 127.0.0.1 > \"{}\"\"", out.display()))
        .creation_flags(0x0800_0000)
        .spawn()
        .unwrap();
    job.assign(&child);
    child.wait().unwrap();

    // The ping is going on its own.
    let started = Instant::now();
    while size() < 200 && started.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(size() >= 200, "the background ping never got going");

    drop(job);
    std::thread::sleep(Duration::from_millis(500));
    let after = size();
    std::thread::sleep(Duration::from_millis(2500));
    assert_eq!(size(), after, "the background ping kept writing after its job closed");
    // Nothing holds the file any more.
    std::fs::remove_dir_all(&dir).unwrap();
}

// ------------------------------------------------ without worktrees

/// A repo, and a card that ran in it directly, on its own branch.
fn main_folder_card() -> (Fixture, PathBuf, String) {
    let f = Fixture::new();
    let root = f.root.join("solo");
    std::fs::create_dir_all(&root).unwrap();
    sh(&root, &["init", "-b", "main"]);
    std::fs::write(
        root.join("Player.cs"),
        "class Player {}
",
    )
    .unwrap();
    sh(&root, &["add", "-A"]);
    sh(&root, &["commit", "-m", "init"]);
    let branch = git::card_branch("FGT-2", "solo123");
    (f, root, branch)
}

#[test]
fn a_card_without_a_worktree_works_on_its_branch_in_the_folder() {
    let (_f, repo, branch) = main_folder_card();
    git::ensure_main_on_branch(&repo, &branch, "main").unwrap();
    assert_eq!(git::current_branch(&repo).as_deref(), Some(branch.as_str()));

    // Its own uncommitted work doesn't stop it carrying on.
    std::fs::write(
        repo.join("Dash.cs"),
        "class Dash {}
",
    )
    .unwrap();
    git::ensure_main_on_branch(&repo, &branch, "main").unwrap();

    // But someone else's does stop another card starting.
    let other = git::card_branch("FGT-3", "other12");
    let err = git::ensure_main_on_branch(&repo, &other, "main").err().expect("dirty folder");
    assert!(err.to_string().contains("uncommitted changes"), "{err}");
    assert_eq!(git::current_branch(&repo).as_deref(), Some(branch.as_str()));
}

#[test]
fn approving_a_card_without_a_worktree_merges_and_keeps_the_folder() {
    let (f, repo, branch) = main_folder_card();
    git::ensure_main_on_branch(&repo, &branch, "main").unwrap();
    std::fs::write(
        repo.join("Dash.cs"),
        "class Dash {}
",
    )
    .unwrap();

    // What approve does: commit what's left, back to main, merge.
    git::leave_card_branch(&repo, &branch, "main", "FGT-2: leftovers").unwrap();
    assert_eq!(git::current_branch(&repo).as_deref(), Some("main"));
    assert!(!repo.join("Dash.cs").exists(), "the work is on the card's branch, not main yet");
    let outcome = git::merge_into_base(&repo, "main", &branch, "Merge FGT-2: Dash").unwrap();
    assert!(matches!(outcome, MergeOutcome::Merged));

    let project = Project { repo_path: repo.to_string_lossy().into(), ..f.project.clone() };
    finish_approval(&f.db, &repo, &project, &f.card.id, &branch, &repo, &outcome).unwrap();
    assert!(repo.join("Dash.cs").exists());
    assert!(repo.join(".git").exists(), "the folder stays");
    assert!(sh(&repo, &["branch", "--list", &branch]).is_empty(), "the merged branch goes");
    assert_eq!(f.card().status, CardStatus::Done);
    assert!(!f.notes().iter().any(|n| n.contains("Couldn't delete")), "{:?}", f.notes());
}

// ------------------------------------------------------------- reverting

/// The fixture's card approved and merged: Done, with its merge commit.
fn merged() -> Fixture {
    let f = Fixture::new();
    let outcome = f.merge();
    f.finish(&outcome);
    f
}

#[test]
fn reverting_adds_a_commit_and_sends_the_card_back_to_backlog() {
    let f = merged();
    let merge = f.merged_commit().unwrap();
    assert!(f.repo.join("Dash.cs").exists());

    revert_merged(&f.db, &f.card.id).unwrap();

    // A new commit on top of the merge, not a rewrite.
    assert!(!f.repo.join("Dash.cs").exists());
    assert_eq!(sh(&f.repo, &["rev-parse", "HEAD~1"]), merge);
    assert_eq!(sh(&f.repo, &["log", "-1", "--format=%s"]), "Revert FGT-1: Dash");
    let card = f.card();
    assert_eq!(card.status, CardStatus::Backlog);
    assert_eq!(card.merged_commit, None);
    assert!(f.notes().last().unwrap().starts_with("Reverted on `main`"));
    // Nothing merged now: there's nothing left to revert.
    assert!(revert_merged(&f.db, &f.card.id).is_err());
}

#[test]
fn reverting_waits_for_a_clean_project_folder() {
    let f = merged();
    std::fs::write(f.repo.join("Player.cs"), "class Player { int hp; }\n").unwrap();
    let head = sh(&f.repo, &["rev-parse", "HEAD"]);

    let err = revert_merged(&f.db, &f.card.id).unwrap_err();
    assert!(matches!(err, hitbox_factory_lib::error::AppError::MainDirty(_)));
    assert_eq!(sh(&f.repo, &["rev-parse", "HEAD"]), head);
    assert_eq!(f.card().status, CardStatus::Done);

    // Cleared, it goes through.
    git::commit_main(&f.repo, "main", CleanFor::Merge, "hp").unwrap();
    revert_merged(&f.db, &f.card.id).unwrap();
    assert!(!f.repo.join("Dash.cs").exists());
}

#[test]
fn a_conflicting_revert_is_aborted_and_names_the_files() {
    let f = merged();
    // Later work on what the card added: undoing the card now conflicts.
    std::fs::write(f.repo.join("Dash.cs"), "class Dash { float speed; }\n").unwrap();
    sh(&f.repo, &["commit", "-am", "speed"]);
    let head = sh(&f.repo, &["rev-parse", "HEAD"]);

    let err = revert_merged(&f.db, &f.card.id).unwrap_err().to_string();
    assert!(err.contains("Dash.cs"), "{err}");

    assert_eq!(sh(&f.repo, &["rev-parse", "HEAD"]), head);
    assert_eq!(sh(&f.repo, &["status", "--porcelain"]), "");
    // Line endings aside: git may check it out again with CRLF.
    assert_eq!(std::fs::read_to_string(f.repo.join("Dash.cs")).unwrap().trim_end(), "class Dash { float speed; }");
    let card = f.card();
    assert_eq!(card.status, CardStatus::Done);
    assert!(card.merged_commit.is_some());
}
