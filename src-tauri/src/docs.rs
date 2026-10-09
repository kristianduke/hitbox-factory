//! A project's docs: markdown pages in `docs/` at the repository root. They
//! live in the repo, so agents edit them on card branches and the edits merge
//! with the rest of the work. The app only reads them, from the main checkout.

use std::cmp::Ordering;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use specta::Type;

use crate::error::{AppError, AppResult};

/// The docs folder, relative to the repository root.
pub const DOCS_DIR: &str = "docs";

/// A page or a folder of pages in the docs tree.
#[derive(Serialize, Type, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocNode {
    /// Relative to the docs folder, with forward slashes: `guides/setup.md`.
    pub path: String,
    /// A page's first `# heading`, else its file name; a folder's name.
    pub title: String,
    pub is_folder: bool,
    /// A folder's pages and folders; empty for a page.
    pub children: Vec<DocNode>,
}

/// One page, to read.
#[derive(Serialize, Type, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocPage {
    pub path: String,
    pub title: String,
    pub markdown: String,
}

/// Whether `repo` has a docs folder.
pub fn has_docs(repo: &Path) -> bool {
    repo.join(DOCS_DIR).is_dir()
}

/// The docs tree under `repo`: `.md` pages and the folders holding them.
/// No docs folder is an empty tree, not an error.
pub fn tree(repo: &Path) -> AppResult<Vec<DocNode>> {
    let root = repo.join(DOCS_DIR);
    if !root.is_dir() {
        return Ok(vec![]);
    }
    walk(&root, "")
}

fn walk(dir: &Path, prefix: &str) -> AppResult<Vec<DocNode>> {
    let mut nodes = vec![];
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        // Symlinks could lead out of the docs folder: leave them out.
        let kind = entry.file_type()?;
        let path = format!("{prefix}{name}");
        if kind.is_dir() {
            let children = walk(&entry.path(), &format!("{path}/"))?;
            if !children.is_empty() {
                nodes.push(DocNode { path, title: name, is_folder: true, children });
            }
        } else if kind.is_file() && is_markdown(&name) {
            let text = std::fs::read_to_string(entry.path()).unwrap_or_default();
            nodes.push(DocNode { title: title_of(&text, &name), path, is_folder: false, children: vec![] });
        }
    }
    nodes.sort_by(order);
    Ok(nodes)
}

/// A folder's own page (README, index) first, then by file name, so
/// `01-intro.md`, `02-setup.md` keep the order their author gave them.
fn order(a: &DocNode, b: &DocNode) -> Ordering {
    let rank = |n: &DocNode| if !n.is_folder && is_index(file_name(&n.path)) { 0 } else { 1 };
    rank(a).cmp(&rank(b)).then_with(|| file_name(&a.path).to_lowercase().cmp(&file_name(&b.path).to_lowercase()))
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn is_index(name: &str) -> bool {
    let name = name.to_lowercase();
    name == "readme.md" || name == "index.md"
}

fn is_markdown(name: &str) -> bool {
    name.to_lowercase().ends_with(".md")
}

/// The first `# heading` outside a code block, else the file name without
/// `.md`, dashes and underscores as spaces.
pub fn title_of(markdown: &str, file_name: &str) -> String {
    let mut fenced = false;
    for line in markdown.lines() {
        let line = line.trim();
        if line.starts_with("```") || line.starts_with("~~~") {
            fenced = !fenced;
        } else if !fenced {
            if let Some(h) = line.strip_prefix("# ") {
                let h = h.trim().trim_end_matches('#').trim();
                if !h.is_empty() {
                    return h.to_string();
                }
            }
        }
    }
    let stem = &file_name[..file_name.len() - if is_markdown(file_name) { 3 } else { 0 }];
    stem.replace(['-', '_'], " ")
}

/// One page, by its path in the docs folder. Paths that leave the folder,
/// or aren't `.md` pages, are refused.
pub fn read(repo: &Path, path: &str) -> AppResult<DocPage> {
    let rel = checked(path)?;
    let root = repo.join(DOCS_DIR);
    let file = root.join(&rel);
    if !file.is_file() {
        return Err(AppError::NotFound(format!("{path} isn't in the docs folder.")));
    }
    // Resolved, the file must still be in the docs folder (a symlinked folder
    // could point anywhere).
    if !std::fs::canonicalize(&file)?.starts_with(std::fs::canonicalize(&root)?) {
        return Err(outside());
    }
    let markdown = std::fs::read_to_string(&file)?;
    let path = rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");
    Ok(DocPage { title: title_of(&markdown, file_name(&path)), path, markdown })
}

/// `path` as plain names under the docs folder: no `..`, no root or drive.
fn checked(path: &str) -> AppResult<PathBuf> {
    let rel = Path::new(path.trim());
    if path.trim().is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(outside());
    }
    if !is_markdown(path.trim()) {
        return Err(AppError::Invalid("Only .md pages can be read here.".into()));
    }
    Ok(rel.to_path_buf())
}

fn outside() -> AppError {
    AppError::Invalid("That page is outside the docs folder.".into())
}
