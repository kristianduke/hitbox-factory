//! The API key store, against the real OS credential store, under a
//! throwaway service name, never the app's own entry, and removed after.

use hitbox_factory_lib::secrets::KeyStore;

#[test]
fn api_key_round_trip_and_validation() {
    let store = KeyStore::with_service(&format!("hitbox-factory-test-{}", hitbox_factory_lib::store::new_id()));
    assert!(!store.status().unwrap().set);

    // Not an Anthropic key: refused, nothing stored.
    assert!(store.set("hunter2").is_err());
    assert!(store.set("sk-ant- has spaces in it xx").is_err());
    assert!(!store.status().unwrap().set);

    let status = store.set("  sk-ant-api03-test-key-0000000000wxyz  ").unwrap();
    assert!(status.set);
    assert_eq!(status.hint.as_deref(), Some("…wxyz"), "only the last four characters are exposed");
    assert_eq!(store.get().unwrap().as_deref(), Some("sk-ant-api03-test-key-0000000000wxyz"), "trimmed");

    store.clear().unwrap();
    assert!(!store.status().unwrap().set);
    store.clear().unwrap(); // clearing twice is fine
}
