//! 组装经固定摘要核对的 AVRDUDE 本机验收包。
#[path = "support/reference_package.rs"]
mod reference_package;

use serial_workbench_core::{NodePackageManifest, NodePackageTarget};
use sha2::{Digest as _, Sha256};
use std::{
    fs::File,
    io::{Cursor, Read},
    path::Path,
};

const ZIP_SHA256: &str = "e2a89a921e1b2fe675a319248ea968c7e28c7edc44c5fd836e2879a3e094c9cf";
const LINUX_ELF_SHA256: &str = "4cb64e2fd92e29f57655e0861fa4a6b37ac9d2281de4abe03c8f998705af61a5";
const LINUX_CONFIG_SHA256: &str =
    "2f77956f41db080bd0ba8b8dec03be90ab7b07bbd4ffb6b63df5494e826ceb0c";
const COPYING_SHA256: &str = "8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643";
const ZIP_LIMIT: u64 = 16 * 1024 * 1024;
const MANIFEST: &[u8] =
    include_bytes!("../../../packages/plugin-sdk/examples/reference-avrdude/manifest.json");

fn pinned(name: &str, limit: u64, digest: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let path = std::env::var_os(name).ok_or_else(|| format!("Set {name}"))?;
    pinned_file(Path::new(&path), limit, digest)
}

fn pinned_file(
    path: &Path,
    limit: u64,
    digest: &str,
) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit || format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err(format!(
            "{} does not match the fixed AVRDUDE 8.2 input",
            path.display()
        )
        .into());
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let copying = pinned("SWB_AVRDUDE_COPYING", 64 * 1024, COPYING_SHA256)?;
    let windows = std::env::var_os("SWB_AVRDUDE_OFFICIAL_ZIP").is_some();
    let linux_image = std::env::var_os("SWB_AVRDUDE_OFFICIAL_LINUX_ELF").is_some();
    let linux_config = std::env::var_os("SWB_AVRDUDE_OFFICIAL_LINUX_CONFIG").is_some();
    let macos = std::env::var_os("SWB_AVRDUDE_MACOS_BUILD");
    match (windows, linux_image, linux_config, macos) {
        (true, false, false, None) => sign_windows(&copying),
        (false, true, true, None) => sign_linux(&copying),
        #[cfg(target_os = "macos")]
        (false, false, false, Some(directory)) => sign_macos(&copying, &directory),
        _ => Err("Select one complete native AVRDUDE input".into()),
    }
}

#[cfg(target_os = "macos")]
fn sign_macos(
    copying: &[u8],
    directory: &std::ffi::OsStr,
) -> Result<(), Box<dyn std::error::Error>> {
    use serde::Deserialize;
    use std::collections::BTreeMap;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct MacosTool {
        executable_sha256: String,
        configuration_sha256: String,
    }
    #[derive(Deserialize)]
    struct BuildInputs {
        macos: BTreeMap<String, MacosTool>,
    }

    let target = serial_workbench_host::node_runtime::current_node_target()?;
    let platform = match target {
        NodePackageTarget::MacosArm64 => "aarch64-apple-darwin",
        NodePackageTarget::MacosX64 => "x86_64-apple-darwin",
        _ => return Err("AVRDUDE macOS signing requires a native macOS build".into()),
    };
    let inputs: BuildInputs = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-avrdude/build-inputs.json"
    ))?;
    let expected = inputs
        .macos
        .get(platform)
        .ok_or("No fixed AVRDUDE macOS build")?;
    let executable_path = Path::new(directory).join("avrdude");
    let configuration_path = Path::new(directory).join("avrdude.conf");
    let executable = pinned_file(
        &executable_path,
        16 * 1024 * 1024,
        &expected.executable_sha256,
    )?;
    let configuration = pinned_file(
        &configuration_path,
        2 * 1024 * 1024,
        &expected.configuration_sha256,
    )?;
    let mut manifest: NodePackageManifest = serde_json::from_slice(MANIFEST)?;
    for resource in &mut manifest.platform_resources {
        resource.target = target;
        if resource.id.as_str() == "avrdude" {
            resource.path = "bin/avrdude".try_into()?;
        }
    }
    reference_package::sign(
        "sign_reference_avrdude",
        &serde_json::to_vec(&manifest)?,
        None,
        &[
            ("bin/avrdude", &executable),
            ("config/avrdude.conf", &configuration),
            ("third-party/avrdude/COPYING", copying),
        ],
    )
}

fn sign_windows(copying: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    let bytes = pinned("SWB_AVRDUDE_OFFICIAL_ZIP", ZIP_LIMIT, ZIP_SHA256)?;
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
    let mut executable = Vec::new();
    archive
        .by_name("avrdude.exe")?
        .read_to_end(&mut executable)?;
    let mut configuration = Vec::new();
    archive
        .by_name("avrdude.conf")?
        .read_to_end(&mut configuration)?;
    reference_package::sign(
        "sign_reference_avrdude",
        MANIFEST,
        None,
        &[
            ("bin/avrdude.exe", &executable),
            ("config/avrdude.conf", &configuration),
            ("third-party/avrdude/COPYING", copying),
        ],
    )
}

fn sign_linux(copying: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    let executable = pinned(
        "SWB_AVRDUDE_OFFICIAL_LINUX_ELF",
        16 * 1024 * 1024,
        LINUX_ELF_SHA256,
    )?;
    let configuration = pinned(
        "SWB_AVRDUDE_OFFICIAL_LINUX_CONFIG",
        2 * 1024 * 1024,
        LINUX_CONFIG_SHA256,
    )?;
    let mut manifest: NodePackageManifest = serde_json::from_slice(MANIFEST)?;
    for resource in &mut manifest.platform_resources {
        resource.target = NodePackageTarget::LinuxX64;
        if resource.id.as_str() == "avrdude" {
            resource.path = "bin/avrdude".try_into()?;
        }
    }
    reference_package::sign(
        "sign_reference_avrdude",
        &serde_json::to_vec(&manifest)?,
        None,
        &[
            ("bin/avrdude", &executable),
            ("config/avrdude.conf", &configuration),
            ("third-party/avrdude/COPYING", copying),
        ],
    )
}
