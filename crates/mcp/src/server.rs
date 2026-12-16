use crate::catalog;
use rmcp::{
    ErrorData, RoleServer, ServerHandler,
    model::{
        CacheScope, CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock,
        DiscoverResult, ErrorCode, InitializeRequestParams, InitializeResult, ListToolsResult,
        PaginatedRequestParams, ServerCapabilities, ServerConfig, SubscriptionFilter,
    },
    service::{NotificationContext, RequestContext, SubscriptionContext},
};
use serde::{Deserialize, Deserializer};
use serde_json::Value;
use serial_workbench_client::{HostClient, RawConnection};
use serial_workbench_core::*;
use serial_workbench_ipc::identity::new_request_id;
use std::{
    collections::HashSet,
    sync::{
        Arc, Mutex as StdMutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tokio::{
    sync::{Mutex, RwLock, watch},
    task::JoinHandle,
};

pub struct McpBridge {
    inner: Arc<Bridge>,
}
struct Bridge {
    connection: RwLock<Arc<Connection>>,
    reconnecting: Mutex<()>,
    changes: watch::Sender<Option<(U64, Digest)>>,
    legacy_notifier: StdMutex<Option<JoinHandle<()>>>,
}
struct Connection {
    client: Arc<HostClient>,
    request_context: ContextToken,
    healthy: Arc<AtomicBool>,
    pump: JoinHandle<()>,
    raw: Mutex<Option<Arc<RawLink>>>,
    derived: Mutex<Option<Arc<RawLink>>>,
    raw_ids: Arc<StdMutex<HashSet<Id>>>,
}
struct RawLink {
    client: Arc<RawConnection>,
    pump: JoinHandle<()>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolInput {
    target: Target,
    params: JsonObject,
    #[serde(default, deserialize_with = "present")]
    request_id: Option<RequestId>,
    #[serde(default, deserialize_with = "present")]
    expected_revision: Option<U64>,
    #[serde(default, deserialize_with = "present")]
    lease_id: Option<Id>,
    #[serde(default, deserialize_with = "present")]
    execution_mode: Option<ExecutionMode>,
}
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

// Only a new directory snapshot can be restarted. Never retry a continuation or an invocation.
async fn first_catalog_page<T, F: Future<Output = HostResult<T>>>(
    mut read: impl FnMut() -> F,
) -> HostResult<T> {
    for delay in [10, 25, 50] {
        match read().await {
            Err(error) if error.code == "CATALOG_CHANGED" => {
                tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
            }
            result => return result,
        }
    }
    read().await
}

impl McpBridge {
    pub fn new(client: HostClient) -> Self {
        let (changes, _) = watch::channel(None);
        Self {
            inner: Arc::new(Bridge {
                connection: RwLock::new(Connection::new(client, changes.clone(), None)),
                reconnecting: Mutex::new(()),
                changes,
                legacy_notifier: StdMutex::new(None),
            }),
        }
    }

    async fn connection(&self) -> HostResult<Arc<Connection>> {
        let connection = self.inner.connection.read().await.clone();
        if connection.is_connected() {
            return Ok(connection);
        }
        let _guard = self.inner.reconnecting.lock().await;
        let current = self.inner.connection.read().await.clone();
        if current.is_connected() {
            return Ok(current);
        }
        // 只在后续显式调用开始时重新 attach，绝不重发失败中的请求。
        let client = current.client.reconnect().await?;
        let replacement = Connection::new(client, self.inner.changes.clone(), Some(&current));
        // Host 目录 watch 绑定物理连接；先恢复基线再向并发调用发布新连接。
        Self::first_page_on(&replacement).await?;
        *self.inner.connection.write().await = replacement.clone();
        Ok(replacement)
    }

    async fn catalog_page(&self, token: Option<String>) -> HostResult<CatalogListResult> {
        let connection = self.connection().await?;
        match token {
            Some(token) => Self::catalog_page_on(&connection, Some(token), None).await,
            None => Self::first_page_on(&connection).await,
        }
    }

    async fn first_page_on(connection: &Connection) -> HostResult<CatalogListResult> {
        first_catalog_page(|| Self::catalog_page_on(connection, None, None)).await
    }

    async fn catalog_page_on(
        connection: &Connection,
        token: Option<String>,
        expected_version: Option<U64>,
    ) -> HostResult<CatalogListResult> {
        let attach = connection.client.attachment();
        let input = ToolInput {
            target: Target {
                host_id: attach.host_id.clone(),
                id: attach.host_id.clone(),
                kind: ResourceKind::try_from("host")?,
                session_id: None,
                session_epoch: None,
            },
            params: serde_json::from_value(
                serde_json::to_value(CatalogListParams {
                    page_size: 100.into(),
                    page_token: token,
                    catalog_version: expected_version,
                })
                .map_err(|_| invalid())?,
            )
            .map_err(|_| invalid())?,
            request_id: None,
            expected_revision: None,
            lease_id: None,
            execution_mode: None,
        };
        let query = query(&connection.client, BuiltinAction::CatalogList.spec(), input);
        match connection
            .client
            .request(RpcRequest::CatalogList(query))
            .await?
        {
            RpcReply::Success { result, .. } => match *result {
                RpcResult::Catalog(page) => Ok(page),
                _ => Err(invalid()),
            },
            RpcReply::Failure { error, .. } => Err(error),
        }
    }

    async fn resolve_tool_on(
        connection: &Connection,
        name: &str,
    ) -> HostResult<Option<ActionSpec>> {
        let mut token = None;
        let mut version = None;
        let mut names = HashSet::new();
        let mut selected = None;
        loop {
            let page = Self::catalog_page_on(connection, token, version).await?;
            if version.is_some_and(|expected| expected != page.catalog_version) {
                return Err(HostError::new(
                    "CATALOG_CHANGED",
                    "Host catalog changed during tool resolution",
                ));
            }
            version = Some(page.catalog_version);
            for spec in page.items {
                let tool_name = catalog::tool_name(spec.action_id.as_str())?;
                let matches = tool_name == name;
                if !names.insert(tool_name) {
                    return Err(ambiguous_tool());
                }
                if matches {
                    selected = Some(spec);
                }
            }
            token = page.next_page_token;
            if token.is_none() {
                // 必须读完同一目录快照，不能在后页存在同名工具时提前执行。
                return Ok(selected);
            }
        }
    }

    async fn execute_on(
        connection: &Arc<Connection>,
        spec: &ActionSpec,
        input: ToolInput,
    ) -> HostResult<Value> {
        let request = if spec.kind == ActionKind::Action {
            let attach = connection.client.attachment();
            RpcRequest::Invoke(Call {
                protocol_version: attach.protocol_version,
                host_id: attach.host_id.clone(),
                instance_epoch: attach.instance_epoch,
                actor_id: attach.actor_id.clone(),
                request_id: input.request_id.unwrap_or_else(new_request_id),
                request_context: connection.request_context.clone(),
                action_id: spec.action_id.clone(),
                target: input.target,
                params: input.params,
                reveal_target: spec.reveal_target.clone(),
                expected_revision: input.expected_revision,
                lease_id: input.lease_id,
                execution_mode: input.execution_mode,
                workspace_startup: None,
            })
        } else {
            if input.expected_revision.is_some()
                || input.lease_id.is_some()
                || input.execution_mode.is_some()
            {
                return Err(invalid());
            }
            RpcRequest::Query(query(&connection.client, spec, input))
        };
        let close_id = match &request {
            RpcRequest::Query(q)
                if spec.action_id.as_str() == BuiltinAction::SubscriptionClose.action_id() =>
            {
                match q.params.get("subscriptionId") {
                    Some(JsonValue::String(id)) => Id::try_from(id.as_str()).ok(),
                    _ => None,
                }
            }
            _ => None,
        };
        let raw = request.required_channel()? == RequestChannel::Raw
            || close_id.as_ref().is_some_and(|id| {
                connection
                    .raw_ids
                    .lock()
                    .expect("subscription mutex")
                    .contains(id)
            });
        let reply = if raw {
            let derived = spec.action_id.as_str() == BuiltinAction::StreamDerivedRead.action_id();
            let link = connection.raw_link(derived).await?;
            let reply = link.client.request(request).await;
            if !link.client.is_connected() {
                connection.healthy.store(false, Ordering::Release);
            }
            reply
        } else {
            connection.client.request(request).await
        }?;
        let result = match reply {
            RpcReply::Failure { error, .. } => return Err(error),
            RpcReply::Success { result, .. } => *result,
        };
        match result {
            RpcResult::Operation(result) if spec.kind == ActionKind::Action => {
                serde_json::to_value(result.operation).map_err(|_| invalid())
            }
            RpcResult::Query(result) if spec.kind == ActionKind::Query => {
                if let QueryResult::StreamSubscribe(subscription) = &result {
                    connection
                        .raw_ids
                        .lock()
                        .expect("subscription mutex")
                        .insert(subscription.subscription_id.clone());
                }
                if let Some(id) = close_id {
                    connection
                        .raw_ids
                        .lock()
                        .expect("subscription mutex")
                        .remove(&id);
                }
                let mut tagged = serde_json::to_value(result).map_err(|_| invalid())?;
                tagged
                    .as_object_mut()
                    .and_then(|v| v.remove("value"))
                    .ok_or_else(invalid)
            }
            _ => Err(invalid()),
        }
    }
}

impl Connection {
    fn is_connected(&self) -> bool {
        self.healthy.load(Ordering::Acquire) && self.client.is_connected()
    }

    fn new(
        client: HostClient,
        changes: watch::Sender<Option<(U64, Digest)>>,
        previous: Option<&Self>,
    ) -> Arc<Self> {
        let attach = client.attachment();
        // 同一 MCP 会话继续用原接纳上下文。物理链路重新附着时，Host 会签发新令牌；
        // 换用它会使同一个 requestId 成为新操作。
        let request_context = previous
            .filter(|origin| {
                let original = origin.client.attachment();
                original.host_id == attach.host_id
                    && original.instance_epoch == attach.instance_epoch
                    && original.actor_id == attach.actor_id
            })
            .map_or_else(
                || attach.request_context.clone(),
                |origin| origin.request_context.clone(),
            );
        let client = Arc::new(client);
        let healthy = Arc::new(AtomicBool::new(true));
        let source = client.clone();
        let health = healthy.clone();
        // 每条物理连接只有一个事件拥有者；正文不进入无限工具返回。
        let pump = tokio::spawn(async move {
            while health.load(Ordering::Acquire) {
                match source.next_event().await {
                    Ok(Some(frame)) => {
                        if !health.load(Ordering::Acquire) {
                            break;
                        }
                        if let IpcMessage::CatalogChanged {
                            catalog_version,
                            visibility_token,
                        } = frame.body
                        {
                            let current = Some((catalog_version, visibility_token));
                            if *changes.borrow() != current {
                                changes.send_replace(current);
                            }
                        }
                    }
                    _ => break,
                }
            }
            health.store(false, Ordering::Release);
        });
        Arc::new(Self {
            client,
            request_context,
            healthy,
            pump,
            raw: Mutex::new(None),
            derived: Mutex::new(None),
            raw_ids: Arc::new(StdMutex::new(HashSet::new())),
        })
    }
    async fn raw_link(&self, derived: bool) -> HostResult<Arc<RawLink>> {
        let slot = if derived { &self.derived } else { &self.raw };
        let mut slot = slot.lock().await;
        if let Some(raw) = &*slot {
            return Ok(raw.clone());
        }
        // 一个控制连接只允许一个 Raw 附接；派生分页使用同身份的独立连接对。
        let control = if derived {
            let attached = self.client.reconnect().await?;
            let origin = self.client.attachment();
            let actual = attached.attachment();
            if actual.host_id != origin.host_id
                || actual.instance_epoch != origin.instance_epoch
                || actual.actor_id != origin.actor_id
            {
                self.healthy.store(false, Ordering::Release);
                return Err(HostError::new(
                    "EPOCH_MISMATCH",
                    "Derived connection identity changed",
                ));
            }
            Arc::new(attached)
        } else {
            self.client.clone()
        };
        let client = Arc::new(control.connect_raw().await?);
        let source = client.clone();
        let ids = self.raw_ids.clone();
        let pump = tokio::spawn(async move {
            loop {
                tokio::select! {
                    result = source.next_event() => {
                        let Ok(Some(frame)) = result else { break };
                        if let IpcMessage::SubscriptionEnded { subscription_id, .. } = frame.body {
                            ids.lock().expect("subscription mutex").remove(&subscription_id);
                        }
                    }
                    result = control.next_event(), if derived => {
                        if !matches!(result, Ok(Some(_))) { break; }
                    }
                }
            }
        });
        let link = Arc::new(RawLink { client, pump });
        *slot = Some(link.clone());
        Ok(link)
    }
}
impl Drop for Connection {
    fn drop(&mut self) {
        self.pump.abort();
    }
}
impl Drop for RawLink {
    fn drop(&mut self) {
        self.pump.abort();
    }
}
impl Drop for Bridge {
    fn drop(&mut self) {
        if let Some(task) = self
            .legacy_notifier
            .get_mut()
            .expect("notifier mutex")
            .take()
        {
            task.abort();
        }
    }
}

impl ServerHandler for McpBridge {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(
            ServerCapabilities::builder()
                .enable_tools()
                .enable_tool_list_changed()
                .build(),
        )
    }
    async fn initialize(
        &self,
        request: InitializeRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<InitializeResult, ErrorData> {
        context.peer.set_peer_info(request.clone());
        let negotiated = self.negotiate_initialize(&request)?;
        // 初始化即建立 Host 授权目录 watch，不等待调用方首次 tools/list。
        self.catalog_page(None).await.map_err(protocol_error)?;
        Ok(negotiated)
    }
    async fn discover(
        &self,
        _context: RequestContext<RoleServer>,
    ) -> Result<DiscoverResult, ErrorData> {
        // 新协议没有 initialize；发现握手也先建立同一 Host 目录 watch。
        self.catalog_page(None).await.map_err(protocol_error)?;
        Ok(DiscoverResult::from_server_info(
            self.supported_protocol_versions().into_owned(),
            self.get_info(),
        ))
    }
    async fn list_tools(
        &self,
        request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let page = self
            .catalog_page(request.and_then(|p| p.cursor))
            .await
            .map_err(protocol_error)?;
        let mut names = HashSet::new();
        let tools = page
            .items
            .iter()
            .map(|spec| {
                let tool = catalog::tool(spec)?;
                if !names.insert(tool.name.clone()) {
                    return Err(ambiguous_tool());
                }
                Ok(tool)
            })
            .collect::<HostResult<Vec<_>>>()
            .map_err(protocol_error)?;
        let mut result = ListToolsResult::with_all_items(tools)
            .with_ttl_ms(0)
            .with_cache_scope(CacheScope::Private);
        result.next_cursor = page.next_page_token;
        Ok(result)
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let input = serde_json::from_value::<ToolInput>(Value::Object(
            request.arguments.unwrap_or_default(),
        ));
        let execute = async {
            let connection = self.connection().await?;
            // 随包工具在启动时分批注册。仅在调用前重读一次完整目录，绝不重放业务请求。
            let resolved = match Self::resolve_tool_on(&connection, &request.name).await {
                Err(error) if error.code == "CATALOG_CHANGED" => {
                    Self::resolve_tool_on(&connection, &request.name).await
                }
                result => result,
            };
            let Some(spec) = resolved? else {
                return Ok(None);
            };
            Self::execute_on(&connection, &spec, input.map_err(|_| invalid())?)
                .await
                .map(Some)
        };
        let result = tokio::select! {
            biased;
            () = context.ct.cancelled() => Err(HostError::new("CANCELLED", "MCP request waiting was cancelled")),
            result = execute => result,
        };
        Ok(match result {
            Ok(Some(value)) => CallToolResult::structured(value),
            Ok(None) => {
                return Err(ErrorData::new(
                    ErrorCode::METHOD_NOT_FOUND,
                    "Unknown Host tool",
                    None,
                ));
            }
            Err(error) => CallToolResult::error(vec![ContentBlock::text(
                serde_json::to_string(&error).expect("HostError JSON"),
            )]),
        }
        .into())
    }
    fn accepted_subscription_filter(
        &self,
        requested: &SubscriptionFilter,
    ) -> Option<SubscriptionFilter> {
        let mut accepted = SubscriptionFilter::default();
        accepted.tools_list_changed = requested.tools_list_changed;
        Some(accepted)
    }
    async fn listen(&self, context: SubscriptionContext) -> Result<(), ErrorData> {
        let mut changes = self.inner.changes.subscribe();
        self.catalog_page(None).await.map_err(protocol_error)?;
        let dirty = changes.borrow_and_update().is_some();
        if dirty && context.accepted().tools_list_changed == Some(true) {
            context
                .sink()
                .notify_tool_list_changed()
                .await
                .map_err(|_| {
                    ErrorData::internal_error("Tool notification delivery failed", None)
                })?;
        }
        loop {
            tokio::select! {
                () = context.cancelled() => return Ok(()),
                changed = changes.changed() => {
                    if changed.is_err() { return Ok(()); }
                    if context.accepted().tools_list_changed == Some(true) {
                        context.sink().notify_tool_list_changed().await.map_err(|_|ErrorData::internal_error("Tool notification delivery failed",None))?;
                    }
                }
            }
        }
    }
    async fn on_initialized(&self, context: NotificationContext<RoleServer>) {
        if !context
            .peer
            .peer_info()
            .is_some_and(|info| info.protocol_version.as_str() < "2026-07-28")
        {
            return;
        }
        let mut changes = self.inner.changes.subscribe();
        let peer = context.peer;
        let task = tokio::spawn(async move {
            let dirty = changes.borrow_and_update().is_some();
            if dirty && peer.notify_tool_list_changed().await.is_err() {
                return;
            }
            while changes.changed().await.is_ok() {
                if peer.notify_tool_list_changed().await.is_err() {
                    break;
                }
            }
        });
        if let Some(previous) = self
            .inner
            .legacy_notifier
            .lock()
            .expect("notifier mutex")
            .replace(task)
        {
            previous.abort();
        }
    }
}

fn query(client: &HostClient, spec: &ActionSpec, input: ToolInput) -> Query {
    let attach = client.attachment();
    Query {
        protocol_version: attach.protocol_version,
        host_id: attach.host_id.clone(),
        instance_epoch: attach.instance_epoch,
        actor_id: attach.actor_id.clone(),
        request_id: input.request_id.unwrap_or_else(new_request_id),
        action_id: spec.action_id.clone(),
        target: input.target,
        params: input.params,
        reveal_target: spec.reveal_target.clone(),
    }
}
fn invalid() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Invalid Host tool parameters or response",
    )
}
fn ambiguous_tool() -> HostError {
    HostError::new(
        "PROTOCOL_ERROR",
        "Host catalog has ambiguous MCP tool names",
    )
}
fn protocol_error(error: HostError) -> ErrorData {
    ErrorData::invalid_params(error.message.clone(), serde_json::to_value(error).ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::ready;

    #[tokio::test]
    async fn first_page_restarts_only_for_transient_catalog_changes() {
        let mut attempts = 0;
        let page = first_catalog_page(|| {
            attempts += 1;
            ready(if attempts < 3 {
                Err(HostError::new("CATALOG_CHANGED", "changing"))
            } else {
                Ok("current")
            })
        })
        .await
        .unwrap();
        assert_eq!(page, "current");
        assert_eq!(attempts, 3);

        for (code, expected) in [
            ("CATALOG_CHANGED", 4),
            ("PERMISSION_DENIED", 1),
            ("HOST_CLOSING", 1),
        ] {
            let mut attempts = 0;
            let error = first_catalog_page(|| {
                attempts += 1;
                ready(Err::<(), _>(HostError::new(code, "failure")))
            })
            .await
            .unwrap_err();
            assert_eq!(error.code, code);
            assert_eq!(attempts, expected);
        }
    }
}
