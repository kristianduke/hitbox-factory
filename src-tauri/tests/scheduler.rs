//! The scheduling rules: which queued cards start, in what order, within which limits.

use std::collections::HashMap;

use hitbox_factory_lib::models::*;
use hitbox_factory_lib::scheduler::{folder_free, has_slot, plan_starts, uses_folder, waiting_on, SchedulerInput};

fn project(id: &str, max: i32) -> Project {
    Project {
        id: id.into(),
        name: id.into(),
        key: "FGT".into(),
        repo_path: "C:/game".into(),
        base_branch: "main".into(),
        billing: Billing::Subscription,
        permission_mode: PermissionMode::AcceptEdits,
        allowed_tools: vec![],
        default_model: "haiku".into(),
        default_effort: "low".into(),
        max_concurrent: max,
        mcp_config_path: None,
        brief: String::new(),
        budget_usd: None,
        active: true,
        push_after_merge: false,
        use_worktrees: true,
        review_instructions: String::new(),
        favourite: false,
        card_maker_folder: false,
        auto_review: false,
        created_at: 0.0,
        updated_at: 0.0,
    }
}

fn checkpoint(id: &str, order: i32, after: Option<&str>) -> Checkpoint {
    Checkpoint {
        id: id.into(),
        project_id: "p".into(),
        name: id.into(),
        description: String::new(),
        sort_order: order,
        after_checkpoint_id: after.map(Into::into),
        completed_override: false,
        created_at: 0.0,
    }
}

fn card(id: &str, project: &str, status: CardStatus, checkpoint: Option<&str>, position: i32) -> Card {
    Card {
        id: id.into(),
        project_id: project.into(),
        number: 1,
        code: id.into(),
        title: id.into(),
        kind: CardKind::Feature,
        priority: CardPriority::Normal,
        prompt: String::new(),
        details: String::new(),
        acceptance: vec![],
        tags: vec![],
        checkpoint_id: checkpoint.map(Into::into),
        depends_on: vec![],
        batch_id: None,
        model: None,
        effort: None,
        use_worktree: None,
        budget_usd: None,
        status,
        position,
        branch: None,
        worktree_path: None,
        session_id: None,
        merged_commit: None,
        attachments: vec![],
        created_at: 0.0,
        updated_at: 0.0,
    }
}

fn input(
    projects: Vec<Project>,
    checkpoints: Vec<Checkpoint>,
    cards: Vec<Card>,
    max: i32,
    running: &[(&str, i32)],
) -> SchedulerInput {
    SchedulerInput {
        max_concurrent: max,
        projects,
        checkpoints,
        cards,
        running: running.iter().map(|(p, n)| (p.to_string(), *n)).collect::<HashMap<_, _>>(),
        spend: HashMap::new(),
    }
}

use CardStatus::*;

#[test]
fn a_linked_checkpoint_waits_for_the_one_before() {
    let cps = vec![checkpoint("movement", 0, None), checkpoint("combat", 1, Some("movement"))];
    let cards = vec![card("walk", "p", Running, Some("movement"), 0), card("dash", "p", Queued, Some("combat"), 0)];
    assert!(plan_starts(&input(vec![project("p", 4)], cps.clone(), cards, 4, &[("p", 1)])).is_empty());

    // Movement done → Combat opens.
    let cards = vec![card("walk", "p", Done, Some("movement"), 0), card("dash", "p", Queued, Some("combat"), 0)];
    assert_eq!(plan_starts(&input(vec![project("p", 4)], cps, cards, 4, &[])), vec!["dash"]);
}

#[test]
fn gates_look_all_the_way_up_the_chain() {
    // A → B → C. B is marked complete by hand but A isn't done: C still waits.
    let mut b = checkpoint("b", 1, Some("a"));
    b.completed_override = true;
    let cps = vec![checkpoint("a", 0, None), b, checkpoint("c", 2, Some("b"))];
    let cards = vec![card("a1", "p", Review, Some("a"), 0), card("c1", "p", Queued, Some("c"), 0)];
    assert!(plan_starts(&input(vec![project("p", 4)], cps, cards, 4, &[])).is_empty());
}

