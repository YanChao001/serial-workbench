//! 从固定来源组装 Windows 和 Linux OpenOCD 验收包。
#[path = "support/reference_package.rs"]
mod reference_package;

use serde::Deserialize;
use serial_workbench_core::{NodePackageManifest, NodePackageTarget};
use sha2::{Digest as _, Sha256};
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};

const ASSETS: &[(&str, &str, u64, &str)] = &[
    (
        "input/bin/openocd.exe",
        "bin/openocd.exe",
        7710208,
        "c701c83e5e9b00132e8d2d5e1e1b1bff7b584876a07c7bb8fd554611313923e3",
    ),
    (
        "input/bin/libgcc_s_sjlj-1.dll",
        "bin/libgcc_s_sjlj-1.dll",
        1220005,
        "f66d9cfcb672a58ef89995186e5a20e9cf6e0e808d0cbb84aac35d06a7ffb0f9",
    ),
    (
        "input/bin/libusb-1.0.dll",
        "bin/libusb-1.0.dll",
        1067078,
        "2d9ccec7ff9d1db41b3ebbcfb7585e635e9a846517894a1e64afdb5ec32ed6c2",
    ),
    (
        "input/bin/libftdi1.dll",
        "bin/libftdi1.dll",
        459605,
        "fcb7c70729f896ecb2b4ef693c07fa1d20618a4d4f898cbac4a2d496b907aa40",
    ),
    (
        "input/bin/libwinpthread-1.dll",
        "bin/libwinpthread-1.dll",
        530510,
        "bf8aa2e34c30b6c4e5a286808a1e4b2b982a2dcf897848c1be8027348258f4ff",
    ),
    (
        "input/bin/libhidapi-0.dll",
        "bin/libhidapi-0.dll",
        372903,
        "794230a74edac7e595785a98f60935a748bbe3d0afa244b237acc2c7f83c788b",
    ),
    (
        "input/share/openocd/scripts/interface/stlink.cfg",
        "scripts/interface/stlink.cfg",
        686,
        "b082525a7e5e6828d6b052be4a587e6a9af47c5a97836aa3d816577686dbbeea",
    ),
    (
        "input/share/openocd/scripts/target/stm32f4x.cfg",
        "scripts/target/stm32f4x.cfg",
        4374,
        "abaf2f78e389e1c17c73a4e32187b846130facf54e6ccbee2e08140a99279539",
    ),
    (
        "input/share/openocd/scripts/target/swj-dp.tcl",
        "scripts/target/swj-dp.tcl",
        1148,
        "aad132008735bbafea3d18a304632c638f0fb99bfc19530c9f577eda2b10410a",
    ),
    (
        "input/share/openocd/scripts/mem_helper.tcl",
        "scripts/mem_helper.tcl",
        1021,
        "01794a37e9a8bdc20e2304ee64e9d70549c0872f5f6c40fa032a165bcbba1fd2",
    ),
    (
        "openocd-COPYING",
        "third-party/openocd/COPYING",
        362,
        "1b8f7e37ee5afbbf95c2a4d62b12b25232e29538692663b434318503a9a88419",
    ),
    (
        "openocd-GPL-2.0",
        "third-party/openocd/LICENSES/preferred/GPL-2.0",
        18732,
        "7d35bc44da7bb763022e3c2c32cfc0125dd222060bc50992420599d8e65f6c0a",
    ),
    (
        "openocd-license-rules",
        "third-party/openocd/LICENSES/license-rules.txt",
        10617,
        "0a37155eb8bc0cb94477a0cae4f030e39da9317374e8a9f597e9229fd09aff78",
    ),
    (
        "libusb-COPYING",
        "third-party/libusb/COPYING",
        26436,
        "5df07007198989c622f5d41de8d703e7bef3d0e79d62e24332ee739a452af62a",
    ),
    (
        "libftdi-COPYING.LIB",
        "third-party/libftdi/COPYING.LIB",
        25383,
        "b7993225104d90ddd8024fd838faf300bea5e83d91203eab98e29512acebd69c",
    ),
    (
        "input/share/doc/hidapi/LICENSE-bsd.txt",
        "third-party/hidapi/LICENSE-bsd.txt",
        1534,
        "30eb1bef29b46f8ba7ab8b416035dbd93cb034a45481dd97815b944284582cd2",
    ),
    (
        "capstone-LICENSE",
        "third-party/capstone/LICENSE.TXT",
        1687,
        "65e9ed46a59976eda8f5bd1ea79a680dea38dd299c760bc9a8d87a764ef5029b",
    ),
    (
        "capstone-LICENSE_LLVM",
        "third-party/capstone/LICENSE_LLVM.TXT",
        3331,
        "dfdca2d7fdbabfd937f9dc41b7f61647b0e6cb1f9ee767ecb4520f979ebe91da",
    ),
    (
        "gcc-COPYING3",
        "third-party/gcc/COPYING3",
        35147,
        "8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903",
    ),
    (
        "gcc-COPYING.RUNTIME",
        "third-party/gcc/COPYING.RUNTIME",
        3324,
        "9d6b43ce4d8de0c878bf16b54d8e7a10d9bd42b75178153e3af6a815bdc90f74",
    ),
    (
        "winpthreads-COPYING",
        "third-party/winpthreads/COPYING",
        2883,
        "63263614cdd29f2f93cba85e992f041b31f9fc7b4033692f31269489a8a1b177",
    ),
    (
        "jim-license",
        "third-party/jimtcl/LICENSE",
        2276,
        "419f1146334e57fb258d6c957d1f94d43455ec0d24b1b54c4447e5f61a353950",
    ),
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LinuxBuildPin {
    linux_executable_size: u64,
    linux_executable_sha256: String,
}

fn pinned(path: &Path, size: u64, digest: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(size + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 != size || format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err(format!(
            "{} does not match the locked OpenOCD material",
            path.display()
        )
        .into());
    }
    Ok(bytes)
}

fn linux_source(root: &Path, asset: &str) -> Option<PathBuf> {
    let root = root.join("openocd-0.12.0");
    if let Some(relative) = asset.strip_prefix("scripts/") {
        return Some(root.join("tcl").join(relative));
    }
    if let Some(relative) = asset.strip_prefix("third-party/openocd/") {
        return Some(root.join(relative));
    }
    (asset == "third-party/jimtcl/LICENSE").then(|| root.join("jimtcl/LICENSE"))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let windows = std::env::var_os("SWB_OPENOCD_INPUT").map(PathBuf::from);
    let linux = std::env::var_os("SWB_OPENOCD_LINUX_BUILD").map(PathBuf::from);
    if windows.is_none() && linux.is_none() {
        return Err("Set SWB_OPENOCD_INPUT or SWB_OPENOCD_LINUX_BUILD".into());
    }
    let mut inputs = Vec::new();
    for &(relative, path, size, digest) in ASSETS {
        let source = windows
            .as_ref()
            .map(|root| root.join(relative))
            .or_else(|| linux.as_deref().and_then(|root| linux_source(root, path)));
        if let Some(source) = source {
            inputs.push((path, pinned(&source, size, digest)?));
        }
    }
    if let Some(root) = &linux {
        let pin: LinuxBuildPin = serde_json::from_slice(include_bytes!(
            "../../../packages/plugin-sdk/examples/reference-openocd/build-inputs.json"
        ))?;
        let image = pinned(
            &root.join("openocd"),
            pin.linux_executable_size,
            &pin.linux_executable_sha256,
        )?;
        inputs.push(("bin/openocd", image));
    }
    let mut manifest: NodePackageManifest = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-openocd/manifest.json"
    ))?;
    manifest
        .platform_resources
        .retain(|resource| match resource.target {
            NodePackageTarget::WindowsX64 => windows.is_some(),
            NodePackageTarget::LinuxX64 => linux.is_some(),
            _ => false,
        });
    let supplied = |path: &str| inputs.iter().any(|(available, _)| *available == path);
    manifest
        .notices
        .retain(|path| matches!(path.as_str(), "LICENSE" | "NOTICE") || supplied(path.as_str()));
    manifest
        .dependencies
        .retain(|dependency| supplied(dependency.path.as_str()));
    let assets = inputs
        .iter()
        .map(|(path, bytes)| (*path, bytes.as_slice()))
        .collect::<Vec<_>>();
    reference_package::sign(
        "sign_reference_openocd",
        &serde_json::to_vec(&manifest)?,
        None,
        &assets,
    )
}
