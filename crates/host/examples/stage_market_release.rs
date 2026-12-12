//! 在发布者本机从已签发索引和 ZIP 整理静态 HTTPS 发行候选。
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serial_workbench_core::{Digest, NodePackageId, NodePackageVersion, U64};
use serial_workbench_host::{
    marketplace::{
        MAX_CATALOG_BYTES, MarketCatalogTrust, MarketRelease, MarketSourceConfig,
        VerifiedMarketCatalog,
    },
    node_packages::{NodePackageLimits, NodePackageSource, verify_node_package},
    storage::Store,
};
use std::{
    error::Error,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::SystemTime,
};
use url::Url;

const CONFIG: &str = "marketplace-v1.json";
const INDEX: &str = "catalog.json";
const SIGNATURE: &str = "catalog.sig";

type Result<T> = std::result::Result<T, Box<dyn Error>>;

// 这些类型只投影已经通过生产目录验证的字段，用于逐版归档核验。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrustedSource {
    catalog_id: NodePackageId,
    catalog_public_key: Digest,
    catalog_url: String,
    signature_url: String,
}

#[derive(Deserialize)]
struct Inventory {
    sequence: U64,
    packages: Vec<PackageInventory>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PublicationTime {
    published_at: String,
}

#[derive(Deserialize)]
struct PackageInventory {
    id: NodePackageId,
    releases: Vec<MarketRelease>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveReceipt {
    package_id: NodePackageId,
    version: NodePackageVersion,
    path: String,
    url: String,
    sha256: Digest,
    bytes: u64,
    source_key_sha256: Digest,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseReceipt {
    catalog_id: NodePackageId,
    sequence: U64,
    catalog_sha256: Digest,
    archives: Vec<ArchiveReceipt>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PreparedRelease {
    directory: PathBuf,
    receipt: ReleaseReceipt,
}

fn read_file(path: &Path, maximum: u64) -> Result<Vec<u8>> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() || metadata.len() > maximum {
        return Err(format!("Invalid file type or size: {}", path.display()).into());
    }
    let mut bytes = Vec::new();
    File::open(path)?
        .take(maximum + 1)
        .read_to_end(&mut bytes)?;
    if bytes.is_empty() || bytes.len() as u64 > maximum {
        return Err(format!("Invalid file size: {}", path.display()).into());
    }
    Ok(bytes)
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

fn public_key(digest: &Digest) -> Result<[u8; 32]> {
    let mut key = [0; 32];
    let hexadecimal = digest.as_str();
    for (index, byte) in key.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hexadecimal[index * 2..index * 2 + 2], 16)?;
    }
    Ok(key)
}

fn copy_archive(
    archive_directory: &Path,
    public: &Path,
    base: &Url,
    package_id: &NodePackageId,
    release: MarketRelease,
    limits: &NodePackageLimits,
) -> Result<ArchiveReceipt> {
    let descriptor = release.archive;
    let file_name = format!("{}.zip", descriptor.sha256);
    let relative = format!("packages/{file_name}");
    if base.join(&relative)?.as_str() != descriptor.url {
        return Err(format!(
            "Archive URL must match the static path for {}: {relative}",
            package_id.as_str()
        )
        .into());
    }
    let archive = read_file(&archive_directory.join(file_name), descriptor.bytes)?;
    if archive.len() as u64 != descriptor.bytes {
        return Err(format!(
            "Archive length differs from catalog: {}",
            package_id.as_str()
        )
        .into());
    }
    let approval = release.source_approval;
    let checked = verify_node_package(
        archive,
        NodePackageSource::Trusted {
            source: &approval.source,
            key_id: &approval.key_id,
            public_key: &approval.public_key,
        },
        limits,
        &AtomicBool::new(false),
    )?;
    let manifest = checked.manifest();
    if checked.archive_sha256() != &descriptor.sha256
        || &manifest.id != package_id
        || manifest.version != release.version
        || manifest.runtime_ref != release.runtime_ref
        || serde_json::to_value(manifest.host_protocol_version)? != release.host_protocol_version
        || manifest.required_host_protocol_version() != manifest.host_protocol_version
    {
        return Err(format!(
            "Signed archive differs from catalog: {} {}",
            package_id.as_str(),
            release.version.as_str()
        )
        .into());
    }
    manifest.validate_usb_dfu_installation()?;
    write_new(&public.join(&relative), checked.archive_bytes())?;
    Ok(ArchiveReceipt {
        package_id: package_id.clone(),
        version: release.version,
        path: relative,
        url: descriptor.url,
        sha256: descriptor.sha256,
        bytes: descriptor.bytes,
        source_key_sha256: approval.public_key_sha256,
    })
}

fn prepare(
    source_directory: &Path,
    archive_directory: &Path,
    output_parent: &Path,
    previous_public: Option<&Path>,
    now: DateTime<Utc>,
) -> Result<PreparedRelease> {
    let config_bytes = read_file(&source_directory.join(CONFIG), 8192)?;
    let index = read_file(&source_directory.join(INDEX), MAX_CATALOG_BYTES as u64)?;
    let signature = read_file(&source_directory.join(SIGNATURE), 128)?;
    let output_parent = fs::canonicalize(output_parent)?;
    let candidate = tempfile::Builder::new()
        .prefix("market-release-")
        .tempdir_in(output_parent)?;
    write_new(&candidate.path().join(CONFIG), &config_bytes)?;
    MarketSourceConfig::read(candidate.path())?;
    let config: TrustedSource = serde_json::from_slice(&config_bytes)?;
    let base = Url::parse(&config.catalog_url)?.join(".")?;
    if base.join(INDEX)?.as_str() != config.catalog_url
        || base.join(SIGNATURE)?.as_str() != config.signature_url
    {
        return Err("Catalog and signature must use catalog.json and catalog.sig under the same static HTTPS directory".into());
    }
    let trust = MarketCatalogTrust {
        catalog_id: config.catalog_id.clone(),
        public_key: public_key(&config.catalog_public_key)?,
    };

    // 单独的临时 profile 复用真实签名、时间和检查点逻辑。
    let scratch = tempfile::tempdir()?;
    fs::create_dir(scratch.path().join("host-v0"))?;
    let store = Store::open(scratch.path())?;
    if let Some(previous_public) = previous_public {
        let previous_index = read_file(&previous_public.join(INDEX), MAX_CATALOG_BYTES as u64)?;
        let previous_signature = read_file(&previous_public.join(SIGNATURE), 128)?;
        let publication: PublicationTime = serde_json::from_slice(
            previous_index
                .strip_prefix(b"\xef\xbb\xbf")
                .unwrap_or(&previous_index),
        )?;
        let published =
            DateTime::parse_from_rfc3339(&publication.published_at)?.with_timezone(&Utc);
        if published > now {
            return Err("Previous catalog publication time is in the future".into());
        }
        VerifiedMarketCatalog::accept(
            &store,
            &trust,
            &previous_index,
            std::str::from_utf8(&previous_signature)?.trim(),
            published,
        )?;
    }
    let checked = VerifiedMarketCatalog::accept(
        &store,
        &trust,
        &index,
        std::str::from_utf8(&signature)?.trim(),
        now,
    )?;
    let inventory: Inventory =
        serde_json::from_slice(index.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&index))?;