#[test]
fn unlinked_tracks_run_in_parallel() {
    let cps = vec![checkpoint("movement", 0, None), checkpoint("combat", 1, Some("movement")), checkpoint("ui", 2, None)];
    let cards = vec![
        card("walk", "p", Queued, Some("movement"), 1),
        card("dash", "p", Queued, Some("combat"), 0), // blocked: movement not done
        card("menu", "p", Queued, Some("ui"), 2),
    ];
    assert_eq!(plan_starts(&input(vec![project("p", 4)], cps, cards, 4, &[])), vec!["walk", "menu"]);
}

#[test]
fn checkpoint_priority_then_queue_position_then_no_checkpoint() {
    let cps = vec![checkpoint("first", 0, None), checkpoint("second", 1, None)];
    let cards = vec![
        card("loose-top", "p", Queued, None, 0),
        card("second-a", "p", Queued, Some("second"), 1),
        card("first-b", "p", Queued, Some("first"), 3),
        card("first-a", "p", Queued, Some("first"), 2),
    ];
    assert_eq!(
        plan_starts(&input(vec![project("p", 10)], cps, cards, 10, &[])),
        vec!["first-a", "first-b", "second-a", "loose-top"]
    );
}

#[test]
fn per_project_and_global_limits() {
    let cards = vec![
        card("a1", "a", Queued, None, 0),
        card("a2", "a", Queued, None, 1),
        card("a3", "a", Queued, None, 2),
        card("b1", "b", Queued, None, 0),
    ];
    let projects = || vec![project("a", 2), project("b", 2)];

    // Project A allows 2, one already running → one more. B gets one. Global 4 isn't hit.
    let starts = plan_starts(&input(projects(), vec![], cards.clone(), 4, &[("a", 1)]));
    assert_eq!(starts.iter().filter(|s| s.starts_with('a')).count(), 1);
    assert!(starts.contains(&"b1".to_string()));

    // Global limit of 2 with one running: only one start, whichever ranks first.
    assert_eq!(plan_starts(&input(projects(), vec![], cards.clone(), 2, &[("b", 1)])).len(), 1);

    // Global limit already reached: nothing.
    assert!(plan_starts(&input(projects(), vec![], cards, 2, &[("a", 2)])).is_empty());
}

#[test]
fn paused_projects_and_non_queued_cards_never_start() {
    let mut paused = project("p", 4);
    paused.active = false;
    let cards = vec![card("q", "p", Queued, None, 0)];
    assert!(plan_starts(&input(vec![paused], vec![], cards, 4, &[])).is_empty());

    let cards = vec![card("b", "p", Backlog, None, 0), card("n", "p", NeedsInput, None, 1), card("r", "p", Review, None, 2)];
    assert!(plan_starts(&input(vec![project("p", 4)], vec![], cards, 4, &[])).is_empty());
}

fn depends(mut c: Card, on: &[&str]) -> Card {
    c.depends_on = on.iter().map(|s| s.to_string()).collect();
    c
}

#[test]
fn a_card_waits_until_every_dependency_is_done() {
    let cards = vec![
        card("walk", "p", Done, None, 0),
        card("run", "p", Review, None, 0),
        depends(card("dash", "p", Queued, None, 0), &["walk", "run"]),
    ];
    assert!(plan_starts(&input(vec![project("p", 4)], vec![], cards.clone(), 4, &[])).is_empty());
    let waits: Vec<&str> = waiting_on(&cards[2], &cards).iter().map(|c| c.id.as_str()).collect();
    assert_eq!(waits, vec!["run"]);

    // Run approved → Dash starts. A batched card is still Done and still counts.
    let mut cards = cards;
    cards[1].status = Done;
    cards[1].batch_id = Some("batch".into());
    assert_eq!(plan_starts(&input(vec![project("p", 4)], vec![], cards, 4, &[])), vec!["dash"]);
}

