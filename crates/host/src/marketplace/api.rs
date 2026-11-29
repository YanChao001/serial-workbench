use super::{Host, blocking, busy};
use crate::marketplace::MarketSourceConfig;
use chrono::{DateTime, Utc};
use serial_workbench_core::{
    HostError, HostResult, NodeMarketSearchParams, NodeMarketSearchResult, Target,
};

impl Host {
    pub(super) async fn search_market(
        &self,
        actor: &crate::auth::AuthenticatedActor,
        target: Target,
        params: NodeMarketSearchParams,
    ) -> HostResult<NodeMarketSearchResult> {
        if params.text.chars().count() > 256
            || (params.after.is_some() != params.catalog_digest.is_some())
        {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Invalid market search page",
            ));
        }
        let permit = self
            .inner
            .market_capacity
            .clone()
            .try_acquire_owned()
            .map_err(|_| busy())?;
        let profile = self.inner.store.profile().to_owned();
        let config = blocking(move || MarketSourceConfig::read(&profile)).await?;
        let mut stopping = self.inner.stop_requested.subscribe();
        let downloaded = tokio::select! {
            biased;
            _ = stopping.wait_for(|stopping| *stopping) => return Err(closing()),
            download = config.fetch() => download?,
        };
        let host = self.clone();
        let actor = actor.clone();
        blocking(move || {
            let _permit = permit;
            if *stopping.borrow() || host.inner.jobs.lock().map_err(|_| busy())?.closing {
                return Err(closing());
            }
            host.inner.auth.require_control(&actor)?;
            host.inner
                .auth
                .snapshot(&actor)?
                .require("auth.manage", &target)?;
            let now = DateTime::parse_from_rfc3339(host.inner.clock.wall_time().as_str())
                .map_err(|_| HostError::new("INTERNAL", "Host clock is unavailable"))?
                .with_timezone(&Utc);
            let catalog = downloaded.accept(&host.inner.store, now)?;
            catalog.search_page(&host.inner.store, now, params)
        })
        .await
    }
}

fn closing() -> HostError {
    HostError::new("HOST_CLOSING", "Host is closing")
}
