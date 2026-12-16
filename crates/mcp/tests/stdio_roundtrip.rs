use rmcp::{
    ClientHandler, ClientLifecycleMode, ClientServiceExt, ServiceExt,
    model::{CallToolRequestParams, PaginatedRequestParams},
    transport::TokioChildProcess,
};
use serial_workbench_client::{ConnectOptions, HostClient};
use serial_workbench_core::*;
use serial_workbench_host::{
    Host,
    clock::SystemClock,
    device::{TransportOpener, virtual_backend::VirtualTransport},
    ipc::HostServer,
};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::{mpsc, oneshot};

async fn virtual_host(server: &HostServer) -> Host {
    Host::with_runtime(
        server.store(),
        server.auth(),
        Arc::new(SystemClock::new().unwrap()),
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await
    .unwrap()
}

async fn all_tools(sdk: &rmcp::Peer<rmcp::RoleClient>) -> (Vec<rmcp::model::Tool>, Option<String>) {
    try_all_tools(sdk).await.unwrap()
}

async fn try_all_tools(
    sdk: &rmcp::Peer<rmcp::RoleClient>,
) -> Result<(Vec<rmcp::model::Tool>, Option<String>), rmcp::ServiceError> {
    let mut page = sdk.list_tools(None).await?;
    let first_cursor = page.next_cursor.clone();
    let mut tools = Vec::new();
    let mut names = std::collections::HashSet::new();
    let mut cursors = std::collections::HashSet::new();
    loop {
        assert!(!page.tools.is_empty());
        for tool in page.tools {
            assert!(names.insert(tool.name.clone()), "duplicate {}", tool.name);
            assert!(
                tool.input_schema.contains_key("properties"),
                "{}",
                tool.name
            );
            assert!(tool.output_schema.is_some(), "{}", tool.name);
            tools.push(tool);
        }
        let Some(cursor) = page.next_cursor else {
            break;
        };
        assert!(cursors.insert(cursor.clone()));
        page = sdk
            .list_tools(Some(
                PaginatedRequestParams::default().with_cursor(Some(cursor)),
            ))
            .await?;
    }
    Ok((tools, first_cursor))
}

async fn check_host_catalog(
    sdk: &rmcp::Peer<rmcp::RoleClient>,
    target: &Target,
    tools: &[rmcp::model::Tool],
) {
    // 独立按不同页长读取同一身份的 Host 目录，核对工具顺序和完整性。
    let mut token = None;
    let mut version = None;
    let mut listed = tools.iter();
    loop {
        let params = CatalogListParams {
            page_size: 75.into(),
            page_token: token,
            catalog_version: version,
        };
        let args = serde_json::json!({"target": target, "params": params});
        let result = sdk
            .call_tool(
                CallToolRequestParams::new("swb_catalog_x2E_list")
                    .with_arguments(args.as_object().unwrap().clone()),
            )
            .await
            .unwrap();
        let page: CatalogListResult =
            serde_json::from_value(result.structured_content.unwrap()).unwrap();
        version = Some(page.catalog_version);
        for item in page.items {
            let tool = listed.next().expect("missing MCP tool");
            assert_eq!(
                tool.description
                    .as_deref()
                    .unwrap()
                    .split_once(". ")
                    .unwrap()
                    .0,
                item.action_id.as_str()
            );
        }
        token = page.next_page_token;
        if token.is_none() {
            break;
        }
    }
    assert!(listed.next().is_none());
}

struct Notifications(mpsc::Sender<()>);
impl ClientHandler for Notifications {
    async fn on_tool_list_changed(
        &self,
        _context: rmcp::service::NotificationContext<rmcp::RoleClient>,
    ) {
        let _ = self.0.try_send(());
    }
}

async fn changed(
    subscription: &mut Option<rmcp::service::Subscription>,
    legacy: &mut mpsc::Receiver<()>,
) {
    match subscription {
        Some(subscription) => {
            let event = subscription.next().await.unwrap().unwrap();
            assert!(matches!(
                event,
                rmcp::model::ServerNotification::ToolListChangedNotification(_)
            ));
        }
        None => legacy.recv().await.unwrap(),
    }
}

fn id(value: &str) -> Id {
    Id::try_from(value).unwrap()
}

async fn tool(
    sdk: &rmcp::Peer<rmcp::RoleClient>,
    action: &str,
    target: &Target,
    params: serde_json::Value,
    request_id: Option<&RequestId>,
) -> rmcp::model::CallToolResult {
    let mut input = serde_json::json!({"target":target,"params":params});
    if let Some(request_id) = request_id {
        input["requestId"] = serde_json::to_value(request_id).unwrap();
    }
    tool_input(sdk, action, input).await
}

async fn tool_input(
    sdk: &rmcp::Peer<rmcp::RoleClient>,
    action: &str,
    input: serde_json::Value,
) -> rmcp::model::CallToolResult {
    let mut name = String::from("swb_");
    for byte in action.bytes() {
        if byte.is_ascii_alphanumeric() {
            name.push(char::from(byte));
        } else {
            use std::fmt::Write;
            write!(name, "_x{byte:02X}_").unwrap();
        }
    }
    sdk.call_tool(
        CallToolRequestParams::new(name).with_arguments(input.as_object().unwrap().clone()),
    )
    .await
    .unwrap_or_else(|error| panic!("{action}: {error:?}"))
}

async fn settled(
    sdk: &rmcp::Peer<rmcp::RoleClient>,
    target: &Target,
    operation: &Operation,
) -> Operation {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let result = tool(
                sdk,
                "operation.get",
                target,
                serde_json::json!({"operationId":operation.operation_id}),
                None,
            )
            .await;
            assert_ne!(result.is_error, Some(true), "{result:?}");
            let result: OperationResult =
                serde_json::from_value(result.structured_content.unwrap()).unwrap();
            if !matches!(
                result.operation.state,
                OperationState::Queued | OperationState::Running | OperationState::CancelRequested
            ) {
                return result.operation;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn named_mcp_activity_retains_start_order_and_reuses_query_identity() {
    let directory = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let mut server = HostServer::bind(directory.path()).await.unwrap();
    let auth = server.auth();
    let control = serial_workbench_client::read_user_control_credential(directory.path()).unwrap();
    let operator = auth
        .authenticate_user_control(&id("test-local-user"), &control)
        .unwrap();
    let store = server.store();
    let host_id = store.identity().unwrap().host_id;
    let host = virtual_host(&server).await;
    let (stop, done) = oneshot::channel();
    let handler = host.clone();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(handler), async {
                let _ = done.await;
            })
            .await
    });
    let mut clients = Vec::new();
    for name in ["bench-primary", "bench-secondary"] {
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_serial-workbench-mcp"));
        command
            .arg("--profile")
            .arg(directory.path())
            .args(["--client-id", name]);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000);
        clients.push(
            ().serve(TokioChildProcess::new(command).unwrap())
                .await
                .unwrap(),
        );
    }
    let first = clients[0].peer();
    let second = clients[1].peer();
    let host_target = Target {
        id: host_id.clone(),
        host_id,
        kind: ResourceKind::try_from("host").unwrap(),
        session_id: None,
        session_epoch: None,
    };
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: id("bench-primary"),
            permissions: vec!["device.modify".into()],
            targets: vec![host_target.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let select_id = RequestId::try_from("7b1190a9-9034-402a-ac68-9f5acfa41f6d").unwrap();
    let open_id = RequestId::try_from("6b1190a9-9034-402a-ac68-9f5acfa41f6d").unwrap();
    let device = Target {
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
        ..host_target.clone()
    };
    let open_params = serde_json::json!({"configuration": SerialConfiguration::default()});
    let opened = tool(
        first,
        "device.open",
        &device,
        open_params.clone(),
        Some(&open_id),
    )
    .await;
    let operation: Operation = serde_json::from_value(opened.structured_content.unwrap()).unwrap();
    let settled = settled(first, &host_target, &operation).await;
    let Some(ActionResult::Opened(session)) = settled.result else {
        panic!("{settled:?}");
    };
    let target = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: session.session_id.clone(),
        session_id: Some(session.session_id.clone()),
        session_epoch: Some(session.session_epoch),
        ..host_target.clone()
    };
    for client in [first, second, first] {
        let queried = tool(
            client,
            "session.get",
            &target,
            serde_json::json!({}),
            Some(&select_id),
        )
        .await;
        assert_ne!(queried.is_error, Some(true), "{queried:?}");
    }
    let retried = tool(first, "device.open", &device, open_params, Some(&open_id)).await;
    let retried: Operation = serde_json::from_value(retried.structured_content.unwrap()).unwrap();
    assert_eq!(retried.operation_id, operation.operation_id);

    let snapshot = host
        .projections()
        .snapshot(&operator, &id("host.activity"))
        .await
        .unwrap();
    let snapshot: ActivitySnapshot =
        serde_json::from_value(serde_json::to_value(snapshot.state).unwrap()).unwrap();
    let [opened, selected, other] = snapshot.items.as_slice() else {
        panic!("{snapshot:?}");
    };
    assert_eq!(opened.operation_id.as_ref(), Some(&operation.operation_id));
    assert_eq!(opened.mcp_client_id.as_ref(), Some(&id("bench-primary")));
    assert_eq!(selected.actor_id, opened.actor_id);
    assert_eq!(selected.observations, 2.into());
    assert_eq!(
        selected.reveal_target.session_id.as_ref(),
        Some(&session.session_id)
    );
    assert_eq!(selected.target, target);
    assert_eq!(other.mcp_client_id.as_ref(), Some(&id("bench-secondary")));
    assert_ne!(other.actor_id, selected.actor_id);
    assert_eq!(other.observations, 1.into());
    for client in clients {
        client.cancel().await.unwrap();
    }
    let _ = stop.send(());
    running.await.unwrap().unwrap();
}

