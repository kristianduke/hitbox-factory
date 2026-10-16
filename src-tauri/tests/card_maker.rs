//! The Card Maker: what it's asked, and how its answer is read.

use hitbox_factory_lib::card_maker::parse_drafts;
use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::store::*;
use serde_json::json;

/// The answer read with no cards in the project.
fn parse(v: &serde_json::Value) -> Option<CardDrafts> {
    parse_drafts(v, &[], true, true)
}

fn card(title: &str, kind: &str) -> serde_json::Value {
    json!({
        "title": title,
        "kind": kind,
        "priority": "normal",
        "model": "sonnet",
        "prompt": "Do it.",
        "details": "",
        "acceptance": ["It works"],
        "tags": []
    })
}

#[test]
fn one_card() {
    let d = parse(&json!({
        "card": {
            "title": "  Dash ability ",
            "kind": "feature",
            "priority": "high",
            "model": "opus",
            "prompt": "Add a dash on Shift.\n",
            "details": "Use the new Input System.",
            "acceptance": ["Dash covers 3 units", "  ", "Cooldown of 0.5s"],
            "tags": ["movement", "Movement", "input", "combat", "extra"]
        },
        "split": []
    }))
    .unwrap();
    assert_eq!(d.card.title, "Dash ability");
    assert_eq!((d.card.kind, d.card.priority), (CardKind::Feature, CardPriority::High));
    assert_eq!(d.card.model.as_deref(), Some("opus"));
    assert_eq!(d.card.prompt, "Add a dash on Shift.");
    assert_eq!(d.card.acceptance, vec!["Dash covers 3 units", "Cooldown of 0.5s"]);
    // Deduplicated (case-insensitively) and capped at three.
    assert_eq!(d.card.tags, vec!["movement", "input", "combat"]);
    assert!(d.split.is_empty() && d.split_reason.is_none());
}

#[test]
fn a_split_needs_two_cards() {
    let d = parse(&json!({
        "card": card("Save system", "system"),
        "split": [card("Save data format", "system"), card("Save slots menu", "feature")],
        "splitReason": "The data layer and the menu are separate pieces."
    }))
    .unwrap();
    assert_eq!(d.split.len(), 2);
    assert_eq!(d.split[1].title, "Save slots menu");
    assert!(d.split.iter().all(|c| c.model.as_deref() == Some("sonnet")));
    assert_eq!(d.split_reason.as_deref(), Some("The data layer and the menu are separate pieces."));

    // One card (or untitled ones) isn't a split.
    let d = parse(&json!({
        "card": card("Save system", "system"),
        "split": [card("Save data format", "system"), card("  ", "feature")],
        "splitReason": "Why not."
    }))
    .unwrap();
    assert!(d.split.is_empty() && d.split_reason.is_none());
}

