use atlas_plugin_host::{ExternalFileHandle, PluginIdentity, PluginStorage, StorageError};
use std::fs;

fn identity(plugin_id: &str, publisher: &str) -> PluginIdentity {
    PluginIdentity::new(plugin_id, publisher)
}

fn test_store() -> (tempfile::TempDir, PluginStorage) {
    let directory = tempfile::tempdir().unwrap();
    let storage = PluginStorage::new(directory.path(), [0x5a; 32]).unwrap();
    (directory, storage)
}

#[test]
fn list_is_prefix_scoped_cursor_paged_and_bounded() {
    let (_directory, storage) = test_store();
    let identity = PluginIdentity::new("plugin-a", "Atlas");
    for index in 0..60 {
        storage
            .put(
                &identity,
                format!("history:{index:03}").as_bytes(),
                format!("value-{index}").as_bytes(),
            )
            .unwrap();
    }
    storage.put(&identity, b"other:key", b"hidden").unwrap();

    let first = storage
        .list(&identity, b"history:", None, 25, true, 128 * 1024)
        .unwrap();
    assert_eq!(first.items.len(), 25);
    assert!(first
        .items
        .iter()
        .all(|item| item.key.starts_with(b"history:")));
    assert!(first.next_cursor.is_some());

    let second = storage
        .list(
            &identity,
            b"history:",
            first.next_cursor.as_deref(),
            25,
            true,
            128 * 1024,
        )
        .unwrap();
    assert_eq!(second.items.len(), 25);
    assert_ne!(first.items[0].key, second.items[0].key);
}

#[test]
fn list_returns_oversized_key_without_value() {
    let (_directory, storage) = test_store();
    let identity = PluginIdentity::new("plugin-a", "Atlas");
    storage
        .put(&identity, b"history:large", &vec![b'x'; 140 * 1024])
        .unwrap();
    let page = storage
        .list(&identity, b"history:", None, 25, true, 128 * 1024)
        .unwrap();
    assert_eq!(page.items.len(), 1);
    assert!(page.items[0].oversized);
    assert!(page.items[0].value.is_none());
}