#[test]
fn dependencies_and_checkpoints_both_have_to_allow_a_start() {
    let cps = vec![checkpoint("movement", 0, None), checkpoint("combat", 1, Some("movement"))];
    // Dependency done, checkpoint gate closed: waits.
    let cards = vec![
        card("walk", "p", Running, Some("movement"), 0),
        card("menu", "p", Done, None, 0),
        depends(card("dash", "p", Queued, Some("combat"), 0), &["menu"]),
    ];
    assert!(plan_starts(&input(vec![project("p", 4)], cps.clone(), cards, 4, &[])).is_empty());

    // Gate open, dependency not done: waits, and doesn't take the slot from the next card.
    let cards = vec![
        card("walk", "p", Done, Some("movement"), 0),
        card("menu", "p", Queued, None, 1),
        depends(card("dash", "p", Queued, Some("combat"), 0), &["menu"]),
    ];
    assert_eq!(plan_starts(&input(vec![project("p", 1)], cps, cards, 4, &[])), vec!["menu"]);
}

#[test]
fn an_empty_checkpoint_does_not_count_as_complete() {
    // "Movement" has no cards at all: Combat must not slip through on a vacuous "all done".
    let cps = vec![checkpoint("movement", 0, None), checkpoint("combat", 1, Some("movement"))];
    let cards = vec![card("dash", "p", Queued, Some("combat"), 0)];
    assert!(plan_starts(&input(vec![project("p", 4)], cps, cards, 4, &[])).is_empty());
}

#[test]
fn a_project_at_its_budget_starts_nothing() {
    let mut p = project("p", 4);
    p.budget_usd = Some(5.0);
    let cards = vec![card("q", "p", Queued, None, 0)];
    let mut i = input(vec![p], vec![], cards, 4, &[]);
    i.spend.insert("p".into(), 4.99);
    assert_eq!(plan_starts(&i), vec!["q"], "under budget: starts");
    i.spend.insert("p".into(), 5.0);
    assert!(plan_starts(&i).is_empty(), "at budget: nothing starts");
}

#[test]
fn start_now_keeps_to_both_limits() {
    let running = |r: &[(&str, i32)]| r.iter().map(|(p, n)| (p.to_string(), *n)).collect::<HashMap<_, _>>();
    let p = project("p", 1);

    assert!(has_slot(4, &p, &running(&[])), "free slots: starts");
    assert!(!has_slot(4, &p, &running(&[("p", 1)])), "project at its limit");
    assert!(!has_slot(2, &p, &running(&[("other", 2)])), "app at its limit");
    assert!(has_slot(2, &project("p", 2), &running(&[("p", 1)])), "one slot left in both");
}

#[test]
fn start_now_and_the_scheduler_agree_on_a_slot() {
    // Whatever has_slot allows, plan_starts starts one queued card, and the other way round.
    for (max, project_max, running) in [(4, 1, 0), (4, 1, 1), (1, 4, 1), (2, 2, 1), (2, 2, 2)] {
        let p = project("p", project_max);
        let i = input(vec![p.clone()], vec![], vec![card("q", "p", Queued, None, 0)], max, &[("p", running)]);
        assert_eq!(
            has_slot(max, &p, &i.running),
            !plan_starts(&i).is_empty(),
            "max {max}, project {project_max}, running {running}"
        );
    }
}

fn without_worktrees(id: &str, max: i32) -> Project {
    Project { use_worktrees: false, ..project(id, max) }
}

/// A card that ran in the project folder, so has its branch checked out there.
fn in_folder(mut c: Card) -> Card {
    c.worktree_path = Some("C:/game".into());
    c.branch = Some(format!("factory/{}", c.id));
    c
}

#[test]
fn without_worktrees_one_agent_runs_whatever_the_limit() {
    let p = without_worktrees("p", 4);
    let cards = vec![card("a", "p", Queued, None, 0), card("b", "p", Queued, None, 1)];
    // Both want the folder: only the first gets it in one pass.
    assert_eq!(plan_starts(&input(vec![p.clone()], vec![], cards.clone(), 4, &[])), vec!["a".to_string()]);

    // Once it runs there, it holds the folder.
    let mut running = cards;
    running[0] = in_folder(card("a", "p", Running, None, 0));
    assert!(plan_starts(&input(vec![p], vec![], running, 4, &[("p", 1)])).is_empty());
}