#[derive(Clone)]
struct StdioTools {
    peer: rmcp::Peer<rmcp::RoleClient>,
    host: Target,
}

impl StdioTools {
    async fn submit(
        &self,
        target: &Target,
        action: &str,
        params: serde_json::Value,
        revision: Option<U64>,
    ) -> Operation {
        let mut input = serde_json::json!({"target":target,"params":params});
        if let Some(revision) = revision {
            input["expectedRevision"] = serde_json::json!(revision);
        }
        let result = tool_input(&self.peer, action, input).await;
        assert_ne!(result.is_error, Some(true), "{result:?}");
        let accepted: Operation =
            serde_json::from_value(result.structured_content.unwrap()).unwrap();
        assert_eq!(accepted.action_id.as_str(), action);
        assert_eq!(&accepted.target, target);
        accepted
    }

    async fn wait(&self, accepted: &Operation) -> Operation {
        let done = settled(&self.peer, &self.host, accepted).await;
        assert_eq!(done.operation_id, accepted.operation_id);
        assert_eq!(done.action_id, accepted.action_id);
        assert_eq!(done.target, accepted.target);
        done
    }

    async fn invoke(
        &self,
        target: &Target,
        action: &str,
        params: serde_json::Value,
        revision: Option<U64>,
    ) -> Operation {
        let accepted = self.submit(target, action, params, revision).await;
        self.wait(&accepted).await
    }

    async fn snapshot(&self, session: &Target) -> SessionSnapshot {
        let result = tool(
            &self.peer,
            "session.get",
            session,
            serde_json::json!({}),
            None,
        )
        .await;
        assert_ne!(result.is_error, Some(true), "{result:?}");
        let snapshot: SessionSnapshot =
            serde_json::from_value(result.structured_content.unwrap()).unwrap();
        assert_eq!(snapshot.session_id, session.id);
        assert_eq!(Some(snapshot.session_epoch), session.session_epoch);
        snapshot
    }
}

#[tokio::test]
#[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_mcp_protocol_draft_roundtrip() {
    with_virtual_session(
        VirtualBackend::Bundled,
        vec!["device.modify".into(), "content.read".into()],
        check_protocol_draft,
    )
    .await;
}

async fn check_protocol_draft(tools: StdioTools, session: Target, _: U64) {
    let definition = r#"{"version":"1","byteLength":2,"fields":[{"id":"rpm","kind":"integer","byteOffset":0,"width":2,"order":"big","signed":false}]}"#;
    let params =
        serde_json::json!({"definition":definition,"definitionFormat":"json","bytesBase64":"ACo="});
    let operation = tools
        .invoke(
            &session,
            "swb.reference.fields.decode",
            params.clone(),
            None,
        )
        .await;
    assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
    assert!(matches!(operation.result, Some(ActionResult::Reference(_))));
    let input = tool(
        &tools.peer,
        "operation.input",
        &tools.host,
        serde_json::json!({"operationId":operation.operation_id}),
        None,
    )
    .await;
    assert_eq!(
        input.structured_content,
        Some(serde_json::json!({"kind":"protocol_draft","value":params}))
    );
}

enum VirtualBackend {
    Injected(TransportOpener),
    Bundled,
}

