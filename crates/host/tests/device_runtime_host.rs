use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;
use serial_workbench_client::{ConnectOptions, HostClient, RawConnection};
use serial_workbench_core::*;
use serial_workbench_host::{
    Host,
    auth::{AuthService, AuthenticatedActor},
    device::{DeviceProvider, TransportOpener, virtual_backend::VirtualTransport},
    ipc::HostServer,
    storage::Store,
    workspace::WorkspaceService,
};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::oneshot;
#[path = "support/lan_route.rs"]
#[allow(dead_code)] // 复用双 Host 配对，设备由本测试的 Provider 提供。
mod lan_route;
#[path = "support/paired_browser_reconnect.rs"]
mod paired_browser_reconnect;
#[cfg(unix)]
#[path = "support/pty_endpoint.rs"]
mod pty_endpoint;
mod support;
use support::{Gate, ManualClock, Probe, id, scripted_opener};

struct Provider {
    host: Id,
    opens: AtomicUsize,
    second_port: bool,
    opener: Option<TransportOpener>,
}
impl DeviceProvider for Provider {
    fn enumerate(&self) -> HostResult<Vec<DeviceDescriptor>> {
        let primary = DeviceDescriptor {
            device_id: id("provider-id"),
            host_id: self.host.clone(),
            system_name: "COM42".into(),
            description: None,
            manufacturer: None,
            driver: None,
            fingerprint: DeviceFingerprint {
                transport: DeviceTransportKind::Serial,
                vid: Some(1),
                pid: Some(2),
                serial_number: Some("runtime-host".into()),
                topology_path: Some("socket".into()),
                evidence: IdentityEvidence::SerialNumber,
            },
            capabilities: VirtualTransport::new(SerialConfiguration::default()).capabilities(),
        };
        let mut devices = vec![primary.clone()];
        if self.second_port {
            devices.push(DeviceDescriptor {
                device_id: id("second-provider-id"),
                system_name: "COM43".into(),
                fingerprint: DeviceFingerprint {
                    serial_number: Some("runtime-host-second".into()),
                    topology_path: Some("second-socket".into()),
                    ..primary.fingerprint.clone()
                },
                ..primary
            });
        }
        Ok(devices)
    }
    fn open(
        &self,
        device: &DeviceDescriptor,
        configuration: &SerialConfiguration,
    ) -> BackendResult<Box<dyn Transport>> {
        self.opens.fetch_add(1, Ordering::SeqCst);
        if let Some(open) = &self.opener {
            return open(&device.device_id, configuration);
        }
        Ok(Box::new(VirtualTransport::new(configuration.clone())))
    }
}
struct Fixture {
    _dir: tempfile::TempDir,
    client: HostClient,
    store: Store,
    auth: AuthService,
    operator: AuthenticatedActor,
    provider: Arc<Provider>,
    stop: oneshot::Sender<()>,
    running: tokio::task::JoinHandle<HostResult<()>>,
}
impl Fixture {
    async fn new() -> Self {
        Self::with_second_port(false).await
    }
    async fn with_second_port(second_port: bool) -> Self {
        Self::with_provider(second_port, None).await
    }
    async fn with_provider(second_port: bool, opener: Option<TransportOpener>) -> Self {
        let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        Self::start(dir, second_port, opener).await
    }
    async fn start(
        dir: tempfile::TempDir,
        second_port: bool,
        opener: Option<TransportOpener>,
    ) -> Self {
        let mut server = HostServer::bind(dir.path()).await.unwrap();
        let store = server.store();
        let auth = server.auth();
        let secret =
            serial_workbench_ipc::read_secret(&dir.path().join("host-v0/user-control.secret"))
                .unwrap()
                .unwrap();
        let operator = auth
            .authenticate_user_control(
                &id("runtime-operator"),
                &ContextToken::try_from(std::str::from_utf8(&secret).unwrap()).unwrap(),
            )
            .unwrap();
        let provider = Arc::new(Provider {
            host: store.identity().unwrap().host_id,
            opens: AtomicUsize::new(0),
            second_port,
            opener,
        });
        let host = Host::with_device_provider(
            store.clone(),
            auth.clone(),
            Arc::new(serial_workbench_host::clock::SystemClock::new().unwrap()),
            provider.clone(),
        )
        .await
        .unwrap();
        let (stop, done) = oneshot::channel();
        let running = tokio::spawn(async move {
            server
                .serve_until(Arc::new(host), async {
                    let _ = done.await;
                })
                .await
        });
        let client = HostClient::connect(ConnectOptions::new(
            dir.path().to_path_buf(),
            id("runtime-client"),
            ClientKind::Cli,
        ))
        .await
        .unwrap();
        let f = Self {
            _dir: dir,
            client,
            store,
            auth,
            operator,
            provider,
            stop,
            running,
        };
        f.authorize(
            &f.client,
            &["metadata.read", "device.modify", "workspace.modify"],
        );
        f
    }
    fn authorize(&self, client: &HostClient, permissions: &[&str]) {
        self.auth
            .authorize(
                &self.operator,
                AuthorizeParams {
                    client_id: client.attachment().client_id.clone(),
                    permissions: permissions.iter().map(|name| (*name).into()).collect(),
                    targets: vec![self.host()],
                    expires_at: None,
                },
            )
            .unwrap();
    }
    fn host(&self) -> Target {
        Target {
            host_id: self.client.attachment().host_id.clone(),
            id: self.client.attachment().host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            session_id: None,
            session_epoch: None,
        }
    }
    fn target(&self, kind: &str, key: &str) -> Target {
        Target {
            kind: ResourceKind::try_from(kind).unwrap(),
            id: id(key),
            ..self.host()
        }
    }
    fn query(&self, target: &Target, action: &str, params: serde_json::Value) -> Query {
        Self::query_as(&self.client, target, action, params)
    }
    fn query_as(
        client: &HostClient,
        target: &Target,
        action: &str,
        params: serde_json::Value,
    ) -> Query {
        let a = client.attachment();
        Query {
            protocol_version: ProtocolVersion::V1_0,
            host_id: a.host_id.clone(),
            instance_epoch: a.instance_epoch,
            actor_id: a.actor_id.clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: id(action),
            target: target.clone(),
            params: serde_json::from_value(params).unwrap(),
            reveal_target: RevealTarget {
                page_id: id("workbench"),
                workspace_id: None,
                session_id: None,
                panel_id: None,
                result_ref: None,
            },
        }
    }
    async fn read(&self, target: &Target, action: &str) -> QueryResult {
        Self::read_as(&self.client, target, action).await
    }
    async fn read_as(client: &HostClient, target: &Target, action: &str) -> QueryResult {
        let RpcResult::Query(result) = success(
            client
                .request(RpcRequest::Query(Self::query_as(
                    client,
                    target,
                    action,
                    json!({}),
                )))
                .await
                .unwrap(),
        ) else {
            panic!("query")
        };
        result
    }
    async fn invoke(
        &self,
        target: &Target,
        action: &str,
        params: serde_json::Value,
        revision: Option<U64>,
    ) -> Operation {
        let operation = Self::submit(&self.client, target, action, params, revision).await;
        self.wait(&operation).await
    }
    async fn submit(
        client: &HostClient,
        target: &Target,
        action: &str,
        params: serde_json::Value,
        revision: Option<U64>,
    ) -> Operation {
        let request = Self::invoke_request(client, target, action, params, revision);
        let RpcResult::Operation(result) = success(client.request(request).await.unwrap()) else {
            panic!("operation")
        };
        result.operation
    }
    fn invoke_request(
        client: &HostClient,
        target: &Target,
        action: &str,
        params: serde_json::Value,
        revision: Option<U64>,
    ) -> RpcRequest {
        let q = Self::query_as(client, target, action, params);
        RpcRequest::Invoke(Call {
            protocol_version: q.protocol_version,
            host_id: q.host_id,
            instance_epoch: q.instance_epoch,
            actor_id: q.actor_id,
            request_id: q.request_id,
            request_context: client.attachment().request_context.clone(),
            action_id: q.action_id,
            target: q.target,
            params: q.params,
            reveal_target: q.reveal_target,
            expected_revision: revision,
            lease_id: None,
            execution_mode: None,
            workspace_startup: None,
        })
    }
    async fn wait(&self, operation: &Operation) -> Operation {
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let current = self
                    .store
                    .get(&self.operator, &operation.operation_id)
                    .unwrap();
                if current.state.is_terminal() {
                    break current;
                }
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
        })
        .await
        .unwrap()
    }
    fn workspace(&self) -> WorkspaceDocument {
        let binding = DeviceBinding {
            binding_id: id("binding"),
            host_id: self.host().host_id,
            device_id: id("old-device"),
            port_name: Some("COM42".into()),
            fingerprint: self.provider.enumerate().unwrap()[0].fingerprint.clone(),
            configuration: SerialConfiguration::default(),
            reconnect: ReconnectPolicy::default(),
        };
        WorkspaceDocument {
            bindings: vec![binding],
            ..WorkspaceDocument::default()
        }
    }
    async fn shutdown(self) -> tempfile::TempDir {
        self.stop.send(()).unwrap();
        self.running.await.unwrap().unwrap();
        self._dir
    }
    async fn finish(self) {
        drop(self.shutdown().await);
    }
}
fn success(reply: RpcReply) -> RpcResult {
    let RpcReply::Success { result, .. } = reply else {
        panic!("unexpected failure: {reply:?}")
    };
    *result
}

