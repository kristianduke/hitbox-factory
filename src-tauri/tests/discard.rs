//! Discarding a started card's work, against a real `git` in a temp repo:
//! in the project folder (no worktrees) and in its own worktree.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::git::{self, git};
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::runner::discard_work;
use hitbox_factory_lib::scheduler::{folder_free, folder_holder};
use hitbox_factory_lib::{run_store, store};
use rusqlite::Connection;

fn sh(dir: &Path, args: &[&str]) -> String {
    let out = git(dir).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn new_card(db: &Connection, project_id: &str, title: &str) -> Card {
    store::create_card(
        db,
        project_id,
        NewCard {
            title: title.into(),
            kind: None,
            priority: None,
            prompt: Some("Add a dash.".into()),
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

/// A repo with one commit, a project on it, a card that has started and
/// another waiting in Backlog.
struct Fixture {
    root: PathBuf,
    repo: PathBuf,
    db: Mutex<Connection>,
    project: Project,
    card: Card,
    other: Card,
    branch: String,
}

impl Fixture {
    fn new(use_worktrees: bool) -> Self {
        let root = std::env::temp_dir().join(format!("hf-dc-{}", store::new_id()));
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
        let project =
            store::update_project(&db, &project.id, ProjectPatch { use_worktrees: Some(use_worktrees), ..Default::default() })
                .unwrap();
        let other = new_card(&db, &project.id, "Block");
        let card = new_card(&db, &project.id, "Dash");
        let branch = git::card_branch(&card.code, &card.id);
        Fixture { root, repo, db: Mutex::new(db), project, card, other, branch }
    }

    /// The card ran where it would: committed one file, left another change
    /// and a new file uncommitted, and has a session.
    fn run(&self, worktree: &Path, status: CardStatus) {
        if worktree == self.repo {
            git::ensure_main_on_branch(&self.repo, &self.branch, "main").unwrap();
        } else {
            git::ensure_worktree(&self.repo, worktree, &self.branch, "main").unwrap();
        }
        std::fs::write(worktree.join("Dash.cs"), "class Dash {}\n").unwrap();
        git::commit_leftovers(worktree, "Dash").unwrap();
        std::fs::write(worktree.join("Player.cs"), "class Player { Dash d; }\n").unwrap();
        std::fs::write(worktree.join("Half.cs"), "class Half\n").unwrap();
        let db = self.db.lock().unwrap();
        run_store::set_card_work(&db, &self.card.id, Some(&self.branch), Some(&worktree.to_string_lossy()), Some("sess-1"))
            .unwrap();
        run_store::set_card_status(&db, &self.card.id, status).unwrap();
    }

    fn card(&self) -> Card {
        store::get_card(&self.db.lock().unwrap(), &self.card.id).unwrap()
    }

    fn cards(&self) -> Vec<Card> {
        store::list_cards(&self.db.lock().unwrap(), &self.project.id).unwrap()
    }

    fn branch_exists(&self) -> bool {
        !sh(&self.repo, &["branch", "--list", &self.branch]).is_empty()
    }

    /// The card is back in Backlog, last, with nothing that makes it look started.
    fn assert_fresh_in_backlog(&self) {
        let card = self.card();
        assert_eq!(card.status, CardStatus::Backlog);
        assert_eq!((card.branch, card.worktree_path, card.session_id), (None, None, None));
        let backlog = self.cards().into_iter().filter(|c| c.status == CardStatus::Backlog).count() as i32;
        assert_eq!(card.position, backlog - 1, "at the end of Backlog");
        // What it was asked stays.
        assert_eq!(card.prompt, "Add a dash.");
        let notes: Vec<String> =
            run_store::list_thread(&self.db.lock().unwrap(), &self.card.id).unwrap().into_iter().map(|t| t.body).collect();
        assert!(notes.last().unwrap().starts_with("Discarded its changes"), "{notes:?}");
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn discarding_without_worktrees_frees_the_project_folder() {
    let f = Fixture::new(false);
    f.run(&f.repo.clone(), CardStatus::NeedsInput);
    let cards = f.cards();
    assert_eq!(folder_holder(&f.project, &cards).map(|c| c.id.as_str()), Some(f.card.id.as_str()));
    assert!(!folder_free(&f.project, &f.other, &cards));

    discard_work(&f.db, &f.card.id).unwrap();

    assert_eq!(git::current_branch(&f.repo).as_deref(), Some("main"));
    assert_eq!(sh(&f.repo, &["status", "--porcelain"]), "", "none of its changes are left");
    assert!(!f.repo.join("Dash.cs").exists());
    assert!(!f.repo.join("Half.cs").exists());
    assert_eq!(std::fs::read_to_string(f.repo.join("Player.cs")).unwrap().trim_end(), "class Player {}");
    assert!(!f.branch_exists(), "the branch is gone, unmerged commits and all");
    f.assert_fresh_in_backlog();
    let cards = f.cards();
    assert!(folder_holder(&f.project, &cards).is_none());
    assert!(folder_free(&f.project, &f.other, &cards));
}

#[test]
fn discarding_with_a_worktree_removes_it_and_its_branch() {
    let f = Fixture::new(true);
    let worktree = f.root.join("worktrees").join("fgt-2");
    f.run(&worktree, CardStatus::Review);

    discard_work(&f.db, &f.card.id).unwrap();

    assert!(!worktree.exists());
    assert!(!git::is_worktree(&f.repo, &worktree));
    assert!(!f.branch_exists());
    assert_eq!(git::current_branch(&f.repo).as_deref(), Some("main"));
    assert!(!f.repo.join("Dash.cs").exists());
    f.assert_fresh_in_backlog();
}

#[test]
fn a_shelved_card_can_be_discarded_from_backlog() {
    let f = Fixture::new(false);
    f.run(&f.repo.clone(), CardStatus::NeedsInput);
    store::move_card(&f.db.lock().unwrap(), &f.card.id, CardStatus::Backlog, 0).unwrap();
    // Shelved, it still holds the folder.
    assert!(folder_holder(&f.project, &f.cards()).is_some());

    discard_work(&f.db, &f.card.id).unwrap();
    assert!(folder_holder(&f.project, &f.cards()).is_none());
    assert!(!f.branch_exists());
    f.assert_fresh_in_backlog();
}

#[test]
fn only_started_unmerged_cards_can_be_discarded() {
    let f = Fixture::new(false);
    // Never started: nothing to throw away.
    let err = discard_work(&f.db, &f.card.id).unwrap_err().to_string();
    assert!(err.contains("hasn't started"), "{err}");

    f.run(&f.repo.clone(), CardStatus::Running);
    let err = discard_work(&f.db, &f.card.id).unwrap_err().to_string();
    assert!(err.contains("hasn't stopped"), "{err}");

    run_store::set_card_status(&f.db.lock().unwrap(), &f.card.id, CardStatus::Done).unwrap();
    let err = discard_work(&f.db, &f.card.id).unwrap_err().to_string();
    assert!(err.contains("Revert"), "{err}");

    // Refused, it touched nothing.
    assert!(f.branch_exists());
    assert_eq!(git::current_branch(&f.repo).as_deref(), Some(f.branch.as_str()));
    assert!(f.repo.join("Half.cs").exists());
}