async fn with_virtual_session<F: Future<Output = ()> + Send + 'static>(
    backend: VirtualBackend,
    permissions: Vec<String>,
    check: impl FnOnce(StdioTools, Target, U64) -> F + Send + 'static,
) {
    let directory = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let mut server = HostServer::bind(directory.path()).await.unwrap();
    let auth = server.auth();
    let control = serial_workbench_client::read_user_control_credential(directory.path()).unwrap();
    let operator = auth
        .authenticate_user_control(&id("test-local-user"), &control)
        .unwrap();
    let host_id = server.store().identity().unwrap().host_id;
    let host_target = Target {
        id: host_id.clone(),
        host_id,
        kind: ResourceKind::try_from("host").unwrap(),
        session_id: None,
        session_epoch: None,
    };
    let bundled = matches!(backend, VirtualBackend::Bundled);
    let host = match backend {
        VirtualBackend::Injected(opener) => Host::with_runtime(
            server.store(),
            auth.clone(),
            Arc::new(SystemClock::new().unwrap()),
            Arc::new(move |device, config| {
                assert_eq!(device.as_str(), "virtual:echo");
                opener(device, config)
            }),
        )
        .await
        .unwrap(),
        VirtualBackend::Bundled => {
            use serial_workbench_host::node_runtime::{NodeRuntimeLimits, verify_node_runtime};
            let root =
                std::path::PathBuf::from(std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").unwrap());
            let runtime = verify_node_runtime(
                &root,
                &NodeRuntimeLimits::default(),
                &std::sync::atomic::AtomicBool::new(false),
            )
            .unwrap();
            let startup =
                serial_workbench_ipc::startup_config::resolve(Some(directory.path().into()))
                    .unwrap();
            Host::with_bundled_virtual_devices(
                server.store(),
                auth.clone(),
                startup.snapshot(),
                runtime,
            )
            .await
            .unwrap()
        }
    };
    let (stop, done) = oneshot::channel();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = done.await;
            })
            .await
    });
    let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_serial-workbench-mcp"));
    command
        .arg("--profile")
        .arg(directory.path())
        .args(["--client-id", "line-control"]);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let sdk = ().serve(TokioChildProcess::new(command).unwrap()).await.unwrap();
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: id("line-control"),
            permissions,
            targets: vec![host_target.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let tools = StdioTools {
        peer: sdk.peer().clone(),
        host: host_target.clone(),
    };
    let checked = tokio::spawn(async move {
        if bundled {
            // Host 已接纳连接时，随包动作可能仍在异步登记。
            tokio::time::timeout(Duration::from_secs(30), async {
                loop {
                    match try_all_tools(&tools.peer).await {
                        Ok((catalog, _)) => {
                            if catalog.iter().any(|tool| {
                                tool.name == "swb_swb_x2E_reference_x2E_fields_x2E_decode"
                            }) {
                                break;
                            }
                        }
                        Err(rmcp::ServiceError::McpError(error))
                            if error
                                .data
                                .as_ref()
                                .is_some_and(|value| value["code"] == "CATALOG_CHANGED") => {}
                        Err(error) => panic!("catalog: {error:?}"),
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            })
            .await
            .expect("bundled field decoder did not register");
        }
        let device = Target {
            kind: ResourceKind::try_from("device").unwrap(),
            id: id("virtual:echo"),
            ..host_target.clone()
        };
        let open = tools
            .invoke(
                &device,
                "device.open",
                serde_json::json!({"configuration":SerialConfiguration::default()}),
                None,
            )
            .await;
        assert_eq!(open.state, OperationState::Succeeded, "{open:?}");
        let Some(ActionResult::Opened(opened)) = open.result else {
            panic!("{open:?}");
        };
        let session = Target {
            kind: ResourceKind::try_from("session").unwrap(),
            id: opened.session_id.clone(),
            session_id: Some(opened.session_id),
            session_epoch: Some(opened.session_epoch),
            ..host_target.clone()
        };
        check(tools.clone(), session.clone(), opened.revision).await;
        let closed = tools
            .invoke(&session, "session.close", serde_json::json!({}), None)
            .await;
        assert_eq!(closed.state, OperationState::Succeeded, "{closed:?}");
    })
    .await;
    sdk.cancel().await.unwrap();
    let _ = stop.send(());
    running.await.unwrap().unwrap();
    checked.unwrap();
}

#[tokio::test]
async fn sdk_stdio_virtual_line_control_reports_readback_conflict_and_recovery() {
    with_virtual_session(
        VirtualBackend::Injected(serial_workbench_host::device::DeviceService::virtual_opener()),
        vec!["device.modify".into()],
        |tools, session, mut revision| async move {
            // 两次硬件流控分别占用一条线，另一条可置位。关闭流控后两条都可复位。
            for (flow_control, owned, value) in [
                (FlowControl::RtsCts, Some(ControlLine::Rts), true),
                (FlowControl::DsrDtr, Some(ControlLine::Dtr), true),
                (FlowControl::None, None, false),
            ] {
                let requested = SerialConfiguration {
                    flow_control,
                    ..Default::default()
                };
                let applied = tools
                    .invoke(
                        &session,
                        "session.configure",
                        serde_json::json!({"requested":requested}),
                        Some(revision),
                    )
                    .await;
                assert_eq!(applied.state, OperationState::Succeeded, "{applied:?}");
                let Some(ActionResult::Configuration(config)) = applied.result else {
                    panic!("Missing configuration receipt");
                };
                assert_eq!(
                    serde_json::json!(config.readback),
                    serde_json::json!(requested)
                );
                revision = config.revision;
                for line in [ControlLine::Dtr, ControlLine::Rts] {
                    let op = tools
                        .invoke(
                            &session,
                            "session.control",
                            serde_json::json!({"line":line,"value":value}),
                            None,
                        )
                        .await;
                    if owned == Some(line) {
                        assert_eq!(op.state, OperationState::Failed, "{op:?}");
                        assert_eq!(op.error.unwrap().code, "CONTROL_CONFLICT");
                        assert!(op.result.is_none());
                    } else {
                        assert_eq!(op.state, OperationState::Succeeded, "{op:?}");
                        assert_eq!(
                            op.result,
                            Some(ActionResult::Control(ControlReceipt {
                                line,
                                requested: value,
                                status: ControlStatus::Confirmed,
                                actual: Some(value),
                            }))
                        );
                    }
                }
            }
        },
    )
    .await;
}

#[derive(Debug, PartialEq, Eq)]
enum EchoEffect {
    Configure,
    Control,
    Write(Vec<u8>),
}

type ConfigurationGate = (oneshot::Sender<()>, std::sync::mpsc::Receiver<()>);

fn observed_echo(
    gate: Option<ConfigurationGate>,
) -> (TransportOpener, Arc<Mutex<Vec<EchoEffect>>>) {
    use std::sync::atomic::AtomicBool;

    struct ObservedEcho {
        echo: VirtualTransport,
        gate: Option<ConfigurationGate>,
        effects: Arc<Mutex<Vec<EchoEffect>>>,
    }

    impl Transport for ObservedEcho {
        fn configure(
            &mut self,
            requested: &SerialConfiguration,
        ) -> BackendResult<ConfigApplication> {
            self.effects.lock().unwrap().push(EchoEffect::Configure);
            let Some((entered, release)) = self.gate.take() else {
                return self.echo.configure(requested);
            };
            // 波特率已生效，校验位保持原值。暂缓交付读回结果，让 MCP 在此期间请求取消。
            let mut result = self.echo.configure(&SerialConfiguration {
                parity: Parity::None,
                ..requested.clone()
            })?;
            result
                .fields
                .iter_mut()
                .find(|field| field.field == "parity")
                .unwrap()
                .status = FieldStatus::Rejected;
            let _ = entered.send(());
            // 断言失败时发送端随检查任务一起释放，后端不会一直等待。
            let _ = release.recv_timeout(Duration::from_secs(15));
            Ok(result)
        }

        fn begin_write(
            &mut self,
            bytes: WritePayload,
            wait: Duration,
            cancelled: Arc<AtomicBool>,
            closing: Arc<AtomicBool>,
        ) -> BackendResult<Box<dyn PendingWrite>> {
            self.effects
                .lock()
                .unwrap()
                .push(EchoEffect::Write(bytes.to_vec()));
            self.echo.begin_write(bytes, wait, cancelled, closing)
        }
        fn capabilities(&self) -> TransportCapabilities {
            self.echo.capabilities()
        }
        fn read(&mut self, limit: usize, wait: Duration) -> BackendResult<ReadBlock> {
            self.echo.read(limit, wait)
        }
        fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult> {
            if !matches!(
                command,
                ControlCommand::QueueStatus | ControlCommand::ModemStatus
            ) {
                self.effects.lock().unwrap().push(EchoEffect::Control);
            }
            self.echo.control(command)
        }
        fn begin_drain(&mut self, request: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
            self.echo.begin_drain(request)
        }
        fn close(&mut self) -> BackendResult<()> {
            self.echo.close()
        }
    }

    let effects = Arc::new(Mutex::new(Vec::new()));
    let open = Mutex::new(Some((gate, effects.clone())));
    let opener: TransportOpener = Arc::new(move |_, config| {
        let (gate, effects) = open.lock().unwrap().take().expect("unexpected second open");
        Ok(Box::new(ObservedEcho {
            echo: VirtualTransport::new(config.clone()),
            gate,
            effects,
        }))
    });
    (opener, effects)
}

#[tokio::test]
async fn sdk_stdio_cancel_during_partial_configuration_preserves_readback_and_blocks_tx() {
    use EchoEffect::{Configure, Write};
    use serde_json::json;

    let (entered, applying) = oneshot::channel();
    let (resume, release) = std::sync::mpsc::channel();
    let (opener, effects) = observed_echo(Some((entered, release)));
    with_virtual_session(
        VirtualBackend::Injected(opener),
        vec!["device.modify".into(), "content.read".into()],
        move |tools, session, revision| async move {
            let actual = SerialConfiguration {
                baud_rate: PositiveU64::try_from(U64::from(57600)).unwrap(),
                ..Default::default()
            };
            let requested = SerialConfiguration { parity: Parity::Even, ..actual.clone() };
            let accepted = tools.submit(&session, "session.configure", json!({"requested":requested}), Some(revision)).await;
            tokio::time::timeout(Duration::from_secs(5), applying).await.unwrap().unwrap();
            let target = Target {
                kind: ResourceKind::try_from("operation").unwrap(),
                id: accepted.operation_id.clone(),
                ..tools.host.clone()
            };
            let cancel = tools.invoke(&target, "operation.cancel", json!({"reason":"user"}), None).await;
            assert_eq!(cancel.state, OperationState::Succeeded, "{cancel:?}");
            assert_eq!(cancel.result, Some(ActionResult::CancellationRequested(CancellationResult {
                operation_id: accepted.operation_id.clone(),
                state: OperationState::CancelRequested,
            })));
            resume.send(()).unwrap();
            let finished = tools.wait(&accepted).await;
            assert_eq!(finished.state, OperationState::Succeeded, "{finished:?}");
            let Some(ActionResult::Configuration(receipt)) = finished.result else {
                panic!("Expected partial configuration receipt");
            };
            assert_eq!(receipt.requested, requested);
            assert_eq!(json!(receipt.readback), json!(actual));
            for (key, status) in [("parity", FieldStatus::Rejected), ("baudRate", FieldStatus::Applied)] {
                let field = receipt.fields.iter().find(|field| field.field == key).unwrap();
                assert_eq!(field.status, status);
                assert_eq!(field.actual.as_ref(), receipt.readback.get(key));
            }
            assert_eq!(receipt.tx_gate, TxGate::ConfigurationPending);
            assert!(receipt.revision > revision);
            let pending = tools.snapshot(&session).await;
            assert_eq!(pending.tx_gate, TxGate::ConfigurationPending);
            assert_eq!(pending.configuration_revision, receipt.revision);
            assert_eq!(pending.configuration, SerialConfiguration::default());
            let tx = json!({"bytesBase64":"T0s=","writeWaitMs":"1000"});
            let blocked = tools.invoke(&session, "session.tx", tx.clone(), None).await;
            let Some(ActionResult::Tx(rejected)) = blocked.result else {
                panic!("Expected rejected TX receipt");
            };
            assert_eq!(rejected.outcome, TxOutcome::Rejected);
            assert_eq!(rejected.backend_error.unwrap().code, "CONFIGURATION_PENDING");
            assert_eq!(effects.lock().unwrap().as_slice(), &[Configure]);

            let current = tools.snapshot(&session).await;
            let confirm = tools.invoke(&session, "session.configure", json!({"requested":receipt.readback}), Some(current.revision)).await;
            assert_eq!(confirm.state, OperationState::Succeeded, "{confirm:?}");
            let confirmed = tools.snapshot(&session).await;
            assert!(confirmed.configuration_revision > current.revision);
            assert_eq!(confirmed.configuration, actual);
            assert_eq!(confirmed.tx_gate, TxGate::Ready);
            assert_eq!(effects.lock().unwrap().as_slice(), &[Configure, Configure]);
            let sent = tools.invoke(&session, "session.tx", tx, None).await;
            assert!(matches!(sent.result, Some(ActionResult::Tx(receipt)) if receipt.outcome == TxOutcome::Accepted));
            assert_eq!(effects.lock().unwrap().as_slice(), &[Configure, Configure, Write(b"OK".to_vec())]);
        },
    ).await;
}

#[tokio::test]
async fn sdk_stdio_read_only_blocks_writes_and_controls_until_explicit_release() {
    use serde_json::json;

    let (opener, effects) = observed_echo(None);
    with_virtual_session(
        VirtualBackend::Injected(opener),
        vec!["device.modify".into(), "content.read".into()],
        move |tools, session, revision| async move {
            let lock = tools.invoke(
                &session,
                "session.setReadOnly",
                json!({"readOnly":true}),
                Some(revision),
            ).await;
            assert_eq!(lock.state, OperationState::Succeeded, "{lock:?}");
            let locked = tools.snapshot(&session).await;
            assert!(locked.read_only);
            assert_eq!(locked.revision, revision.checked_next().unwrap());

            let tx = json!({"bytesBase64":"T0s=","writeWaitMs":"1000"});
            let blocked = tools.invoke(&session, "session.tx", tx.clone(), None).await;
            assert_eq!(blocked.state, OperationState::Interrupted, "{blocked:?}");
            let Some(ActionResult::Tx(receipt)) = blocked.result else {
                panic!("Expected rejected TX receipt");
            };
            assert_eq!(receipt.outcome, TxOutcome::Rejected);
            assert_eq!(receipt.backend_error.unwrap().code, "READ_ONLY");
            assert!(receipt.accepted_ranges.is_empty() && receipt.unknown_ranges.is_empty());

            let requested = SerialConfiguration { parity: Parity::Even, ..locked.configuration.clone() };
            for (action, params, expected) in [
                ("session.control", json!({"line":"dtr","value":true}), None),
                ("session.break", json!({"durationMs":"10"}), None),
                ("session.configure", json!({"requested":requested}), Some(locked.revision)),
            ] {
                let rejected = tools.invoke(&session, action, params, expected).await;
                assert_eq!(rejected.state, OperationState::Interrupted, "{rejected:?}");
                assert!(rejected.result.is_none());
                assert_eq!(rejected.error.unwrap().code, "READ_ONLY", "{action}");
            }

            let current = tools.snapshot(&session).await;
            assert_eq!(current, locked);
            assert!(effects.lock().unwrap().is_empty());
            let release = tools.invoke(
                &session,
                "session.setReadOnly",
                json!({"readOnly":false}),
                Some(current.revision),
            ).await;
            assert_eq!(release.state, OperationState::Succeeded, "{release:?}");
            let ready = tools.snapshot(&session).await;
            assert!(!ready.read_only);
            assert_eq!(ready.revision, current.revision.checked_next().unwrap());
            assert!(effects.lock().unwrap().is_empty());
            let sent = tools.invoke(&session, "session.tx", tx, None).await;
            assert!(matches!(sent.result, Some(ActionResult::Tx(receipt)) if receipt.outcome == TxOutcome::Accepted));
            assert_eq!(effects.lock().unwrap().as_slice(), &[EchoEffect::Write(b"OK".to_vec())]);
        },
    ).await;
}

#[tokio::test]
async fn sdk_stdio_queue_timeout_does_not_write_after_exclusive_lease_release() {
    use serde_json::json;

    let (opener, effects) = observed_echo(None);
    with_virtual_session(
        VirtualBackend::Injected(opener),
        vec!["device.modify".into(), "content.read".into()],
        move |tools, session, _| async move {
            // acquire 在持租期间保持运行，以会话读回作为取得租约的依据。
            let owner = tools
                .submit(
                    &session,
                    "lease.acquire",
                    json!({"kind":"exclusive","ttlMs":"30000"}),
                    None,
                )
                .await;
            let lease = tokio::time::timeout(Duration::from_secs(5), async {
                loop {
                    if let Some(lease) = tools.snapshot(&session).await.lease {
                        break lease;
                    }
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .expect("exclusive lease was not published");
            assert_eq!(lease.kind, LeaseKind::Exclusive);
            assert_eq!(lease.state, LeaseState::Active);
            assert_eq!(lease.execution_mode, ExecutionMode::Interactive);
            assert_eq!(lease.owner_operation_id, owner.operation_id);
            assert_eq!(lease.actor_id, owner.actor_id);
            assert_eq!(lease.session_id, session.id);
            assert_eq!(Some(lease.session_epoch), session.session_epoch);

            // 同一操作者不附带 leaseId，仍须按普通发送排队。
            let expired = tools
                .invoke(
                    &session,
                    "session.tx",
                    json!({"bytesBase64":"QQ==","queueWaitMs":"100","writeWaitMs":"1000"}),
                    None,
                )
                .await;
            assert_eq!(expired.actor_id, lease.actor_id);
            assert_eq!(expired.state, OperationState::Interrupted, "{expired:?}");
            let Some(ActionResult::Tx(receipt)) = expired.result else {
                panic!("Expected a rejected TX receipt");
            };
            assert_eq!(receipt.outcome, TxOutcome::Rejected);
            assert_eq!(receipt.backend_error.unwrap().code, "QUEUE_TIMEOUT");
            assert!(receipt.accepted_ranges.is_empty() && receipt.unknown_ranges.is_empty());
            assert_eq!(tools.snapshot(&session).await.lease.as_ref(), Some(&lease));
            assert!(effects.lock().unwrap().is_empty());

            let release = tools
                .invoke(&session, "lease.release", json!({"leaseId":lease.lease_id}), None)
                .await;
            let settled_owner = tools.wait(&owner).await;
            assert_eq!(release.state, OperationState::Succeeded, "{release:?}");
            assert_eq!(settled_owner.state, OperationState::Succeeded, "{settled_owner:?}");
            assert_eq!(release.result, settled_owner.result);
            assert_eq!(release.result, Some(ActionResult::Lease(Lease {
                state: LeaseState::Released,
                ..lease
            })));
            assert!(effects.lock().unwrap().is_empty());

            // 改用不同字节，明确区分新请求与过期项迟到执行。
            let sent = tools
                .invoke(
                    &session,
                    "session.tx",
                    json!({"bytesBase64":"T0s=","writeWaitMs":"1000"}),
                    None,
                )
                .await;
            assert_ne!(sent.operation_id, expired.operation_id);
            assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
            assert!(matches!(sent.result, Some(ActionResult::Tx(receipt)) if receipt.outcome == TxOutcome::Accepted));
            assert_eq!(effects.lock().unwrap().as_slice(), &[EchoEffect::Write(b"OK".to_vec())]);
        },
    ).await;
}

#[tokio::test]
async fn sdk_stdio_virtual_open_tx_raw_read_receipt_and_close() {
    let directory = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let mut server = HostServer::bind(directory.path()).await.unwrap();
    let auth = server.auth();
    let control = serial_workbench_client::read_user_control_credential(directory.path()).unwrap();
    let operator = auth
        .authenticate_user_control(&id("test-local-user"), &control)
        .unwrap();
    let host = virtual_host(&server).await;
    let (stop, done) = oneshot::channel();
    let handler = host.clone();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(handler), async {
                let _ = done.await;
            })
            .await
    });
    // 先建立相同的普通 actor，明确由测试持有的本地用户控制授权。
    let ordinary = HostClient::connect(ConnectOptions::new(
        directory.path().to_path_buf(),
        id("serial-workbench-mcp"),
        ClientKind::Mcp,
    ))
    .await
    .unwrap();
    let host_target = Target {
        host_id: ordinary.attachment().host_id.clone(),
        id: ordinary.attachment().host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        session_id: None,
        session_epoch: None,
    };
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: id("serial-workbench-mcp"),
            permissions: vec!["device.modify".into(), "content.read".into()],
            targets: vec![host_target.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_serial-workbench-mcp"));
    command.arg("--profile").arg(directory.path());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let sdk = ().serve(TokioChildProcess::new(command).unwrap()).await.unwrap();
    let peer = sdk.peer().clone();
    let calls_target = host_target.clone();
    let checked = tokio::spawn(async move {
    let sdk = peer;
    let host_target = calls_target;
    let (listed, _) = all_tools(&sdk).await;
    assert!(
        listed
            .iter()
            .any(|value| value.name == "swb_session_x2E_tx")
    );
    // 同一个入口表覆盖每个可发现工具；不满足领域前置条件时仍返回可读业务结果。
    for entry in &listed {
        let result = sdk
            .call_tool(
                CallToolRequestParams::new(entry.name.clone()).with_arguments(
                    serde_json::json!({"target":host_target,"params":{}})
                        .as_object()
                        .unwrap()
                        .clone(),
                ),
            )
            .await
            .unwrap();
        assert!(
            result.is_error == Some(true) || result.structured_content.is_some(),
            "{}",
            entry.name
        );
    }
    let device = Target {
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
        ..host_target.clone()
    };
    let opened = tool(
        &sdk,
        "device.open",
        &device,
        serde_json::json!({"configuration":SerialConfiguration::default()}),
        None,
    )
    .await;
    assert_ne!(opened.is_error, Some(true), "{opened:?}");
    let accepted: Operation = serde_json::from_value(opened.structured_content.unwrap()).unwrap();
    let operation = settled(&sdk, &host_target, &accepted).await;
    let Some(ActionResult::Opened(opened)) = operation.result else {
        panic!("{operation:?}")
    };
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id.clone()),
        session_epoch: Some(opened.session_epoch),
        ..host_target.clone()
    };
    // 保留设备操作权，正文改为仅按当前会话单独授予。
    let revoke_content = |target: &Target| {
        auth.revoke(&operator, RevokeParams {
            actor_id: ordinary.attachment().actor_id.clone(),
            permissions: vec!["content.read".into()],
            targets: vec![target.clone()],
        }).unwrap();
    };
    revoke_content(&host_target);
    let request_id = RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
    let tx = tool(
        &sdk,
        "session.tx",
        &session,
        serde_json::json!({"bytesBase64":"SGVsbG8=","writeWaitMs":"1000"}),
        Some(&request_id),
    )
    .await;
    assert_ne!(tx.is_error, Some(true), "{tx:?}");
    let accepted: Operation = serde_json::from_value(tx.structured_content.unwrap()).unwrap();
    assert_eq!(accepted.request_id, request_id);
    let params = serde_json::json!({
        "sessionId":session.id,"sessionEpoch":session.session_epoch,
        "startEventSeq":"1","maxEvents":"100","maxBytes":"262144",
    });
    let request = CallToolRequestParams::new("swb_stream_x2E_read").with_arguments(
        serde_json::json!({"target":session,"params":params}).as_object().unwrap().clone(),
    );
    let expect_denied = async || {
        let error = sdk.call_tool(request.clone()).await.unwrap_err();
        let rmcp::ServiceError::McpError(error) = error else { panic!("{error:?}") };
        assert_eq!(error.code, rmcp::model::ErrorCode::METHOD_NOT_FOUND);
        assert!(error.data.is_none());
        for action in ["operation.get", "operation.input"] {
            let result = tool(&sdk, action, &host_target,
                serde_json::json!({"operationId":accepted.operation_id}), None).await;
            assert_eq!(result.is_error, Some(true), "{action}");
            assert!(result.structured_content.is_none());
            let error: HostError = serde_json::from_str(&result.content[0].as_text().unwrap().text).unwrap();
            assert_eq!(error.code, "PERMISSION_DENIED", "{action}");
        }
    };
    expect_denied().await;
    let grant_content = || auth.authorize(&operator, AuthorizeParams {
        client_id: id("serial-workbench-mcp"),
        permissions: vec!["content.read".into()],
        targets: vec![session.clone()],
        expires_at: None,
    }).unwrap();
    grant_content();
    let receipt = settled(&sdk, &host_target, &accepted).await;
    assert!(
        matches!(&receipt.result, Some(ActionResult::Tx(value)) if value.outcome == TxOutcome::Accepted)
    );
    let duplicate = tool(
        &sdk,
        "session.tx",
        &session,
        serde_json::json!({"bytesBase64":"SGVsbG8=","writeWaitMs":"1000"}),
        Some(&request_id),
    )
    .await;
    let duplicate: Operation =
        serde_json::from_value(duplicate.structured_content.unwrap()).unwrap();
    assert_eq!(duplicate.operation_id, accepted.operation_id);
    let read = sdk.call_tool(request.clone()).await.unwrap();
    assert_ne!(read.is_error, Some(true), "{read:?}");
    let read: StreamReadResult = serde_json::from_value(read.structured_content.unwrap()).unwrap();
    let sample = read.events.iter().find(|event| matches!(&event.payload,
        RawPayload::Tx(value) if value.operation_id == accepted.operation_id && value.bytes_base64.as_str() == "SGVsbG8="
    )).expect("Hello TX sample");
    let diagnosis = r#"SWB-DIAG/1 {"cause":"Missing line ending","steps":["Check the terminator in the TX sample"]}"#;
    let note = tool(
        &sdk,
        "session.annotate",
        &session,
        serde_json::json!({"eventSeq":sample.event_seq,"text":diagnosis}),
        None,
    ).await;
    assert_ne!(note.is_error, Some(true), "{note:?}");
    let note: Operation = serde_json::from_value(note.structured_content.unwrap()).unwrap();
    assert!(matches!(
        settled(&sdk, &host_target, &note).await.result,
        Some(ActionResult::SessionAnnotated(value)) if value.event_seq == sample.event_seq
    ));
    let annotations = CallToolRequestParams::new("swb_session_x2E_annotations").with_arguments(
        serde_json::json!({"target":session,"params":{}}).as_object().unwrap().clone(),
    );
    let result = sdk.call_tool(annotations.clone()).await.unwrap();
    assert_ne!(result.is_error, Some(true), "{result:?}");
    let notes: SessionAnnotations = serde_json::from_value(result.structured_content.unwrap()).unwrap();
    assert_eq!(notes.items.len(), 1);
    assert_eq!(notes.items[0].event_seq, sample.event_seq);
    assert_eq!(notes.items[0].actor_id, ordinary.attachment().actor_id);
    assert_eq!(notes.items[0].text, diagnosis);
    revoke_content(&session);
    expect_denied().await;
    let error = sdk.call_tool(annotations).await.unwrap_err();
    let rmcp::ServiceError::McpError(error) = error else { panic!("{error:?}") };
    assert_eq!(error.code, rmcp::model::ErrorCode::METHOD_NOT_FOUND);
    assert!(error.data.is_none());
    let close = tool(&sdk, "session.close", &session, serde_json::json!({}), None).await;
    let close: Operation = serde_json::from_value(close.structured_content.unwrap()).unwrap();
    assert_eq!(
        settled(&sdk, &host_target, &close).await.state,
        OperationState::Succeeded
    );
    // 重新授予本会话的读取权，重启后仍需据此核验原回执。
    grant_content();
    (receipt, accepted, request_id)
    }).await;
    host.shutdown().await.unwrap();
    stop.send(()).unwrap();
    running.await.unwrap().unwrap();
    let (receipt, accepted, request_id) = match checked {
        Ok(result) => result,
        Err(error) => {
            sdk.cancel().await.unwrap();
            panic!("Virtual assertions failed after child cleanup: {error}");
        }
    };
    let mut restarted = HostServer::bind(directory.path()).await.unwrap();
    let restarted_host = virtual_host(&restarted).await;
    let (stop, done) = oneshot::channel();
    let handler = restarted_host.clone();
    let running = tokio::spawn(async move {
        restarted
            .serve_until(Arc::new(handler), async {
                let _ = done.await;
            })
            .await
    });
    let peer = sdk.peer().clone();
    let checked = tokio::spawn(async move {
        let sdk = peer;
        // 已失败的请求不自动重放；接着显式查询原 Operation，允许重新 attach。
        let first = tool(
            &sdk,
            "operation.get",
            &host_target,
            serde_json::json!({"operationId":accepted.operation_id}),
            None,
        )
        .await;
        let recovered = if first.is_error == Some(true) {
            tool(
                &sdk,
                "operation.get",
                &host_target,
                serde_json::json!({"operationId":accepted.operation_id}),
                None,
            )
            .await
        } else {
            first
        };
        assert_ne!(recovered.is_error, Some(true), "{recovered:?}");
        let recovered: OperationResult =
            serde_json::from_value(recovered.structured_content.unwrap()).unwrap();
        assert_eq!(recovered.operation.operation_id, receipt.operation_id);
        assert_eq!(recovered.operation.request_id, request_id);
        assert_eq!(recovered.operation.result, receipt.result);
    })
    .await;
    sdk.cancel().await.unwrap();
    restarted_host.shutdown().await.unwrap();
    stop.send(()).unwrap();
    running.await.unwrap().unwrap();
    checked.unwrap();
}

#[tokio::test]
async fn sdk_tool_changes_follow_this_actor_grants_before_first_tools_list() {
    let legacy = tokio::spawn(assert_tool_changes(ClientLifecycleMode::Initialize)).await;
    let modern = tokio::spawn(assert_tool_changes(ClientLifecycleMode::Discover {
        preferred_versions: vec![rmcp::model::ProtocolVersion::V_2026_07_28],
    }))
    .await;
    legacy.unwrap();
    modern.unwrap();
}

async fn assert_tool_changes(lifecycle: ClientLifecycleMode) {
    let permissions: Vec<String> = [
        "device.modify",
        "content.read",
        "workspace.modify",
        "settings.modify",
        "plugins.manage",
        "code.execute",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    let directory = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let mut server = HostServer::bind(directory.path()).await.unwrap();
    let auth = server.auth();
    let control = serial_workbench_client::read_user_control_credential(directory.path()).unwrap();
    let operator = auth
        .authenticate_user_control(&id("test-local-user"), &control)
        .unwrap();
    let host = virtual_host(&server).await;
    let (stop, done) = oneshot::channel();
    let handler = host.clone();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(handler), async {
                let _ = done.await;
            })
            .await
    });
    let ordinary = HostClient::connect(ConnectOptions::new(
        directory.path().to_path_buf(),
        id("serial-workbench-mcp"),
        ClientKind::Mcp,
    ))
    .await
    .unwrap();
    let target = Target {
        host_id: ordinary.attachment().host_id.clone(),
        id: ordinary.attachment().host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        session_id: None,
        session_epoch: None,
    };
    let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_serial-workbench-mcp"));
    command.arg("--profile").arg(directory.path());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let modern = matches!(&lifecycle, ClientLifecycleMode::Discover { .. });
    let (notifications, mut legacy) = mpsc::channel(8);
    let sdk = Notifications(notifications)
        .serve_with_lifecycle(TokioChildProcess::new(command).unwrap(), lifecycle)
        .await
        .unwrap();
    let mut filter = rmcp::model::SubscriptionFilter::default();
    filter.tools_list_changed = Some(true);
    let mut subscription = if modern {
        Some(sdk.listen(filter).await.unwrap())
    } else {
        None
    };
    // listen 的确认先于 handler 就绪；真实通知作为屏障，避免重启打断初始基线。
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: id("serial-workbench-mcp"),
            permissions: vec!["device.modify".into()],
            targets: vec![target.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    tokio::time::timeout(
        Duration::from_secs(5),
        changed(&mut subscription, &mut legacy),
    )
    .await
    .unwrap();
    let device = Target {
        id: id("virtual:echo"),
        kind: ResourceKind::try_from("device").unwrap(),
        ..target.clone()
    };
    let opened = tool(
        &sdk,
        "device.open",
        &device,
        serde_json::json!({"configuration":SerialConfiguration::default()}),
        None,
    )
    .await;
    assert_ne!(opened.is_error, Some(true), "{opened:?}");
    let seed: Operation = serde_json::from_value(opened.structured_content.unwrap()).unwrap();
    let seed = settled(&sdk, &target, &seed).await;
    assert_eq!(seed.actor_id, ordinary.attachment().actor_id);
    assert_eq!(seed.state, OperationState::Succeeded);
    assert!(
        matches!(&seed.result, Some(ActionResult::Opened(_))),
        "{seed:?}"
    );
    auth.revoke(
        &operator,
        RevokeParams {
            actor_id: ordinary.attachment().actor_id.clone(),
            permissions: vec!["device.modify".into()],
            targets: vec![target.clone()],
        },
    )
    .unwrap();
    tokio::time::timeout(
        Duration::from_secs(5),
        changed(&mut subscription, &mut legacy),
    )
    .await
    .unwrap();
    // 已终态的自身 Operation 可用 metadata 权限取消；Virtual Session 由下方 shutdown 清理。
    let operation_target = Target {
        id: seed.operation_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        ..target.clone()
    };
    let accepted = tool(
        &sdk,
        "operation.cancel",
        &operation_target,
        serde_json::json!({"reason":"user"}),
        None,
    )
    .await;
    assert_ne!(accepted.is_error, Some(true), "{accepted:?}");
    let accepted: Operation = serde_json::from_value(accepted.structured_content.unwrap()).unwrap();
    let original = settled(&sdk, &target, &accepted).await;
    assert_eq!(original.state, OperationState::Succeeded);
    assert!(
        matches!(&original.result, Some(ActionResult::CancellationRequested(result))
            if result.operation_id == seed.operation_id && result.state == OperationState::Succeeded),
        "{original:?}"
    );
    host.shutdown().await.unwrap();
    stop.send(()).unwrap();
    running.await.unwrap().unwrap();

    let mut server = HostServer::bind(directory.path()).await.unwrap();
    let auth = server.auth();
    let operator = auth
        .authenticate_user_control(&id("test-local-user"), &control)
        .unwrap();
    let host = virtual_host(&server).await;
    let (stop, done) = oneshot::channel();
    let handler = host.clone();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(handler), async {
                let _ = done.await;
            })
            .await
    });
    let peer = sdk.peer().clone();
    let checked = tokio::spawn(async move {
        let sdk = peer;
        let first = tool(
            &sdk,
            "operation.get",
            &target,
            serde_json::json!({"operationId":original.operation_id}),
            None,
        )
        .await;
        let recovered = if first.is_error == Some(true) {
            tool(
                &sdk,
                "operation.get",
                &target,
                serde_json::json!({"operationId":original.operation_id}),
                None,
            )
            .await
        } else {
            first
        };
        assert_ne!(recovered.is_error, Some(true), "{recovered:?}");
        let recovered: OperationResult =
            serde_json::from_value(recovered.structured_content.unwrap()).unwrap();
        assert_eq!(recovered.operation.operation_id, original.operation_id);
        assert_eq!(recovered.operation.request_id, original.request_id);
        assert_eq!(recovered.operation.state, original.state);
        assert_eq!(recovered.operation.result, original.result);
        // 恢复后不先调用 tools/list；授予/撤权必须直接唤醒原 MCP 会话。
        assert_eq!(
            sdk.peer_info().unwrap().protocol_version,
            if modern {
                rmcp::model::ProtocolVersion::V_2026_07_28
            } else {
                rmcp::model::ProtocolVersion::LATEST_WITH_INITIALIZE
            }
        );
        let mut subscription = subscription;
        auth.authenticate(&id("unrelated"), None).unwrap();
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: id("unrelated"),
                permissions: vec!["device.modify".into()],
                targets: vec![target.clone()],
                expires_at: None,
            },
        )
        .unwrap();
        assert!(
            tokio::time::timeout(
                Duration::from_millis(200),
                changed(&mut subscription, &mut legacy)
            )
            .await
            .is_err()
        );
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: id("serial-workbench-mcp"),
                permissions: permissions.clone(),
                targets: vec![target.clone()],
                expires_at: None,
            },
        )
        .unwrap();
        tokio::time::timeout(
            Duration::from_secs(5),
            changed(&mut subscription, &mut legacy),
        )
        .await
        .unwrap();
        let (allowed, cursor) = all_tools(&sdk).await;
        let cursor = cursor.expect("full grant must exercise pagination");
        check_host_catalog(&sdk, &target, &allowed).await;
        assert!(allowed.iter().any(|tool| tool.name == "swb_session_x2E_tx"));
        auth.revoke(
            &operator,
            RevokeParams {
                actor_id: ordinary.attachment().actor_id.clone(),
                permissions,
                targets: vec![target.clone()],
            },
        )
        .unwrap();
        tokio::time::timeout(
            Duration::from_secs(5),
            changed(&mut subscription, &mut legacy),
        )
        .await
        .unwrap();
        let stale = sdk
            .list_tools(Some(
                PaginatedRequestParams::default().with_cursor(Some(cursor)),
            ))
            .await
            .unwrap_err();
        let rmcp::ServiceError::McpError(error) = stale else {
            panic!("{stale:?}")
        };
        assert_eq!(error.data.unwrap()["code"], "CATALOG_CHANGED");
        let (denied, _) = all_tools(&sdk).await;
        check_host_catalog(&sdk, &target, &denied).await;
        assert!(!denied.iter().any(|tool| tool.name == "swb_session_x2E_tx"));
        if let Some(subscription) = &mut subscription {
            subscription.cancel().await.unwrap();
        }
    })
    .await;
    sdk.cancel().await.unwrap();
    host.shutdown().await.unwrap();
    stop.send(()).unwrap();
    running.await.unwrap().unwrap();
    checked.unwrap();
}