#[tokio::test]
async fn host_directory_refresh_publishes_real_provider_snapshot_and_open_records_recent() {
    let f = Fixture::new().await;
    let QueryResult::Devices(devices) = f.read(&f.host(), "device.refresh").await else {
        panic!("devices")
    };
    let serial = devices
        .devices
        .iter()
        .find(|device| device.system_name == "COM42")
        .expect("injected provider directory");
    assert!(
        devices
            .devices
            .iter()
            .any(|device| device.device_id == id("virtual:echo"))
    );
    let target = f.target("device", serial.device_id.as_str());
    let configuration = SerialConfiguration {
        baud_rate: PositiveU64::try_from(U64::from(19200)).unwrap(),
        ..SerialConfiguration::default()
    };
    let opened = f
        .invoke(
            &target,
            "device.open",
            json!({"configuration":configuration}),
            None,
        )
        .await;
    assert_eq!(
        opened.state,
        OperationState::Succeeded,
        "{:?}",
        opened.error
    );
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 1);
    let QueryResult::Recent(recent) = f.read(&f.host(), "recent.list").await else {
        panic!("recent")
    };
    assert_eq!(recent.entries.len(), 1);
    assert_eq!(recent.entries[0].device_id, target.id);
    assert_eq!(recent.entries[0].port_name.as_deref(), Some("COM42"));
    assert_eq!(recent.entries[0].configuration, configuration);
    let query = f.query(
        &f.host(),
        "state.snapshot",
        json!({"scopeId":"host.devices"}),
    );
    let RpcResult::Query(QueryResult::Snapshot(snapshot)) =
        success(f.client.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("snapshot")
    };
    let published: DeviceList =
        serde_json::from_value(serde_json::to_value(snapshot.state).unwrap()).unwrap();
    assert_eq!(published, devices);
    let forged = f
        .invoke(
            &f.target("device", "COM42"),
            "device.open",
            json!({"configuration":SerialConfiguration::default()}),
            None,
        )
        .await;
    assert_eq!(forged.state, OperationState::Failed);
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 1);

    let restarted = Fixture::start(f.shutdown().await, false, None).await;
    let restored = restarted.read(&restarted.host(), "recent.list").await;
    assert_eq!(restored, QueryResult::Recent(recent));
    assert_eq!(restarted.provider.opens.load(Ordering::SeqCst), 0);
    restarted.finish().await;
}

#[tokio::test]
async fn host_favorites_and_rebind_share_document_cas_and_preserve_binding_preferences() {
    let f = Fixture::new().await;
    let mut workspace = f.workspace();
    let view = WorkspaceView {
        id: id("source-view"),
        name: "Source".into(),
        color: "#2266aa".into(),
        icon: "terminal".into(),
        pinned: true,
        receive_mode: TerminalMode::Hex,
        send_mode: TerminalMode::Text,
        receive_encoding: None,
        send_encoding: TextEncoding::Utf8,
        binding_id: workspace.bindings[0].binding_id.clone(),
        chart: None,
    };
    let mut copy = DeviceBinding {
        binding_id: id("binding-copy"),
        ..workspace.bindings[0].clone()
    };
    copy.configuration.baud_rate = PositiveU64::try_from(U64::from(57600)).unwrap();
    copy.reconnect.enabled = true;
    let copy_view = WorkspaceView {
        id: id("copy-view"),
        name: "Copy".into(),
        binding_id: copy.binding_id.clone(),
        ..view.clone()
    };
    workspace.bindings.push(copy);
    workspace.views = vec![view, copy_view];
    WorkspaceService::new(f.store.clone(), id("bench"))
        .save(0.into(), workspace.clone())
        .unwrap();
    let target = f.target("workspace", "bench");
    let favorites = f
        .invoke(
            &target,
            "favorites.save",
            json!({"bindingIds":["binding"]}),
            Some(1.into()),
        )
        .await;
    assert_eq!(
        favorites.state,
        OperationState::Succeeded,
        "{:?}",
        favorites.error
    );
    let Some(ActionResult::Workspace(saved)) = favorites.result else {
        panic!("workspace")
    };
    assert_eq!(saved.document.revision, U64::from(2));
    assert_eq!(
        saved.document.value.favorite_binding_ids,
        vec![id("binding")]
    );
    let rebound = f
        .invoke(
            &target,
            "device.rebind",
            json!({"bindingId":"binding-copy","deviceId":"virtual:echo"}),
            Some(2.into()),
        )
        .await;
    assert_eq!(
        rebound.state,
        OperationState::Succeeded,
        "{:?}",
        rebound.error
    );
    let Some(ActionResult::Workspace(saved)) = rebound.result else {
        panic!("workspace")
    };
    assert_eq!(saved.document.revision, U64::from(3));
    assert_eq!(saved.document.value.views, workspace.views);
    assert_eq!(saved.document.value.bindings.len(), 2);
    assert_eq!(saved.document.value.bindings[0], workspace.bindings[0]);
    let copy = &saved.document.value.bindings[1];
    assert_eq!(copy.binding_id, id("binding-copy"));
    assert_eq!(copy.device_id, id("virtual:echo"));
    assert_eq!(
        serde_json::to_value(copy).unwrap()["portName"],
        "virtual:echo"
    );
    assert_eq!(copy.configuration, workspace.bindings[1].configuration);
    assert_eq!(copy.reconnect, workspace.bindings[1].reconnect);
    let QueryResult::Workspace(current) = f.read(&target, "workspace.read").await else {
        panic!("workspace")
    };
    assert_eq!(current.document, saved.document);
    let conflict = f
        .invoke(
            &target,
            "favorites.save",
            json!({"bindingIds":[]}),
            Some(2.into()),
        )
        .await;
    assert_eq!(conflict.error.unwrap().code, "REVISION_CONFLICT");
    assert_eq!(
        WorkspaceService::new(f.store.clone(), id("bench"))
            .read()
            .unwrap(),
        saved.document
    );
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 0);

    let restarted = Fixture::start(f.shutdown().await, false, None).await;
    let QueryResult::Workspace(restored) = restarted.read(&target, "workspace.read").await else {
        panic!("workspace")
    };
    assert_eq!(
        restored.document.value.favorite_binding_ids,
        vec![id("binding")]
    );
    assert_eq!(restored.document, saved.document);
    assert_eq!(restarted.provider.opens.load(Ordering::SeqCst), 0);
    restarted.finish().await;
}

