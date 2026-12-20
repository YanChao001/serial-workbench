use super::{CredentialBytes, missing, validate_length};
use security_framework::os::macos::keychain::{SecKeychain, SecPreferencesDomain};
use security_framework_sys::{
    base::{errSecDuplicateItem, errSecItemNotFound},
    keychain::SecKeychainSetUserInteractionAllowed,
};
use serial_workbench_core::{HostError, HostResult};
use std::sync::OnceLock;
use zeroize::Zeroizing;

fn service(target: &str) -> &'static str {
    if target.starts_with(super::http::PREFIX) {
        "org.serial-workbench.http-push-bearer.v1"
    } else if target.starts_with(super::mqtt::PREFIX) {
        "org.serial-workbench.mqtt-password.v1"
    } else {
        "org.serial-workbench.serial-credential.v1"
    }
}

pub fn disable_keychain_interaction() -> HostResult<()> {
    // Host 保持非交互策略，凭据读写和并发 WSS 握手共用这个设置。
    static STATUS: OnceLock<i32> = OnceLock::new();
    // SAFETY: 此系统调用只接收 Boolean，不保存 Rust 引用。
    if *STATUS.get_or_init(|| unsafe { SecKeychainSetUserInteractionAllowed(0) }) == 0 {
        Ok(())
    } else {
        Err(unavailable())
    }
}

fn keychain() -> HostResult<SecKeychain> {
    disable_keychain_interaction()?;
    SecKeychain::default_for_domain(SecPreferencesDomain::User).map_err(|_| unavailable())
}

pub(super) fn read(target: &str) -> HostResult<CredentialBytes> {
    let (bytes, _) = keychain()?
        .find_generic_password(service(target), target)
        .map_err(|error| {
            if error.code() == errSecItemNotFound {
                missing()
            } else {
                unavailable()
            }
        })?;
    validate_length(&bytes)?;
    Ok(CredentialBytes(Zeroizing::new(bytes.to_vec())))
}

pub(super) fn write_new(target: &str, bytes: &mut [u8]) -> HostResult<()> {
    keychain()?
        .add_generic_password(service(target), target, bytes)
        .map_err(|error| {
            if error.code() == errSecDuplicateItem {
                HostError::new("REQUEST_CONFLICT", "This credential name already exists")
            } else {
                unavailable()
            }
        })
}

#[cfg(feature = "test-credential-store")]
pub(super) fn remove_for_test(target: &str) -> HostResult<()> {
    match keychain()?.find_generic_password(service(target), target) {
        Ok((_, item)) => {
            item.delete();
            Ok(())
        }
        Err(error) if error.code() == errSecItemNotFound => Ok(()),
        Err(_) => Err(unavailable()),
    }
}

fn unavailable() -> HostError {
    HostError::new(
        "CREDENTIAL_UNAVAILABLE",
        "The current user's Keychain credential is unavailable",
    )
}
