//! 验证独立市场签发的目录，按现有安装与来源信任边界校验所选归档。
mod https;
mod page;
mod source;

use crate::{
    node_packages::{NodePackageLimits, NodePackageSources, VerifiedNodePackage},
    storage::Store,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::{DateTime, SecondsFormat, Utc};
use ed25519_dalek::{Signature, VerifyingKey};
pub(crate) use https::MarketHttps;
use serde::{Deserialize, Deserializer, Serialize};
use serial_workbench_core::{
    Digest, HostError, HostResult, Id, NodePackageHostProtocolVersion, NodePackageId,
    NodePackageVersion, NodeSourceApproveParams, Timestamp, U64, VerifiedNodePackageSource,
    bundled_node_runtime_release, non_null_option,
};
use sha2::{Digest as _, Sha256};
pub use source::{MarketCatalogDownload, MarketSourceConfig};
use std::{cmp::Ordering, collections::HashSet, sync::atomic::AtomicBool};
use unicode_normalization::UnicodeNormalization;
use url::Url;

pub const MAX_CATALOG_BYTES: usize = 1024 * 1024;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
const SIGNATURE_DOMAIN: &[u8] = b"serial-workbench-market-catalog-v1\n";

#[derive(Debug, PartialEq, Eq)]
pub struct MarketCatalogTrust {
    pub catalog_id: NodePackageId,
    pub public_key: [u8; 32],
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CatalogDocument {
    #[serde(deserialize_with = "safe_integer")]
    schema_version: u64,
    catalog_id: NodePackageId,
    sequence: U64,
    published_at: Timestamp,
    expires_at: Timestamp,
    packages: Vec<MarketPackage>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarketPackage {
    pub id: NodePackageId,
    pub name: String,
    pub description: String,
    pub license: String,
    pub tags: Vec<String>,
    #[serde(default, deserialize_with = "non_null_option")]
    pub rating: Option<MarketRating>,
    releases: Vec<MarketRelease>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarketRating {
    pub score: f64,
    #[serde(deserialize_with = "safe_integer")]
    pub count: u64,
    pub observed_at: Timestamp,
    pub discussion_url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarketRelease {
    pub version: NodePackageVersion,
    pub host_protocol_version: String,
    pub runtime_ref: Id,
    pub published_at: Timestamp,
    pub archive: MarketArchive,
    pub source_approval: NodeSourceApproveParams,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarketArchive {
    pub url: String,
    pub sha256: Digest,
    #[serde(deserialize_with = "safe_integer")]
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MarketCheckpoint {
    format_version: CheckpointFormat,
    pub(crate) sequence: U64,
    pub(crate) digest: Digest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum CheckpointFormat {
    #[serde(rename = "1")]
    V1,
}

#[derive(Debug)]
pub struct VerifiedMarketCatalog {
    document: CatalogDocument,
    configured_source: Option<MarketSourceConfig>,
    checkpoint: MarketCheckpoint,
    storage_id: Id,
    published_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
}

#[derive(Debug)]
pub struct MarketSearchResult<'a> {
    pub package: &'a MarketPackage,
    pub releases: Vec<&'a MarketRelease>,
}

#[derive(Debug)]
pub struct MarketSelection<'a> {
    catalog: &'a VerifiedMarketCatalog,
    package: &'a MarketPackage,
    release: &'a MarketRelease,
}

impl VerifiedMarketCatalog {
    /// 持久接受本次验证的序号和摘要后，才向调用方交付目录。
    pub fn accept(
        store: &Store,
        trust: &MarketCatalogTrust,
        bytes: &[u8],
        signature: &str,
        now: DateTime<Utc>,
    ) -> HostResult<Self> {
        if bytes.is_empty() || bytes.len() > MAX_CATALOG_BYTES {
            return Err(failure("LIMIT_EXCEEDED", "catalogBytes"));
        }
        verify_signature(bytes, signature, &trust.public_key)?;
        // 市场工具的 UTF-8 解码接受 BOM。签名和摘要仍覆盖完整原始字节。
        let json = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
        let document: CatalogDocument =
            serde_json::from_slice(json).map_err(|_| invalid("catalogJson"))?;
        if document.catalog_id != trust.catalog_id {
            return Err(failure("INTEGRITY_FAILED", "catalogIdentity"));
        }
        let (published_at, expires_at) = document.validate()?;
        let checkpoint = MarketCheckpoint {
            format_version: CheckpointFormat::V1,
            sequence: document.sequence,
            digest: sha256(bytes),
        };
        // 公钥固定为 32 字节，与前面的目录 ID 不会混淆。
        let identity = [trust.catalog_id.as_str().as_bytes(), &trust.public_key].concat();
        let storage_id = Id::try_from(format!("market-catalog:{}", sha256(&identity)).as_str())?;
        let catalog = Self {
            document,
            configured_source: None,
            checkpoint,
            storage_id,
            published_at,
            expires_at,
        };
        catalog.require_validity(now)?;
        store.accept_market_checkpoint(&catalog.storage_id, &catalog.checkpoint)?;
        Ok(catalog)
    }

    pub fn digest(&self) -> &Digest {
        &self.checkpoint.digest
    }

    pub fn search(
        &self,
        store: &Store,
        now: DateTime<Utc>,
        text: &str,
        include_prerelease: bool,
    ) -> HostResult<Vec<MarketSearchResult<'_>>> {
        self.require_current(store, now)?;
        let query = normalized(text);
        let terms: Vec<_> = query
            .split(catalog_whitespace)
            .filter(|term| !term.is_empty())
            .collect();
        let mut matches = Vec::new();
        for package in &self.document.packages {
            let words = [package.id.as_str(), &package.name, &package.description]
                .into_iter()
                .chain(package.tags.iter().map(String::as_str))
                .collect::<Vec<_>>()
                .join(" ");
            let searchable = normalized(&words);
            if !terms.iter().all(|term| searchable.contains(term)) {
                continue;
            }
            let mut releases: Vec<_> = package
                .releases
                .iter()
                .filter(|release| release.compatible(include_prerelease))
                .collect();
            if releases.is_empty() {
                continue;
            }
            releases.sort_unstable_by(|a, b| {
                if a.version.is_upgrade_from(&b.version) {
                    Ordering::Less
                } else if b.version.is_upgrade_from(&a.version) {
                    Ordering::Greater
                } else {
                    Ordering::Equal
                }
            });
            matches.push(MarketSearchResult { package, releases });
        }
        matches.sort_unstable_by_key(|row| row.package.id.as_str());
        Ok(matches)
    }

    pub fn select(
        &self,
        id: &NodePackageId,
        version: &NodePackageVersion,
    ) -> HostResult<MarketSelection<'_>> {
        let missing = || failure("NOT_FOUND", "marketRelease");
        let package = self
            .document
            .packages
            .iter()
            .find(|row| &row.id == id)
            .ok_or_else(missing)?;
        let release = package
            .releases
            .iter()
            .find(|row| &row.version == version)
            .ok_or_else(missing)?;
        if !release.compatible(true) {
            return Err(failure("NODE_RUNTIME_INCOMPATIBLE", "marketRelease"));
        }
        Ok(MarketSelection {
            catalog: self,
            package,
            release,
        })
    }

    fn require_validity(&self, now: DateTime<Utc>) -> HostResult<()> {
        if now < self.published_at || now >= self.expires_at {
            return Err(failure("INTEGRITY_FAILED", "catalogValidity"));
        }
        Ok(())
    }

    fn require_current(&self, store: &Store, now: DateTime<Utc>) -> HostResult<()> {
        self.require_validity(now)?;
        if let Some(config) = &self.configured_source {
            config.require_current(store)?;
        }
        if store.market_checkpoint(&self.storage_id)?.as_ref() != Some(&self.checkpoint) {
            return Err(failure("REVISION_CONFLICT", "catalogChanged"));
        }
        Ok(())
    }
}

impl MarketSelection<'_> {
    pub fn release(&self) -> &MarketRelease {
        self.release
    }

    pub(crate) async fn fetch_archive(&self, client: &MarketHttps) -> HostResult<Vec<u8>> {
        let archive = &self.release.archive;
        let url = Url::parse(&archive.url).map_err(|_| invalid("archiveUrl"))?;
        let length = usize::try_from(archive.bytes)
            .map_err(|_| failure("LIMIT_EXCEEDED", "archiveBytes"))?;
        client.read(url, length, Some(length)).await
    }

    /// 验证结果用于既有安装事务。提交前调用方仍需复核目录、授权和来源。
    pub fn verify_archive(
        &self,
        store: &Store,
        now: DateTime<Utc>,
        bytes: Vec<u8>,
        limits: &NodePackageLimits,
        cancel: &AtomicBool,
    ) -> HostResult<VerifiedNodePackage> {
        self.require_current(store, now)?;
        let release = self.release;
        if release.archive.bytes > limits.max_archive_bytes {
            return Err(failure("LIMIT_EXCEEDED", "archiveBytes"));
        }
        if bytes.len() as u64 != release.archive.bytes || sha256(&bytes) != release.archive.sha256 {
            return Err(failure("INTEGRITY_FAILED", "archiveMismatch"));
        }
        let approval = &release.source_approval;
        let sources = NodePackageSources::new(store.clone());
        let package = sources.verify(bytes, &approval.source, &approval.key_id, limits, cancel)?;
        let manifest = package.manifest();
        if manifest.id != self.package.id
            || manifest.version != release.version
            || manifest.runtime_ref != release.runtime_ref
            || Some(manifest.host_protocol_version)
                != NodePackageHostProtocolVersion::from_wire(&release.host_protocol_version)
            || manifest.required_host_protocol_version() != manifest.host_protocol_version
            || package.verified_source() != Some(&self.source())
        {
            return Err(failure("INTEGRITY_FAILED", "packageMismatch"));
        }
        self.require_current(store, now)?;
        Ok(package)
    }

    pub fn require_current(&self, store: &Store, now: DateTime<Utc>) -> HostResult<()> {
        self.catalog.require_current(store, now)?;
        NodePackageSources::new(store.clone()).require_current(&self.source())
    }

    pub(crate) fn source(&self) -> VerifiedNodePackageSource {
        let approval = &self.release.source_approval;
        VerifiedNodePackageSource {
            source: approval.source.clone(),
            key_id: approval.key_id.clone(),
            public_key_sha256: approval.public_key_sha256.clone(),
        }
    }
}

impl CatalogDocument {
    fn validate(&self) -> HostResult<(DateTime<Utc>, DateTime<Utc>)> {
        let published = timestamp(&self.published_at)?;
        let expires = timestamp(&self.expires_at)?;
        if self.schema_version != 1 || self.sequence.get() == 0 || expires <= published {
            return Err(invalid("catalogHeader"));
        }
        let mut ids = HashSet::new();
        for package in &self.packages {
            if !ids.insert(&package.id)
                || !text(&package.name, 128)
                || !text(&package.description, 1024)
                || !text(&package.license, 128)
                || package.releases.is_empty()
            {
                return Err(invalid("packageMetadata"));
            }
            let mut tags = HashSet::new();
            if !package
                .tags
                .iter()
                .all(|tag| text(tag, 64) && tags.insert(tag))
            {
                return Err(invalid("packageTags"));
            }
            if let Some(rating) = &package.rating
                && (!(0.0..=5.0).contains(&rating.score)
                    || rating.count == 0
                    || timestamp(&rating.observed_at)? > published
                    || !canonical_https(&rating.discussion_url))
            {
                return Err(invalid("packageRating"));
            }
            let mut versions = HashSet::new();
            for release in &package.releases {
                release.validate(published)?;
                if !versions.insert(precedence(&release.version)) {
                    return Err(invalid("duplicateReleasePrecedence"));
                }
            }
        }
        Ok((published, expires))
    }
}

impl MarketRelease {
    fn validate(&self, published: DateTime<Utc>) -> HostResult<()> {
        let approval = &self.source_approval;
        let protocol = self.host_protocol_version.split_once('.');
        if self.host_protocol_version.len() > 41
            || !protocol.is_some_and(|(major, minor)| decimal(major) && decimal(minor))
            || !market_token(&self.runtime_ref)
            || timestamp(&self.published_at)? > published
            || !canonical_https(&self.archive.url)
            || !(1..=NodePackageLimits::default().max_archive_bytes).contains(&self.archive.bytes)
            || !market_token(&approval.source)
            || approval.source.as_str() == "swb.product"
            || !market_token(&approval.key_id)
            || sha256(&approval.public_key) != approval.public_key_sha256
        {
            return Err(invalid("releaseMetadata"));
        }
        Ok(())
    }

    fn compatible(&self, include_prerelease: bool) -> bool {
        NodePackageHostProtocolVersion::from_wire(&self.host_protocol_version).is_some()
            && self.runtime_ref == bundled_node_runtime_release().id
            && (include_prerelease || !precedence(&self.version).contains('-'))
    }
}

fn verify_signature(bytes: &[u8], signature: &str, public_key: &[u8; 32]) -> HostResult<()> {
    if signature.len() != 88 {
        return Err(invalid("signatureEncoding"));
    }
    let proof = STANDARD
        .decode(signature)
        .map_err(|_| invalid("signatureEncoding"))?;
    let proof = Signature::from_slice(&proof).map_err(|_| invalid("signatureEncoding"))?;
    let key = VerifyingKey::from_bytes(public_key).map_err(|_| invalid("catalogKey"))?;
    key.verify_strict(&[SIGNATURE_DOMAIN, bytes].concat(), &proof)
        .map_err(|_| failure("INTEGRITY_FAILED", "catalogSignature"))
}

fn timestamp(value: &Timestamp) -> HostResult<DateTime<Utc>> {
    let input = value.as_str();
    let parsed = DateTime::parse_from_rfc3339(input)
        .map_err(|_| invalid("marketTimestamp"))?
        .with_timezone(&Utc);
    if input.len() != 24
        || &input.as_bytes()[17..19] == b"60"
        || parsed.to_rfc3339_opts(SecondsFormat::Millis, true) != input
    {
        return Err(invalid("marketTimestamp"));
    }
    Ok(parsed)
}

fn safe_integer<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u64, D::Error> {
    let number = serde_json::Number::deserialize(deserializer)?;
    number
        .as_f64()
        .filter(|value| value.fract() == 0.0 && (0.0..=MAX_SAFE_INTEGER as f64).contains(value))
        .map(|value| value as u64)
        .ok_or_else(|| serde::de::Error::custom("Expected a nonnegative safe integer"))
}

fn canonical_https(value: &str) -> bool {
    Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https"
            && url.as_str() == value
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
    })
}

fn decimal(value: &str) -> bool {
    !value.is_empty()
        && (value.len() == 1 || !value.starts_with('0'))
        && value.bytes().all(|byte| byte.is_ascii_digit())
}

fn market_token(value: &Id) -> bool {
    value.as_str().as_bytes()[0].is_ascii_alphanumeric()
}

fn precedence(version: &NodePackageVersion) -> &str {
    version
        .as_str()
        .split('+')
        .next()
        .expect("validated release")
}

fn text(value: &str, limit: usize) -> bool {
    !value.is_empty()
        && value.encode_utf16().count() <= limit
        && value.trim_matches(catalog_whitespace) == value
}

fn catalog_whitespace(value: char) -> bool {
    // 与市场工具的 JavaScript trim 和 \s 保持一致。
    value == '\u{feff}' || value.is_whitespace() && value != '\u{85}'
}

fn normalized(value: &str) -> String {
    value.nfkc().collect::<String>().to_lowercase()
}

fn sha256(bytes: &[u8]) -> Digest {
    Digest::try_from(format!("{:x}", Sha256::digest(bytes)).as_str()).expect("SHA-256 hex")
}

pub(crate) fn failure(code: &str, reason: &str) -> HostError {
    let mut error = HostError::new(code, "Market catalog validation failed");
    error.details = Some(Box::new(
        serde_json::from_value(serde_json::json!({"component":"marketplace","reason":reason}))
            .expect("static market error details"),
    ));
    error
}

fn invalid(reason: &str) -> HostError {
    failure("INVALID_ARGUMENT", reason)
}
