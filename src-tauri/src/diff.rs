//! Unified diffs (`git diff`) into structured files, hunks and lines, and
//! the git calls that produce a card's diff.

use std::path::Path;

use crate::error::AppResult;
use crate::git::git;
use crate::models::*;

/// Past this many lines in one file, the rest is dropped (counts stay exact).
const MAX_LINES_PER_FILE: usize = 3000;
/// Untracked files larger than this are listed, not shown.
const MAX_UNTRACKED_BYTES: u64 = 512 * 1024;

/// Parse `git diff --no-color` output.
pub fn parse_unified(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    let (mut old_no, mut new_no) = (0i32, 0i32);

    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            // Paths come from the ---/+++ and rename lines (unambiguous even with
            // spaces); the header is only a fallback for binary and mode-only changes.
            let fallback = rest.split(" b/").last().unwrap_or(rest).to_string();
            files.push(FileDiff {
                path: fallback,
                old_path: None,
                change: FileChange::Modified,
                additions: 0,
                deletions: 0,
                binary: false,
                truncated: false,
                hunks: Vec::new(),
            });
            continue;
        }
        let Some(file) = files.last_mut() else { continue };

        if file.hunks.is_empty() {
            // Extended header lines, before the first hunk.
            if line.starts_with("new file mode") {
                file.change = FileChange::Added;
            } else if line.starts_with("deleted file mode") {
                file.change = FileChange::Deleted;
            } else if let Some(p) = line.strip_prefix("rename from ") {
                file.old_path = Some(p.to_string());
                file.change = FileChange::Renamed;
            } else if let Some(p) = line.strip_prefix("rename to ") {
                file.path = p.to_string();
            } else if line.starts_with("Binary files ") {
                file.binary = true;
            } else if let Some(p) = line.strip_prefix("--- ") {
                if p != "/dev/null" && file.change != FileChange::Renamed {
                    file.path = strip_side(p, "a/");
                }
            } else if let Some(p) = line.strip_prefix("+++ ") {
                if p != "/dev/null" {
                    file.path = strip_side(p, "b/");
                }
            }
        }

        if line.starts_with("@@") {
            let (o, n) = hunk_starts(line);
            old_no = o;
            new_no = n;
            file.hunks.push(DiffHunk { header: line.to_string(), lines: Vec::new() });
            continue;
        }
        // Header lines before the first hunk were handled above.
        if file.hunks.is_empty() {
            continue;
        }
        let (kind, text) = match line.as_bytes().first() {
            Some(b'+') => (DiffLineKind::Added, &line[1..]),
            Some(b'-') => (DiffLineKind::Removed, &line[1..]),
            Some(b' ') => (DiffLineKind::Context, &line[1..]),
            // "\ No newline at end of file", or an empty context line some tools emit.
            Some(b'\\') => continue,
            None => (DiffLineKind::Context, ""),
            _ => continue,
        };
        let (o, n) = match kind {
            DiffLineKind::Added => {
                file.additions += 1;
                new_no += 1;
                (None, Some(new_no - 1))
            }
            DiffLineKind::Removed => {
                file.deletions += 1;
                old_no += 1;
                (Some(old_no - 1), None)
            }
            DiffLineKind::Context => {
                old_no += 1;
                new_no += 1;
                (Some(old_no - 1), Some(new_no - 1))
            }
        };
        let shown: usize = file.hunks.iter().map(|h| h.lines.len()).sum();
        if shown < MAX_LINES_PER_FILE {
            let line = DiffLine { kind, old_line: o, new_line: n, text: text.to_string() };
            file.hunks.last_mut().expect("checked above").lines.push(line);
        } else {
            file.truncated = true;
        }
    }
    files
}

fn strip_side(p: &str, prefix: &str) -> String {
    p.strip_prefix(prefix).unwrap_or(p).trim_end_matches('\t').to_string()
}

/// `@@ -12,7 +14,9 @@` → (12, 14).
fn hunk_starts(header: &str) -> (i32, i32) {
    let mut parts = header.split_whitespace().skip(1);
    let num = |s: Option<&str>| -> i32 { s.and_then(|s| s[1..].split(',').next()).and_then(|n| n.parse().ok()).unwrap_or(1) };
    let o = num(parts.next());
    let n = num(parts.next());
    (o, n)
}

fn out(dir: &Path, args: &[&str]) -> AppResult<String> {
    let o = git(dir).args(["-c", "core.quotePath=false"]).args(args).output()?;
    if !o.status.success() {
        return Err(crate::error::AppError::Invalid(String::from_utf8_lossy(&o.stderr).trim().to_string()));
    }
    Ok(String::from_utf8_lossy(&o.stdout).to_string())
}

