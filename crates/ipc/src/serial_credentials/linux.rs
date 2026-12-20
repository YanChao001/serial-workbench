use super::{CredentialBytes, missing, validate_length};
use secret_service::{
    EncryptionType,
    blocking::{Item, SecretService},
};
use serial_workbench_core::{HostError, HostResult};
use std::collections::HashMap;
use zeroize::Zeroizing;

fn attributes(target: &str) -> HashMap<&str, &str> {
    let purpose = if target.starts_with(super::http::PREFIX) {
        "http-push-bearer-v1"
    } else if target.starts_with(super::mqtt::PREFIX) {
        "mqtt-password-v1"
    } else {
        "serial-credential-v1"
    };
    HashMap::from([
        ("application", "serial-workbench"),
        ("purpose", purpose),
        ("credential-target", target),
    ])
}

fn use_unlocked_item<T>(
    target: &str,
    use_item: impl FnOnce(&Item<'_>) -> HostResult<T>,
) -> HostResult<T> {
    let service = SecretService::connect(EncryptionType::Dh).map_err(|_| unavailable())?;
    let matches = service
        .search_items(attributes(target))
        .map_err(|_| unavailable())?;
    if !matches.locked.is_empty() {
        return Err(unavailable());
    }
    match matches.unlocked.as_slice() {
        [] => Err(missing()),
        [item] => use_item(item),
        _ => Err(unavailable()),
    }
}

pub(super) fn read(target: &str) -> HostResult<CredentialBytes> {
    use_unlocked_item(target, |item| {
        let bytes = Zeroizing::new(item.get_secret().map_err(|_| unavailable())?);
        validate_length(&bytes)?;
        Ok(CredentialBytes(bytes))
    })
}

#[cfg(feature = "test-credential-store")]
pub(super) fn remove_for_test(target: &str) -> HostResult<()> {
    match use_unlocked_item(target, |item| item.delete().map_err(|_| unavailable())) {
        Err(error) if error.code == "NOT_FOUND" => Ok(()),
        result => result,
    }
}

pub(super) fn write_new(target: &str, bytes: &mut [u8]) -> HostResult<()> {
    let service = SecretService::connect(EncryptionType::Dh).map_err(|_| unavailable())?;
    let collection = service
        .get_default_collection()
        .map_err(|_| unavailable())?;
    collection.ensure_unlocked().map_err(|_| unavailable())?;
    collection
        .create_item(
            if target.starts_with(super::http::PREFIX) {
                "Serial Workbench HTTP push credential"
            } else if target.starts_with(super::mqtt::PREFIX) {
                "Serial Workbench MQTT credential"
            } else {
                "Serial Workbench serial credential"
            },
            attributes(target),
            bytes,
            false,
            "application/octet-stream",
        )
        .map_err(|_| unavailable())?;
    Ok(())
}

fn unavailable() -> HostError {
    HostError::new(
        "CREDENTIAL_UNAVAILABLE",
        "The current user's Secret Service credential is unavailable",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::serial_credentials::{read, save_named, storage_key};
    use serial_workbench_core::Id;

    struct Cleanup(String);

    impl Drop for Cleanup {
        fn drop(&mut self) {
            if let Ok(service) = SecretService::connect(EncryptionType::Dh)
                && let Ok(matches) = service.search_items(attributes(&self.0))
            {
                for item in matches.unlocked {
                    let _ = item.delete();
                }
            }
        }
    }

    #[test]
    #[ignore = "requires an isolated D-Bus session with an unlocked Secret Service collection"]
    fn linux_named_credential_round_trip_is_idempotent_and_bound_to_host() {
        assert_eq!(
            std::env::var("SWB_TEST_ISOLATED_SECRET_SERVICE").as_deref(),
            Ok("1")
        );
        let profile = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        crate::prepare_private_directory(&profile.path().join("host-v0")).unwrap();
        let fixture = format!("test-{}", uuid::Uuid::new_v4());
        let host = Id::try_from(fixture.as_str()).unwrap();
        let other_host = Id::try_from(format!("{fixture}-other").as_str()).unwrap();
        let name = Id::try_from("fixture-credential").unwrap();
        let key = storage_key(&host, &name);
        let _cleanup = Cleanup(key.clone());
        let save = |hex| save_named(profile.path(), &host, name.clone(), hex);
        assert_eq!(read(&host, &name).unwrap_err().code, "NOT_FOUND");
        let saved = save("00 FF 41").unwrap();
        assert_eq!(saved.host_id, host);
        assert_eq!(saved.reference_id, name);
        assert_eq!(save("00ff41").unwrap(), saved);
        assert_eq!(save("A5").unwrap_err().code, "REQUEST_CONFLICT");
        assert_eq!(read(&other_host, &name).unwrap_err().code, "NOT_FOUND");
        assert!(read(&host, &name).unwrap().as_ref() == [0x00, 0xff, 0x41]);

        let service = SecretService::connect(EncryptionType::Dh).unwrap();
        let found = service.search_items(attributes(&key)).unwrap();
        assert!(found.locked.is_empty());
        let [item] = found.unlocked.as_slice() else {
            panic!("Expected a unique unlocked test item");
        };
        item.delete().unwrap();
        assert_eq!(read(&host, &name).unwrap_err().code, "NOT_FOUND");
    }
}
