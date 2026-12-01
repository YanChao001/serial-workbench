//! 用固定上游摘要组装 dfu-util Windows 本机验收包。
#[path = "support/reference_package.rs"]
mod reference_package;

use sha2::{Digest as _, Sha256};
use std::{fs::File, io::Read};

fn pinned(name: &str, limit: u64, digest: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let path = std::env::var_os(name).ok_or_else(|| format!("Set {name}"))?;
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit || format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err(
            format!("{name} does not match the locked upstream dfu-util 0.11 input").into(),
        );
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let executable = pinned(
        "SWB_DFU_UTIL_EXE",
        4 * 1024 * 1024,
        "662cc5c1c1992d0779c2f4201ae4770d60c6f56d8974ca71abdcf35927b9f87d",
    )?;
    let dfu_license = pinned(
        "SWB_DFU_UTIL_COPYING",
        64 * 1024,
        "32b1062f7da84967e7019d01ab805935caa7ab7321a7ced0e30ebe75e5df1670",
    )?;
    let usb_license = pinned(
        "SWB_DFU_UTIL_LIBUSB_COPYING",
        64 * 1024,
        "5df07007198989c622f5d41de8d703e7bef3d0e79d62e24332ee739a452af62a",
    )?;
    reference_package::sign(
        "sign_reference_dfu_util",
        include_bytes!("../../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json"),
        None,
        &[
            ("bin/dfu-util.exe", &executable),
            ("third-party/dfu-util/COPYING", &dfu_license),
            ("third-party/libusb/COPYING", &usb_license),
        ],
    )
}
