//! 签名打包从同一固定上游提交构建的 Windows 或 Linux bossac。
#[path = "support/reference_package.rs"]
mod reference_package;

use serde::Deserialize;
use serial_workbench_core::{NodePackageManifest, NodePackageTarget};
use sha2::{Digest as _, Sha256};
use std::{ffi::OsStr, fs::File, io::Read};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuildInputs {
    windows_sha256: String,
    linux_sha256: String,
    license_sha256: String,
}

fn pinned(path: &OsStr, limit: u64, digest: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit || format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err(format!(
            "{} does not match the locked BOSSA build input",
            path.to_string_lossy()
        )
        .into());
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let inputs: BuildInputs = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-bossac/build-inputs.json"
    ))?;
    let license = std::env::var_os("SWB_BOSSAC_LICENSE").ok_or("Set SWB_BOSSAC_LICENSE")?;
    let license = pinned(&license, 64 * 1024, &inputs.license_sha256)?;
    let windows = std::env::var_os("SWB_BOSSAC_EXE")
        .as_deref()
        .map(|path| pinned(path, 3 * 1024 * 1024, &inputs.windows_sha256))
        .transpose()?;
    let linux = std::env::var_os("SWB_BOSSAC_LINUX_ELF")
        .as_deref()
        .map(|path| pinned(path, 3 * 1024 * 1024, &inputs.linux_sha256))
        .transpose()?;
    if windows.is_none() && linux.is_none() {
        return Err("Set SWB_BOSSAC_EXE or SWB_BOSSAC_LINUX_ELF".into());
    }
    let mut assets = vec![("third-party/bossa/LICENSE", license.as_slice())];
    if let Some(image) = &windows {
        assets.push(("bin/bossac.exe", image.as_slice()));
    }
    if let Some(image) = &linux {
        assets.push(("bin/bossac", image.as_slice()));
    }
    let mut manifest: NodePackageManifest = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-bossac/manifest.json"
    ))?;
    manifest
        .platform_resources
        .retain(|resource| match resource.target {
            NodePackageTarget::WindowsX64 => windows.is_some(),
            NodePackageTarget::LinuxX64 => linux.is_some(),
            _ => false,
        });
    reference_package::sign(
        "sign_reference_bossac",
        &serde_json::to_vec(&manifest)?,
        None,
        &assets,
    )
}
