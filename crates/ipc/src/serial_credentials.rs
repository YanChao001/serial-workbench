//! 当前 Windows 用户的串口凭据存储。业务授权与显式确认由调用入口检查。
use serial_workbench_core::{HostError, HostResult, Id, WorkspaceCredentialReference};
use sha2::{Digest as _, Sha256};
use std::{path::Path, ptr::NonNull, slice};
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, GetLastError},
    Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredFree, CredReadW, CredWriteW,
    },
};
use zeroize::{Zeroize, Zeroizing};

pub const MAX_SEND_BYTES: usize = 256;

pub fn save_named(
    profile: &Path,
    host_id: &Id,
    name: Id,
    hex: &str,
) -> HostResult<WorkspaceCredentialReference> {
    let label = name.as_str().as_bytes();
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
    let mut bytes = decode_hex(hex)?;
    let reference = WorkspaceCredentialReference {
        slot: name.clone(),
        host_id: host_id.clone(),
        reference_id: name,
    };
    let lock_path = profile.join("host-v0").join("serial-credential-save.lock");
    let _lock = crate::try_lock_private_file(&lock_path)?
        .ok_or_else(|| HostError::new("HOST_BUSY", "Another credential is being saved"))?;
    match read(host_id, &reference.reference_id) {
        Ok(existing) if existing.as_ref() == bytes.as_slice() => return Ok(reference),
        Ok(_) => {
            return Err(HostError::new(
                "REQUEST_CONFLICT",
                "This credential name already exists",
            ));
        }
        Err(error) if error.code == "NOT_FOUND" => {}
        Err(error) => return Err(error),
    }

    let mut target = target_name(host_id, &reference.reference_id);
    let value = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_mut_ptr(),
        CredentialBlobSize: bytes.len() as u32,
        CredentialBlob: bytes.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // WinCred 同步复制输入，缓冲区由调用者保有至返回。
    if unsafe { CredWriteW(&value, 0) } == 0 {
        return Err(unavailable());
    }
    Ok(reference)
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
    let target = target_name(host_id, reference_id);
    let mut output = std::ptr::null_mut();
    // 系统返回由 CredFree 释放的单一缓冲区，名称仅来自应用自己的命名空间。
    if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut output) } == 0 {
        let code = unsafe { GetLastError() };
        return Err(if code == ERROR_NOT_FOUND {
            HostError::new("NOT_FOUND", "The local credential is missing")
        } else {
            unavailable()
        });
    }
    let credential = NativeCredential(NonNull::new(output).ok_or_else(unavailable)?);
    let bytes = credential.bytes()?;
    if bytes.is_empty() || bytes.len() > MAX_SEND_BYTES {
        return Err(HostError::new(
            "LIMIT_EXCEEDED",
            "A serial credential must contain 1 to 256 bytes",
        ));
    }
    Ok(CredentialBytes(Zeroizing::new(bytes.to_vec())))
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

struct NativeCredential(NonNull<CREDENTIALW>);

impl NativeCredential {
    fn bytes(&self) -> HostResult<&[u8]> {
        // WinCred 在本对象释放前保有返回的 CREDENTIALW 和 CredentialBlob。
        let value = unsafe { self.0.as_ref() };
        if value.CredentialBlobSize == 0 {
            return Ok(&[]);
        }
        let blob = NonNull::new(value.CredentialBlob).ok_or_else(unavailable)?;
        Ok(unsafe { slice::from_raw_parts(blob.as_ptr(), value.CredentialBlobSize as usize) })
    }
}

impl Drop for NativeCredential {
    fn drop(&mut self) {
        // CredentialBlob 和其结构处于同一可写系统缓冲区。
        unsafe {
            let value = self.0.as_ref();
            if let Some(blob) = NonNull::new(value.CredentialBlob) {
                slice::from_raw_parts_mut(blob.as_ptr(), value.CredentialBlobSize as usize)
                    .zeroize();
            }
            CredFree(self.0.as_ptr().cast());
        }
    }
}

pub fn target_name(host: &Id, reference: &Id) -> Vec<u16> {
    // Windows 的目标名比较不区分大小写，摘要保留 Id 的区分规则。
    let mut digest = Sha256::new();
    digest.update((host.as_str().len() as u64).to_be_bytes());
    digest.update(host.as_str());
    digest.update(reference.as_str());
    format!(
        "SerialWorkbench:serial-credential:v1:{:x}",
        digest.finalize()
    )
    .encode_utf16()
    .chain([0])
    .collect()
}

fn unavailable() -> HostError {
    HostError::new(
        "CREDENTIAL_UNAVAILABLE",
        "Windows Credential Manager is unavailable",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Security::Credentials::CredDeleteW;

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
