use super::{CredentialBytes, missing, storage_key, validate_length};
use serial_workbench_core::{HostError, HostResult, Id};
use std::{ptr::NonNull, slice};
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, GetLastError},
    Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredFree, CredReadW, CredWriteW,
    },
};
use zeroize::{Zeroize, Zeroizing};

pub(super) fn write_new(target: &str, bytes: &mut [u8]) -> HostResult<()> {
    let mut target = wide_target(target);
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
    Ok(())
}

pub(super) fn read(target: &str) -> HostResult<CredentialBytes> {
    let target = wide_target(target);
    let mut output = std::ptr::null_mut();
    // 系统返回由 CredFree 释放的单一缓冲区，名称仅来自应用自己的命名空间。
    if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut output) } == 0 {
        let code = unsafe { GetLastError() };
        return Err(if code == ERROR_NOT_FOUND {
            missing()
        } else {
            unavailable()
        });
    }
    let credential = NativeCredential(NonNull::new(output).ok_or_else(unavailable)?);
    let bytes = credential.bytes()?;
    validate_length(bytes)?;
    Ok(CredentialBytes(Zeroizing::new(bytes.to_vec())))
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
    wide_target(&storage_key(host, reference))
}

#[cfg(feature = "test-credential-store")]
pub(super) fn remove_for_test(target: &str) -> HostResult<()> {
    use windows_sys::Win32::Security::Credentials::CredDeleteW;

    let target = wide_target(target);
    // WinCred 仅在调用期间读取由此测试命名空间生成的 NUL 结尾目标。
    if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } != 0
        || unsafe { GetLastError() } == ERROR_NOT_FOUND
    {
        Ok(())
    } else {
        Err(unavailable())
    }
}

fn wide_target(target: &str) -> Vec<u16> {
    target.encode_utf16().chain([0]).collect()
}

fn unavailable() -> HostError {
    HostError::new(
        "CREDENTIAL_UNAVAILABLE",
        "Windows Credential Manager is unavailable",
    )
}