#[tokio::test]
async fn rebind_compares_the_confirmed_port_and_fingerprint_before_saving() {
    let f = Fixture::new().await;
    let workspace = f.workspace();
    let service = WorkspaceService::new(f.store.clone(), id("bench"));
    let original = service.save(0.into(), workspace).unwrap();
    let QueryResult::Devices(directory) = f.read(&f.host(), "device.refresh").await else {
        panic!("devices")
    };
    let selected = directory
        .devices
        .iter()
        .find(|device| device.system_name == "COM42")
        .unwrap();
    let mut moved = selected.fingerprint.clone();
    moved.topology_path = Some("another-usb-socket".into());
    let target = f.target("workspace", "bench");
    for (system_name, fingerprint) in [
        ("COM43", &selected.fingerprint),
        (selected.system_name.as_str(), &moved),
    ] {
        let changed = f
            .invoke(
                &target,
                "device.rebind",
                json!({"bindingId":"binding", "deviceId":selected.device_id, "expectedDevice":{
                    "systemName":system_name, "fingerprint":fingerprint
                }}),
                Some(1.into()),
            )
            .await;
        assert_eq!(changed.state, OperationState::Failed);
        assert_eq!(changed.error.unwrap().code, "REBIND_TARGET_CHANGED");
        assert_eq!(service.read().unwrap(), original);
    }
    let confirmed = f
        .invoke(
            &target,
            "device.rebind",
            json!({"bindingId":"binding", "deviceId":selected.device_id, "expectedDevice":{
                "systemName":selected.system_name, "fingerprint":selected.fingerprint
            }}),
            Some(1.into()),
        )
        .await;
    assert_eq!(
        confirmed.state,
        OperationState::Succeeded,
        "{:?}",
        confirmed.error
    );
    let saved = service.read().unwrap();
    assert_eq!(saved.revision, U64::from(2));
    let binding = &saved.value.bindings[0];
    assert_eq!(binding.device_id, selected.device_id);
    assert_eq!(binding.port_name.as_deref(), Some("COM42"));
    assert_eq!(binding.fingerprint, selected.fingerprint);
    assert_eq!(
        binding.configuration,
        original.value.bindings[0].configuration
    );
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 0);
    f.finish().await;
}

async fn open_serial_pair(f: &Fixture) -> [(Target, SessionSnapshot); 2] {
    let QueryResult::Devices(directory) = f.read(&f.host(), "device.refresh").await else {
        panic!("device directory")
    };
    let mut opened_ports = Vec::new();
    for (name, baud) in [("COM42", 9_600), ("COM43", 19_200)] {
        let device = directory
            .devices
            .iter()
            .find(|device| device.system_name == name)
            .unwrap();
        let configuration = SerialConfiguration {
            baud_rate: PositiveU64::try_from(U64::from(baud)).unwrap(),
            ..SerialConfiguration::default()
        };
        let receipt = f
            .invoke(
                &f.target("device", device.device_id.as_str()),
                "device.open",
                json!({"configuration": configuration}),
                None,
            )
            .await;
        assert_eq!(
            receipt.state,
            OperationState::Succeeded,
            "{:?}",
            receipt.error
        );
        let Some(ActionResult::Opened(opened)) = receipt.result else {
            panic!("open receipt")
        };
        let target = Target {
            session_id: Some(opened.session_id.clone()),
            session_epoch: Some(opened.session_epoch),
            ..f.target("session", opened.session_id.as_str())
        };
        opened_ports.push((target, device, configuration));
    }
    let mut connections = Vec::new();
    for (target, device, configuration) in opened_ports {
        let QueryResult::Session(snapshot) = f.read(&target, "session.get").await else {
            panic!("session snapshot")
        };
        assert_eq!(snapshot.configuration, configuration);
        assert_eq!(snapshot.device_id, device.device_id);
        assert_eq!(snapshot.session_epoch, target.session_epoch.unwrap());
        connections.push((target, snapshot));
    }
    assert_ne!(connections[0].0.id, connections[1].0.id);
    connections.try_into().unwrap()
}

#[tokio::test]
async fn simultaneous_serial_ports_keep_independent_configuration_and_close_targets() {
    let f = Fixture::with_second_port(true).await;
    let connections = open_serial_pair(&f).await;
    let close = f
        .invoke(&connections[0].0, "session.close", json!({}), None)
        .await;
    assert_eq!(close.state, OperationState::Succeeded, "{:?}", close.error);
    let QueryResult::Session(first) = f.read(&connections[0].0, "session.get").await else {
        panic!("first session snapshot")
    };
    assert_eq!(first.state, SessionState::Closed);
    let QueryResult::Session(second) = f.read(&connections[1].0, "session.get").await else {
        panic!("second session snapshot")
    };
    assert_eq!(second.state, SessionState::Open);
    assert_eq!(second.configuration, connections[1].1.configuration);
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 2);
    f.finish().await;
}

struct ReleaseConfiguration(Arc<Gate>);

impl Drop for ReleaseConfiguration {
    fn drop(&mut self) {
        self.0.release();
    }
}

