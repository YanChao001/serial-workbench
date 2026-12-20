//! 当前用户的串口、HTTP 和 MQTT 凭据存储。业务授权与显式确认由调用入口检查。
use serial_workbench_core::{HostError, HostResult, Id, WorkspaceCredentialReference};
use sha2::{Digest as _, Sha256};
use std::{fs::File, io::Read, path::Path};
use zeroize::Zeroizing;

mod http;
mod mqtt;
pub use http::{read_http_bearer, save_http_bearer_from_stdin, validate_http_receiver};
pub use mqtt::{
    read_mqtt_password, save_mqtt_password_from_stdin, validate_mqtt_broker, validate_mqtt_username,
};
pub use validate_name as validate_mqtt_reference;
pub use validate_name as validate_http_reference;

#[cfg(target_os = "linux")]
#[path = "serial_credentials/linux.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "serial_credentials/macos.rs"]
mod platform;
#[cfg(windows)]
#[path = "serial_credentials/windows.rs"]
mod platform;

#[cfg(target_os = "macos")]
pub use platform::disable_keychain_interaction;
#[cfg(windows)]
pub use platform::target_name;

pub const MAX_SEND_BYTES: usize = 256;

pub fn save_named(
    profile: &Path,
    host_id: &Id,
    name: Id,
    hex: &str,
) -> HostResult<WorkspaceCredentialReference> {
    validate_name(name.as_str())?;
    let mut bytes = decode_hex(hex)?;
    save_new(profile, &storage_key(host_id, &name), &mut bytes)?;
    Ok(WorkspaceCredentialReference {
        slot: name.clone(),
        host_id: host_id.clone(),
        reference_id: name,
    })
}

pub fn validate_name(name: &str) -> HostResult<()> {
    let label = name.as_bytes();
    if label.len() > 64
        || !label.first().is_some_and(u8::is_ascii_alphanumeric)
        || !label
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        return Err(HostError::new(
            "INVALID_ARGUMENT",
            "Invalid local credential name",
        ));
    }
    Ok(())
}

fn save_new(profile: &Path, target: &str, bytes: &mut [u8]) -> HostResult<()> {
    let lock_path = profile.join("host-v0").join("serial-credential-save.lock");
    let _lock = crate::try_lock_private_file(&lock_path)?
        .ok_or_else(|| HostError::new("HOST_BUSY", "Another credential is being saved"))?;
    match platform::read(target) {
        Ok(existing) if existing.as_ref() == bytes => return Ok(()),
        Ok(_) => {
            return Err(HostError::new(
                "REQUEST_CONFLICT",
                "This credential name already exists",
            ));
        }
        Err(error) if error.code == "NOT_FOUND" => {}
        Err(error) => return Err(error),
    }

    platform::write_new(target, bytes)
}

fn service_key(prefix: &str, fields: &[&str]) -> String {
    let mut digest = Sha256::new();
    for field in fields {
        digest.update((field.len() as u64).to_be_bytes());
        digest.update(field.as_bytes());
    }
    format!("{prefix}{:x}", digest.finalize())
}

// Read directly into a bounded, cleared buffer. Reject a second line before saving anything.
fn read_secret_line(
    mut pipe: impl Read,
    valid: fn(&[u8]) -> bool,
    input_error: fn() -> HostError,
) -> HostResult<CredentialBytes> {
    let mut buffer = Zeroizing::new([0u8; MAX_SEND_BYTES + 3]);
    let mut used = 0;
    loop {
        if used == buffer.len() {
            return Err(input_error());
        }
        match pipe.read(&mut buffer[used..]) {
            Ok(0) => break,
            Ok(n) => used += n,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(input_error()),
        }
    }
    let bytes = &buffer[..used];
    let token = bytes
        .strip_suffix(b"\r\n")
        .or_else(|| bytes.strip_suffix(b"\n"))
        .unwrap_or(bytes);
    if !valid(token) {
        return Err(input_error());
    }
    Ok(CredentialBytes(Zeroizing::new(token.to_vec())))
}

/// Duplicate the pipe so no credential remains in the process-wide stdin buffer.
fn stdin_pipe(input_error: fn() -> HostError) -> HostResult<File> {
    let stdin = std::io::stdin();
    #[cfg(unix)]
    let pipe = {
        use std::os::fd::AsFd;
        let pipe = File::from(
            stdin
                .as_fd()
                .try_clone_to_owned()
                .map_err(|_| input_error())?,
        );
        crate::unix::validate_bootstrap_pipe(&pipe).map_err(|_| input_error())?;
        pipe
    };
    #[cfg(windows)]
    let pipe = {
        use std::os::windows::io::AsHandle;
        let pipe = File::from(
            stdin
                .as_handle()
                .try_clone_to_owned()
                .map_err(|_| input_error())?,
        );
        crate::windows::validate_bootstrap_pipe(&pipe).map_err(|_| input_error())?;
        pipe
    };
    Ok(pipe)
}

