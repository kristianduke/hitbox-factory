//! Git, by shelling out to the user's `git`: inspecting repositories, card
//! worktrees (or, for projects without them, card branches in the main
//! folder), and merging approved work.

use std::path::Path;
use std::process::{Command, Output};

use crate::error::{AppError, AppResult};
use crate::models::{CleanFor, RepoInfo};

/// A `git` command with no console window flashing up on Windows.
pub fn git(dir: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn run(dir: &Path, args: &[&str]) -> AppResult<String> {
    let out = git(dir).args(args).output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            AppError::Invalid("Git isn't installed, or isn't on PATH.".into())
        } else {
            AppError::Io(e)
        }
    })?;
    if !out.status.success() {
        return Err(failure(args, &out));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Why a git command failed, for people: what git said on stderr, else on
/// stdout (where some failures, like "nothing to commit", go), else which
/// command it was. Never blank.
pub fn failure(args: &[&str], out: &Output) -> AppError {
    let said = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim().to_string();
    let message = [said(&out.stderr), said(&out.stdout)].into_iter().find(|s| !s.is_empty());
    AppError::Invalid(message.unwrap_or_else(|| format!("“git {}” failed without saying why.", subcommand(args))))
}

/// The git subcommand in `args`, past any `-c name=value` settings.
fn subcommand<'a>(args: &[&'a str]) -> &'a str {
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        if *arg == "-c" {
            rest.next();
        } else if !arg.starts_with('-') {
            return arg;
        }
    }
    "command"
}

/// The repository containing `path`: its root, local branches, and whether
/// it's a Unity project.
pub fn inspect_repo(path: &str) -> AppResult<RepoInfo> {
    let dir = Path::new(path);
    if !dir.is_dir() {
        return Err(AppError::Invalid("That folder doesn't exist.".into()));
    }
    let root = run(dir, &["rev-parse", "--show-toplevel"])
        .map_err(|_| AppError::NotARepo("That folder isn't inside a git repository.".into()))?;
    let root_path = Path::new(&root);

    let branches: Vec<String> = run(root_path, &["for-each-ref", "--format=%(refname:short)", "refs/heads"])?
        .lines()
        .map(str::to_string)
        .filter(|b| !b.is_empty())
        .collect();
    // An unborn branch (fresh `git init`) has no ref yet; symbolic-ref still names it.
    let current = run(root_path, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|s| !s.is_empty());

    Ok(RepoInfo {
        // git prints forward slashes; keep the platform's own form for display.
        path: root_path.to_string_lossy().replace('/', std::path::MAIN_SEPARATOR_STR),
        branches,
        current_branch: current,
        is_unity: root_path.join("ProjectSettings").is_dir() && root_path.join("Assets").is_dir(),
    })
}

/// Make `path` a git repository on `main`, with a first commit of what's
/// there: card branches need a commit to start from. A folder with no
/// `.gitignore` gets one first (Unity's, or the usual build output), so the
/// first commit isn't hundreds of megabytes of Library or node_modules.
pub fn init_repo(path: &str) -> AppResult<RepoInfo> {
    let dir = Path::new(path);
    if !dir.is_dir() {
        return Err(AppError::Invalid("That folder doesn't exist.".into()));
    }
    if run(dir, &["rev-parse", "--show-toplevel"]).is_ok() {
        return Err(AppError::Invalid("That folder is already in a git repository.".into()));
    }
    let is_unity = dir.join("ProjectSettings").is_dir() && dir.join("Assets").is_dir();
    let ignore = dir.join(".gitignore");
    if !ignore.exists() {
        std::fs::write(&ignore, if is_unity { UNITY_GITIGNORE } else { BASIC_GITIGNORE })?;
    }
    run(dir, &["init", "-b", "main"])?;
    run(dir, &["add", "-A"])?;
    let mut args = identity_args(dir);
    args.extend(["commit", "--allow-empty", "-m", "Initial commit"]);
    run(dir, &args)?;
    inspect_repo(path)
}

const BASIC_GITIGNORE: &str = "node_modules/
target/
dist/
build/
*.log
.DS_Store
Thumbs.db
";

const UNITY_GITIGNORE: &str = "/[Ll]ibrary/
/[Tt]emp/
/[Oo]bj/
/[Bb]uild/
/[Bb]uilds/
/[Ll]ogs/
/[Uu]ser[Ss]ettings/
/[Mm]emoryCaptures/
/[Rr]ecordings/
*.csproj
*.sln
*.suo
*.user
*.pidb
*.booproj
*.svd
*.pdb
*.mdb
*.opendb
*.VC.db
*.apk
*.aab
*.unitypackage
crashlytics-build.properties
.vs/
.vscode/
.idea/
.DS_Store
Thumbs.db
";