fn new_card(db: &rusqlite::Connection, project: &Project, title: &str) -> Card {
    create_card(
        db,
        &project.id,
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

fn with_deps(title: &str, depends_on: serde_json::Value, depends_on_split: serde_json::Value) -> serde_json::Value {
    let mut c = card(title, "feature");
    c["dependsOn"] = depends_on;
    c["dependsOnSplit"] = depends_on_split;
    c
}

#[test]
fn codes_resolve_to_existing_cards_and_unknown_ones_go() {
    let db = open_in_memory().unwrap();
    let project = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    let walk = new_card(&db, &project, "Walk");
    let jump = new_card(&db, &project, "Jump");
    let cards = list_cards(&db, &project.id).unwrap();

    let d = parse_drafts(
        &json!({
            "card": with_deps("Dash", json!(["FGT-2", " fgt-1 ", "FGT-9", "nonsense", "FGT-2", 7]), json!([1])),
            "split": []
        }),
        &cards,
        true,
        true,
    )
    .unwrap();
    // By code (any case, trimmed), once each, in the order given; unknown codes and non-strings dropped.
    assert_eq!(
        d.card.depends_on,
        vec![
            DraftDependency { id: jump.id.clone(), code: "FGT-2".into() },
            DraftDependency { id: walk.id.clone(), code: "FGT-1".into() },
        ]
    );
    // A lone card has no split to depend on.
    assert!(d.card.depends_on_split.is_empty());

    // Without those cards in the project, there is nothing to resolve to.
    let d = parse(&json!({ "card": with_deps("Dash", json!(["FGT-1"]), json!([])), "split": [] })).unwrap();
    assert!(d.card.depends_on.is_empty());

    // No fields at all is fine.
    let d = parse_drafts(&json!({ "card": card("Dash", "feature"), "split": [] }), &cards, true, true).unwrap();
    assert!(d.card.depends_on.is_empty() && d.card.depends_on_split.is_empty());
}

#[test]
fn split_cards_depend_on_earlier_ones() {
    let d = parse(&json!({
        "card": card("Save system", "system"),
        "split": [
            with_deps("Data format", json!([]), json!([])),
            with_deps("Slots menu", json!([]), json!([1, 1])),
            // Out of range and nonsense are dropped; 2 and 1 sort. A card can't wait on itself or a later one.
            with_deps("Load button", json!([]), json!([2, 1, 3, 4, 0, -1, "x"])),
            with_deps("Itself", json!([]), json!([4, 5])),
        ],
        "splitReason": "Pieces."
    }))
    .unwrap();
    // Positions in the split count from 0 once parsed.
    let deps: Vec<Vec<i32>> = d.split.iter().map(|c| c.depends_on_split.clone()).collect();
    assert_eq!(deps, vec![vec![], vec![0], vec![0, 1], vec![]]);
    assert!(d.card.depends_on_split.is_empty());
}

#[test]
fn split_dependencies_follow_the_cards_that_remain() {
    // The untitled second card drops out; "3" (as counted by the agent) is now the second card.
    let d = parse(&json!({
        "card": card("Save system", "system"),
        "split": [
            with_deps("Data format", json!([]), json!([])),
            with_deps(" ", json!([]), json!([])),
            with_deps("Load button", json!([]), json!([1, 2])),
        ],
    }))
    .unwrap();
    assert_eq!(d.split.len(), 2);
    assert_eq!(d.split[1].depends_on_split, vec![0]);
}

#[test]
fn odd_answers_fall_back_or_fail() {
    // Unknown kind and priority: the defaults. Missing fields: empty.
    let d = parse(&json!({ "card": { "title": "Thing", "kind": "epic", "priority": 3 } })).unwrap();
    assert_eq!((d.card.kind, d.card.priority), (CardKind::Feature, CardPriority::Normal));
    assert!(d.card.prompt.is_empty() && d.card.acceptance.is_empty());
    assert!(d.card.model.is_none());

    // No card, or no title: nothing usable.
    assert!(parse(&json!(null)).is_none());
    assert!(parse(&json!({ "split": [] })).is_none());
    assert!(parse(&json!({ "card": { "title": " " }, "split": [] })).is_none());
}

#[test]
fn only_haiku_sonnet_or_opus_is_picked() {
    let model = |m: serde_json::Value| {
        let mut c = card("Thing", "task");
        c["model"] = m;
        parse(&json!({ "card": c, "split": [] })).unwrap().card.model
    };
    assert_eq!(model(json!("sonnet")).as_deref(), Some("sonnet"));
    assert_eq!(model(json!("opus")).as_deref(), Some("opus"));
    // Anything else keeps the project default.
    assert_eq!(model(json!("haiku")).as_deref(), Some("haiku"));
    for m in [json!("fable"), json!("gpt"), json!(""), json!(4), json!(null)] {
        assert!(model(m.clone()).is_none(), "{m} should be dropped");
    }
}

#[test]
fn a_place_is_kept_only_when_it_differs_from_the_default() {
    let place = |p: serde_json::Value, use_worktrees: bool| {
        let mut c = card("Thing", "task");
        c["place"] = p;
        parse_drafts(&json!({ "card": c, "split": [] }), &[], use_worktrees, true).unwrap().card.use_worktree
    };
    assert_eq!(place(json!("folder"), true), Some(false));
    assert_eq!(place(json!("worktree"), false), Some(true));
    // The project default already: left unset, so it follows the project.
    assert_eq!(place(json!("worktree"), true), None);
    assert_eq!(place(json!("folder"), false), None);
    for p in [json!("elsewhere"), json!(""), json!(1), json!(null)] {
        assert!(place(p.clone(), true).is_none(), "{p} should be dropped");
    }
}

#[test]
fn a_place_is_ignored_when_the_project_does_not_allow_the_folder() {
    let mut c = card("Thing", "task");
    c["place"] = json!("folder");
    let d = parse_drafts(&json!({ "card": c.clone(), "split": [c] }), &[], true, false).unwrap();
    assert_eq!(d.card.use_worktree, None);
    // A worktree place is dropped too, even where the project default is the folder.
    c["place"] = json!("worktree");
    let d = parse_drafts(&json!({ "card": c, "split": [] }), &[], false, false).unwrap();
    assert_eq!(d.card.use_worktree, None);
}

#[test]
fn the_place_rule_and_field_follow_the_project_setting() {
    for allow in [true, false] {
        let schema: serde_json::Value = serde_json::from_str(&prompt::draft_schema(allow)).unwrap();
        for card in [&schema["properties"]["card"], &schema["properties"]["split"]["items"]] {
            assert_eq!(card["properties"]["place"].is_object(), allow);
            assert_eq!(card["required"].as_array().unwrap().contains(&json!("place")), allow);
            // Everything else stays.
            assert!(card["properties"]["title"].is_object());
        }
        let rules = prompt::card_maker_rules(allow);
        assert_eq!(rules.contains("Pick each card's place"), allow);
        assert!(rules.contains("A card can wait on other cards"));
    }
}

#[test]
fn the_card_maker_folder_setting_is_saved_and_off_by_default() {
    let db = open_in_memory().unwrap();
    let p = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    assert!(!p.card_maker_folder);
    let p = update_project(&db, &p.id, ProjectPatch { card_maker_folder: Some(true), ..Default::default() }).unwrap();
    assert!(p.card_maker_folder);
    assert!(get_project(&db, &p.id).unwrap().card_maker_folder);
}

#[test]
fn the_request_comes_with_the_project_around_it() {
    let db = open_in_memory().unwrap();
    let mut project = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    project.brief = "A 2D fighter in Unity 6.".into();
    let cp = create_checkpoint(
        &db,
        &project.id,
        NewCheckpoint { name: "Combat".into(), description: Some("Attacks exist.".into()), after_checkpoint_id: None },
    )
    .unwrap();
    for title in ["Walk and run", "Jump"] {
        create_card(
            &db,
            &project.id,
            NewCard {
                title: title.into(),
                kind: None,
                priority: None,
                prompt: None,
                details: None,
                acceptance: None,
                tags: Some(vec![Tag { label: "movement".into(), tone: None }]),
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
    }
    let cards = list_cards(&db, &project.id).unwrap();

    let p = prompt::draft_prompt(&project, &cards, Some(&cp), "  add a dash  ");
    for needle in [
        "A 2D fighter in Unity 6.",
        "\"Combat\": Attacks exist.",
        "- FGT-2 Jump (backlog)",
        "- FGT-1 Walk and run (backlog)",
        "Tags in use: movement",
        "# Request\n\nadd a dash\n",
    ] {
        assert!(p.contains(needle), "missing {needle:?} in:\n{p}");
    }
    // Newest first.
    assert!(p.find("FGT-2").unwrap() < p.find("FGT-1").unwrap());

    // The schema is valid JSON with the fields parse_drafts reads.
    let schema: serde_json::Value = serde_json::from_str(&prompt::draft_schema(true)).unwrap();
    for f in ["title", "kind", "priority", "model", "prompt", "details", "acceptance", "tags", "dependsOn", "dependsOnSplit"] {
        assert!(schema["properties"]["card"]["properties"][f].is_object(), "card schema lacks {f}");
        assert!(schema["properties"]["split"]["items"]["properties"][f].is_object(), "split schema lacks {f}");
    }
    assert_eq!(schema["properties"]["card"]["properties"]["model"]["enum"], json!(["sonnet", "opus", "haiku"]));
    let rules = prompt::card_maker_rules(true);
    assert!(rules.contains("Haiku"));
    assert!(rules.contains("dependsOnSplit"));
    assert!(!rules.contains('—'));
}
