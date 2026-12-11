use std::{ffi::CStr, ptr};
use uuid::Uuid;

const BOOT_UUID_SIZE: usize = 37;

pub(super) fn current_uuid() -> Option<Uuid> {
    let mut bytes = [0_u8; BOOT_UUID_SIZE];
    let mut length = bytes.len();
    // XNU generates this UUID at boot and exposes a read-only, NUL-terminated string.
    let result = unsafe {
        libc::sysctlbyname(
            c"kern.bootsessionuuid".as_ptr(),
            bytes.as_mut_ptr().cast(),
            &mut length,
            ptr::null_mut(),
            0,
        )
    };
    if result != 0 {
        return None;
    }
    parse_uuid(bytes.get(..length)?)
}

fn parse_uuid(bytes: &[u8]) -> Option<Uuid> {
    if bytes.len() != BOOT_UUID_SIZE {
        return None;
    }
    let uuid = Uuid::parse_str(CStr::from_bytes_with_nul(bytes).ok()?.to_str().ok()?).ok()?;
    (!uuid.is_nil()).then_some(uuid)
}

#[cfg(test)]
mod tests {
    use super::parse_uuid;

    #[test]
    fn accepts_only_the_complete_kernel_uuid_string() {
        let raw = b"CC719852-BF25-4F4C-98AA-ED3077A8E2C8\0";
        assert_eq!(
            parse_uuid(raw).unwrap().to_string(),
            "cc719852-bf25-4f4c-98aa-ed3077a8e2c8"
        );
        assert!(parse_uuid(&raw[..raw.len() - 1]).is_none());
        assert!(parse_uuid(b"CC719852-BF25-4F4C-98AA-ED3077A8E2C8\n").is_none());
        assert!(parse_uuid(b"CC719852-BF25-4F4C-98AA-ED3077A8E2C\0\0").is_none());
        assert!(parse_uuid(b"00000000-0000-0000-0000-000000000000\0").is_none());
    }
}