#[tokio::test]
async fn two_ipc_clients_arbitrate_one_revision_without_blocking_the_other_serial_port() {
    let applied = Arc::new(Mutex::new(Vec::new()));
    let gate = Arc::new(Gate::default());
    let observed = applied.clone();
    let pending = gate.clone();
    let first = Arc::new(Probe {
        on_configured: Some(Box::new(move |actual| {
            observed.lock().unwrap().push(actual.clone());
            while !pending.is_released() {
                pending.hold();
            }
        })),
        ..Default::default()
    });
    let (peer, second) = controlled_peer(None);
    // 目录为设备分配动态 ID，按 open_serial_pair 的顺序给两次打开各自的受控对端。
    let clock = Arc::new(ManualClock(Default::default()));
    let ports = Mutex::new(
        [first, second.clone()]
            .map(|probe| scripted_opener(probe, clock.clone()))
            .into_iter(),
    );
    let f = Fixture::with_provider(
        true,
        Some(Arc::new(move |device, config| {
            let open = ports.lock().unwrap().next().expect("unexpected extra open");
            open(device, config)
        })),
    )
    .await;
    let other = HostClient::connect(ConnectOptions::new(
        f._dir.path().to_path_buf(),
        id("runtime-mcp"),
        ClientKind::Mcp,
    ))
    .await
    .unwrap();
    f.authorize(&other, &["metadata.read", "device.modify"]);
    f.authorize(&f.client, &["content.read"]);
    assert_ne!(f.client.attachment().actor_id, other.attachment().actor_id);
    let [(target, initial), (independent, unchanged)] = open_serial_pair(&f).await;
    let QueryResult::Session(other_initial) =
        Fixture::read_as(&other, &target, "session.get").await
    else {
        panic!("second client session")
    };
    assert_eq!(other_initial, initial);
    let [a, b] = [38_400, 57_600].map(|baud| SerialConfiguration {
        baud_rate: PositiveU64::try_from(U64::from(baud)).unwrap(),
        ..initial.configuration.clone()
    });

    let release = ReleaseConfiguration(gate.clone());
    let (left, right) = tokio::time::timeout(Duration::from_secs(8), async {
        let requests = tokio::join!(
            Fixture::submit(
                &f.client,
                &target,
                "session.configure",
                json!({"requested":a}),
                Some(initial.revision)
            ),
            Fixture::submit(
                &other,
                &target,
                "session.configure",
                json!({"requested":b}),
                Some(other_initial.revision)
            ),
        );
        gate.entered().await;
        // 第一端已应用参数、尚未返回回执时，第二端应仍可独立完成发送和接收。
        let tx = f
            .invoke(
                &independent,
                "session.tx",
                json!({"bytesBase64":"AQID","writeWaitMs":"1000"}),
                None,
            )
            .await;
        assert_eq!(support::receipt(&tx).outcome, TxOutcome::Accepted);
        assert_eq!(tx.target, independent);
        {
            let writes = second.writes.lock().unwrap();
            assert_eq!(writes.len(), 1);
            assert_eq!(writes[0].0, unchanged.device_id.as_str());
            assert_eq!(writes[0].1, [1, 2, 3]);
        }
        let raw = f.client.connect_raw().await.unwrap();
        receive_from_peer(&f, &raw, &independent, &peer, b"other port").await;
        requests
    })
    .await
    .expect("the other port must stay responsive while configuration is pending");
    drop(release);

    let (left, right) = tokio::join!(f.wait(&left), f.wait(&right));
    assert_eq!(left.actor_id, f.client.attachment().actor_id);
    assert_eq!(right.actor_id, other.attachment().actor_id);
    assert_ne!(left.operation_id, right.operation_id);
    let (winner, loser, expected) = if left.state == OperationState::Succeeded {
        (left, right, a)
    } else {
        (right, left, b)
    };
    assert_eq!(
        winner.state,
        OperationState::Succeeded,
        "{:?}",
        winner.error
    );
    // 在派发前发现修订冲突，排队操作未开始，不能留下配置回执。
    assert_eq!(
        loser.state,
        OperationState::Interrupted,
        "{:?}",
        loser.error
    );
    assert!(loser.started_at.is_none(), "{loser:?}");
    assert_eq!(
        loser.error.as_ref().unwrap().code,
        "REVISION_CONFLICT",
        "{loser:?}"
    );
    assert!(loser.result.is_none(), "{loser:?}");
    let Some(ActionResult::Configuration(receipt)) = winner.result else {
        panic!("configuration receipt")
    };
    let revision = initial.revision.checked_next().unwrap();
    assert_eq!(receipt.revision, revision);
    assert_eq!(receipt.requested, expected);
    assert_eq!(json!(receipt.readback), json!(expected));
    assert_eq!(receipt.tx_gate, TxGate::Ready);
    assert_eq!(
        applied.lock().unwrap().as_slice(),
        std::slice::from_ref(&expected)
    );
    // 另一客户端拿着配置修改前的参数再次打开，只能看到冲突时的会话修订。
    let device = f.target("device", initial.device_id.as_str());
    let conflict = Fixture::submit(
        &other,
        &device,
        "device.open",
        json!({"configuration": initial.configuration}),
        None,
    )
    .await;
    assert_eq!(f.wait(&conflict).await.state, OperationState::Failed);
    let read_conflict = || {
        other.request(RpcRequest::OperationGet(Fixture::query_as(
            &other,
            &f.target("operation", conflict.operation_id.as_str()),
            "operation.get",
            json!({"operationId": conflict.operation_id}),
        )))
    };
    let RpcResult::Operation(receipt) = success(read_conflict().await.unwrap()) else {
        panic!("public open receipt")
    };
    let error = receipt.operation.error.unwrap();
    assert_eq!(error.code, "CONFIGURATION_CONFLICT");
    assert_eq!(json!(error.details), json!({"revision": revision}));
    for client in [&f.client, &other] {
        let QueryResult::Session(current) = Fixture::read_as(client, &target, "session.get").await
        else {
            panic!("configuration readback")
        };
        assert_eq!(
            current,
            SessionSnapshot {
                revision,
                configuration_revision: revision,
                configuration: expected.clone(),
                ..initial.clone()
            }
        );
    }
    let QueryResult::Session(current) = f.read(&independent, "session.get").await else {
        panic!("second port")
    };
    assert_eq!(current, unchanged);
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 2);
    f.auth
        .revoke(
            &f.operator,
            RevokeParams {
                actor_id: other.attachment().actor_id.clone(),
                permissions: vec!["metadata.read".into()],
                targets: vec![device],
            },
        )
        .unwrap();
    let RpcReply::Failure { error, .. } = read_conflict().await.unwrap() else {
        panic!("revocation must also hide the retained conflict")
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    assert!(error.details.is_none());
    drop(other);
    f.finish().await;
}

async fn open_bound_serial(f: &Fixture) -> Target {
    let QueryResult::Devices(directory) = f.read(&f.host(), "device.refresh").await else {
        panic!("device directory")
    };
    let device = directory
        .devices
        .iter()
        .find(|device| device.system_name == "COM42")
        .unwrap();
    let mut workspace = f.workspace();
    let binding = &mut workspace.bindings[0];
    binding.device_id = device.device_id.clone();
    binding.fingerprint = device.fingerprint.clone();
    binding.port_name = Some(device.system_name.clone());
    binding.reconnect.enabled = true;
    binding.configuration.reconnect_backoff_ms = DurationMs::try_from(U64::from(350)).unwrap();
    let configuration = binding.configuration.clone();
    WorkspaceService::new(f.store.clone(), id("bench"))
        .save(0.into(), workspace)
        .unwrap();
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 0);

    let opened = f
        .invoke(
            &f.target("device", device.device_id.as_str()),
            "device.open",
            json!({"configuration":configuration,"binding":{"workspaceId":"bench","bindingId":"binding"}}),
            None,
        )
        .await;
    assert_eq!(
        opened.state,
        OperationState::Succeeded,
        "{:?}",
        opened.error
    );
    let Some(ActionResult::Opened(opened)) = opened.result else {
        panic!("open receipt")
    };
    let target = Target {
        session_id: Some(opened.session_id.clone()),
        session_epoch: Some(opened.session_epoch),
        ..f.target("session", opened.session_id.as_str())
    };
    let QueryResult::Session(snapshot) = f.read(&target, "session.get").await else {
        panic!("session snapshot")
    };
    assert_eq!(snapshot.configuration, configuration);
    let status = snapshot.reconnect.expect("saved policy registered");
    assert_eq!(status.state, ReconnectState::Idle);
    assert_eq!(status.attempts, U64::from(0));
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 1);
    target
}

#[tokio::test]
async fn bound_serial_open_registers_the_saved_reconnect_policy() {
    let f = Fixture::new().await;
    open_bound_serial(&f).await;
    f.finish().await;
}

async fn session_scope(f: &Fixture, session_id: &Id) -> StateScopeRef {
    try_session_scope(f, session_id).await.unwrap()
}

