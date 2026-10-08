//! Schema migrations.

#[test]
fn migrations_apply_to_a_fresh_database() {
    hitbox_factory_lib::db::open_in_memory().unwrap();
}
