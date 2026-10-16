//! What kind of project a repository folder holds, read from marker files.

use std::path::Path;

use serde::Serialize;
use specta::Type;

#[derive(Serialize, Type, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProjectType {
    Web,
    Unity,
}

/// A type and the marker paths (relative to the repo root) that identify it. Any one match is enough.
/// Earlier rules win, so list the more specific types first. Add a new type here and in `ProjectType`.
const RULES: &[(ProjectType, &[&str])] = &[
    (ProjectType::Unity, &["ProjectSettings/ProjectVersion.txt"]),
    (ProjectType::Web, &["package.json"]),
];

/// The repository root's type, or `None` for an unknown or missing folder. Only the root is
/// checked, not subfolders, so a repo that nests its project one level down has no type.
pub fn detect(repo: &Path) -> Option<ProjectType> {
    RULES.iter().find(|(_, markers)| markers.iter().any(|m| repo.join(m).is_file())).map(|(t, _)| *t)
}
