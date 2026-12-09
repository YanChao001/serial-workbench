pub(crate) const WINDOWS_IMAGE_BYTES: u64 = 14_555_072;
pub(crate) const WINDOWS_IMAGE_SHA256: &str =
    "a98579b64ff42147e43dabfdcdc17fe9ae697d78af0eed129cf8bc016ac31916";
pub(crate) const LINUX_IMAGE_BYTES: u64 = 17_417_152;
pub(crate) const LINUX_IMAGE_SHA256: &str =
    "d45e57f5f5772027b689c3271d95e6d9c3cd55b5734162afa21a53d72638a2ec";

pub(crate) fn is_official_image(size: u64, digest: &str) -> bool {
    matches!(
        (size, digest),
        (WINDOWS_IMAGE_BYTES, WINDOWS_IMAGE_SHA256) | (LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256)
    )
}