/// A card that chose where it works.
fn choosing(mut c: Card, use_worktree: bool) -> Card {
    c.use_worktree = Some(use_worktree);
    c
}

#[test]
fn a_card_follows_its_own_choice_then_the_project() {
    let (on, off) = (project("p", 4), without_worktrees("p", 4));
    let unset = card("a", "p", Queued, None, 0);
    assert!(!uses_folder(&on, &unset));
    assert!(uses_folder(&off, &unset));
    assert!(uses_folder(&on, &choosing(unset.clone(), false)));
    assert!(!uses_folder(&off, &choosing(unset.clone(), true)));

    // A started card keeps the place it started in, whatever it says now.
    assert!(uses_folder(&on, &choosing(in_folder(unset.clone()), true)));
    let mut in_worktree = choosing(unset, false);
    in_worktree.worktree_path = Some("C:/data/worktrees/p/a".into());
    assert!(!uses_folder(&off, &in_worktree));
}

#[test]
fn worktree_cards_run_alongside_one_folder_card() {
    let p = project("p", 3);
    let cards = vec![
        choosing(card("f1", "p", Queued, None, 0), false),
        choosing(card("f2", "p", Queued, None, 1), false),
        card("w1", "p", Queued, None, 2),
        card("w2", "p", Queued, None, 3),
    ];
    // One folder card, and worktree cards up to the limit; the folder card counts.
    assert_eq!(plan_starts(&input(vec![p.clone()], vec![], cards.clone(), 8, &[])), vec!["f1", "w1", "w2"]);

    // f1 holds the folder (here in Review): f2 waits, worktree cards keep starting.
    let mut cards = cards;
    cards[0] = choosing(in_folder(card("f1", "p", Review, None, 0)), false);
    assert!(!folder_free(&p, &cards[1], &cards));
    assert!(folder_free(&p, &cards[2], &cards));
    assert_eq!(plan_starts(&input(vec![p.clone()], vec![], cards.clone(), 8, &[])), vec!["w1", "w2"]);

    // Approved: f2 may have the folder.
    cards[0].status = Done;
    assert_eq!(plan_starts(&input(vec![p], vec![], cards, 8, &[])), vec!["f2", "w1", "w2"]);
}

#[test]
fn without_worktrees_a_worktree_card_runs_alongside_the_folder() {
    let p = without_worktrees("p", 2);
    let cards = vec![
        in_folder(card("a", "p", Running, None, 0)),
        card("b", "p", Queued, None, 1),
        choosing(card("c", "p", Queued, None, 2), true),
    ];
    assert_eq!(plan_starts(&input(vec![p.clone()], vec![], cards.clone(), 8, &[("p", 1)])), vec!["c"]);
    // The folder card counts toward the project's limit.
    assert!(plan_starts(&input(vec![p], vec![], cards, 8, &[("p", 2)])).is_empty());
}

#[test]
fn a_card_holding_the_folder_keeps_it_until_done() {
    let p = without_worktrees("p", 4);
    let queued = card("b", "p", Queued, None, 1);
    let mut cards = vec![in_folder(card("a", "p", Review, None, 0)), queued.clone()];
    assert!(!folder_free(&p, &queued, &cards));
    assert!(plan_starts(&input(vec![p.clone()], vec![], cards.clone(), 4, &[])).is_empty(), "a is in Review on its branch");

    // The holder itself may start again (sent back to Queued, say).
    cards[0].status = Queued;
    assert!(folder_free(&p, &cards[0].clone(), &cards));

    cards[0].status = Done;
    assert!(folder_free(&p, &queued, &cards));
    assert_eq!(plan_starts(&input(vec![p.clone()], vec![], cards.clone(), 4, &[])), vec!["b".to_string()]);

    // With worktrees on, a card left in the folder doesn't block anything.
    cards[0].status = Review;
    assert!(folder_free(&project("p", 4), &queued, &cards));
}
