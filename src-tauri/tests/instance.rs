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

/// HF-75: a copy that started while another still held the folder (one
/// closing down, say) never ran its scheduler, so queued cards stayed put
/// for its whole life. It takes over once the other copy lets go.
#[test]
fn a_copy_that_started_second_takes_over_once_the_first_lets_go() {
    let dir = std::env::temp_dir().join(format!(
        "hf-instance-{}",
        hitbox_factory_lib::store::new_id()
    ));
    std::fs::create_dir_all(&dir).unwrap();

    let first = instance::claim(&dir).unwrap();
    let mut second = instance::Ownership::new(&dir).unwrap();
    assert!(!second.is_owner(), "the first copy still has the folder");
    assert!(!second.check(), "and keeps it while it runs");

    drop(first);
    assert!(second.check(), "the second copy claims it once it's free");
    assert!(second.is_owner());
    assert!(
        instance::claim(&dir).unwrap().is_none(),
        "and holds it: a third copy can't"
    );
    drop(second);
    let _ = std::fs::remove_dir_all(&dir);
}
