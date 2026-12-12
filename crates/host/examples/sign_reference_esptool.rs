//! 用已核验的 Espressif 输入组装本机验收包，保留上游许可。
#[path = "../src/reference_esptool/image.rs"]
mod reference_esptool;
#[path = "support/reference_package.rs"]
mod reference_package;

use reference_esptool::{LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256, is_official_image};
use serial_workbench_core::{
    NodePackageHostProtocolVersion, NodePackageManifest, NodePackageTarget,
};
use serial_workbench_host::node_packages::NodePackageLimits;
use sha2::{Digest as _, Sha256};
use std::{
    ffi::OsStr,
    fs::File,
    io::{Cursor, Read},
    path::Path,
};

const ZIP_SHA256: &str = "c97911246149141eab535b3a6dd5367cd3c16ba17098bce27ac6af780708c9e9";
const ZIP_LIMIT: u64 = 70 * 1024 * 1024;
const SOURCE_LICENSE_SHA256: &str =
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
    let macos = std::env::var_os("SWB_ESPTOOL_MACOS_BUILD");
    let macos_license = std::env::var_os("SWB_ESPTOOL_MACOS_LICENSE");
    if macos.is_some() || macos_license.is_some() {
        let (Some(image), Some(license)) = (macos, macos_license) else {
            return Err(
                "Set SWB_ESPTOOL_MACOS_BUILD and SWB_ESPTOOL_MACOS_LICENSE together".into(),
            );
        };
        return sign_macos_fixture(&image, &license);
    }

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
            pinned(&license, 32 * 1024, SOURCE_LICENSE_SHA256)?,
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

/// Package the native build for local acceptance. Public release needs corresponding sources
/// and notices for all embedded components in addition to this upstream esptool license.
fn sign_macos_fixture(image: &OsStr, license: &OsStr) -> Result<(), Box<dyn std::error::Error>> {
    if [
        "SWB_ESPTOOL_OFFICIAL_ZIP",
        "SWB_ESPTOOL_OFFICIAL_LINUX_ELF",
        "SWB_ESPTOOL_OFFICIAL_LINUX_LICENSE",
    ]
    .into_iter()
    .any(|variable| std::env::var_os(variable).is_some())
        || std::env::var_os("SWB_ESPTOOL_QEMU_ROM").as_deref() == Some(OsStr::new("1"))
    {
        return Err("The macOS fixture cannot be combined with Windows or Linux inputs".into());
    }
    let image = Path::new(image);
    if !image.is_absolute() || !image.metadata()?.is_file() {
        return Err("SWB_ESPTOOL_MACOS_BUILD must be an absolute path to a regular file".into());
    }
    let limit = NodePackageLimits::default().max_file_bytes;
    let mut bytes = Vec::new();
    File::open(image)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err("The macOS build exceeds the signed package file limit".into());
    }
    let target = macos_target(&bytes).ok_or("Expected a thin arm64 or x86_64 Mach-O executable")?;
    let license = pinned(license, 32 * 1024, SOURCE_LICENSE_SHA256)?;
    let mut manifest: NodePackageManifest = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-esptool/macos/manifest.json"
    ))?;
    manifest
        .platform_resources
        .retain(|resource| resource.target == target);
    let [resource] = manifest.platform_resources.as_slice() else {
        return Err("The macOS fixture requires one tool for the selected target".into());
    };
    reference_package::sign(
        "sign_reference_esptool",
        &serde_json::to_vec(&manifest)?,
        None,
        &[
            (resource.path.as_str(), &bytes),
            ("third-party/esptool/LICENSE", &license),
        ],
    )
}

fn macos_target(image: &[u8]) -> Option<NodePackageTarget> {
    let ([magic, cpu, subtype, file_type, _, _, _, _, ..], _) = image.as_chunks::<4>() else {
        return None;
    };
    match (
        u32::from_le_bytes(*magic),
        u32::from_le_bytes(*cpu),
        u32::from_le_bytes(*subtype),
        u32::from_le_bytes(*file_type),
    ) {
        (0xfeed_facf, 0x0100_000c, 0, 2) => Some(NodePackageTarget::MacosArm64),
        (0xfeed_facf, 0x0100_0007, 3, 2) => Some(NodePackageTarget::MacosX64),
        _ => None,
    }
}