async fn with_stdio_client<F: Future<Output = ()> + Send + 'static>(
    directory: &std::path::Path,
    mut server: HostServer,
    check: impl FnOnce(rmcp::Peer<rmcp::RoleClient>, HostClient) -> F,
) {
    let host = virtual_host(&server).await;
    let (stop, done) = oneshot::channel();
    let handler = host.clone();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(handler), async {
                let _ = done.await;
            })
            .await
    });
    let client = HostClient::connect(ConnectOptions::new(
        directory.to_path_buf(),
        id("serial-workbench-mcp"),
        ClientKind::Mcp,
    ))
    .await
    .unwrap();
    let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_serial-workbench-mcp"));
    command.arg("--profile").arg(directory);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let transport = TokioChildProcess::new(command).unwrap();
    assert!(transport.id().is_some());
    let sdk = tokio::time::timeout(Duration::from_secs(10), ().serve(transport))
        .await
        .unwrap()
        .unwrap();
    let outcome = tokio::spawn(check(sdk.peer().clone(), client)).await;
    sdk.cancel().await.unwrap();
    // MCP 退出后 Host 仍然能接纳另一个已认证客户端。
    let after = HostClient::connect(ConnectOptions::new(
        directory.to_path_buf(),
        id("after-mcp"),
        ClientKind::Cli,
    ))
    .await;
    host.shutdown().await.unwrap();
    stop.send(()).unwrap();
    running.await.unwrap().unwrap();
    assert!(after.is_ok());
    outcome.unwrap();
}

