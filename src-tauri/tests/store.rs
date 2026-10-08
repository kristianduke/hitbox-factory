//! The data layer against an in-memory database.

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::error::AppError;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::store::*;
use rusqlite::Connection;

fn project(db: &Connection) -> Project {
    create_project(
        db,
        NewProject { name: "Game".into(), key: "hb".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap()
}

fn card(db: &Connection, p: &Project, title: &str) -> Card {
    create_card(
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
            checkpoint_id: None,
            model: None,
            effort: None,
            budget_usd: None,
            status: None,
        },
    )
    .unwrap()
}

#[test]
fn project_defaults_and_validation() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    assert_eq!(p.key, "HB");
    assert_eq!(p.billing, Billing::Subscription);
    assert!(p.allowed_tools.iter().any(|t| t.starts_with("Bash(dotnet")));

    let bad = create_project(
        &db,
        NewProject { name: "x".into(), key: "H".into(), repo_path: "C:/x".into(), base_branch: "main".into() },
        false,
    );
    assert!(matches!(bad, Err(AppError::Invalid(_))));

    let p = update_project(&db, &p.id, ProjectPatch { budget_usd: Some(Some(20.0)), ..Default::default() }).unwrap();
    assert_eq!(p.budget_usd, Some(20.0));
    let p = update_project(&db, &p.id, ProjectPatch { budget_usd: Some(None), ..Default::default() }).unwrap();
    assert_eq!(p.budget_usd, None);
}

#[test]
fn cards_number_sequentially_and_keep_codes() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    let a = card(&db, &p, "One");
    let b = card(&db, &p, "Two");
    assert_eq!((a.code.as_str(), b.code.as_str()), ("HB-1", "HB-2"));
    assert_eq!((a.position, b.position), (0, 1));
    // Deleting doesn't reuse a number.
    delete_card(&db, &b.id).unwrap();
    assert_eq!(card(&db, &p, "Three").code, "HB-3");
}

#[test]
fn priority_defaults_to_normal_and_updates() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    let a = card(&db, &p, "One");
    assert_eq!(a.priority, CardPriority::Normal);
    let a = update_card(&db, &a.id, CardPatch { priority: Some(CardPriority::Urgent), ..Default::default() }).unwrap();
    assert_eq!(a.priority, CardPriority::Urgent);
    // Other edits leave it alone.
    let a = update_card(&db, &a.id, CardPatch { title: Some("Renamed".into()), ..Default::default() }).unwrap();
    assert_eq!(a.priority, CardPriority::Urgent);
}

#[test]
fn moves_respect_rules_and_renumber() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    let a = card(&db, &p, "A");
    let b = card(&db, &p, "B");
    let c = card(&db, &p, "C");

    // B to the top of Queued; Backlog closes the gap.
    let cards = move_card(&db, &b.id, CardStatus::Queued, 0).unwrap();
    let pos = |id: &str| cards.iter().find(|x| x.id == id).map(|x| (x.status, x.position)).unwrap();
    assert_eq!(pos(&b.id), (CardStatus::Queued, 0));
    assert_eq!(pos(&a.id), (CardStatus::Backlog, 0));
    assert_eq!(pos(&c.id), (CardStatus::Backlog, 1));

    // Reorder within a column.
    let cards = move_card(&db, &c.id, CardStatus::Backlog, 0).unwrap();
    let pos = |id: &str| cards.iter().find(|x| x.id == id).map(|x| x.position).unwrap();
    assert_eq!((pos(&c.id), pos(&a.id)), (0, 1));

    // Nobody drags a card into Running, or skips straight to Done.
    assert!(matches!(move_card(&db, &a.id, CardStatus::Running, 0), Err(AppError::Invalid(_))));
    assert!(matches!(move_card(&db, &a.id, CardStatus::Done, 0), Err(AppError::Invalid(_))));

    // Not even from Review: Done means merged, and only approving merges.
    hitbox_factory_lib::run_store::set_card_status(&db, &a.id, CardStatus::Review).unwrap();
    assert!(matches!(move_card(&db, &a.id, CardStatus::Done, 0), Err(AppError::Invalid(_))));
    assert_eq!(move_cards(&db, &[a.id.clone()], CardStatus::Done).unwrap().skipped, 1);
}

#[test]
fn checkpoint_links_cannot_cycle_and_deletes_close_the_chain() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    let new = |name: &str, after: Option<&str>| NewCheckpoint {
        name: name.into(),
        description: None,
        after_checkpoint_id: after.map(String::from),
    };
    let a = create_checkpoint(&db, &p.id, new("Movement", None)).unwrap();
    let b = create_checkpoint(&db, &p.id, new("Combat", Some(&a.id))).unwrap();
    let c = create_checkpoint(&db, &p.id, new("Combos", Some(&b.id))).unwrap();
    assert_eq!((a.sort_order, b.sort_order, c.sort_order), (0, 1, 2));

    // A → C would make A wait on C, which waits on A.
    let cycle = update_checkpoint(
        &db,
        &a.id,
        CheckpointPatch { after_checkpoint_id: Some(Some(c.id.clone())), ..Default::default() },
    );
    assert!(matches!(cycle, Err(AppError::Invalid(_))));

    // Removing B links C straight to A.
    delete_checkpoint(&db, &b.id).unwrap();
    let cps = list_checkpoints(&db, &p.id).unwrap();
    let c2 = cps.iter().find(|x| x.id == c.id).unwrap();
    assert_eq!(c2.after_checkpoint_id.as_deref(), Some(a.id.as_str()));

    let reordered = reorder_checkpoints(&db, &p.id, &[c.id.clone(), a.id.clone()]).unwrap();
    assert_eq!(reordered[0].id, c.id);
    assert!(reorder_checkpoints(&db, &p.id, &[c.id.clone()]).is_err());
}

#[test]
fn deleting_a_project_cascades() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    card(&db, &p, "A");
    create_checkpoint(&db, &p.id, NewCheckpoint { name: "M1".into(), description: None, after_checkpoint_id: None })
        .unwrap();
    delete_project(&db, &p.id).unwrap();
    let n: i32 = db.query_row("SELECT COUNT(*) FROM cards", [], |r| r.get(0)).unwrap();
    let m: i32 = db.query_row("SELECT COUNT(*) FROM checkpoints", [], |r| r.get(0)).unwrap();
    assert_eq!((n, m), (0, 0));
}

#[test]
fn summaries_count_cards_per_status() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    let a = card(&db, &p, "A");
    card(&db, &p, "B");
    move_card(&db, &a.id, CardStatus::Queued, 0).unwrap();
    let s = project_summaries(&db).unwrap();
    assert_eq!(s.len(), 1);
    assert_eq!((s[0].counts.backlog, s[0].counts.queued, s[0].counts.done), (1, 1, 0));
}

#[test]
fn push_after_merge_is_off_until_turned_on() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    assert!(!p.push_after_merge);
    let p = update_project(&db, &p.id, ProjectPatch { push_after_merge: Some(true), ..Default::default() }).unwrap();
    assert!(p.push_after_merge);
    // Other edits leave it alone.
    let p = update_project(&db, &p.id, ProjectPatch { name: Some("Renamed".into()), ..Default::default() }).unwrap();
    assert!(p.push_after_merge);
}
