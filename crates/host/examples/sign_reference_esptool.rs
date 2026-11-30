//! 用 Espressif 官方 Windows 归档组装本机验收包，保留上游许可。
#[path = "support/reference_package.rs"]
mod reference_package;

use sha2::{Digest as _, Sha256};
use std::{
    fs::File,
    io::{Cursor, Read},
};

const ZIP_SHA256: &str = "c97911246149141eab535b3a6dd5367cd3c16ba17098bce27ac6af780708c9e9";
const ZIP_LIMIT: u64 = 70 * 1024 * 1024;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let source =
        std::env::var_os("SWB_ESPTOOL_OFFICIAL_ZIP").ok_or("Set SWB_ESPTOOL_OFFICIAL_ZIP")?;
    let mut bytes = Vec::new();
    File::open(source)?
        .take(ZIP_LIMIT + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > ZIP_LIMIT || format!("{:x}", Sha256::digest(&bytes)) != ZIP_SHA256 {
        return Err("Expected the official Espressif esptool 5.7.0 Windows x64 ZIP".into());
    }
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
    let mut executable = Vec::new();
    archive
        .by_name("esptool-windows-amd64/esptool.exe")?
        .read_to_end(&mut executable)?;
    let mut license = Vec::new();
    archive
        .by_name("esptool-windows-amd64/LICENSE")?
        .read_to_end(&mut license)?;
    reference_package::sign(
        "sign_reference_esptool",
        include_bytes!("../../../packages/plugin-sdk/examples/reference-esptool/manifest.json"),
        None,
        &[
            ("bin/esptool.exe", &executable),
            ("third-party/esptool/LICENSE", &license),
        ],
    )
}
