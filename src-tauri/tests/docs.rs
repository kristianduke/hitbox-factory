//! Docs: the page tree, reading a page, refusing paths outside the docs
//! folder, and what card agents are told about it.

use std::path::{Path, PathBuf};

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::docs::{self, title_of, DocNode};
use hitbox_factory_lib::error::AppError;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::store::{create_project, new_id};

fn repo() -> PathBuf {
    let root = std::env::temp_dir().join(format!("hf-docs-{}", new_id()));
    std::fs::create_dir_all(&root).unwrap();
    root
}

fn write(dir: &Path, path: &str, text: &str) {
    let p = dir.join(path);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

fn outline(nodes: &[DocNode]) -> Vec<String> {
    let mut out = vec![];
    for n in nodes {
        out.push(format!("{} = {}{}", n.path, n.title, if n.is_folder { "/" } else { "" }));
        out.extend(outline(&n.children));
    }
    out
}

#[test]
fn no_docs_folder_is_an_empty_tree() {
    let repo = repo();
    assert!(docs::tree(&repo).unwrap().is_empty());
    assert!(!docs::has_docs(&repo));
}

#[test]
fn the_tree_holds_pages_and_folders_of_pages() {
    let repo = repo();
    write(&repo, "docs/setup.md", "Intro text\n\n# Getting set up\n\nSteps.");
    write(&repo, "docs/README.md", "# Overview\n");
    write(&repo, "docs/agents/runner.md", "```\n# not a title\n```\n# The runner\n");
    write(&repo, "docs/agents/card_maker.md", "No heading here.");
    write(&repo, "docs/images/logo.png", "png");
    write(&repo, "docs/notes.txt", "not markdown");
    write(&repo, "docs/.drafts/secret.md", "# Hidden");
    write(&repo, "README.md", "# Outside the docs folder");

    assert!(docs::has_docs(&repo));
    assert_eq!(
        outline(&docs::tree(&repo).unwrap()),
        [
            "README.md = Overview",
            "agents = agents/",
            "agents/card_maker.md = card maker",
            "agents/runner.md = The runner",
            "setup.md = Getting set up",
        ]
    );
}

#[test]
fn titles_come_from_the_first_heading_or_the_file_name() {
    assert_eq!(title_of("## Sub\n# Main #\n", "a.md"), "Main");
    assert_eq!(title_of("#hashtag", "release-notes.md"), "release notes");
    assert_eq!(title_of("", "Getting_Started.MD"), "Getting Started");
}

#[test]
fn a_page_reads_by_its_path() {
    let repo = repo();
    write(&repo, "docs/agents/runner.md", "# The runner\n\nStarts agents.");
    let page = docs::read(&repo, "agents/runner.md").unwrap();
    assert_eq!(page.path, "agents/runner.md");
    assert_eq!(page.title, "The runner");
    assert_eq!(page.markdown, "# The runner\n\nStarts agents.");

    assert!(matches!(docs::read(&repo, "agents/missing.md"), Err(AppError::NotFound(_))));
}

#[test]
fn paths_outside_the_docs_folder_are_refused() {
    let repo = repo();
    write(&repo, "docs/page.md", "# Page");
    write(&repo, "secret.md", "# Secret");
    let outside = repo.join("secret.md").to_string_lossy().into_owned();
    for path in ["../secret.md", "agents/../../secret.md", "", "/secret.md", outside.as_str()] {
        match docs::read(&repo, path) {
            Err(AppError::Invalid(m)) => assert_eq!(m, "That page is outside the docs folder.", "{path:?}"),
            other => panic!("{path:?} wasn't refused: {other:?}"),
        }
    }
    assert!(matches!(docs::read(&repo, "page.txt"), Err(AppError::Invalid(_))));
}

#[test]
fn card_agents_are_told_about_the_docs() {
    let db = open_in_memory().unwrap();
    let project = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();

    let with = prompt::working_rules(&project, "factory/fgt-1", true, true);
    assert!(with.contains("docs are markdown pages in `docs/`"), "{with}");
    assert!(with.contains("update or add pages there"), "{with}");

    let without = prompt::working_rules(&project, "factory/fgt-1", true, false);
    assert!(without.contains("If the card asks for docs"), "{without}");
    assert!(!without.contains("update or add pages there"), "{without}");

    for rules in [with, without, prompt::ask_rules(false, None), prompt::card_maker_rules(true), prompt::card_maker_rules(false)] {
        assert!(!rules.contains('—'));
    }
}