pub(crate) fn commits(repo: &Path, range: &str) -> AppResult<Vec<DiffCommit>> {
    let text = out(repo, &["log", "--format=%H%x1f%s%x1f%an%x1f%at", range])?;
    Ok(text
        .lines()
        .filter_map(|l| {
            let mut f = l.split('\u{1f}');
            Some(DiffCommit {
                sha: f.next()?.to_string(),
                subject: f.next()?.to_string(),
                author: f.next()?.to_string(),
                at: f.next()?.parse::<f64>().ok()? * 1000.0,
            })
        })
        .collect())
}

fn totals(mut d: CardDiff) -> CardDiff {
    d.additions = d.files.iter().map(|f| f.additions).sum();
    d.deletions = d.files.iter().map(|f| f.deletions).sum();
    d
}

/// A card in flight: its worktree (committed *and* uncommitted work, new files
/// included) against the point where its branch left the base.
pub fn worktree_diff(repo: &Path, worktree: &Path, base: &str, branch: &str) -> AppResult<CardDiff> {
    let merge_base = out(repo, &["merge-base", base, branch])?.trim().to_string();
    let mut files = parse_unified(&out(worktree, &["diff", "--no-color", "--find-renames", &merge_base])?);

    // `git diff` doesn't see files git doesn't track yet; show those as added.
    for path in out(worktree, &["ls-files", "--others", "--exclude-standard", "-z"])?.split('\0').filter(|p| !p.is_empty()) {
        files.push(untracked(worktree, path));
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));

    let uncommitted = !out(worktree, &["status", "--porcelain"])?.trim().is_empty();
    Ok(totals(CardDiff {
        source: DiffSource::Worktree,
        base: base.to_string(),
        branch: Some(branch.to_string()),
        commits: commits(repo, &format!("{merge_base}..{branch}"))?,
        files,
        additions: 0,
        deletions: 0,
        uncommitted,
    }))
}

/// An approved card: exactly what its merge commit brought in.
pub fn merged_diff(repo: &Path, base: &str, merge_commit: &str) -> AppResult<CardDiff> {
    let files = parse_unified(&out(repo, &["diff", "--no-color", "--find-renames", &format!("{merge_commit}^1"), merge_commit])?);
    Ok(totals(CardDiff {
        source: DiffSource::Merged,
        base: base.to_string(),
        branch: None,
        commits: commits(repo, &format!("{merge_commit}^1..{merge_commit}^2"))?,
        files,
        additions: 0,
        deletions: 0,
        uncommitted: false,
    }))
}

/// The project folder's uncommitted changes, staged or not, that stand in
/// the way of `purpose`: tracked files for a merge (it leaves untracked ones
/// be), new files too for a start. `branch` is what's checked out.
pub fn main_diff(repo: &Path, base: &str, purpose: CleanFor) -> AppResult<CardDiff> {
    let mut files = parse_unified(&out(repo, &["diff", "--no-color", "--find-renames", "HEAD"])?);
    if purpose == CleanFor::Start {
        for path in out(repo, &["ls-files", "--others", "--exclude-standard", "-z"])?.split('\0').filter(|p| !p.is_empty()) {
            files.push(untracked(repo, path));
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));
    }
    let uncommitted = !files.is_empty();
    Ok(totals(CardDiff {
        source: DiffSource::Main,
        base: base.to_string(),
        branch: crate::git::current_branch(repo),
        commits: vec![],
        files,
        additions: 0,
        deletions: 0,
        uncommitted,
    }))
}

fn untracked(worktree: &Path, path: &str) -> FileDiff {
    let full = worktree.join(path);
    let mut file = FileDiff {
        path: path.to_string(),
        old_path: None,
        change: FileChange::Added,
        additions: 0,
        deletions: 0,
        binary: false,
        truncated: false,
        hunks: Vec::new(),
    };
    let size = std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
    let Ok(bytes) = (if size <= MAX_UNTRACKED_BYTES { std::fs::read(&full) } else { Ok(Vec::new()) }) else { return file };
    if size > MAX_UNTRACKED_BYTES {
        file.truncated = true;
        return file;
    }
    if bytes.iter().take(8000).any(|&b| b == 0) {
        file.binary = true;
        return file;
    }
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    file.additions = lines.len() as i32;
    file.truncated = lines.len() > MAX_LINES_PER_FILE;
    file.hunks.push(DiffHunk {
        header: format!("@@ -0,0 +1,{} @@ (new, not yet committed)", lines.len()),
        lines: lines
            .iter()
            .take(MAX_LINES_PER_FILE)
            .enumerate()
            .map(|(i, l)| DiffLine {
                kind: DiffLineKind::Added,
                old_line: None,
                new_line: Some(i as i32 + 1),
                text: l.to_string(),
            })
            .collect(),
    });
    file
}