#[tokio::test]
async fn sdk_stdio_lists_authorized_host_tools_and_returns_domain_values() {
    let directory = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let server = HostServer::bind(directory.path()).await.unwrap();
    with_stdio_client(directory.path(), server, check_default_catalog).await;
}

async fn check_default_catalog(sdk: rmcp::Peer<rmcp::RoleClient>, client: HostClient) {
    let target = serde_json::json!({
        "hostId":client.attachment().host_id,"kind":"host","id":client.attachment().host_id,
    });
    let (listed, _) = all_tools(&sdk).await;
    let result = sdk
        .call_tool(
            CallToolRequestParams::new("swb_catalog_x2E_list").with_arguments(
                serde_json::json!({"target":target,"params":{"pageSize":"100"}})
                    .as_object()
                    .unwrap()
                    .clone(),
            ),
        )
        .await;
    let invalid = sdk
        .call_tool(
            CallToolRequestParams::new("swb_catalog_x2E_list").with_arguments(
                serde_json::json!({"target":target,"params":{"pageSize":"0"}})
                    .as_object()
                    .unwrap()
                    .clone(),
            ),
        )
        .await;
    let bad_cursor = sdk
        .list_tools(Some(
            rmcp::model::PaginatedRequestParams::default()
                .with_cursor(Some("invalid-page-token".into())),
        ))
        .await;
    let invalid = invalid.unwrap();
    assert_eq!(invalid.is_error, Some(true));
    assert!(invalid.structured_content.is_none());
    let error: HostError =
        serde_json::from_str(&invalid.content[0].as_text().unwrap().text).unwrap();
    assert_eq!(error.code, "INVALID_PAGE_TOKEN");
    assert!(bad_cursor.is_err());
    assert!(
        listed
            .iter()
            .any(|tool| tool.name == "swb_catalog_x2E_list")
    );
    for restricted in [
        "swb_session_x2E_tx",
        "swb_stream_x2E_read",
        "swb_file_x2E_read",
        "swb_file_x2E_register",
    ] {
        assert!(
            !listed.iter().any(|tool| tool.name == restricted),
            "{restricted}"
        );
    }
    let result = result.unwrap();
    assert_ne!(result.is_error, Some(true));
    let value = result.structured_content.unwrap();
    assert!(value.get("items").is_some(), "{value}");
    assert!(
        value.get("kind").is_none(),
        "QueryResult wire wrapper leaked: {value}"
    );
}

