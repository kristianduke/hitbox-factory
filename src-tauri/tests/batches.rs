//! Batches: finished cards grouped out of the Done column, still Done.

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::error::AppError;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::run_store::set_card_status;
use hitbox_factory_lib::store::*;
use rusqlite::Connection;

fn project(db: &Connection, key: &str) -> Project {
    create_project(
        db,
        NewProject { name: key.into(), key: key.into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        false,
    )
    .unwrap()
}

fn card(db: &Connection, p: &Project, title: &str, checkpoint: Option<&str>, status: CardStatus) -> Card {
    let c = create_card(
        db,
        &p.id,
        NewCard {
            title: title.into(),
            kind: None,
            priority: None,
            prompt: None,
            details: None,
            acceptance: None,
            tags: None,
            checkpoint_id: checkpoint.map(Into::into),
            depends_on: None,
            model: None,
            effort: None,
            use_worktree: None,
            budget_usd: None,
            status: None,
        },
    )
    .unwrap();
    set_card_status(db, &c.id, status).unwrap();
    get_card(db, &c.id).unwrap()
}

fn batch(db: &Connection, p: &Project, name: &str, cards: &[&Card]) -> Batch {
    create_batch(db, &p.id, NewBatch { name: name.into(), notes: None, card_ids: cards.iter().map(|c| c.id.clone()).collect() })
        .unwrap()
}

fn ids(cards: &[&Card]) -> Vec<String> {
    cards.iter().map(|c| c.id.clone()).collect()
}

#[test]
fn batching_keeps_cards_done() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "HB");
    let cp = create_checkpoint(&db, &p.id, NewCheckpoint { name: "Core".into(), description: None, after_checkpoint_id: None })
        .unwrap();
    let a = card(&db, &p, "A", Some(&cp.id), CardStatus::Done);
    let b = card(&db, &p, "B", None, CardStatus::Done);

    let made = batch(&db, &p, "  Week 41 ", &[&a, &b]);
    assert_eq!(made.name, "Week 41");
    assert_eq!(made.card_count, 2);

    for c in list_cards(&db, &p.id).unwrap() {
        assert_eq!(c.status, CardStatus::Done);
        assert_eq!(c.batch_id.as_deref(), Some(made.id.as_str()));
    }
    // The per status counts still see them as done.
    let summary = project_summaries(&db).unwrap().into_iter().find(|s| s.project_id == p.id).unwrap();
    assert_eq!(summary.counts.done, 2);
}

#[test]
fn only_done_cards_from_the_same_project() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "HB");
    let other = project(&db, "XX");
    let open = card(&db, &p, "Open", None, CardStatus::Review);
    let elsewhere = card(&db, &other, "Elsewhere", None, CardStatus::Done);

    let r = create_batch(&db, &p.id, NewBatch { name: "B".into(), notes: None, card_ids: ids(&[&open]) });
    assert!(matches!(r, Err(AppError::Invalid(_))));
    let r = create_batch(&db, &p.id, NewBatch { name: "B".into(), notes: None, card_ids: ids(&[&elsewhere]) });
    assert!(matches!(r, Err(AppError::Invalid(_))));
    // Refused as a whole: no half-made batch left behind.
    assert!(list_batches(&db, &p.id).unwrap().is_empty());

    let r = create_batch(&db, &p.id, NewBatch { name: " ".into(), notes: None, card_ids: vec![] });
    assert!(matches!(r, Err(AppError::Invalid(_))));
}

#[test]
fn newest_first_rename_and_add() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "HB");
    let a = card(&db, &p, "A", None, CardStatus::Done);
    let b = card(&db, &p, "B", None, CardStatus::Done);
    let first = batch(&db, &p, "First", &[&a]);
    let second = batch(&db, &p, "Second", &[]);

    let names: Vec<String> = list_batches(&db, &p.id).unwrap().into_iter().map(|b| b.name).collect();
    assert_eq!(names, ["Second", "First"]);

    let renamed =
        update_batch(&db, &second.id, BatchPatch { name: Some("v0.2".into()), notes: Some("Shipped to testers.".into()) })
            .unwrap();
    assert_eq!((renamed.name.as_str(), renamed.notes.as_str()), ("v0.2", "Shipped to testers."));
    assert!(matches!(
        update_batch(&db, &second.id, BatchPatch { name: Some("".into()), notes: None }),
        Err(AppError::Invalid(_))
    ));

    // Adding moves a card from whatever batch it was in.
    let grown = add_to_batch(&db, &second.id, &ids(&[&a, &b])).unwrap();
    assert_eq!(grown.card_count, 2);
    assert_eq!(get_batch(&db, &first.id).unwrap().card_count, 0);
}

#[test]
fn deleting_a_batch_returns_its_cards_to_done() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "HB");
    let a = card(&db, &p, "A", None, CardStatus::Done);
    let b = card(&db, &p, "B", None, CardStatus::Done);
    let showing = card(&db, &p, "Showing", None, CardStatus::Done);
    let made = batch(&db, &p, "B1", &[&a, &b]);

    delete_batch(&db, &made.id).unwrap();
    assert!(list_batches(&db, &p.id).unwrap().is_empty());
    let cards = list_cards(&db, &p.id).unwrap();
    assert_eq!(cards.len(), 3);
    let get = |id: &str| cards.iter().find(|c| c.id == id).unwrap();
    assert!(cards.iter().all(|c| c.status == CardStatus::Done && c.batch_id.is_none()));
    // Back after what was already showing, in their order.
    assert!(get(&showing.id).position < get(&a.id).position);
    assert!(get(&a.id).position < get(&b.id).position);
}

#[test]
fn removing_a_card_returns_it_to_done() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "HB");
    let a = card(&db, &p, "A", None, CardStatus::Done);
    let b = card(&db, &p, "B", None, CardStatus::Done);
    let made = batch(&db, &p, "B1", &[&a, &b]);

    remove_from_batch(&db, &ids(&[&a])).unwrap();
    assert_eq!(get_card(&db, &a.id).unwrap().batch_id, None);
    assert_eq!(get_card(&db, &a.id).unwrap().status, CardStatus::Done);
    assert_eq!(get_batch(&db, &made.id).unwrap().card_count, 1);
}

#[test]
fn leaving_done_leaves_the_batch() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "HB");
    let a = card(&db, &p, "A", None, CardStatus::Done);
    let b = card(&db, &p, "B", None, CardStatus::Done);
    let made = batch(&db, &p, "B1", &[&a, &b]);

    // Re-opened by hand, or by the runner: either way it's no longer finished.
    move_card(&db, &a.id, CardStatus::Backlog, 0).unwrap();
    set_card_status(&db, &b.id, CardStatus::Queued).unwrap();
    assert_eq!(get_card(&db, &a.id).unwrap().batch_id, None);
    assert_eq!(get_card(&db, &b.id).unwrap().batch_id, None);
    assert_eq!(get_batch(&db, &made.id).unwrap().card_count, 0);
}

#[test]
fn deleting_the_project_takes_its_batches() {
    let db = open_in_memory().unwrap();
    let p = project(&db, "HB");
    let a = card(&db, &p, "A", None, CardStatus::Done);
    let made = batch(&db, &p, "B1", &[&a]);
    delete_project(&db, &p.id).unwrap();
    assert!(matches!(get_batch(&db, &made.id), Err(AppError::NotFound(_))));
}