#[test]
fn list_never_crosses_plugin_or_publisher_identity() {
    let (_directory, storage) = test_store();
    let owner = PluginIdentity::new("plugin-a", "Atlas");
    let other_plugin = PluginIdentity::new("plugin-b", "Atlas");
    let other_publisher = PluginIdentity::new("plugin-a", "Other");
    storage
        .put(&owner, b"history:owner", br#"{"title":"owner"}"#)
        .unwrap();
    storage
        .put(&other_plugin, b"history:other-plugin", b"hidden")
        .unwrap();
    storage
        .put(&other_publisher, b"history:other-publisher", b"hidden")
        .unwrap();

    let page = storage
        .list(&owner, b"history:", None, 25, true, 128 * 1024)
        .unwrap();
    assert_eq!(page.items.len(), 1);
    assert_eq!(page.items[0].key, b"history:owner");
}

#[test]
fn list_accepts_an_empty_prefix_for_bounded_namespace_iteration() {
    let (_directory, storage) = test_store();
    let identity = PluginIdentity::new("plugin-a", "Atlas");
    storage.put(&identity, b"a", b"one").unwrap();
    storage.put(&identity, b"b", b"two").unwrap();

    let page = storage
        .list(&identity, b"", None, 25, false, 128 * 1024)
        .unwrap();
    assert_eq!(
        page.items
            .into_iter()
            .map(|item| item.key)
            .collect::<Vec<_>>(),
        [b"a".to_vec(), b"b".to_vec()]
    );
}

#[test]
fn values_are_encrypted_at_rest_and_namespaces_are_isolated() {
    let (_directory, storage) = test_store();
    let alpha = identity("dev.example.alpha", "Publisher");
    let beta = identity("dev.example.beta", "Publisher");
    storage
        .put(&alpha, b"secret-key", b"super-secret-value")
        .unwrap();

    let ciphertext = fs::read(storage.encrypted_namespace_path(&alpha)).unwrap();
    assert!(!ciphertext
        .windows(b"super-secret-value".len())
        .any(|window| window == b"super-secret-value"));
    assert_eq!(
        storage.get(&alpha, b"secret-key").unwrap(),
        Some(b"super-secret-value".to_vec())
    );
    assert_eq!(storage.get(&beta, b"secret-key").unwrap(), None);
}

#[test]
fn dropped_transaction_rolls_back_and_committed_transaction_is_atomic() {
    let (_directory, storage) = test_store();
    let plugin = identity("dev.example.transaction", "Publisher");
    storage.put(&plugin, b"schema", b"1").unwrap();
    {
        let mut transaction = storage.begin(&plugin).unwrap();
        transaction.put(b"schema", b"2").unwrap();
        transaction.put(b"temporary", b"value").unwrap();
    }
    assert_eq!(
        storage.get(&plugin, b"schema").unwrap(),
        Some(b"1".to_vec())
    );
    assert_eq!(storage.get(&plugin, b"temporary").unwrap(), None);

    let mut transaction = storage.begin(&plugin).unwrap();
    transaction.put(b"schema", b"2").unwrap();
    transaction.commit().unwrap();
    assert_eq!(
        storage.get(&plugin, b"schema").unwrap(),
        Some(b"2".to_vec())
    );
}

#[test]
fn failed_migration_can_restore_an_encrypted_snapshot() {
    let (_directory, storage) = test_store();
    let plugin = identity("dev.example.snapshot", "Publisher");
    storage.put(&plugin, b"schema", b"1").unwrap();
    let snapshot = storage.snapshot(&plugin).unwrap();
    storage.put(&plugin, b"schema", b"2").unwrap();
    storage.restore(&plugin, snapshot).unwrap();
    assert_eq!(
        storage.get(&plugin, b"schema").unwrap(),
        Some(b"1".to_vec())
    );
}

#[test]
fn handles_reject_other_plugins_publishers_and_forgery() {
    let (_directory, storage) = test_store();
    let owner = identity("dev.example.files", "Publisher A");
    let other_plugin = identity("dev.example.other", "Publisher A");
    let changed_publisher = identity("dev.example.files", "Publisher B");
    let handle = storage.issue_handle(&owner, "swift-bookmark-42").unwrap();

    assert_eq!(
        storage.resolve_handle(&owner, &handle).unwrap(),
        "swift-bookmark-42"
    );
    assert!(matches!(
        storage.resolve_handle(&other_plugin, &handle),
        Err(StorageError::InvalidHandle)
    ));
    assert!(matches!(
        storage.resolve_handle(&changed_publisher, &handle),
        Err(StorageError::InvalidHandle)
    ));

    let mut forged = handle.0.into_bytes();
    let last = forged.last_mut().unwrap();
    *last = if *last == b'A' { b'B' } else { b'A' };
    let forged = ExternalFileHandle(String::from_utf8(forged).unwrap());
    assert!(matches!(
        storage.resolve_handle(&owner, &forged),
        Err(StorageError::InvalidHandle)
    ));
}

#[test]
fn wrong_key_and_cross_identity_snapshot_fail_closed() {
    let (directory, storage) = test_store();
    let alpha = identity("dev.example.alpha", "Publisher");
    let beta = identity("dev.example.beta", "Publisher");
    storage.put(&alpha, b"key", b"value").unwrap();
    let snapshot = storage.snapshot(&alpha).unwrap();

    let wrong_key = PluginStorage::new(directory.path(), [0x33; 32]).unwrap();
    assert!(matches!(
        wrong_key.get(&alpha, b"key"),
        Err(StorageError::Authentication)
    ));
    assert!(matches!(
        storage.restore(&beta, snapshot),
        Err(StorageError::SnapshotIdentityMismatch)
    ));
}
