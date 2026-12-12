//! Independent readback of the fixed ESP32 test flash geometry.

pub(super) const FLASH_BYTES: usize = 4 * 1024 * 1024;
pub(super) const INITIAL_BYTE: u8 = 0x5a;
pub(super) const OFFSET: usize = 0x10000;
pub(super) const SECTOR: usize = 4096;
pub(super) const ERASE_END: usize = OFFSET + SECTOR * 2;

pub(super) fn firmware() -> Vec<u8> {
    (0..SECTOR + 3).map(|index| (index % 251) as u8).collect()
}

pub(super) fn verify(flash: &[u8], image: &[u8]) -> Result<(), &'static str> {
    if flash.len() != FLASH_BYTES || image.len() != SECTOR + 3 {
        return Err("unexpected ESP32 flash or image length");
    }
    let written_end = OFFSET + image.len();
    if &flash[OFFSET..written_end] != image {
        return Err("ESP32 flash does not match the firmware image");
    }
    if flash[written_end..ERASE_END]
        .iter()
        .any(|&byte| byte != 0xff)
    {
        return Err("ESP32 flash suffix was not erased");
    }
    if flash[..OFFSET]
        .iter()
        .chain(&flash[ERASE_END..])
        .any(|&byte| byte != INITIAL_BYTE)
    {
        return Err("ESP32 flash changed outside the confirmed erase range");
    }
    Ok(())
}

#[test]
fn esp32_readback_rejects_corruption_in_each_region() {
    let image = firmware();
    let mut flash = vec![INITIAL_BYTE; FLASH_BYTES];
    flash[OFFSET..ERASE_END].fill(0xff);
    flash[OFFSET..OFFSET + image.len()].copy_from_slice(&image);
    assert_eq!(verify(&flash, &image), Ok(()));

    for (index, error) in [
        (
            OFFSET + SECTOR,
            "ESP32 flash does not match the firmware image",
        ),
        (ERASE_END - 1, "ESP32 flash suffix was not erased"),
        (
            OFFSET - 1,
            "ESP32 flash changed outside the confirmed erase range",
        ),
        (
            ERASE_END,
            "ESP32 flash changed outside the confirmed erase range",
        ),
    ] {
        flash[index] ^= 1;
        assert_eq!(verify(&flash, &image), Err(error));
        flash[index] ^= 1;
    }
    assert!(verify(&flash[..FLASH_BYTES - 1], &image).is_err());
}
