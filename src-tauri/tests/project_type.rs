//! Project type detection from marker files in temp folders.

use hitbox_factory_lib::project_type::{detect, ProjectType};
use std::fs;
use std::path::{Path, PathBuf};

struct Dir(PathBuf);

impl Dir {
    fn new() -> Dir {
        Dir(std::env::temp_dir().join(format!("hf-pt-{}", hitbox_factory_lib::store::new_id())))
    }
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn touch(root: &Path, rel: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, "x").unwrap();
}

#[test]
fn unity_has_a_project_version() {
    let dir = Dir::new();
    touch(dir.path(), "ProjectSettings/ProjectVersion.txt");
    assert_eq!(detect(dir.path()), Some(ProjectType::Unity));
}

#[test]
fn web_has_a_package_json() {
    let dir = Dir::new();
    touch(dir.path(), "package.json");
    assert_eq!(detect(dir.path()), Some(ProjectType::Web));
}

#[test]
fn unity_wins_over_web() {
    let dir = Dir::new();
    touch(dir.path(), "package.json");
    touch(dir.path(), "ProjectSettings/ProjectVersion.txt");
    assert_eq!(detect(dir.path()), Some(ProjectType::Unity));
}

#[test]
fn other_and_missing_folders_have_no_type() {
    let dir = Dir::new();
    touch(dir.path(), "README.md");
    assert_eq!(detect(dir.path()), None);
    assert_eq!(detect(&dir.path().join("gone")), None);
}
