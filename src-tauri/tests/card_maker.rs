//! The Card Maker: what it's asked, and how its answer is read.

use hitbox_factory_lib::card_maker::parse_drafts;
use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::store::*;
use serde_json::json;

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
    let d = parse_drafts(&json!({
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
    let d = parse_drafts(&json!({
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
    let d = parse_drafts(&json!({
        "card": card("Save system", "system"),
        "split": [card("Save data format", "system"), card("  ", "feature")],
        "splitReason": "Why not."
    }))
    .unwrap();
    assert!(d.split.is_empty() && d.split_reason.is_none());
}

#[test]
fn odd_answers_fall_back_or_fail() {
    // Unknown kind and priority: the defaults. Missing fields: empty.
    let d = parse_drafts(&json!({ "card": { "title": "Thing", "kind": "epic", "priority": 3 } })).unwrap();
    assert_eq!((d.card.kind, d.card.priority), (CardKind::Feature, CardPriority::Normal));
    assert!(d.card.prompt.is_empty() && d.card.acceptance.is_empty());
    assert!(d.card.model.is_none());

    // No card, or no title: nothing usable.
    assert!(parse_drafts(&json!(null)).is_none());
    assert!(parse_drafts(&json!({ "split": [] })).is_none());
    assert!(parse_drafts(&json!({ "card": { "title": " " }, "split": [] })).is_none());
}

#[test]
fn only_haiku_sonnet_or_opus_is_picked() {
    let model = |m: serde_json::Value| {
        let mut c = card("Thing", "task");
        c["model"] = m;
        parse_drafts(&json!({ "card": c, "split": [] })).unwrap().card.model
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
fn the_request_comes_with_the_project_around_it() {
    let db = open_in_memory().unwrap();
    let mut project = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    project.brief = "A 2D fighter in Unity 6.".into();
    let cp = create_checkpoint(&db, &project.id, NewCheckpoint { name: "Combat".into(), description: Some("Attacks exist.".into()), after_checkpoint_id: None }).unwrap();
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
    let schema: serde_json::Value = serde_json::from_str(&prompt::draft_schema()).unwrap();
    for f in ["title", "kind", "priority", "model", "prompt", "details", "acceptance", "tags"] {
        assert!(schema["properties"]["card"]["properties"][f].is_object(), "card schema lacks {f}");
        assert!(schema["properties"]["split"]["items"]["properties"][f].is_object(), "split schema lacks {f}");
    }
    assert_eq!(schema["properties"]["card"]["properties"]["model"]["enum"], json!(["sonnet", "opus", "haiku"]));
    let rules = prompt::card_maker_rules();
    assert!(rules.contains("Haiku"));
    assert!(!rules.contains('—'));
}
