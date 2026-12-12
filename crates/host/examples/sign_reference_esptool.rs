//! 用已核验的 Espressif 官方资源组装本机验收包，保留上游许可。
#[path = "../src/reference_esptool/image.rs"]
mod reference_esptool;
#[path = "support/reference_package.rs"]
mod reference_package;

use reference_esptool::{LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256, is_official_image};
use serial_workbench_core::{
    NodePackageHostProtocolVersion, NodePackageManifest, NodePackageTarget,
};
use sha2::{Digest as _, Sha256};
use std::{
    ffi::OsStr,
    fs::File,
    io::{Cursor, Read},
};

const ZIP_SHA256: &str = "c97911246149141eab535b3a6dd5367cd3c16ba17098bce27ac6af780708c9e9";
const ZIP_LIMIT: u64 = 70 * 1024 * 1024;
const LINUX_LICENSE_SHA256: &str =
    "edaef632cbb643e4e7a221717a6c441a4c1a7c918e6e4d56debc3d8739b233f6";

fn pinned(path: &OsStr, limit: u64, digest: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit || format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err("Expected an exact official Espressif esptool 5.7.0 input".into());
    }
    Ok(bytes)
}

fn windows(source: &OsStr) -> Result<(Vec<u8>, Vec<u8>), Box<dyn std::error::Error>> {
    let bytes = pinned(source, ZIP_LIMIT, ZIP_SHA256)?;
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
    let mut executable = Vec::new();
    archive
        .by_name("esptool-windows-amd64/esptool.exe")?
        .read_to_end(&mut executable)?;
    let mut license = Vec::new();
    archive
        .by_name("esptool-windows-amd64/LICENSE")?
        .read_to_end(&mut license)?;
    if !is_official_image(
        executable.len() as u64,
        &format!("{:x}", Sha256::digest(&executable)),
    ) {
        return Err("Expected the fixed official Espressif executable".into());
    }
    Ok((executable, license))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut manifest: NodePackageManifest = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-esptool/manifest.json"
    ))?;
    let windows = std::env::var_os("SWB_ESPTOOL_OFFICIAL_ZIP")
        .as_deref()
        .map(windows)
        .transpose()?;
    let linux = match (
        std::env::var_os("SWB_ESPTOOL_OFFICIAL_LINUX_ELF"),
        std::env::var_os("SWB_ESPTOOL_OFFICIAL_LINUX_LICENSE"),
    ) {
        (Some(image), Some(license)) => Some((
            pinned(&image, LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256)?,
            pinned(&license, 32 * 1024, LINUX_LICENSE_SHA256)?,
        )),
        (None, None) => None,
        _ => return Err("Set both official Linux input paths".into()),
    };
    let mut assets = Vec::new();
    if let Some((image, _)) = &windows {
        assets.push(("bin/esptool.exe", image.as_slice()));
    }
    if let Some((image, _)) = &linux {
        assets.push(("bin/esptool", image.as_slice()));
    }
    let (_, license) = linux.as_ref().or(windows.as_ref()).ok_or(
        "Set SWB_ESPTOOL_OFFICIAL_ZIP or SWB_ESPTOOL_OFFICIAL_LINUX_ELF and SWB_ESPTOOL_OFFICIAL_LINUX_LICENSE",
    )?;
    assets.push(("third-party/esptool/LICENSE", license));
    manifest
        .platform_resources
        .retain(|resource| match resource.target {
            NodePackageTarget::WindowsX64 => windows.is_some(),
            NodePackageTarget::LinuxX64 => linux.is_some(),
            _ => false,
        });
    if std::env::var_os("SWB_ESPTOOL_QEMU_ROM").as_deref() == Some(OsStr::new("1")) {
        if windows.is_some() || linux.is_none() {
            return Err("The QEMU ROM fixture requires only the official Linux inputs".into());
        }
        // The ROM baseline also exercises the compatibility path for prior official archives.
        manifest.host_protocol_version = NodePackageHostProtocolVersion::V0_2;
        for resource in &mut manifest.platform_resources {
            resource.linux_launch = None;
        }
        manifest.id = "swb.reference.esptool-rom-test".try_into()?;
        let recipe = &mut manifest.contributes.tool_recipes[0];
        recipe.id = "swb.reference.esptool-rom-test.single-image".try_into()?;
        recipe.write_arguments.insert(
            0,
            serial_workbench_core::NodeSerialToolArgument::Literal {
                value: "--no-stub".into(),
            },
        );
    }
    reference_package::sign(
        "sign_reference_esptool",
        &serde_json::to_vec(&manifest)?,
        None,
        &assets,
    )
}
