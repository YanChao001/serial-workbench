use super::*;

pub(super) struct Http {
    entry: HttpControlEntry,
    pub(super) actor: AttachResult,
}

impl Http {
    pub(super) async fn attach(entry: HttpControlEntry, host: &Target) -> Self {
        let attach = RpcRequest::Attach(AttachParams {
            supported_protocol_versions: vec![ProtocolVersion::CURRENT.as_wire().into()],
            client_kind: ClientKind::Cli,
            client_id: entry.client_id.clone(),
            expected_host_id: Some(host.host_id.clone()),
        });
        let RpcResult::Attach(actor) =
            success(http_api::rpc(&entry.url, &entry.credential, &request_id(), &attach).await)
        else {
            panic!("HTTP attachment expected")
        };
        Self { entry, actor }
    }

    async fn query(
        &self,
        target: Target,
        name: &str,
        params: Value,
        wrap: fn(Query) -> RpcRequest,
    ) -> RpcReply {
        let query = http_api::query(&self.actor, target, name, params);
        let id = query.request_id.clone();
        http_api::rpc(&self.entry.url, &self.entry.credential, &id, &wrap(query)).await
    }

    pub(super) async fn read(
        &self,
        session: &Target,
        params: Value,
    ) -> HostResult<StreamReadResult> {
        match self
            .query(
                session.clone(),
                "stream.read",
                params,
                RpcRequest::StreamRead,
            )
            .await
        {
            RpcReply::Failure { error, .. } => Err(error),
            reply => {
                let RpcResult::StreamRead(page) = success(reply) else {
                    panic!("expected HTTP stream page")
                };
                Ok(page)
            }
        }
    }

    pub(super) async fn operation(&self, op: &Operation) -> HostResult<Operation> {
        match self
            .query(
                operation_target(op),
                "operation.get",
                json!({"operationId":op.operation_id}),
                RpcRequest::OperationGet,
            )
            .await
        {
            RpcReply::Failure { error, .. } => Err(error),
            reply => Ok(operation(reply)),
        }
    }
}

fn operation_target(op: &Operation) -> Target {
    Target {
        host_id: op.execution_host_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        id: op.operation_id.clone(),
        session_id: None,
        session_epoch: None,
    }
}

pub(super) fn operation(reply: RpcReply) -> Operation {
    let RpcResult::Operation(value) = success(reply) else {
        panic!("expected operation")
    };
    value.operation
}

fn catalog(reply: RpcReply) -> CatalogListResult {
    let RpcResult::Catalog(value) = success(reply) else {
        panic!("expected action catalog")
    };
    value
}

async fn next_page(cli: &Cli, page: &CatalogListResult) -> RpcReply {
    cli.reply(&[
        "catalog",
        "--page-size",
        "5",
        "--page-token",
        page.next_page_token.as_deref().unwrap(),
        "--catalog-version",
        &page.catalog_version.to_string(),
        "--json",
    ])
    .await
}

pub(super) async fn compare_catalogs(
    cli: &Cli,
    web: &Http,
    host: &Target,
    peer: &rmcp::Peer<rmcp::RoleClient>,
) -> CatalogListResult {
    let full = catalog(cli.reply(&["catalog", "--json"]).await);
    let first = catalog(cli.reply(&["catalog", "--page-size", "5", "--json"]).await);
    assert_eq!(first.items.len(), 5);
    assert!(first.next_page_token.is_some());
    let mut pages = first.clone();
    let mut seen = std::collections::HashSet::new();
    let mut items = Vec::new();
    loop {
        assert_eq!(pages.catalog_version, full.catalog_version);
        assert!(!pages.items.is_empty() && pages.items.len() <= 5);
        for item in &pages.items {
            assert!(
                seen.insert(item.action_id.clone()),
                "duplicate action: {:?}",
                item.action_id
            );
        }
        items.append(&mut pages.items);
        if pages.next_page_token.is_none() {
            break;
        }
        pages = catalog(next_page(cli, &pages).await);
    }
    assert_eq!(&items[..items.len().min(100)], full.items.as_slice());
    assert_eq!(full.next_page_token.is_some(), items.len() > 100);
    let http = catalog(
        web.query(
            host.clone(),
            "catalog.list",
            json!({"pageSize":"100"}),
            RpcRequest::CatalogList,
        )
        .await,
    );
    assert_eq!(http.catalog_version, full.catalog_version);
    let tools = peer.list_tools(None).await.unwrap();
    for action in ["session.get", "stream.read", "operation.get", "session.tx"] {
        assert!(items.iter().any(|s| s.action_id.as_str() == action));
        let readable = action != "session.tx";
        assert_eq!(
            http.items.iter().any(|s| s.action_id.as_str() == action),
            readable,
            "{action}"
        );
        let name = format!("swb_{}", action.replace('.', "_x2E_"));
        assert_eq!(
            tools.tools.iter().any(|item| item.name.as_ref() == name),
            readable,
            "{name}"
        );
    }
    first
}

pub(super) async fn cancel_lease(
    cli: &Cli,
    web: &Http,
    peer: &rmcp::Peer<rmcp::RoleClient>,
    session: &Target,
) {
    let lease = cli
        .invoke(
            "lease.acquire",
            session,
            json!({"kind":"exclusive","ttlMs":"30000"}),
            &request_id(),
        )
        .await;
    let held = cli
        .wait_for(&lease, |op| {
            matches!(op.result, Some(ActionResult::Lease(_)))
        })
        .await;
    assert_eq!(held.state, OperationState::Running, "{:?}", held.error);
    let cancel_id = request_id();
    let cancel = operation(
        cli.reply(&[
            "operation",
            "cancel",
            lease.operation_id.as_str(),
            "--request-id",
            cancel_id.as_str(),
            "--json",
        ])
        .await,
    );
    assert_ne!(cancel.operation_id, lease.operation_id);
    assert_eq!(cli.settled(&cancel).await.request_id, cancel_id);
    let stopped = cli.wait_for(&lease, |_| false).await;
    assert_eq!(stopped.state, OperationState::Cancelled);
    assert_eq!(web.operation(&lease).await.unwrap(), stopped);
    let mcp: OperationResult = serde_json::from_value(structured(
        tool(
            peer,
            "swb_operation_x2E_get",
            &operation_target(&lease),
            json!({"operationId":lease.operation_id}),
        )
        .await,
    ))
    .unwrap();
    assert_eq!(mcp.operation, stopped);
}

pub(super) async fn check_revoked(cli: &Cli, first: &CatalogListResult, tx: &Operation) {
    let stale = next_page(cli, first).await;
    assert!(matches!(stale, RpcReply::Failure { error, .. } if error.code == "CATALOG_CHANGED"));
    let denied = cli
        .reply(&["operation", "get", tx.operation_id.as_str(), "--json"])
        .await;
    assert!(matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"));
}
