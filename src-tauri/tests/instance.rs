//! A second copy of the app on the same data folder doesn't get to settle
//! the first one's live runs.

use hitbox_factory_lib::instance;

#[test]
fn only_one_copy_claims_a_data_dir() {
    let dir = std::env::temp_dir().join(format!(
        "hf-instance-{}",
        hitbox_factory_lib::store::new_id()
    ));
    std::fs::create_dir_all(&dir).unwrap();

    let first = instance::claim(&dir).unwrap();
    assert!(first.is_some(), "the first copy owns the folder");
    assert!(
        instance::claim(&dir).unwrap().is_none(),
        "a second copy can't, while the first runs"
    );

    drop(first);
    assert!(
        instance::claim(&dir).unwrap().is_some(),
        "free again once the first copy is gone"
    );
    let _ = std::fs::remove_dir_all(&dir);
}