// 调用方给整个重连过程设定上限。仅目录读取可在换代期间重试。
async fn new_session_scope(f: &Fixture, old: &Target) -> StateScopeRef {
    loop {
        match try_session_scope(f, &old.id).await {
            Ok(scope) if &scope.target != old => return scope,
            Ok(_) => {}
            Err(error) if error.code == "EPOCH_MISMATCH" => {}
            Err(error) => panic!("state.scopes failed: {error:?}"),
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

async fn try_session_scope(f: &Fixture, session_id: &Id) -> HostResult<StateScopeRef> {
    let query = f.query(&f.host(), "state.scopes", json!({}));
    let result = match f.client.request(RpcRequest::Query(query)).await.unwrap() {
        RpcReply::Success { result, .. } => *result,
        RpcReply::Failure { error, .. } => return Err(error),
    };
    let RpcResult::Query(QueryResult::Scopes(scopes)) = result else {
        panic!("missing state scopes")
    };
    let expected = id(&format!("session:{session_id}"));
    Ok(scopes
        .scopes
        .into_iter()
        .find(|scope| scope.scope_id == expected)
        .unwrap())
}

async fn watch_session(f: &Fixture, scope: &StateScopeRef) -> (Id, Cursor, SessionSnapshot) {
    let query = f.query(
        &scope.target,
        "state.snapshot",
        json!({"scopeId":scope.scope_id}),
    );
    let RpcResult::Snapshot(snapshot) = success(
        f.client
            .request(RpcRequest::StateSnapshot(query))
            .await
            .unwrap(),
    ) else {
        panic!("missing session snapshot")
    };
    let session: SessionSnapshot = serde_json::from_value(json!(snapshot.state)).unwrap();
    assert_eq!(session.session_id, scope.target.id);
    assert_eq!(Some(session.session_epoch), scope.target.session_epoch);
    let query = f.query(
        &scope.target,
        "state.subscribe",
        json!({"scopeId":scope.scope_id,"after":snapshot.cursor}),
    );
    let RpcResult::Subscription(subscription) = success(
        f.client
            .request(RpcRequest::StateSubscribe(query))
            .await
            .unwrap(),
    ) else {
        panic!("missing session subscription")
    };
    (subscription.subscription_id, snapshot.cursor, session)
}

fn session_change(message: IpcMessage, expected: &Id, cursor: &mut Cursor) -> SessionSnapshot {
    let IpcMessage::Delta {
        subscription_id,
        delta,
    } = message
    else {
        panic!("expected a session delta: {message:?}")
    };
    assert_eq!(&subscription_id, expected);
    assert_eq!(delta.event_type.as_str(), "session.changed");
    assert_eq!(&delta.previous_cursor, cursor);
    assert_eq!(
        delta.cursor.position,
        cursor.position.checked_next().unwrap()
    );
    *cursor = delta.cursor;
    serde_json::from_value(json!(delta.payload)).unwrap()
}

type PeerInput = std::sync::mpsc::SyncSender<Option<&'static [u8]>>;

async fn receive_from_peer(
    f: &Fixture,
    raw: &RawConnection,
    target: &Target,
    peer: &PeerInput,
    bytes: &'static [u8],
) -> (Id, Cursor) {
    let (subscription, cursor, _) = receive_after_subscribe(&f.client, raw, target, bytes, || {
        peer.try_send(Some(bytes)).unwrap()
    })
    .await;
    (subscription, cursor)
}

async fn receive_after_subscribe(
    client: &HostClient,
    raw: &RawConnection,
    target: &Target,
    bytes: &[u8],
    deliver: impl FnOnce(),
) -> (Id, Cursor, EventTime) {
    // 每次按当前会话目标取 cursor，订阅使用 Host 返回的 scope 和起点。
    let query = Fixture::query_as(client, target, "stream.cursor", json!({}));
    let RpcResult::Query(QueryResult::StreamCursor(source)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("missing Raw cursor")
    };
    assert_eq!(&source.target, target);
    let query = Fixture::query_as(
        client,
        target,
        "stream.subscribe",
        json!({
            "scopeId":source.cursor.scope_id, "after":source.cursor,
            "queueBytes":"65536", "initialCreditBytes":"65536", "overflowPolicy":"drop_with_gap"
        }),
    );
    let RpcResult::Query(QueryResult::StreamSubscribe(subscription)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("missing Raw subscription")
    };
    deliver();
    let frame = raw.next_event().await.unwrap().unwrap();
    let IpcMessage::RawBatch { batch } = frame.body else {
        panic!("expected Raw batch: {:?}", frame.body)
    };
    assert_eq!(batch.subscription_id, subscription.subscription_id);
    assert_eq!(batch.previous_cursor, source.cursor);
    let [StreamItem::Source { event }] = batch.items.as_slice() else {
        panic!("unexpected Raw items: {:?}", batch.items)
    };
    assert_eq!(event.session_id, target.id);
    assert_eq!(Some(event.session_epoch), target.session_epoch);
    assert_eq!(event.event_seq, batch.cursor.position);
    let RawPayload::Rx(rx) = &event.payload else {
        panic!("expected peer RX: {:?}", event.payload)
    };
    assert_eq!(STANDARD.decode(rx.bytes_base64.as_str()).unwrap(), bytes);
    assert_eq!(event.host_id, target.host_id);
    assert_eq!(event.instance_epoch, client.attachment().instance_epoch);
    (
        subscription.subscription_id,
        batch.cursor,
        event.time.clone(),
    )
}

fn assert_ended(message: IpcMessage, expected: &Id, code: &str) {
    let IpcMessage::SubscriptionEnded {
        subscription_id,
        error,
    } = message
    else {
        panic!("expected subscription end: {message:?}")
    };
    assert_eq!(&subscription_id, expected);
    assert_eq!(error.code, code);
}

type ReadObserver = Box<dyn Fn(Instant, Instant) + Send + Sync>;

fn controlled_peer(observer: Option<ReadObserver>) -> (PeerInput, Arc<Probe>) {
    let (peer, incoming) = std::sync::mpsc::sync_channel::<Option<&'static [u8]>>(1);
    let incoming = Mutex::new(incoming);
    let probe = Arc::new(Probe {
        read_source: Some(Box::new(move |_, wait| {
            let incoming = incoming.lock().unwrap();
            let timing = observer.as_ref().map(|observe| (observe, Instant::now()));
            let bytes = match incoming.recv_timeout(wait) {
                Ok(Some(bytes)) => {
                    if let Some((observe, entered)) = timing {
                        observe(entered, Instant::now());
                    }
                    bytes
                }
                Ok(None) => {
                    return Err(HostError::new("BACKEND_DISCONNECTED", "peer unplugged").into());
                }
                Err(_) => &[],
            };
            drop(incoming);
            Ok(ReadBlock {
                bytes: bytes.into(),
                message: None,
            })
        })),
        ..Default::default()
    });
    (peer, probe)
}

async fn reconnect_fixture() -> (Fixture, PeerInput, Arc<Probe>, Arc<Gate>) {
    reconnect_fixture_observed(None).await
}

async fn reconnect_fixture_observed(
    observer: Option<ReadObserver>,
) -> (Fixture, PeerInput, Arc<Probe>, Arc<Gate>) {
    let (peer, probe) = controlled_peer(observer);
    let open = scripted_opener(probe.clone(), Arc::new(ManualClock(Default::default())));
    // 新代提交会清除旧代积压的投影。让客户端先收到正在重试，再允许第二次打开完成。
    let gate = Arc::new(Gate::default());
    let reopen = gate.clone();
    let attempts = probe.clone();
    let f = Fixture::with_provider(
        false,
        Some(Arc::new(move |device, config| {
            if attempts.opens.load(Ordering::SeqCst) == 1 {
                reopen.hold();
            }
            open(device, config)
        })),
    )
    .await;
    (f, peer, probe, gate)
}

fn transfer_source(f: &Fixture) -> ObjectRef {
    let path = f._dir.path().join("transfer.bin");
    std::fs::write(&path, [0, 10, 255, 1]).unwrap();
    serial_workbench_host::files::FileService::new(
        f.store.clone(),
        f.auth.clone(),
        f.store.identity().unwrap(),
    )
    .register(
        RegisterFileParams {
            path: path.to_str().unwrap().into(),
            purpose: FilePurpose::ReadFile,
        },
        &f.operator,
    )
    .unwrap()
}

fn file_request(f: &Fixture, source: &ObjectRef, target: &Target, interval: &str) -> RpcRequest {
    let RpcRequest::Invoke(mut call) = Fixture::invoke_request(
        &f.client,
        target,
        "transfer.file",
        json!({
            "sourceRef": source, "offset": "0", "length": "4", "chunkBytes": "2",
            "bytesPerSecond": "1000000", "interChunkMs": interval, "writeWaitMs": "3000"
        }),
        None,
    ) else {
        unreachable!()
    };
    call.execution_mode = Some(ExecutionMode::Independent);
    RpcRequest::Invoke(call)
}

#[tokio::test]
async fn disconnect_during_file_write_keeps_unknown_range_until_explicit_reopen() {
    let (f, peer, probe, reopen) = reconnect_fixture().await;
    f.authorize(&f.client, &["content.read"]);
    let old = open_bound_serial(&f).await;
    // 后端只在断线取消后交还首块，首字节确定接纳、次字节结果未知。
    probe
        .write_completes_on_cancel
        .store(true, Ordering::SeqCst);
    let writing = Arc::new(Gate::default());
    probe.steps.lock().unwrap().push_back(support::WriteStep {
        accepted: 1,
        unknown: true,
        gate: Some(writing.clone()),
        advance_ms: 1,
    });
    let RpcResult::Operation(started) = success(
        f.client
            .request(file_request(&f, &transfer_source(&f), &old, "0"))
            .await
            .unwrap(),
    ) else {
        panic!("missing transfer")
    };
    writing.entered().await;
    peer.try_send(None).unwrap();
    let done = f.wait(&started.operation).await;
    assert_eq!(done.state, OperationState::Unknown, "{done:?}");
    let Some(ActionResult::FileTransfer(result)) = &done.result else {
        panic!("missing transfer result")
    };
    assert_eq!(result.requested, 4.into());
    assert_eq!(result.accepted, 1.into());
    assert_eq!(result.unknown, 1.into());
    let raw = f.client.connect_raw().await.unwrap();
    let reference = &result.receipts_ref;
    let query = f.query(
        &f.target("transfer_receipts", reference.id.as_str()),
        "transfer.receiptsRead",
        json!({"receiptsRef":reference,"startOrdinal":"0","maxReceipts":"2","maxBytes":"50000"}),
    );
    let RpcResult::Query(QueryResult::FileTransferReceipts(receipts)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("receipt page")
    };
    drop(raw);
    assert!(receipts.sealed);
    assert_eq!(receipts.count, 1.into());
    let receipt = &receipts.receipts[0].receipt;
    assert_eq!(
        receipt.accepted_ranges,
        [ByteRange {
            start: 0.into(),
            end: 1.into()
        }]
    );
    assert_eq!(
        receipt.unknown_ranges,
        [ByteRange {
            start: 1.into(),
            end: 2.into()
        }]
    );
    let stopped = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let QueryResult::Session(snapshot) = f.read(&old, "session.get").await else {
                panic!("session")
            };
            if snapshot
                .reconnect
                .as_ref()
                .is_some_and(|status| status.state == ReconnectState::Stopped)
            {
                break snapshot;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("automatic reopen must stop on unknown write");
    assert_eq!(stopped.tx_gate, TxGate::ControlUnknown);
    assert_eq!(
        stopped.reconnect.unwrap().last_error.unwrap().code,
        "CONTROL_UNKNOWN"
    );
    assert!(!reopen.entered.load(Ordering::SeqCst));
    reopen.release();
    let device = f.target("device", stopped.device_id.as_str());
    let opened = f
        .invoke(
            &device,
            "device.open",
            json!({"configuration":stopped.configuration}),
            None,
        )
        .await;
    let Some(ActionResult::Opened(current)) = opened.result else {
        panic!("explicit reopen: {opened:?}")
    };
    assert_eq!(current.session_id, old.id);
    assert_eq!(
        current.session_epoch,
        old.session_epoch.unwrap().checked_next().unwrap()
    );
    assert_eq!(f.wait(&started.operation).await, done);
    assert_eq!(probe.writes.lock().unwrap().len(), 1);
    assert_eq!(probe.writes.lock().unwrap()[0].1, [0, 10]);
    let target = Target {
        session_epoch: Some(current.session_epoch),
        ..old
    };
    let fresh = f
        .invoke(
            &target,
            "session.tx",
            json!({"bytesBase64":"CQ==","writeWaitMs":"1000"}),
            None,
        )
        .await;
    assert_eq!(support::receipt(&fresh).outcome, TxOutcome::Accepted);
    assert_eq!(probe.writes.lock().unwrap().len(), 2);
    assert_eq!(probe.writes.lock().unwrap()[1].1, [9]);
    f.finish().await;
}

#[tokio::test]
async fn reconnect_interrupts_file_and_requires_explicit_restart_before_queued_tx() {
    let (f, peer, probe, reopen) = reconnect_fixture().await;
    f.authorize(&f.client, &["content.read"]);
    let old = open_bound_serial(&f).await;
    let source = transfer_source(&f);
    let request = |target: &Target, interval: &str| file_request(&f, &source, target, interval);
    let bytes = || {
        probe
            .writes
            .lock()
            .unwrap()
            .iter()
            .flat_map(|entry| entry.1.iter().copied())
            .collect::<Vec<_>>()
    };
    // 第一块写出后在节流等待期断开，不能把剩余字节交给重开的设备。
    let RpcResult::Operation(first) =
        success(f.client.request(request(&old, "30000")).await.unwrap())
    else {
        panic!("missing transfer")
    };
    support::until(|| !probe.writes.lock().unwrap().is_empty()).await;
    peer.try_send(None).unwrap();
    reopen.entered().await;
    reopen.release();
    let current = tokio::time::timeout(Duration::from_secs(10), new_session_scope(&f, &old))
        .await
        .unwrap()
        .target;
    assert_eq!(
        current.session_epoch,
        Some(old.session_epoch.unwrap().checked_next().unwrap())
    );
    let interrupted = f.wait(&first.operation).await;
    assert!(
        matches!(
            interrupted.state,
            OperationState::Failed | OperationState::Cancelled
        ),
        "{interrupted:?}"
    );
    assert_eq!(interrupted.target, old);
    let Some(ActionResult::FileTransfer(partial)) = interrupted.result else {
        panic!("missing partial receipt: {interrupted:?}")
    };
    assert_eq!(partial.requested, 4.into());
    assert_eq!(partial.accepted, 2.into());
    assert_eq!(partial.unknown, 0.into());
    let stale = f.client.request(request(&old, "0")).await.unwrap();
    assert!(
        matches!(&stale, RpcReply::Failure { error, .. } if error.code == "EPOCH_MISMATCH"),
        "{stale:?}"
    );
    assert_eq!(bytes(), [0, 10]);
    // 显式重发时卡住首块，手动发送必须等文件交还写入权。
    let writing = Arc::new(Gate::default());
    probe.steps.lock().unwrap().push_back(support::WriteStep {
        accepted: 2,
        unknown: false,
        gate: Some(writing.clone()),
        advance_ms: 1,
    });
    let RpcResult::Operation(next) =
        success(f.client.request(request(&current, "0")).await.unwrap())
    else {
        panic!("missing restart")
    };
    writing.entered().await;
    let manual = Fixture::submit(
        &f.client,
        &current,
        "session.tx",
        json!({"bytesBase64":"CQ==","writeWaitMs":"3000"}),
        None,
    )
    .await;
    assert_eq!(bytes(), [0, 10, 0, 10]);
    writing.release();
    let done = f.wait(&next.operation).await;
    assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
    let sent = f.wait(&manual).await;
    assert_eq!(support::receipt(&sent).outcome, TxOutcome::Accepted);
    assert_eq!(
        support::receipt(&sent).session_epoch,
        current.session_epoch.unwrap()
    );
    assert_eq!(bytes(), [0, 10, 0, 10, 255, 1, 9]);
    f.finish().await;
}

#[tokio::test]
async fn host_ipc_reconnect_replaces_state_and_raw_subscriptions_without_replaying_tx() {
    let (f, peer, probe, gate) = reconnect_fixture().await;
    f.authorize(&f.client, &["content.read"]);
    let old = open_bound_serial(&f).await;
    let tx = f
        .invoke(
            &old,
            "session.tx",
            json!({"bytesBase64":"AQID","writeWaitMs":"1000"}),
            None,
        )
        .await;
    assert_eq!(support::receipt(&tx).outcome, TxOutcome::Accepted);
    let raw = f.client.connect_raw().await.unwrap();
    tokio::time::timeout(Duration::from_secs(12), async {
        let scope = session_scope(&f, &old.id).await;
        assert_eq!(scope.target, old);
        let (subscription, mut cursor, initial) = watch_session(&f, &scope).await;
        assert_eq!(initial.state, SessionState::Open);
        let (old_raw, old_cursor) = receive_from_peer(&f, &raw, &old, &peer, b"before").await;
        peer.try_send(None).unwrap();
        let mut stages = [
            (ReconnectState::Idle, 0),
            (ReconnectState::Waiting, 0),
            (ReconnectState::Attempting, 1),
        ]
        .into_iter();
        let mut last = None;
        loop {
            let message = f.client.next_event().await.unwrap().unwrap().body;
            if matches!(message, IpcMessage::SubscriptionEnded { .. }) {
                assert_ended(message, &subscription, "EPOCH_MISMATCH");
                break;
            }
            let change = session_change(message, &subscription, &mut cursor);
            assert_eq!(change.session_id, old.id);
            assert_eq!(Some(change.session_epoch), old.session_epoch);
            assert_eq!(change.state, SessionState::Disconnected);
            let status = change.reconnect.unwrap();
            // 旧会话结算时能再次发布相同阶段。逐条验证游标，只按状态变化推进。
            let stage = (status.state, status.attempts.get());
            if last == Some(stage) {
                continue;
            }
            assert_eq!(stages.next(), Some(stage));
            last = Some(stage);
            if status.state == ReconnectState::Attempting {
                gate.entered().await;
                gate.release();
            }
        }
        assert_eq!(stages.next(), None);
        assert_ended(
            raw.next_event().await.unwrap().unwrap().body,
            &old_raw,
            "BACKEND_DISCONNECTED",
        );
        let current = new_session_scope(&f, &old).await;
        let expected = Target {
            session_epoch: Some(initial.session_epoch.checked_next().unwrap()),
            ..old
        };
        assert_eq!(current.target, expected);
        let (new_subscription, mut new_cursor, mut session) = watch_session(&f, &current).await;
        assert_ne!(new_subscription, subscription);
        // 新代 open 快照可能先于自动重连登记到达，也可能已经是 idle。
        if session.reconnect.is_none() {
            let message = f.client.next_event().await.unwrap().unwrap().body;
            session = session_change(message, &new_subscription, &mut new_cursor);
        }
        assert_eq!(session.session_id, expected.id);
        assert_eq!(Some(session.session_epoch), expected.session_epoch);
        assert_eq!(session.state, SessionState::Open);
        let status = session.reconnect.unwrap();
        assert_eq!(
            (status.state, status.attempts.get()),
            (ReconnectState::Idle, 0)
        );
        let (new_raw, new_cursor) =
            receive_from_peer(&f, &raw, &current.target, &peer, b"after").await;
        assert_ne!(new_raw, old_raw);
        assert_ne!(new_cursor.scope_id, old_cursor.scope_id);
    })
    .await
    .expect("client did not observe the reconnect");
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 2);
    assert_eq!(probe.writes.lock().unwrap().len(), 1);
    assert_eq!(probe.writes.lock().unwrap()[0].1, [1, 2, 3]);
    drop(raw);
    f.finish().await;
}

#[tokio::test]
async fn lan_read_only_metrics_bracket_owner_rx_until_session_share_is_revoked() {
    use lan_route::{manage, operator, paired_mcp, stop};
    async fn observed(remote: &HostClient, target: &Target) -> u64 {
        let QueryResult::SessionMetrics(metrics) =
            Fixture::read_as(remote, target, "session.metrics").await
        else {
            panic!("expected session metrics")
        };
        assert_eq!(metrics.instance_epoch, remote.attachment().instance_epoch);
        assert_eq!(metrics.session_id, target.id);
        assert_eq!(Some(metrics.session_epoch), target.session_epoch);
        metrics.observed_mono_ns.get()
    }
    let (f, peer, probe, _gate) = reconnect_fixture().await;
    let target = open_bound_serial(&f).await;
    let owner = operator(f._dir.path()).await;
    let caller = support::Profile::isolated("lan-clock-caller-");
    let (remote, caller_task, _) =
        paired_mcp(&owner, caller.path(), &target, LanShareAccess::ReadOnly).await;
    let raw = remote.connect_raw().await.unwrap();
    tokio::time::timeout(Duration::from_secs(12), async {
        let before = observed(&remote, &target).await;
        let (_, _, time) = receive_after_subscribe(&remote, &raw, &target, b"sync", || {
            peer.try_send(Some(b"sync")).unwrap()
        })
        .await;
        let after = observed(&remote, &target).await;
        assert_eq!(
            time.clock_id,
            id(&format!(
                "clock-{}",
                remote.attachment().instance_epoch.get()
            ))
        );
        assert_eq!(time.precision.source, TimeSource::HostRead);
        assert_eq!(
            time.precision.sync_method,
            "host_suspend_inclusive_quantized"
        );
        let resolution = time.precision.resolution_ns.get();
        assert_eq!(resolution, 1_000_000);
        let rx = time.source_mono_ns.get();
        assert_eq!(rx % resolution, 0);
        assert!((before / resolution * resolution..=after).contains(&rx));

        let paired = manage(&owner, LanAccessParams::Status {})
            .await
            .peers
            .remove(0);
        manage(
            &owner,
            LanAccessParams::SetShares {
                expected: None,
                peer: paired.peer,
                shares: vec![],
            },
        )
        .await;
        let read = Fixture::query_as(&remote, &target, "session.metrics", json!({}));
        let denied = remote.request(RpcRequest::Query(read)).await.unwrap();
        assert!(
            matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED")
        );
        let cursor = Fixture::query_as(&remote, &target, "stream.cursor", json!({}));
        let denied = raw.request(RpcRequest::Query(cursor)).await.unwrap();
        assert!(
            matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED")
        );
    })
    .await
    .expect("LAN clock and Raw observation timed out");
    drop(raw);
    drop(remote);
    drop(owner);
    stop(caller_task).await;
    f.finish().await;
    assert!(probe.writes.lock().unwrap().is_empty());
}

#[tokio::test]
async fn lan_reconnect_requires_a_new_session_share_after_device_reopen() {
    use lan_route::{enable, manage, operator, paired_mcp, stop};
    use tokio::time::timeout;

    async fn send(f: &Fixture, remote: &HostClient, target: &Target, bytes: &[u8]) {
        let admitted = Fixture::submit(
            remote,
            target,
            "session.tx",
            json!({"bytesBase64":STANDARD.encode(bytes),"writeWaitMs":"1000"}),
            None,
        )
        .await;
        let finished = f.wait(&admitted).await;
        assert_eq!(finished.target, *target);
        assert_eq!(finished.execution_host_id, target.host_id);
        assert_eq!(finished.actor_id, remote.attachment().actor_id);
        assert_eq!(support::receipt(&finished).outcome, TxOutcome::Accepted);
    }

    let (f, peer, probe, gate) = reconnect_fixture().await;
    let old = open_bound_serial(&f).await;
    let owner = operator(f._dir.path()).await;
    let caller = support::Profile::isolated("lan-reconnect-caller-");
    let (remote, caller_task, address) =
        paired_mcp(&owner, caller.path(), &old, LanShareAccess::Operate).await;
    send(&f, &remote, &old, b"before").await;
    manage(&owner, LanAccessParams::Disable {}).await;
    timeout(Duration::from_secs(5), remote.wait_for_disconnect())
        .await
        .unwrap();

    // 监听仍关闭，只有持口端根据已保存的设备身份和重连策略重新打开。
    let current = timeout(Duration::from_secs(12), async {
        let scope = session_scope(&f, &old.id).await;
        let (subscription, _, _) = watch_session(&f, &scope).await;
        peer.try_send(None).unwrap();
        gate.entered().await;
        gate.release();
        loop {
            let message = f.client.next_event().await.unwrap().unwrap().body;
            if matches!(message, IpcMessage::SubscriptionEnded { .. }) {
                assert_ended(message, &subscription, "EPOCH_MISMATCH");
                break;
            }
        }
        new_session_scope(&f, &old).await.target
    })
    .await
    .expect("owner did not reopen the bound session while LAN was offline");
    assert_eq!(
        current,
        Target {
            session_epoch: Some(old.session_epoch.unwrap().checked_next().unwrap()),
            ..old.clone()
        }
    );
    assert_eq!(probe.writes.lock().unwrap().len(), 1);
    assert_eq!(enable(&owner, &address).await, address);
    let resumed = remote.reconnect().await.unwrap();
    assert_eq!(resumed.attachment().actor_id, remote.attachment().actor_id);
    assert_eq!(
        resumed.attachment().instance_epoch,
        remote.attachment().instance_epoch
    );

    // 旧代的精确共享仍可匹配旧目标，但不能让过期操作接纳，也不能授权新代。
    let before = f.store.operation_metadata().unwrap();
    let read = Fixture::query_as(&resumed, &current, "session.get", json!({}));
    let denied = resumed.request(RpcRequest::Query(read)).await.unwrap();
    assert!(matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"));
    for (target, code) in [(&old, "EPOCH_MISMATCH"), (&current, "PERMISSION_DENIED")] {
        let request = Fixture::invoke_request(
            &resumed,
            target,
            "session.tx",
            json!({"bytesBase64":"WA==","writeWaitMs":"1000"}),
            None,
        );
        let RpcReply::Failure { error, .. } = resumed.request(request).await.unwrap() else {
            panic!("TX was admitted before the new session was shared")
        };
        assert_eq!(error.code, code);
        assert!(error.operation_id.is_none());
    }
    assert_eq!(f.store.operation_metadata().unwrap(), before);

    let paired = manage(&owner, LanAccessParams::Status {})
        .await
        .peers
        .remove(0);
    assert_eq!(paired.shares.len(), 1);
    assert_eq!(paired.shares[0].target, old);
    manage(
        &owner,
        LanAccessParams::SetShares {
            expected: None,
            peer: paired.peer,
            shares: vec![LanShare {
                target: current.clone(),
                access: LanShareAccess::Operate,
                capture_revision: None,
                recording: false,
            }],
        },
    )
    .await;
    let QueryResult::Session(snapshot) = Fixture::read_as(&resumed, &current, "session.get").await
    else {
        panic!("expected the newly shared session")
    };
    assert_eq!(snapshot.session_id, old.id);
    assert_eq!(Some(snapshot.session_epoch), current.session_epoch);
    assert_eq!(snapshot.state, SessionState::Open);
    assert_eq!(snapshot.tx_gate, TxGate::Ready);
    assert_eq!(probe.writes.lock().unwrap().len(), 1);
    send(&f, &resumed, &current, b"after").await;
    drop(resumed);
    drop(remote);
    drop(owner);
    stop(caller_task).await;
    f.finish().await;
    assert_eq!(probe.opens.load(Ordering::SeqCst), 2);
    let writes = probe.writes.lock().unwrap();
    assert_eq!(writes.len(), 2);
    assert_eq!(writes[0].1, b"before");
    assert_eq!(writes[1].1, b"after");
}

#[cfg(unix)]
#[tokio::test]
async fn native_pty_hangup_reopens_the_bound_session_and_rejects_old_tx() {
    use serial_workbench_host::device::serial::SerialProvider;
    use std::{
        fs::File,
        io::{Read, Write},
        os::fd::AsRawFd,
    };

    async fn send(f: &Fixture, target: &Target, master: &mut File, byte: u8) {
        let tx = f
            .invoke(
                target,
                "session.tx",
                json!({"bytesBase64":STANDARD.encode([byte]),"writeWaitMs":"1000"}),
                None,
            )
            .await;
        assert_eq!(support::receipt(&tx).outcome, TxOutcome::Accepted);
        let mut ready = libc::pollfd {
            fd: master.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        while unsafe { libc::poll(&mut ready, 1, 0) } == 0 {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        assert_ne!(ready.revents & libc::POLLIN, 0);
        let mut bytes = [0; 2];
        let count = master.read(&mut bytes).unwrap();
        assert_eq!(&bytes[..count], &[byte]);
    }

    // 受控目录提供稳定的绑定身份。串口打开、传输、主端挂断和清理均经过原生后端。
    let (mut first, first_slave, original) = pty_endpoint::open();
    let (mut second, second_slave, replacement) = pty_endpoint::open();
    assert_ne!(original.system_name, replacement.system_name);
    let provider = SerialProvider::new(original.host_id.clone());
    let ports = Mutex::new([original, replacement].into_iter());
    let opener: TransportOpener = Arc::new(move |id, configuration| {
        let mut port = ports.lock().unwrap().next().expect("unexpected third open");
        port.device_id.clone_from(id);
        provider.open(&port, configuration)
    });
    let f = Fixture::with_provider(false, Some(opener)).await;
    f.authorize(&f.client, &["content.read"]);
    let old = open_bound_serial(&f).await;
    drop(first_slave);
    let raw = f.client.connect_raw().await.unwrap();
    tokio::time::timeout(Duration::from_secs(12), async {
        send(&f, &old, &mut first, b'A').await;
        let (subscription, before, _) =
            receive_after_subscribe(&f.client, &raw, &old, b"1", || {
                first.write_all(b"1").unwrap()
            })
            .await;
        drop(first);
        assert_ended(
            raw.next_event().await.unwrap().unwrap().body,
            &subscription,
            "BACKEND_DISCONNECTED",
        );
        let current = new_session_scope(&f, &old).await.target;
        drop(second_slave);
        assert_eq!(
            current,
            Target {
                session_epoch: Some(old.session_epoch.unwrap().checked_next().unwrap()),
                ..old.clone()
            }
        );
        let stale = Fixture::invoke_request(
            &f.client,
            &old,
            "session.tx",
            json!({"bytesBase64":STANDARD.encode(b"X"),"writeWaitMs":"1000"}),
            None,
        );
        let RpcReply::Failure { error, .. } = f.client.request(stale).await.unwrap() else {
            panic!("stale session TX was admitted")
        };
        assert_eq!(error.code, "EPOCH_MISMATCH");
        assert!(error.operation_id.is_none());
        send(&f, &current, &mut second, b'B').await;
        let (_, after, _) = receive_after_subscribe(&f.client, &raw, &current, b"2", || {
            second.write_all(b"2").unwrap()
        })
        .await;
        assert_ne!(before.scope_id, after.scope_id);
        assert_eq!(f.provider.opens.load(Ordering::SeqCst), 2);
    })
    .await
    .expect("PTY reconnect deadline");
    drop(raw);
    f.finish().await;
}

#[tokio::test]
async fn bound_open_resolves_current_workspace_and_requires_its_read_permission() {
    let f = Fixture::new().await;
    let mut workspace = f.workspace();
    workspace.bindings[0].device_id = id("virtual:echo");
    workspace.bindings[0].fingerprint = DeviceFingerprint {
        transport: DeviceTransportKind::Virtual,
        vid: None,
        pid: None,
        serial_number: Some("echo".into()),
        topology_path: None,
        evidence: IdentityEvidence::SerialNumber,
    };
    WorkspaceService::new(f.store.clone(), id("bench"))
        .save(0.into(), workspace)
        .unwrap();
    let target = f.target("device", "virtual:echo");
    let params = json!({"configuration":SerialConfiguration::default(),"binding":{"workspaceId":"bench","bindingId":"binding"}});
    f.auth
        .revoke(
            &f.operator,
            RevokeParams {
                actor_id: f.client.attachment().actor_id.clone(),
                permissions: vec!["metadata.read".into()],
                targets: vec![f.target("workspace", "bench")],
            },
        )
        .unwrap();
    let before = f.store.operation_metadata().unwrap();
    let request = Fixture::invoke_request(&f.client, &target, "device.open", params, None);
    let reply = f.client.request(request).await.unwrap();
    let RpcReply::Failure { error, .. } = reply else {
        panic!("expected admission denial: {reply:?}")
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    assert_eq!(error.operation_id, None);
    assert_eq!(f.store.operation_metadata().unwrap(), before);
    f.finish().await;
}
