//! The favourite flag on projects.

use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::store::*;

#[test]
fn favourite_is_saved_and_read_back() {
    let db = open_in_memory().unwrap();
    let p = create_project(
        &db,
        NewProject { name: "Fighter".into(), key: "FGT".into(), repo_path: "C:/game".into(), base_branch: "main".into() },
        true,
    )
    .unwrap();
    assert!(!p.favourite);

    let starred = update_project(&db, &p.id, ProjectPatch { favourite: Some(true), ..Default::default() }).unwrap();
    assert!(starred.favourite);
    assert!(get_project(&db, &p.id).unwrap().favourite);
    assert!(list_projects(&db).unwrap()[0].favourite);
    // Starring leaves the last modified time alone.
    assert_eq!(starred.updated_at, p.updated_at);

    let cleared = update_project(&db, &p.id, ProjectPatch { favourite: Some(false), ..Default::default() }).unwrap();
    assert!(!cleared.favourite);
}
