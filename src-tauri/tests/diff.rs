//! Card diffs against a real repo: the parser, worktree diffs (committed,
//! uncommitted and untracked work), and merged diffs. Also writes
//! `src/fixtures/diffs/card.json` for the frontend's stories.

use std::path::{Path, PathBuf};

use hitbox_factory_lib::diff::{merged_diff, parse_unified, worktree_diff};
use hitbox_factory_lib::git::{self, git, MergeOutcome};
use hitbox_factory_lib::models::*;

const FIXED_DATE: &str = "2026-01-01T12:00:00+00:00";

fn sh(dir: &Path, args: &[&str]) -> String {
    // Fixed identity and dates so commit hashes (and the card.json fixture) are stable.
    let out = git(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@t"])
        .envs([("GIT_AUTHOR_DATE", FIXED_DATE), ("GIT_COMMITTER_DATE", FIXED_DATE)])
        .args(args)
        .output()
        .unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn write(dir: &Path, path: &str, text: &str) {
    let p = dir.join(path);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

const PLAYER: &str = "using UnityEngine;

public class Player : MonoBehaviour
{
    public float speed = 5f;

    void Update()
    {
        var x = Input.GetAxis(\"Horizontal\");
        transform.position += new Vector3(x, 0, 0) * speed * Time.deltaTime;
    }
}
";

/// A repo where an agent's card branch edits, adds, deletes, renames and
/// leaves some work uncommitted.
fn scenario() -> (PathBuf, PathBuf, PathBuf, String) {
    let root = std::env::temp_dir().join(format!("hf-diff-{}", hitbox_factory_lib::store::new_id()));
    let repo = root.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    sh(&repo, &["init", "-b", "main"]);
    write(&repo, "Assets/Scripts/Player.cs", PLAYER);
    write(&repo, "Assets/Scripts/OldInput.cs", "// legacy input\nclass OldInput {}\n");
    write(&repo, "Assets/Scripts/Hud.cs", "class Hud {}\n");
    write(&repo, "README.md", "# Fighter\n");
    sh(&repo, &["add", "-A"]);
    sh(&repo, &["commit", "-m", "init"]);

    let branch = git::card_branch("FGT-3", "c3c3c3");
    let wt = root.join("wt");
    git::ensure_worktree(&repo, &wt, &branch, "main").unwrap();

    // Committed by the agent: edit Player, add Dash, delete OldInput, rename Hud, add a binary.
    write(
        &wt,
        "Assets/Scripts/Player.cs",
        &PLAYER.replace(
            "    public float speed = 5f;\n",
            "    public float speed = 5f;\n    public DashAbility dash;\n",
        )
        .replace(
            "        transform.position += new Vector3(x, 0, 0) * speed * Time.deltaTime;\n",
            "        transform.position += new Vector3(x, 0, 0) * speed * Time.deltaTime;\n        if (Input.GetKeyDown(KeyCode.LeftShift)) dash.Trigger(x);\n",
        ),
    );
    write(
        &wt,
        "Assets/Scripts/DashAbility.cs",
        "using UnityEngine;\n\npublic class DashAbility : MonoBehaviour\n{\n    public float distance = 3f;\n    public float cooldown = 0.5f;\n\n    public void Trigger(float direction) { }\n}\n",
    );
    std::fs::remove_file(wt.join("Assets/Scripts/OldInput.cs")).unwrap();
    sh(&wt, &["mv", "Assets/Scripts/Hud.cs", "Assets/Scripts/HudView.cs"]);
    std::fs::write(wt.join("Assets/dash-icon.png"), [0x89u8, b'P', b'N', b'G', 0, 0, 1, 2]).unwrap();
    sh(&wt, &["add", "-A"]);
    sh(&wt, &["commit", "-m", "Add DashAbility and wire it to Player"]);

    // Not committed yet: an edit to a tracked file, and a brand-new file.
    write(&wt, "README.md", "# Fighter\n\nPress Shift to dash.\n");
    write(&wt, "Assets/Scripts/DashTests.cs", "// TODO: play-mode test for the dash\n");
    (root, repo, wt, branch)
}

#[test]
fn parses_hunks_with_line_numbers() {
    let text = "diff --git a/A.cs b/A.cs\nindex 1..2 100644\n--- a/A.cs\n+++ b/A.cs\n@@ -10,3 +10,4 @@ class A\n keep\n-old\n+new\n+added\n tail\n\\ No newline at end of file\n";
    let files = parse_unified(text);
    assert_eq!(files.len(), 1);
    let f = &files[0];
    assert_eq!((f.path.as_str(), f.change, f.additions, f.deletions), ("A.cs", FileChange::Modified, 2, 1));
    let lines = &f.hunks[0].lines;
    assert_eq!(lines.len(), 5, "the no-newline marker isn't a line");
    assert_eq!((lines[0].old_line, lines[0].new_line), (Some(10), Some(10)));
    assert_eq!((lines[1].kind, lines[1].old_line, lines[1].new_line), (DiffLineKind::Removed, Some(11), None));
    assert_eq!((lines[2].kind, lines[2].new_line), (DiffLineKind::Added, Some(11)));
    assert_eq!((lines[4].old_line, lines[4].new_line), (Some(12), Some(13)));
}

#[test]
fn worktree_diff_covers_everything_the_agent_did() {
    let (root, repo, wt, branch) = scenario();
    let d = worktree_diff(&repo, &wt, "main", &branch).unwrap();

    let find = |p: &str| {
        d.files
            .iter()
            .find(|f| f.path == p)
            .unwrap_or_else(|| panic!("no {p} in {:?}", d.files.iter().map(|f| &f.path).collect::<Vec<_>>()))
    };
    assert_eq!(find("Assets/Scripts/Player.cs").change, FileChange::Modified);
    assert_eq!(find("Assets/Scripts/DashAbility.cs").change, FileChange::Added);
    assert_eq!(find("Assets/Scripts/OldInput.cs").change, FileChange::Deleted);
    let renamed = find("Assets/Scripts/HudView.cs");
    assert_eq!((renamed.change, renamed.old_path.as_deref()), (FileChange::Renamed, Some("Assets/Scripts/Hud.cs")));
    assert!(find("Assets/dash-icon.png").binary);
    // Uncommitted: the README edit, and the untracked test file.
    assert_eq!(find("README.md").additions, 2);
    let untracked = find("Assets/Scripts/DashTests.cs");
    assert_eq!((untracked.change, untracked.additions), (FileChange::Added, 1));
    assert!(d.uncommitted);

    assert_eq!(d.source, DiffSource::Worktree);
    assert_eq!(d.commits.len(), 1);
    assert_eq!(d.commits[0].subject, "Add DashAbility and wire it to Player");
    assert_eq!(d.additions, d.files.iter().map(|f| f.additions).sum::<i32>());

    // For the frontend's stories: real parser output of a realistic card.
    let out = format!("{}/../src/fixtures/diffs", env!("CARGO_MANIFEST_DIR"));
    std::fs::create_dir_all(&out).unwrap();
    std::fs::write(format!("{out}/card.json"), serde_json::to_string_pretty(&d).unwrap() + "\n").unwrap();

    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn merged_diff_is_exactly_what_the_merge_brought_in() {
    let (root, repo, wt, branch) = scenario();
    git::commit_leftovers(&wt, "leftovers").unwrap();
    // Someone else's commit on main meanwhile must not show up in the card's diff.
    write(&repo, "CHANGELOG.md", "unrelated\n");
    sh(&repo, &["add", "-A"]);
    sh(&repo, &["commit", "-m", "unrelated work on main"]);

    let outcome = git::merge_into_base(&repo, "main", &branch, "Merge FGT-3: Dash").unwrap();
    assert!(matches!(outcome, MergeOutcome::Merged));
    let sha = git::rev_parse(&repo, "HEAD").unwrap();
    git::remove_worktree(&repo, &wt, &branch).unwrap();

    let d = merged_diff(&repo, "main", &sha).unwrap();
    assert_eq!(d.source, DiffSource::Merged);
    let paths: Vec<&str> = d.files.iter().map(|f| f.path.as_str()).collect();
    assert!(paths.contains(&"Assets/Scripts/DashAbility.cs"), "{paths:?}");
    assert!(!paths.contains(&"CHANGELOG.md"), "main's own work isn't the card's: {paths:?}");
    assert_eq!(d.commits.len(), 2, "the agent's commit and the leftovers commit");
    let _ = std::fs::remove_dir_all(root);
}
