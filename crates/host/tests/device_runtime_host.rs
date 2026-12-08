use serde_json::json;
use serial_workbench_client::{ConnectOptions, HostClient};
use serial_workbench_core::*;
use serial_workbench_host::{
    Host,
    auth::{AuthService, AuthenticatedActor},
    device::{DeviceProvider, virtual_backend::VirtualTransport},
    ipc::HostServer,
    storage::Store,
    workspace::WorkspaceService,
};
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::sync::oneshot;
fn id(value: &str) -> Id {
    Id::try_from(value).unwrap()
}
struct Provider {
    host: Id,
    opens: AtomicUsize,
    second_port: bool,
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
        _: &DeviceDescriptor,
        configuration: &SerialConfiguration,
    ) -> BackendResult<Box<dyn Transport>> {
        self.opens.fetch_add(1, Ordering::SeqCst);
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
        let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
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
        f.auth
            .authorize(
                &f.operator,
                AuthorizeParams {
                    client_id: f.client.attachment().client_id.clone(),
                    permissions: vec![
                        "metadata.read".into(),
                        "device.modify".into(),
                        "workspace.modify".into(),
                    ],
                    targets: vec![f.host()],
                    expires_at: None,
                },
            )
            .unwrap();
        f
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
        let a = self.client.attachment();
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
        let RpcResult::Query(result) = success(
            self.client
                .request(RpcRequest::Query(self.query(target, action, json!({}))))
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
        let q = self.query(target, action, params);
        let call = Call {
            protocol_version: q.protocol_version,
            host_id: q.host_id,
            instance_epoch: q.instance_epoch,
            actor_id: q.actor_id,
            request_id: q.request_id,
            request_context: self.client.attachment().request_context.clone(),
            action_id: q.action_id,
            target: q.target,
            params: q.params,
            reveal_target: q.reveal_target,
            expected_revision: revision,
            lease_id: None,
            execution_mode: None,
            workspace_startup: None,
        };
        let RpcResult::Operation(result) =
            success(self.client.request(RpcRequest::Invoke(call)).await.unwrap())
        else {
            panic!("operation")
        };
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let current = self
                    .store
                    .get(&self.operator, &result.operation.operation_id)
                    .unwrap();
                if !matches!(
                    current.state,
                    OperationState::Queued
                        | OperationState::Running
                        | OperationState::CancelRequested
                ) {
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
    async fn finish(self) {
        self.stop.send(()).unwrap();
        self.running.await.unwrap().unwrap();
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
    let opened = f
        .invoke(
            &target,
            "device.open",
            json!({"configuration":SerialConfiguration::default()}),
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
    f.finish().await;
}

#[tokio::test]
async fn host_favorites_and_rebind_share_document_cas_and_preserve_binding_preferences() {
    let f = Fixture::new().await;
    let workspace = f.workspace();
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
            json!({"bindingId":"binding","deviceId":"virtual:echo"}),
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
    assert_eq!(
        saved.document.value.bindings[0].device_id,
        id("virtual:echo")
    );
    assert_eq!(
        serde_json::to_value(&saved.document.value.bindings[0]).unwrap()["portName"],
        "virtual:echo"
    );
    assert_eq!(
        saved.document.value.bindings[0].configuration,
        workspace.bindings[0].configuration
    );
    assert_eq!(
        saved.document.value.bindings[0].reconnect,
        workspace.bindings[0].reconnect
    );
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
    f.finish().await;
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

#[tokio::test]
async fn simultaneous_serial_ports_keep_independent_configuration_and_close_targets() {
    let f = Fixture::with_second_port(true).await;
    let QueryResult::Devices(directory) = f.read(&f.host(), "device.refresh").await else {
        panic!("device directory")
    };
    let mut connections = Vec::new();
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
        connections.push((target, configuration));
    }
    assert_ne!(connections[0].0.id, connections[1].0.id);
    for (target, configuration) in &connections {
        let QueryResult::Session(snapshot) = f.read(target, "session.get").await else {
            panic!("session snapshot")
        };
        assert_eq!(&snapshot.configuration, configuration);
        assert_eq!(snapshot.session_epoch, target.session_epoch.unwrap());
    }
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
    assert_eq!(second.configuration, connections[1].1);
    assert_eq!(f.provider.opens.load(Ordering::SeqCst), 2);
    f.finish().await;
}

#[tokio::test]
async fn bound_serial_open_registers_the_saved_reconnect_policy() {
    let f = Fixture::new().await;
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
    let q = f.query(&target, "device.open", params);
    let call = Call {
        protocol_version: q.protocol_version,
        host_id: q.host_id,
        instance_epoch: q.instance_epoch,
        actor_id: q.actor_id,
        request_id: q.request_id,
        request_context: f.client.attachment().request_context.clone(),
        action_id: q.action_id,
        target: q.target,
        params: q.params,
        reveal_target: q.reveal_target,
        expected_revision: None,
        lease_id: None,
        execution_mode: None,
        workspace_startup: None,
    };
    let reply = f.client.request(RpcRequest::Invoke(call)).await.unwrap();
    let RpcReply::Failure { error, .. } = reply else {
        panic!("expected admission denial: {reply:?}")
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    assert_eq!(error.operation_id, None);
    assert_eq!(f.store.operation_metadata().unwrap(), before);
    f.finish().await;
}
