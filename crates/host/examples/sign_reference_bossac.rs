//! 签名打包从固定上游提交构建并核对摘要的 Windows bossac。
#[path = "support/reference_package.rs"]
mod reference_package;

use sha2::{Digest as _, Sha256};
use std::{fs::File, io::Read};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut assets = Vec::new();
    for (name, limit, digest) in [
        (
            "SWB_BOSSAC_EXE",
            3 * 1024 * 1024,
            "ba5234f135cffdb316d1dd9b5f1ec4b60a332b5b3499b8518b03a16e1c5ddcbe",
        ),
        (
            "SWB_BOSSAC_LICENSE",
            64 * 1024,
            "f442f8564a2e424673470c4e10c204161eccdc872404d3c7cb348c7701ab3c0f",
        ),
    ] {
        let path = std::env::var_os(name).ok_or_else(|| format!("Set {name}"))?;
        let mut bytes = Vec::new();
        File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > limit || format!("{:x}", Sha256::digest(&bytes)) != digest {
            return Err(
                format!("{name} does not match the locked BOSSA 1.9.1+g3532de82 input").into(),
            );
        }
        assets.push(bytes);
    }
    reference_package::sign(
        "sign_reference_bossac",
        include_bytes!("../../../packages/plugin-sdk/examples/reference-bossac/manifest.json"),
        None,
        &[
            ("bin/bossac.exe", &assets[0]),
            ("third-party/bossa/LICENSE", &assets[1]),
        ],
    )
}
