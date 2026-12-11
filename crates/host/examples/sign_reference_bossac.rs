//! 签名打包从同一固定上游提交构建的本机 bossac。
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
    #[cfg(target_os = "macos")]
    macos: std::collections::BTreeMap<String, MacosTool>,
}

#[cfg(target_os = "macos")]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MacosTool {
    executable_sha256: String,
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
    let macos_path = std::env::var_os("SWB_BOSSAC_MACOS_MACHO");
    #[cfg(target_os = "macos")]
    let macos = macos_path
        .as_deref()
        .map(|path| {
            let target = serial_workbench_host::node_runtime::current_node_target()?;
            let platform = match target {
                NodePackageTarget::MacosArm64 => "aarch64-apple-darwin",
                NodePackageTarget::MacosX64 => "x86_64-apple-darwin",
                _ => return Err("BOSSA signing requires a native macOS target".into()),
            };
            let expected = inputs
                .macos
                .get(platform)
                .ok_or("No fixed BOSSA macOS build")?;
            pinned(path, 3 * 1024 * 1024, &expected.executable_sha256).map(|image| (target, image))
        })
        .transpose()?;
    #[cfg(not(target_os = "macos"))]
    let macos: Option<(NodePackageTarget, Vec<u8>)> = {
        if macos_path.is_some() {
            return Err("BOSSA macOS signing requires a native macOS build".into());
        }
        None
    };
    if linux.is_some() && macos.is_some() {
        return Err("Select one native Unix BOSSA input".into());
    }
    if windows.is_none() && linux.is_none() && macos.is_none() {
        return Err("Set SWB_BOSSAC_EXE, SWB_BOSSAC_LINUX_ELF or SWB_BOSSAC_MACOS_MACHO".into());
    }
    let mut assets = vec![("third-party/bossa/LICENSE", license.as_slice())];
    if let Some(image) = &windows {
        assets.push(("bin/bossac.exe", image.as_slice()));
    }
    if let Some(image) = &linux {
        assets.push(("bin/bossac", image.as_slice()));
    }
    if let Some((_, image)) = &macos {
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
            NodePackageTarget::MacosArm64 | NodePackageTarget::MacosX64 => macos
                .as_ref()
                .is_some_and(|(target, _)| *target == resource.target),
        });
    reference_package::sign(
        "sign_reference_bossac",
        &serde_json::to_vec(&manifest)?,
        None,
        &assets,
    )
}
