//! 仅供独立桌面验收构建签名工具包。
#[path = "support/reference_package.rs"]
mod reference_package;

use serial_workbench_core::{NodePackageManifest, NodePackageResourceKind};
use std::{fs::File, io::Read};

fn fixture(name: &str, limit: u64) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let path = std::env::var_os(name).ok_or_else(|| format!("Missing {name}"))?;
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.is_empty() || bytes.len() as u64 > limit {
        return Err(format!("{name} must contain between 1 and {limit} bytes").into());
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let manifest = fixture("SWB_FIRMWARE_E2E_MANIFEST", 64 * 1024)?;
    let executable = fixture("SWB_FIRMWARE_E2E_TOOL", 4 * 1024 * 1024)?;
    let descriptor: NodePackageManifest = serde_json::from_slice(&manifest)?;
    let resources = &descriptor.platform_resources;
    if resources
        .iter()
        .filter(|item| item.kind == NodePackageResourceKind::Tool)
        .count()
        != 1
    {
        return Err("Expected one executable in the firmware fixture".into());
    }
    let assets: Vec<(&str, &[u8])> = resources
        .iter()
        .map(|resource| {
            let bytes = if resource.kind == NodePackageResourceKind::Tool {
                executable.as_slice()
            } else {
                b"Firmware E2E placeholder resource"
            };
            (resource.path.as_str(), bytes)
        })
        .collect();
    reference_package::sign("sign_firmware_e2e", &manifest, None, &assets)
}
