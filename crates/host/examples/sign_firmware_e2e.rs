//! 仅供独立桌面验收构建签名工具包。
#[path = "support/reference_package.rs"]
mod reference_package;

use std::{fs::File, io::Read};

fn fixture(name: &str, limit: u64) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let path = std::env::var_os(name).ok_or("Missing firmware fixture input")?;
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.is_empty() || bytes.len() as u64 > limit {
        return Err("Invalid firmware fixture input length".into());
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let manifest = fixture("SWB_FIRMWARE_E2E_MANIFEST", 64 * 1024)?;
    let executable = fixture("SWB_FIRMWARE_E2E_TOOL", 4 * 1024 * 1024)?;
    reference_package::sign(
        "sign_firmware_e2e",
        &manifest,
        None,
        &[("bin/flash-probe.exe", &executable)],
    )
}