    let public = candidate.path().join("public");
    fs::create_dir(&public)?;
    fs::create_dir(public.join("packages"))?;
    let limits = NodePackageLimits::default();
    let mut archives = Vec::new();
    for entry in inventory.packages {
        for release in entry.releases {
            archives.push(copy_archive(
                archive_directory,
                &public,
                &base,
                &entry.id,
                release,
                &limits,
            )?);
        }
    }
    write_new(&public.join(INDEX), &index)?;
    write_new(&public.join(SIGNATURE), &signature)?;
    let receipt = ReleaseReceipt {
        catalog_id: config.catalog_id,
        sequence: inventory.sequence,
        catalog_sha256: checked.digest().clone(),
        archives,
    };
    write_new(
        &candidate.path().join("receipt.json"),
        &serde_json::to_vec_pretty(&receipt)?,
    )?;
    Ok(PreparedRelease {
        directory: candidate.keep(),
        receipt,
    })
}

fn main() -> Result<()> {
    let arguments = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .collect::<Vec<_>>();
    let (source, archives, output, previous) = match arguments.as_slice() {
        [source, archives, output] => (source, archives, output, None),
        [source, archives, output, previous] => (source, archives, output, Some(previous.as_path())),
        _ => return Err(
            "Usage: stage_market_release <signed-catalog-directory> <archives-by-sha256-directory> <existing-output-parent> [previous-public-directory]".into(),
        ),
    };
    let release = prepare(source, archives, output, previous, SystemTime::now().into())?;
    println!("{}", serde_json::to_string(&release)?);
    Ok(())
}

#[cfg(test)]
#[path = "support/stage_market_release_tests.rs"]
mod tests;
