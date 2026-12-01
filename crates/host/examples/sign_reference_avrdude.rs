//! 组装经固定摘要核对的 AVRDUDE Windows 本机验收包。
#[path = "support/reference_package.rs"]
mod reference_package;

use sha2::{Digest as _, Sha256};
use std::{
    fs::File,
    io::{Cursor, Read},
};

const ZIP_SHA256: &str = "e2a89a921e1b2fe675a319248ea968c7e28c7edc44c5fd836e2879a3e094c9cf";
const COPYING_SHA256: &str = "8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643";
const ZIP_LIMIT: u64 = 16 * 1024 * 1024;

fn pinned(name: &str, limit: u64, digest: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let path = std::env::var_os(name).ok_or_else(|| format!("Set {name}"))?;
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit || format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err(format!("{name} does not match the official AVRDUDE 8.2 input").into());
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let bytes = pinned("SWB_AVRDUDE_OFFICIAL_ZIP", ZIP_LIMIT, ZIP_SHA256)?;
    let copying = pinned("SWB_AVRDUDE_COPYING", 64 * 1024, COPYING_SHA256)?;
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
        include_bytes!("../../../packages/plugin-sdk/examples/reference-avrdude/manifest.json"),
        None,
        &[
            ("bin/avrdude.exe", &executable),
            ("config/avrdude.conf", &configuration),
            ("third-party/avrdude/COPYING", &copying),
        ],
    )
}