fn decode_hex(hex: &str) -> HostResult<Zeroizing<Vec<u8>>> {
    let invalid = || HostError::new("INVALID_ARGUMENT", "Enter 1 to 256 complete HEX bytes");
    if hex.len() > MAX_SEND_BYTES * 4 {
        return Err(invalid());
    }
    let mut bytes = Zeroizing::new(Vec::with_capacity(MAX_SEND_BYTES));
    let mut high = None;
    for digit in hex.bytes().filter(|byte| !byte.is_ascii_whitespace()) {
        let digit = char::from(digit).to_digit(16).ok_or_else(invalid)? as u8;
        if let Some(high) = high.take() {
            if bytes.len() == MAX_SEND_BYTES {
                return Err(invalid());
            }
            bytes.push(high << 4 | digit);
        } else {
            high = Some(digit);
        }
    }
    if high.is_some() || bytes.is_empty() {
        return Err(invalid());
    }
    Ok(bytes)
}

pub fn read(host_id: &Id, reference_id: &Id) -> HostResult<CredentialBytes> {
    platform::read(&storage_key(host_id, reference_id))
}

/// Removes a synthetic item created by a native credential test.
#[cfg(feature = "test-credential-store")]
pub fn remove_test_credential(host_id: &Id, reference_id: &Id) -> HostResult<()> {
    platform::remove_for_test(&storage_key(host_id, reference_id))
}

fn validate_length(bytes: &[u8]) -> HostResult<()> {
    if bytes.is_empty() || bytes.len() > MAX_SEND_BYTES {
        return Err(HostError::new(
            "LIMIT_EXCEEDED",
            "A credential must contain 1 to 256 bytes",
        ));
    }
    Ok(())
}

fn missing() -> HostError {
    HostError::new("NOT_FOUND", "The local credential is missing")
}

pub struct CredentialBytes(Zeroizing<Vec<u8>>);

impl AsRef<[u8]> for CredentialBytes {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}

impl std::fmt::Debug for CredentialBytes {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("CredentialBytes([redacted])")
    }
}

fn storage_key(host: &Id, reference: &Id) -> String {
    // 长度分隔保留 Host 与名称的边界，摘要保留 Id 的大小写区分。
    let mut digest = Sha256::new();
    digest.update((host.as_str().len() as u64).to_be_bytes());
    digest.update(host.as_str());
    digest.update(reference.as_str());
    format!(
        "SerialWorkbench:serial-credential:v1:{:x}",
        digest.finalize()
    )
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use windows_sys::Win32::Security::Credentials::{CRED_TYPE_GENERIC, CredDeleteW};

    struct Cleanup(Vec<u16>);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            unsafe { CredDeleteW(self.0.as_ptr(), CRED_TYPE_GENERIC, 0) };
        }
    }

    #[test]
    fn named_credential_save_is_idempotent_and_never_replaces_a_different_value() {
        let profile = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let directory = profile.path().join("host-v0");
        drop(crate::create_private_directory_new(&directory).unwrap());
        let host = Id::try_from(format!("test-{}", uuid::Uuid::new_v4()).as_str()).unwrap();
        let name = Id::try_from("fixture-credential").unwrap();
        let _cleanup = Cleanup(target_name(&host, &name));
        let save = |hex| save_named(profile.path(), &host, name.clone(), hex);

        assert_eq!(save("A").unwrap_err().code, "INVALID_ARGUMENT");
        let other_writer =
            crate::try_lock_private_file(&directory.join("serial-credential-save.lock"))
                .unwrap()
                .unwrap();
        assert_eq!(save("00 fF").unwrap_err().code, "HOST_BUSY");
        assert_eq!(read(&host, &name).unwrap_err().code, "NOT_FOUND");
        drop(other_writer);

        let saved = save("00 fF").unwrap();
        assert_eq!(saved.host_id, host);
        assert_eq!(saved.reference_id, name);
        assert_eq!(save("00FF").unwrap(), saved);
        assert_eq!(save("99").unwrap_err().code, "REQUEST_CONFLICT");
        assert!(read(&host, &name).unwrap().as_ref() == [0x00, 0xff]);
    }
}
