use crate::support::id;
use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
use serial_workbench_core::*;
use serial_workbench_host::{
    Host,
    ipc::HostServer,
    lan::{LanShare, LanShareAccess},
};
use std::{path::Path, sync::Arc, time::Duration};
use tokio::{sync::oneshot, task::JoinHandle, time::timeout};

pub(crate) type ServerTask = (oneshot::Sender<()>, JoinHandle<HostResult<()>>);

pub(crate) fn serve(mut server: HostServer, host: Host) -> ServerTask {
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    (stop, task)
}

pub(crate) async fn stop((signal, task): ServerTask) {
    signal.send(()).unwrap();
    timeout(Duration::from_secs(5), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}

pub(crate) async fn operator(profile: &Path) -> HostClient {
    let mut options = ConnectOptions::new(
        profile.to_owned(),
        id("lan-receipt-operator"),
        ClientKind::Cli,
    );
    options.user_control_credential = Some(read_user_control_credential(profile).unwrap());
    HostClient::connect(options).await.unwrap()
}

pub(crate) async fn manage(client: &HostClient, params: LanAccessParams) -> LanAccessResult {
    let reply = client.request(RpcRequest::LanAccess(params)).await.unwrap();
    match reply {
        RpcReply::Success { result, .. } => match *result {
            RpcResult::LanAccess(status) => status,
            _ => panic!("Expected LAN status"),
        },
        RpcReply::Failure { error, .. } => panic!("LAN access command failed: {error:?}"),
    }
}

pub(crate) async fn enable(client: &HostClient, address: &str) -> String {
    let listener = manage(
        client,
        LanAccessParams::Enable {
            address: address.into(),
        },
    )
    .await;
    let LanListenerState::Listening { address } = listener.listener else {
        panic!("Expected the owner Host to listen");
    };
    address
}

pub(crate) async fn paired_mcp(
    owner_operator: &HostClient,
    caller_profile: &Path,
    session: &Target,
    access: LanShareAccess,
) -> (HostClient, ServerTask, String) {
    let mut caller_server = HostServer::bind(caller_profile).await.unwrap();
    let caller_peer = caller_server.lan_endpoint().unwrap().peer();
    let caller_auth = caller_server.auth();
    let caller = Host::with_runtime(
        caller_server.store(),
        caller_auth.clone(),
        Arc::new(serial_workbench_host::clock::SystemClock::new().unwrap()),
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await
    .unwrap();
    let caller_task = serve(caller_server, caller);
    let caller_operator = operator(caller_profile).await;
    let owner_peer = manage(owner_operator, LanAccessParams::Status {})
        .await
        .local_peer;
    let address = enable(owner_operator, "127.0.0.1:0").await;
    manage(
        owner_operator,
        LanAccessParams::SetShares {
            expected: None,
            peer: caller_peer.clone(),
            shares: vec![LanShare {
                target: session.clone(),
                access,
                capture_revision: None,
                recording: false,
            }],
        },
    )
    .await;
    manage(
        &caller_operator,
        LanAccessParams::SetShares {
            expected: None,
            peer: owner_peer.clone(),
            shares: vec![],
        },
    )
    .await;

    let mut options = ConnectOptions::new(
        caller_profile.to_owned(),
        id("lan-receipt-mcp"),
        ClientKind::Mcp,
    );
    let local = HostClient::connect(options.clone()).await.unwrap();
    let caller_user = caller_auth
        .authenticate_user_control(
            &caller_operator.attachment().client_id,
            &read_user_control_credential(caller_profile).unwrap(),
        )
        .unwrap();
    caller_auth
        .authorize(
            &caller_user,
            AuthorizeParams {
                client_id: local.attachment().client_id.clone(),
                permissions: vec![LAN_CONNECT_PERMISSION.into()],
                targets: vec![Target {
                    host_id: caller_peer.host_id.clone(),
                    kind: ResourceKind::try_from("host").unwrap(),
                    id: caller_peer.host_id,
                    session_id: None,
                    session_epoch: None,
                }],
                expires_at: None,
            },
        )
        .unwrap();
    options.lan_route = Some(LanRoute {
        host_id: owner_peer.host_id,
        address: address.clone(),
    });
    (
        HostClient::connect(options).await.unwrap(),
        caller_task,
        address,
    )
}

pub(crate) async fn open_virtual_echo(host: &Host, host_id: Id) -> Target {
    let device = Target {
        host_id,
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
        session_id: None,
        session_epoch: None,
    };
    let opened = host
        .devices()
        .open(
            &device,
            OpenParams {
                transport_params: None,
                binding: None,
                configuration: SerialConfiguration::default(),
            },
        )
        .await
        .unwrap();
    Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device
    }
}
