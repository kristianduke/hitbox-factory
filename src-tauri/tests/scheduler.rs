//! The scheduling rules: which queued cards start, in what order, within which limits.

use std::collections::HashMap;

use hitbox_factory_lib::models::*;
use hitbox_factory_lib::scheduler::{plan_starts, SchedulerInput};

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
        model: None,
        effort: None,
        budget_usd: None,
        status,
        position,
        branch: None,
        worktree_path: None,
        session_id: None,
        attachments: vec![],
        created_at: 0.0,
        updated_at: 0.0,
    }
}

fn input(projects: Vec<Project>, checkpoints: Vec<Checkpoint>, cards: Vec<Card>, max: i32, running: &[(&str, i32)]) -> SchedulerInput {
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
    let cards = vec![
        card("walk", "p", Running, Some("movement"), 0),
        card("dash", "p", Queued, Some("combat"), 0),
    ];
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
    let cps = vec![
        checkpoint("movement", 0, None),
        checkpoint("combat", 1, Some("movement")),
        checkpoint("ui", 2, None),
    ];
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
