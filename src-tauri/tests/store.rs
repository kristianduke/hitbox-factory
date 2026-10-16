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
fn dependencies_are_added_removed_and_kept() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    let a = card(&db, &p, "A");
    let b = card(&db, &p, "B");
    let c = card(&db, &p, "C");

    // Repeats collapse; the list comes back in card order.
    let deps = vec![c.id.clone(), a.id.clone(), a.id.clone()];
    let b = update_card(&db, &b.id, CardPatch { depends_on: Some(deps), ..Default::default() }).unwrap();
    assert_eq!(b.depends_on, vec![a.id.clone(), c.id.clone()]);
    let listed = list_cards(&db, &p.id).unwrap();
    assert_eq!(listed.iter().find(|x| x.id == b.id).unwrap().depends_on, b.depends_on);
    assert!(listed.iter().find(|x| x.id == a.id).unwrap().depends_on.is_empty());

    // Other edits leave them alone; a new list replaces the old.
    let b = update_card(&db, &b.id, CardPatch { title: Some("Renamed".into()), ..Default::default() }).unwrap();
    assert_eq!(b.depends_on.len(), 2);
    let b = update_card(&db, &b.id, CardPatch { depends_on: Some(vec![c.id.clone()]), ..Default::default() }).unwrap();
    assert_eq!(b.depends_on, vec![c.id.clone()]);

    // Deleting a card drops it from what others wait on.
    delete_card(&db, &c.id).unwrap();
    assert!(get_card(&db, &b.id).unwrap().depends_on.is_empty());

    // Set on create, too.
    let d = create_card(
        &db,
        &p.id,
        NewCard {
            title: "D".into(),
            kind: None,
            priority: None,
            prompt: None,
            details: None,
            acceptance: None,
            tags: None,
            checkpoint_id: None,
            depends_on: Some(vec![a.id.clone()]),
            model: None,
            effort: None,
            use_worktree: None,
            budget_usd: None,
            status: None,
        },
    )
    .unwrap();
    assert_eq!(d.depends_on, vec![a.id.clone()]);
}

#[test]
fn dependencies_refuse_self_other_projects_and_loops() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    let a = card(&db, &p, "A");
    let b = card(&db, &p, "B");
    let c = card(&db, &p, "C");
    let deps = |ids: &[&str]| CardPatch { depends_on: Some(ids.iter().map(|s| s.to_string()).collect()), ..Default::default() };

    assert!(matches!(update_card(&db, &a.id, deps(&[&a.id])), Err(AppError::Invalid(_))));

    let other = create_project(
        &db,
        NewProject { name: "Other".into(), key: "OT".into(), repo_path: "C:/other".into(), base_branch: "main".into() },
        false,
    )
    .unwrap();
    let elsewhere = card(&db, &other, "Elsewhere");
    assert!(matches!(update_card(&db, &a.id, deps(&[&elsewhere.id])), Err(AppError::Invalid(_))));

    // C waits on B, B waits on A: A can't then wait on C, directly or not.
    update_card(&db, &c.id, deps(&[&b.id])).unwrap();
    update_card(&db, &b.id, deps(&[&a.id])).unwrap();
    match update_card(&db, &a.id, deps(&[&c.id])) {
        Err(AppError::Invalid(m)) => assert!(m.contains("HB-3") && m.contains("loop"), "{m}"),
        other => panic!("expected a loop error, got {other:?}"),
    }
    assert!(matches!(update_card(&db, &a.id, deps(&[&b.id])), Err(AppError::Invalid(_))));

    // A refused list changes nothing.
    assert!(get_card(&db, &a.id).unwrap().depends_on.is_empty());
    // Waiting on the same card by two routes isn't a loop.
    update_card(&db, &c.id, deps(&[&b.id, &a.id])).unwrap();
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
    let cycle =
        update_checkpoint(&db, &a.id, CheckpointPatch { after_checkpoint_id: Some(Some(c.id.clone())), ..Default::default() });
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
    create_checkpoint(&db, &p.id, NewCheckpoint { name: "M1".into(), description: None, after_checkpoint_id: None }).unwrap();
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

#[test]
fn worktrees_are_on_until_turned_off() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    assert!(p.use_worktrees);
    let p = update_project(&db, &p.id, ProjectPatch { use_worktrees: Some(false), ..Default::default() }).unwrap();
    assert!(!p.use_worktrees);
    // Other edits leave it alone, and it reads back.
    update_project(&db, &p.id, ProjectPatch { name: Some("Renamed".into()), ..Default::default() }).unwrap();
    assert!(!get_project(&db, &p.id).unwrap().use_worktrees);
}

#[test]
fn where_a_card_works_round_trips_and_is_fixed_once_started() {
    let db = open_in_memory().unwrap();
    let p = project(&db);
    let c = card(&db, &p, "Jump");
    // Unset: it follows the project.
    assert_eq!(c.use_worktree, None);

    let folder = CardPatch { use_worktree: Some(Some(false)), ..Default::default() };
    assert_eq!(update_card(&db, &c.id, folder).unwrap().use_worktree, Some(false));
    assert_eq!(get_card(&db, &c.id).unwrap().use_worktree, Some(false));
    // Other edits leave it alone.
    update_card(&db, &c.id, CardPatch { title: Some("Jump higher".into()), ..Default::default() }).unwrap();
    assert_eq!(get_card(&db, &c.id).unwrap().use_worktree, Some(false));

    // Set on a new card.
    let mut input: NewCard = serde_json::from_value(serde_json::json!({ "title": "Dash", "useWorktree": true })).unwrap();
    input.status = Some(CardStatus::Queued);
    assert_eq!(create_card(&db, &p.id, input).unwrap().use_worktree, Some(true));

    // Started: fixed, though the same value is fine.
    hitbox_factory_lib::run_store::set_card_work(&db, &c.id, Some("factory/hb-1"), Some("C:/game"), None).unwrap();
    let same = CardPatch { use_worktree: Some(Some(false)), ..Default::default() };
    assert!(update_card(&db, &c.id, same).is_ok());
    let change = CardPatch { use_worktree: Some(None), ..Default::default() };
    assert!(matches!(update_card(&db, &c.id, change), Err(AppError::Invalid(_))));

    // Discarded (its place cleared): it can change again, and back to the default.
    hitbox_factory_lib::run_store::set_card_work(&db, &c.id, None, None, None).unwrap();
    let unset = CardPatch { use_worktree: Some(None), ..Default::default() };
    assert_eq!(update_card(&db, &c.id, unset).unwrap().use_worktree, None);
}

#[test]
fn summaries_have_no_type_for_a_missing_folder() {
    let db = open_in_memory().unwrap();
    project(&db);
    assert_eq!(project_summaries(&db).unwrap()[0].project_type, None);
}