fn diagnosis_recording(directory: &std::path::Path) -> (std::path::PathBuf, Digest) {
    use serde_json::json;
    use serial_workbench_host::capture::{
        format::{CaptureSource, fingerprint},
        writer::{CaptureLimits, CaptureWriter},
    };

    let path = directory.join("diagnosis");
    let precision = json!({"source":"host_read","resolutionNs":"1","syncMethod":"none"});
    let source: CaptureSource = serde_json::from_value(json!({
        "hostId":"origin","instanceEpoch":"7","sessionId":"original","sessionEpoch":"9",
        "configurationDigest":"0".repeat(64), "configuration":SerialConfiguration::default(),
        "timePrecision":precision
    }))
    .unwrap();
    let mut writer = CaptureWriter::create(&path, vec![source], CaptureLimits::default()).unwrap();
    for (index, bytes) in ["QQ==", "Qg=="].into_iter().enumerate() {
        let seq = (index + 1).to_string();
        let event = serde_json::from_value(json!({
            "hostId":"origin","instanceEpoch":"7","sessionId":"original","sessionEpoch":"9",
            "eventSeq":seq,"configurationRevision":"1",
            "time":{"clockId":"clock","sourceMonoNs":seq,"receivedWallTime":"2026-11-07T00:00:00Z","precision":precision},
            "kind":"rx","payload":{"bytesBase64":bytes,"byteStart":index.to_string(),"byteEnd":seq}
        })).unwrap();
        writer
            .push(CaptureEntry::Event(Box::new(event)), 0)
            .unwrap();
    }
    writer.finish().unwrap();
    let digest = fingerprint(&path).unwrap();
    (path, digest)
}

