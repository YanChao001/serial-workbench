use super::{
    MAX_CATALOG_BYTES, MarketCatalogTrust, VerifiedMarketCatalog, canonical_https, failure,
    https::MarketHttps, invalid,
};
use crate::{
    files::references::{PathGuard, change_stamp},
    storage::Store,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serial_workbench_core::{Digest, HostResult, NodePackageId};
use std::{
    fs,
    io::{ErrorKind, Read},
    path::Path,
};
use url::Url;

const MAX_CONFIG_BYTES: usize = 8 * 1024;
const MAX_SIGNATURE_BYTES: usize = 128;
pub const CONFIG_NAME: &str = "marketplace-v1.json";

#[derive(Debug, PartialEq, Eq)]
pub struct MarketSourceConfig {
    trust: MarketCatalogTrust,
    catalog_url: Url,
    signature_url: Url,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConfigDocument {
    format_version: String,
    catalog_id: NodePackageId,
    catalog_public_key: Digest,
    catalog_url: String,
    signature_url: String,
}

pub struct MarketCatalogDownload {
    config: MarketSourceConfig,
    bytes: Vec<u8>,
    signature: String,
}

impl MarketSourceConfig {
    /// 本机 profile 的独立配置。包含公共目录密钥和端点，RPC 不能传入文件路径。
    pub fn read(profile: &Path) -> HostResult<Self> {
        let path = profile.join(CONFIG_NAME);
        let metadata = fs::symlink_metadata(&path).map_err(|error| {
            if error.kind() == ErrorKind::NotFound {
                failure("MARKET_NOT_CONFIGURED", "sourceConfigMissing")
            } else {
                failure("STORAGE_UNAVAILABLE", "sourceConfigRead")
            }
        })?;
        if !metadata.is_file() || metadata.len() > MAX_CONFIG_BYTES as u64 {
            return Err(invalid("sourceConfigFile"));
        }
        let guard = PathGuard::new(&path)?;
        let mut file = guard.open_pinned_file()?;
        let before = change_stamp(&file)?;
        let mut contents = Vec::new();
        (&mut file)
            .take(MAX_CONFIG_BYTES as u64 + 1)
            .read_to_end(&mut contents)
            .map_err(|_| failure("STORAGE_UNAVAILABLE", "sourceConfigRead"))?;
        if contents.len() > MAX_CONFIG_BYTES {
            return Err(failure("LIMIT_EXCEEDED", "sourceConfigBytes"));
        }
        if change_stamp(&file)? != before {
            return Err(failure("REVISION_CONFLICT", "sourceConfigChanged"));
        }
        let document: ConfigDocument =
            serde_json::from_slice(&contents).map_err(|_| invalid("sourceConfigJson"))?;
        if document.format_version != "1" {
            return Err(failure("FUTURE_FORMAT", "sourceConfigVersion"));
        }
        let mut public_key = [0; 32];
        let hex = document.catalog_public_key.as_str();
        for (index, byte) in public_key.iter_mut().enumerate() {
            *byte = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16)
                .expect("validated hexadecimal key");
        }
        let key = ed25519_dalek::VerifyingKey::from_bytes(&public_key)
            .map_err(|_| invalid("catalogKey"))?;
        if key.is_weak() {
            return Err(invalid("catalogKey"));
        }
        Ok(Self {
            trust: MarketCatalogTrust {
                catalog_id: document.catalog_id,
                public_key,
            },
            catalog_url: configured_url(&document.catalog_url)?,
            signature_url: configured_url(&document.signature_url)?,
        })
    }

    pub async fn fetch(self) -> HostResult<MarketCatalogDownload> {
        let client = MarketHttps::new()?;
        self.fetch_with(&client).await
    }

    pub(crate) async fn fetch_with(
        self,
        client: &MarketHttps,
    ) -> HostResult<MarketCatalogDownload> {
        let (bytes, signature) = tokio::try_join!(
            client.read(self.catalog_url.clone(), MAX_CATALOG_BYTES, None),
            client.read(self.signature_url.clone(), MAX_SIGNATURE_BYTES, None),
        )?;
        let signature = String::from_utf8(signature).map_err(|_| invalid("signatureEncoding"))?;
        Ok(MarketCatalogDownload {
            config: self,
            bytes,
            signature,
        })
    }

    pub(super) fn require_current(&self, store: &Store) -> HostResult<()> {
        if &Self::read(store.profile())? != self {
            return Err(failure("REVISION_CONFLICT", "sourceConfigChanged"));
        }
        Ok(())
    }
}

impl MarketCatalogDownload {
    /// 在提交检查点前复核本机配置，丢弃来源已换代时的迟到结果。
    pub fn accept(self, store: &Store, now: DateTime<Utc>) -> HostResult<VerifiedMarketCatalog> {
        self.config.require_current(store)?;
        let mut catalog = VerifiedMarketCatalog::accept(
            store,
            &self.config.trust,
            &self.bytes,
            self.signature.trim(),
            now,
        )?;
        catalog.configured_source = Some(self.config);
        Ok(catalog)
    }
}

fn configured_url(value: &str) -> HostResult<Url> {
    if !canonical_https(value) {
        return Err(invalid("sourceConfigUrl"));
    }
    Url::parse(value).map_err(|_| invalid("sourceConfigUrl"))
}
