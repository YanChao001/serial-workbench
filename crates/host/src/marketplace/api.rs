use super::{Host, blocking, busy};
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
        let manager = self.inner.node_packages.clone();
        let (config, client) = blocking(move || manager.market_catalog_inputs()).await?;
        let mut stopping = self.inner.stop_requested.subscribe();
        let downloaded = tokio::select! {
            biased;
            _ = stopping.wait_for(|stopping| *stopping) => return Err(closing()),
            download = config.fetch_with(&client) => download?,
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
            let manager = &host.inner.node_packages;
            let catalog = manager.accept_market_catalog(downloaded)?;
            let now = manager.market_now()?;
            catalog.search_page(&host.inner.store, now, params)
        })
        .await
    }
}

fn closing() -> HostError {
    HostError::new("HOST_CLOSING", "Host is closing")
}
