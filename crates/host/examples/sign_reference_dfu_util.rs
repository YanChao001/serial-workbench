//! 用固定供应源摘要组装 Windows 和 Linux dfu-util 验收包。
#[path = "support/reference_package.rs"]
mod reference_package;

use serial_workbench_core::{NodePackageManifest, NodePackageTarget};
use sha2::{Digest as _, Sha256};
use std::{ffi::OsStr, fs::File, io::Read};

fn pinned(path: &OsStr, limit: u64, digest: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit || format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err(format!(
            "{} does not match the locked dfu-util 0.11 input",
            path.to_string_lossy()
        )
        .into());
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let windows_path = std::env::var_os("SWB_DFU_UTIL_EXE");
    let linux_path = std::env::var_os("SWB_DFU_UTIL_LINUX_ELF");
    if windows_path.is_none() && linux_path.is_none() {
        return Err("Set SWB_DFU_UTIL_EXE or SWB_DFU_UTIL_LINUX_ELF".into());
    }
    let dfu_license_path =
        std::env::var_os("SWB_DFU_UTIL_COPYING").ok_or("Set SWB_DFU_UTIL_COPYING")?;
    let dfu_license = pinned(
        &dfu_license_path,
        64 * 1024,
        "32b1062f7da84967e7019d01ab805935caa7ab7321a7ced0e30ebe75e5df1670",
    )?;
    let windows = windows_path
        .as_deref()
        .map(|path| {
            let executable = pinned(
                path,
                4 * 1024 * 1024,
                "662cc5c1c1992d0779c2f4201ae4770d60c6f56d8974ca71abdcf35927b9f87d",
            )?;
            let license_path = std::env::var_os("SWB_DFU_UTIL_LIBUSB_COPYING")
                .ok_or("Set SWB_DFU_UTIL_LIBUSB_COPYING")?;
            let license = pinned(
                &license_path,
                64 * 1024,
                "5df07007198989c622f5d41de8d703e7bef3d0e79d62e24332ee739a452af62a",
            )?;
            Ok::<_, Box<dyn std::error::Error>>((executable, license))
        })
        .transpose()?;
    let linux = linux_path
        .as_deref()
        .map(|path| {
            pinned(
                path,
                4 * 1024 * 1024,
                "b7b19e0d7fc4f76e8146f565e7a22edd2c4451d37473888353adb91cdc783070",
            )
        })
        .transpose()?;
    let mut manifest: NodePackageManifest = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json"
    ))?;
    manifest
        .platform_resources
        .retain(|resource| match resource.target {
            NodePackageTarget::WindowsX64 => windows.is_some(),
            NodePackageTarget::LinuxX64 => linux.is_some(),
            _ => false,
        });
    let mut assets = vec![("third-party/dfu-util/COPYING", dfu_license.as_slice())];
    if let Some((executable, license)) = &windows {
        assets.push(("bin/dfu-util.exe", executable.as_slice()));
        assets.push(("third-party/libusb/COPYING", license.as_slice()));
    } else {
        manifest
            .dependencies
            .retain(|dependency| dependency.name != "libusb");
        manifest
            .notices
            .retain(|notice| notice.as_str() != "third-party/libusb/COPYING");
    }
    if let Some(executable) = &linux {
        assets.push(("bin/dfu-util", executable.as_slice()));
    }
    reference_package::sign(
        "sign_reference_dfu_util",
        &serde_json::to_vec(&manifest)?,
        None,
        &assets,
    )
}
