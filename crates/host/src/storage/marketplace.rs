use super::{Store, StoredDocument, db::Database};
use crate::marketplace::{MarketCheckpoint, failure};
use serial_workbench_core::{HostResult, Id};

impl Store {
    pub(crate) fn market_checkpoint(&self, id: &Id) -> HostResult<Option<MarketCheckpoint>> {
        let id = id.clone();
        self.request(move |database| {
            Ok(read_checkpoint(database, &id)?.map(|document| document.value))
        })
    }

    pub(crate) fn accept_market_checkpoint(
        &self,
        id: &Id,
        candidate: &MarketCheckpoint,
    ) -> HostResult<()> {
        let id = id.clone();
        let candidate = candidate.clone();
        self.request(move |database| {
            let previous = read_checkpoint(database, &id)?;
            if let Some(document) = &previous {
                let current = &document.value;
                if current == &candidate {
                    return Ok(());
                }
                if candidate.sequence <= current.sequence {
                    return Err(failure("INTEGRITY_FAILED", "catalogRollback"));
                }
            }
            let revision = previous.map_or(0.into(), |document| document.revision);
            let value = serde_json::to_value(candidate)
                .and_then(serde_json::from_value)
                .map_err(|_| failure("STORAGE_UNAVAILABLE", "catalogCheckpoint"))?;
            database.compare_and_swap_document(&id, revision, value)?;
            Ok(())
        })
    }
}

fn read_checkpoint(
    database: &Database,
    id: &Id,
) -> HostResult<Option<StoredDocument<MarketCheckpoint>>> {
    database
        .read_document(id)?
        .map(|document| {
            let raw = serde_json::to_value(document.value)
                .map_err(|_| failure("STORAGE_UNAVAILABLE", "catalogCheckpoint"))?;
            if raw.get("formatVersion").and_then(serde_json::Value::as_str) != Some("1") {
                return Err(failure("FUTURE_FORMAT", "catalogCheckpoint"));
            }
            let value: MarketCheckpoint = serde_json::from_value(raw)
                .map_err(|_| failure("STORAGE_UNAVAILABLE", "catalogCheckpoint"))?;
            if value.sequence.get() == 0 {
                return Err(failure("STORAGE_UNAVAILABLE", "catalogCheckpoint"));
            }
            Ok(StoredDocument {
                revision: document.revision,
                value,
            })
        })
        .transpose()
}