#[tokio::test]
async fn sdk_stdio_file_content_is_scoped_and_rechecked_on_the_same_connection() {
    let directory = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let server = HostServer::bind(directory.path()).await.unwrap();
    let auth = server.auth();
    let control = serial_workbench_client::read_user_control_credential(directory.path()).unwrap();
    let operator = auth
        .authenticate_user_control(&id("test-local-user"), &control)
        .unwrap();
    let files = serial_workbench_host::files::FileService::new(
        server.store(),
        auth.clone(),
        server.store().identity().unwrap(),
    );
    let register = |path: &std::path::Path, purpose| {
        let reference = files
            .register(
                RegisterFileParams {
                    path: path.to_str().unwrap().into(),
                    purpose,
                },
                &operator,
            )
            .unwrap();
        let target = Target {
            host_id: reference.host_id.clone(),
            kind: reference.kind.clone(),
            id: reference.id.clone(),
            session_id: None,
            session_epoch: None,
        };
        (target, reference)
    };
    let register_file = |name: &str, bytes: &[u8]| {
        let path = directory.path().join(name);
        std::fs::write(&path, bytes).unwrap();
        register(&path, FilePurpose::ReadFile)
    };
    let first = register_file("first.bin", b"alpha");
    let second = register_file("second.bin", b"bravo");
    let (path, fingerprint) = diagnosis_recording(directory.path());
    let recording = register(&path, FilePurpose::CaptureSource);
    with_stdio_client(directory.path(), server, move |sdk, client| async move {
        let grant = |file: &(Target, ObjectRef)| {
            auth.authorize(
                &operator,
                AuthorizeParams {
                    client_id: client.attachment().client_id.clone(),
                    permissions: vec!["content.read".into()],
                    targets: vec![file.0.clone()],
                    expires_at: None,
                },
            )
            .unwrap();
        };
        let read = async |(target, reference): &(Target, ObjectRef), offset: &str| {
            tool(
                &sdk,
                "file.read",
                target,
                serde_json::json!({"fileRef":reference,"offset":offset,"maxBytes":"3"}),
                None,
            )
            .await
        };
        let denied = |result: rmcp::model::CallToolResult| {
            assert_eq!(result.is_error, Some(true));
            assert!(result.structured_content.is_none());
            assert_eq!(result.content.len(), 1);
            let error: HostError =
                serde_json::from_str(&result.content[0].as_text().unwrap().text).unwrap();
            assert_eq!(error.code, "PERMISSION_DENIED");
            assert!(error.details.is_none() && error.reveal_target.is_none());
            for private in ["first.bin", "second.bin", "alpha", "bravo", "YWxw", "YnJh"] {
                assert!(!error.message.contains(private));
            }
        };
        let metadata = async || {
            let result = tool(
                &sdk,
                "file.metadata",
                &first.0,
                serde_json::json!({"fileRef":first.1}),
                None,
            )
            .await;
            let metadata: FileMetadata =
                serde_json::from_value(result.structured_content.unwrap()).unwrap();
            assert_eq!(metadata.file_ref, first.1);
            assert_eq!(metadata.length, U64::from(5));
        };
        metadata().await;
        grant(&first);
        let tail = async || {
            tool(
                &sdk,
                "capture.tail",
                &recording.0,
                serde_json::json!({"captureRef":recording.1,"maxRecords":"1","maxBytes":"262144"}),
                None,
            )
            .await
        };
        denied(tail().await);
        grant(&recording);
        let result = tail().await;
        assert_ne!(result.is_error, Some(true), "{result:?}");
        let page: CaptureTailResult =
            serde_json::from_value(result.structured_content.unwrap()).unwrap();
        assert_eq!(page.capture_ref, recording.1);
        assert_eq!(page.source_fingerprint, fingerprint);
        assert_eq!(page.first_record, U64::from(2));
        let [ReplayRecord::Inline { record, .. }] = page.records.as_slice() else {
            panic!("expected only the last recording sample");
        };
        assert_eq!(record.record_ordinal, page.first_record);
        assert!(matches!(&record.entry, CaptureEntry::Event(event)
            if matches!(&event.payload, RawPayload::Rx(rx) if rx.bytes_base64.as_str() == "Qg==")));
        auth.revoke(
            &operator,
            RevokeParams {
                actor_id: client.attachment().actor_id.clone(),
                permissions: vec!["content.read".into()],
                targets: vec![recording.0.clone()],
            },
        )
        .unwrap();
        denied(tail().await);
        denied(read(&second, "0").await);
        let page: FileReadResult =
            serde_json::from_value(read(&first, "0").await.structured_content.unwrap()).unwrap();
        assert_eq!(page.bytes_base64.as_str(), "YWxw");
        assert_eq!(page.next_offset, U64::from(3));
        assert!(!page.at_end);
        grant(&second);
        auth.revoke(
            &operator,
            RevokeParams {
                actor_id: client.attachment().actor_id.clone(),
                permissions: vec!["content.read".into()],
                targets: vec![first.0.clone()],
            },
        )
        .unwrap();
        denied(read(&first, &page.next_offset.get().to_string()).await);
        metadata().await;
        let other: FileReadResult =
            serde_json::from_value(read(&second, "0").await.structured_content.unwrap()).unwrap();
        assert_eq!(other.bytes_base64.as_str(), "YnJh");
        assert_eq!(other.file_ref, second.1);
    })
    .await;
}