// ---------------------------------------------------------------- worktrees

/// A card's branch: its code for people, plus a slice of its id so a
/// recreated project (or reused code) can never land on an old card's branch
/// and pick up its work.
pub fn card_branch(code: &str, card_id: &str) -> String {
    let suffix: String = card_id.chars().filter(|c| c.is_ascii_alphanumeric()).take(6).collect();
    format!("factory/{}-{suffix}", code.to_lowercase())
}

/// A card's worktree: reused if it's still there, else created, on the
/// card's existing branch if there is one (a re-opened card keeps its work),
/// or a new branch from `base`.
pub fn ensure_worktree(repo: &Path, worktree: &Path, branch: &str, base: &str) -> AppResult<()> {
    if worktree.join(".git").exists() {
        return Ok(());
    }
    if run(repo, &["rev-parse", "--verify", "--quiet", base]).is_err() {
        return Err(AppError::Invalid(format!(
            "The base branch “{base}” has no commits yet. Make a first commit in the repository, then start the card."
        )));
    }
    if let Some(parent) = worktree.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // Clear a stale registration (folder deleted by hand) before re-adding.
    let _ = run(repo, &["worktree", "prune"]);
    let wt = worktree.to_string_lossy();
    let branch_exists = run(repo, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_ok();
    if branch_exists {
        run(repo, &["worktree", "add", &wt, branch])?;
    } else {
        run(repo, &["worktree", "add", "-b", branch, &wt, base])?;
    }
    Ok(())
}

// ------------------------------------------- cards in the main folder

/// Whether two paths are the same folder.
pub fn same_dir(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

/// The branch checked out in `dir`, if it's on one.
pub fn current_branch(dir: &Path) -> Option<String> {
    run(dir, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|s| !s.is_empty())
}

/// Put the main checkout on a card's branch, for a project that runs agents
/// without worktrees: the card's existing branch if there is one, or a new
/// branch from `base`. Already on it: whatever is uncommitted is the card's
/// own work. Otherwise the folder must have no uncommitted changes at all, so
/// the agent never starts on someone else's work.
pub fn ensure_main_on_branch(repo: &Path, branch: &str, base: &str) -> AppResult<()> {
    if current_branch(repo).as_deref() == Some(branch) {
        return Ok(());
    }
    if run(repo, &["rev-parse", "--verify", "--quiet", base]).is_err() {
        return Err(AppError::Invalid(format!(
            "The base branch “{base}” has no commits yet. Make a first commit in the repository, then start the card."
        )));
    }
    if !main_is_clean_for(repo, CleanFor::Start)? {
        return Err(AppError::MainDirty(
            "The project folder has uncommitted changes. Commit or stash them, then start the card.".into(),
        ));
    }
    let branch_exists = run(repo, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_ok();
    if branch_exists {
        run(repo, &["checkout", "--quiet", branch])?;
    } else {
        run(repo, &["checkout", "--quiet", "-b", branch, base])?;
    }
    Ok(())
}

/// Take the main checkout off a card's branch and back to `base`, committing
/// anything left uncommitted on the card's branch first. Nothing to do if the
/// card's branch isn't checked out.
pub fn leave_card_branch(repo: &Path, branch: &str, base: &str, message: &str) -> AppResult<()> {
    if current_branch(repo).as_deref() != Some(branch) {
        return Ok(());
    }
    commit_leftovers(repo, message)?;
    run(repo, &["checkout", "--quiet", base])?;
    Ok(())
}

/// Delete a card's branch, only if it's merged.
pub fn delete_merged_branch(repo: &Path, branch: &str) -> AppResult<()> {
    run(repo, &["branch", "-d", branch]).map(|_| ())
}

/// Throw a card's work away in the main checkout: if its branch is checked
/// out, drop its uncommitted changes (untracked files too, ignored ones stay)
/// and go back to `base`. Then force delete the branch, commits and all.
/// Only ever after the user has said yes.
pub fn discard_card_branch(repo: &Path, branch: &str, base: &str) -> AppResult<()> {
    if current_branch(repo).as_deref() == Some(branch) {
        run(repo, &["reset", "--hard", "--quiet", "HEAD"])?;
        run(repo, &["clean", "-fd", "--quiet"])?;
        run(repo, &["checkout", "--quiet", base])?;
    }
    force_delete_branch(repo, branch)
}

/// Delete a branch whether or not it's merged. Nothing to do if it's gone.
pub fn force_delete_branch(repo: &Path, branch: &str) -> AppResult<()> {
    if run(repo, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_err() {
        return Ok(());
    }
    run(repo, &["branch", "-D", branch]).map(|_| ())
}

/// Commit anything the agent left uncommitted, so approving never loses work.
/// Returns whether there was anything to commit.
pub fn commit_leftovers(worktree: &Path, message: &str) -> AppResult<bool> {
    if run(worktree, &["status", "--porcelain"])?.is_empty() {
        return Ok(false);
    }
    run(worktree, &["add", "-A"])?;
    // Status can list files whose only change git normalises away on staging
    // (line endings rewritten by a dev build, say), which leaves nothing to commit.
    if !has_staged_changes(worktree)? {
        return Ok(false);
    }
    run(worktree, &["-c", "user.name=Hitbox Factory", "-c", "user.email=factory@localhost", "commit", "-m", message])?;
    Ok(true)
}

/// Whether the index differs from HEAD.
fn has_staged_changes(dir: &Path) -> AppResult<bool> {
    let args = ["diff", "--cached", "--quiet"];
    let out = git(dir).args(args).output()?;
    match out.status.code() {
        Some(0) => Ok(false),
        Some(1) => Ok(true),
        _ => Err(failure(&args, &out)),
    }
}

/// Commits on `branch` that `base` doesn't have.
pub fn commits_ahead(repo: &Path, base: &str, branch: &str) -> AppResult<i32> {
    let n = run(repo, &["rev-list", "--count", &format!("{base}..{branch}")])?;
    Ok(n.parse().unwrap_or(0))
}

pub enum MergeOutcome {
    Merged,
    /// Nothing on the branch that the base doesn't already have.
    NothingToMerge,
    /// Conflicting files; the merge was aborted and the repo left as it was.
    Conflict(Vec<String>),
}

/// Merge a card's branch into the base branch, in the main repository.
///
/// The main checkout must be on the base branch with no uncommitted changes
/// to tracked files: that's the folder the user (and the Unity editor) works
/// in, and a merge there must never trample their edits.
pub fn merge_into_base(repo: &Path, base: &str, branch: &str, message: &str) -> AppResult<MergeOutcome> {
    ensure_on_base(repo, base)?;
    if !main_is_clean(repo)? {
        return Err(AppError::MainDirty(format!(
            "The project folder has uncommitted changes on “{base}”. Commit or stash them, then approve again."
        )));
    }
    if commits_ahead(repo, base, branch)? == 0 {
        return Ok(MergeOutcome::NothingToMerge);
    }
    let merge = ["merge", "--no-ff", "-m", message, branch];
    let merged = git(repo).args(["-c", "user.name=Hitbox Factory", "-c", "user.email=factory@localhost"]).args(merge).output()?;
    if merged.status.success() {
        return Ok(MergeOutcome::Merged);
    }
    let conflicted: Vec<String> =
        run(repo, &["diff", "--name-only", "--diff-filter=U"]).unwrap_or_default().lines().map(str::to_string).collect();
    let _ = run(repo, &["merge", "--abort"]);
    if conflicted.is_empty() {
        return Err(failure(&merge, &merged));
    }
    Ok(MergeOutcome::Conflict(conflicted))
}

/// Undo a card's merge on the base branch with a new commit (never by
/// rewriting history), in the main repository, as the user if git knows them.
/// The same guards as merging. A conflict aborts the revert, leaves the repo
/// as it was and names the files.
pub fn revert_merge(repo: &Path, base: &str, merge: &str, message: &str) -> AppResult<()> {
    ensure_on_base(repo, base)?;
    if !main_is_clean(repo)? {
        return Err(AppError::MainDirty(format!(
            "The project folder has uncommitted changes on “{base}”. Commit or stash them, then revert again."
        )));
    }
    let on_base = git(repo).args(["merge-base", "--is-ancestor", merge, base]).output()?;
    if !on_base.status.success() {
        return Err(AppError::Invalid(format!("Its merge commit isn’t on “{base}” any more, so there’s nothing to revert.")));
    }
    // No commit yet: the message is ours, not git's "Revert "Merge…"".
    let revert = ["revert", "--no-commit", "-m", "1", merge];
    let reverted = git(repo).args(revert).output()?;
    if !reverted.status.success() {
        let conflicted: Vec<String> =
            run(repo, &["diff", "--name-only", "--diff-filter=U"]).unwrap_or_default().lines().map(str::to_string).collect();
        let _ = run(repo, &["revert", "--abort"]);
        if conflicted.is_empty() {
            return Err(failure(&revert, &reverted));
        }
        return Err(AppError::Invalid(format!(
            "Reverting conflicted in {}, so nothing was changed. Undo those edits by hand.",
            conflicted.iter().map(|f| format!("“{f}”")).collect::<Vec<_>>().join(", ")
        )));
    }
    if !has_staged_changes(repo)? {
        let _ = run(repo, &["revert", "--abort"]);
        return Err(AppError::Invalid(format!("Its changes are already gone from “{base}”.")));
    }
    let mut args = identity_args(repo);
    args.extend(["commit", "-m", message]);
    if let Err(e) = run(repo, &args) {
        let _ = run(repo, &["revert", "--abort"]);
        return Err(e);
    }
    Ok(())
}

/// The main checkout must have the base branch checked out to take a merge.
pub fn ensure_on_base(repo: &Path, base: &str) -> AppResult<()> {
    let current = run(repo, &["symbolic-ref", "--short", "-q", "HEAD"]).unwrap_or_default();
    if current != base {
        return Err(AppError::Invalid(format!(
            "The project folder has “{current}” checked out. Switch it to “{base}” to merge approved work."
        )));
    }
    Ok(())
}

/// No uncommitted changes to tracked files: what a merge into the main
/// checkout needs. Untracked files don't count; a merge leaves them be.
pub fn main_is_clean(repo: &Path) -> AppResult<bool> {
    main_is_clean_for(repo, CleanFor::Merge)
}

/// No uncommitted changes in the way of `purpose`: tracked files for a
/// merge, untracked ones too for a start.
pub fn main_is_clean_for(repo: &Path, purpose: CleanFor) -> AppResult<bool> {
    let args: &[&str] = match purpose {
        CleanFor::Merge => &["status", "--porcelain", "--untracked-files=no"],
        CleanFor::Start => &["status", "--porcelain"],
    };
    Ok(run(repo, args)?.is_empty())
}

// ------------------------------------------- clearing the main checkout

/// Where the main checkout's changes may be cleared: on the base branch for
/// a merge; on any branch for a start (changes there belong to whatever is
/// checked out), as long as it is one, so a commit isn't left dangling.
pub fn ensure_clearable(repo: &Path, base: &str, purpose: CleanFor) -> AppResult<()> {
    match purpose {
        CleanFor::Merge => ensure_on_base(repo, base),
        CleanFor::Start if current_branch(repo).is_none() => {
            Err(AppError::Invalid("The project folder isn’t on a branch. Check one out, then start the card.".into()))
        }
        CleanFor::Start => Ok(()),
    }
}

/// Commit every uncommitted change in the main checkout that's in the way
/// of `purpose` (new files too, for a start), on the checked out branch, as
/// the user if git knows who they are.
pub fn commit_main(repo: &Path, base: &str, purpose: CleanFor, message: &str) -> AppResult<()> {
    ensure_clearable(repo, base, purpose)?;
    if message.trim().is_empty() {
        return Err(AppError::Invalid("Write a commit message first.".into()));
    }
    if main_is_clean_for(repo, purpose)? {
        return Ok(());
    }
    let add = match purpose {
        CleanFor::Merge => "--update",
        CleanFor::Start => "--all",
    };
    run(repo, &["add", add])?;
    let mut args = identity_args(repo);
    args.extend(["commit", "-m", message.trim()]);
    run(repo, &args)?;
    Ok(())
}

/// What the Factory's stashes are called, so they're easy to tell apart.
pub const MAIN_STASH_MESSAGE: &str = "Hitbox Factory: set aside to merge approved work";
/// The same, for changes set aside to start a card.
pub const START_STASH_MESSAGE: &str = "Hitbox Factory: set aside to start a card";

/// Set the main checkout's uncommitted changes that are in the way of
/// `purpose` aside, on the stash (new files too, for a start), under a
/// message that says the Factory put them there.
pub fn stash_main(repo: &Path, base: &str, purpose: CleanFor) -> AppResult<()> {
    ensure_clearable(repo, base, purpose)?;
    if main_is_clean_for(repo, purpose)? {
        return Ok(());
    }
    let mut args = identity_args(repo);
    match purpose {
        CleanFor::Merge => args.extend(["stash", "push", "-m", MAIN_STASH_MESSAGE]),
        CleanFor::Start => args.extend(["stash", "push", "--include-untracked", "-m", START_STASH_MESSAGE]),
    }
    run(repo, &args)?;
    Ok(())
}

/// Throw away the main checkout's uncommitted changes that are in the way
/// of `purpose`: tracked files, and new (not ignored) files for a start.
/// Only ever after the user has said yes.
pub fn discard_main(repo: &Path, base: &str, purpose: CleanFor) -> AppResult<()> {
    ensure_clearable(repo, base, purpose)?;
    run(repo, &["reset", "--hard", "--quiet", "HEAD"])?;
    if purpose == CleanFor::Start {
        run(repo, &["clean", "-d", "--force", "--quiet"])?;
    }
    Ok(())
}

/// The newest stash entry's commit, if there is one: compared before and
/// after, it says whether something was stashed.
pub fn stash_top(repo: &Path) -> Option<String> {
    run(repo, &["rev-parse", "-q", "--verify", "refs/stash"]).ok().filter(|s| !s.is_empty())
}

/// Whether git knows who the user is (`user.email` is set).
pub fn has_identity(dir: &Path) -> bool {
    run(dir, &["config", "user.email"]).is_ok_and(|e| !e.is_empty())
}

/// The user's own identity if git has one; otherwise the app's, as for merges.
fn identity_args(dir: &Path) -> Vec<&'static str> {
    if has_identity(dir) {
        vec![]
    } else {
        vec!["-c", "user.name=Hitbox Factory", "-c", "user.email=factory@localhost"]
    }
}

/// Remove a card's worktree and (merged) branch once its work is in.
pub fn remove_worktree(repo: &Path, worktree: &Path, branch: &str) -> AppResult<()> {
    let wt = worktree.to_string_lossy();
    if worktree.exists() {
        if is_worktree(repo, worktree) {
            run(repo, &["worktree", "remove", "--force", &wt])?;
        } else {
            // Git already let go of it (a remove that couldn't delete every
            // file drops its record anyway): clear what's left by hand.
            let _ = run(repo, &["worktree", "prune"]);
            remove_dir_retrying(worktree)?;
        }
    }
    let _ = run(repo, &["worktree", "prune"]);
    // -d, not -D: only delete it if it really is merged.
    let _ = run(repo, &["branch", "-d", branch]);
    Ok(())
}

/// The commit `rev` names (HEAD, a branch…).
pub fn rev_parse(repo: &Path, rev: &str) -> AppResult<String> {
    run(repo, &["rev-parse", rev])
}

/// The commit `branch` forked from `base` at.
pub fn merge_base(repo: &Path, base: &str, branch: &str) -> AppResult<String> {
    run(repo, &["merge-base", base, branch])
}

/// Whether `path` is one of `repo`'s registered worktrees.
pub fn is_worktree(repo: &Path, path: &Path) -> bool {
    let Ok(target) = std::fs::canonicalize(path) else { return false };
    let Ok(list) = run(repo, &["worktree", "list", "--porcelain"]) else { return false };
    list.lines().filter_map(|l| l.strip_prefix("worktree ")).any(|p| std::fs::canonicalize(p).is_ok_and(|p| p == target))
}

/// Delete a folder, giving a process that's letting go of its files a moment.
fn remove_dir_retrying(dir: &Path) -> AppResult<()> {
    let mut tries = 0;
    loop {
        match std::fs::remove_dir_all(dir) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) if tries < 3 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
            Err(e) => return Err(AppError::Io(e)),
        }
    }
}

/// The merge commit on `base` that brought in `branch`'s tip, if there is
/// one: how an approval that merged but didn't finish finds its merge again.
pub fn merge_commit_for(repo: &Path, base: &str, branch: &str) -> AppResult<Option<String>> {
    let Ok(tip) = rev_parse(repo, &format!("refs/heads/{branch}")) else { return Ok(None) };
    // Merges between the tip and the base, newest first, each with its parents.
    let merges = run(repo, &["rev-list", "--merges", "--parents", "--ancestry-path", &format!("{tip}..{base}")])?;
    Ok(merges.lines().find_map(|line| {
        let mut shas = line.split_whitespace();
        let commit = shas.next()?;
        // Not the first parent: that's the base's own history.
        shas.skip(1).any(|p| p == tip).then(|| commit.to_string())
    }))
}
