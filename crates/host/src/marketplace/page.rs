use super::VerifiedMarketCatalog;
use crate::storage::Store;
use chrono::{DateTime, Utc};
use serial_workbench_core::{
    HostError, HostResult, NodeMarketPackage, NodeMarketRating, NodeMarketRelease,
    NodeMarketSearchParams, NodeMarketSearchResult, VerifiedNodePackageSource,
};

const MAX_PAGE_ENTRIES: usize = 20;
const MAX_PAGE_BYTES: usize = 512 * 1024;

impl VerifiedMarketCatalog {
    pub fn search_page(
        &self,
        store: &Store,
        now: DateTime<Utc>,
        params: NodeMarketSearchParams,
    ) -> HostResult<NodeMarketSearchResult> {
        if params
            .catalog_digest
            .as_ref()
            .is_some_and(|digest| digest != self.digest())
        {
            return Err(HostError::new(
                "REVISION_CONFLICT",
                "Market catalog changed",
            ));
        }
        let mut packages: Vec<NodeMarketPackage> = Vec::new();
        let mut page_bytes = 0;
        let mut next_after = None;
        for found in self.search(store, now, &params.text, false)? {
            let package = found.package;
            if params
                .after
                .as_ref()
                .is_some_and(|after| package.id.as_str() <= after.as_str())
            {
                continue;
            }
            if packages.len() == MAX_PAGE_ENTRIES {
                next_after = packages.last().map(|package| package.id.clone());
                break;
            }
            let package = NodeMarketPackage {
                id: package.id.clone(),
                name: package.name.clone(),
                description: package.description.clone(),
                license: package.license.clone(),
                tags: package.tags.clone(),
                rating: package.rating.as_ref().map(|rating| NodeMarketRating {
                    score: rating.score,
                    count: rating.count.into(),
                    observed_at: rating.observed_at.clone(),
                    discussion_url: rating.discussion_url.clone(),
                }),
                releases: found
                    .releases
                    .iter()
                    .map(|release| NodeMarketRelease {
                        version: release.version.clone(),
                        published_at: release.published_at.clone(),
                        archive_sha256: release.archive.sha256.clone(),
                        archive_bytes: release.archive.bytes.into(),
                        source: VerifiedNodePackageSource {
                            source: release.source_approval.source.clone(),
                            key_id: release.source_approval.key_id.clone(),
                            public_key_sha256: release.source_approval.public_key_sha256.clone(),
                        },
                    })
                    .collect(),
            };
            let bytes = serde_json::to_vec(&package)
                .map_err(|_| HostError::new("INTERNAL", "Cannot serialize market package"))?
                .len();
            if bytes > MAX_PAGE_BYTES {
                return Err(HostError::new(
                    "LIMIT_EXCEEDED",
                    "Market package exceeds the reply budget",
                ));
            }
            if page_bytes + bytes > MAX_PAGE_BYTES {
                next_after = packages.last().map(|package| package.id.clone());
                break;
            }
            page_bytes += bytes;
            packages.push(package);
        }
        Ok(NodeMarketSearchResult {
            catalog_digest: self.digest().clone(),
            packages,
            next_after,
        })
    }
}
