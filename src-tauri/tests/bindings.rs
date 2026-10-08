//! `cargo test --test bindings` regenerates `src/bindings.ts` without launching the app.

#[test]
fn export_bindings() {
    hitbox_factory_lib::export_bindings();
}
