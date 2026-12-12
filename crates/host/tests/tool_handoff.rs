mod support;
#[cfg(any(
    target_os = "linux",
    target_os = "macos",
    all(windows, debug_assertions, feature = "firmware-e2e")
))]
use support as test_support;
#[cfg(target_os = "linux")]
#[path = "support/esp32_qemu.rs"]
mod esp32_qemu;
#[cfg(target_os = "macos")]
#[path = "support/firmware_peer.rs"]
mod firmware_peer;
#[cfg(target_os = "macos")]
#[path = "support/macos_pty.rs"]
mod macos_pty;
#[cfg(target_os = "macos")]
#[path = "support/macos_serial_peer.rs"]
mod macos_serial_peer;
#[cfg(target_os = "linux")]
#[path = "support/openocd_peer.rs"]
mod openocd_peer;
#[cfg(any(target_os = "linux", target_os = "macos"))]
#[path = "support/optiboot_peer.rs"]
mod optiboot_peer;
#[cfg(any(target_os = "linux", target_os = "macos"))]
#[path = "support/sam_ba_peer.rs"]
mod sam_ba_peer;
#[cfg(any(
    target_os = "linux",
    target_os = "macos",
    all(windows, debug_assertions, feature = "firmware-e2e")
))]
#[cfg_attr(windows, allow(dead_code))]
#[path = "support/tool_handoff_package.rs"]
mod tool_handoff_package;
#[cfg(target_os = "linux")]
#[path = "support/tty0tty_peer.rs"]
mod tty0tty_peer;
#[cfg(target_os = "linux")]
#[path = "support/usb_dfu_peer.rs"]
mod usb_dfu_peer;

use serde_json::{Value, json};
use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
use serial_workbench_core::*;
use serial_workbench_host::{Host, ipc::HostServer};
use std::{sync::Arc, time::Duration};
use support::{Profile, id};
use tokio::sync::oneshot;

#[cfg(any(
    target_os = "linux",
    target_os = "macos",
    all(windows, debug_assertions, feature = "firmware-e2e")
))]
impl tool_handoff_package::SignedHandoffFixture {
    fn install_reference(
        store: &serial_workbench_host::storage::Store,
        profile: &std::path::Path,
        tool: &str,
    ) -> Self {
        use sha2::{Digest as _, Sha256};
        use std::fs;

        let read_fixture = |kind| {
            let variable = format!("SWB_SIGNED_{tool}_{kind}");
            let path = std::env::var_os(&variable).unwrap_or_else(|| panic!("set {variable}"));
            fs::read(path).unwrap_or_else(|error| panic!("cannot read {variable}: {error}"))
        };
        let archive = read_fixture("ARCHIVE");
        let receipt = read_fixture("RECEIPT");
        let receipt: serde_json::Value = serde_json::from_slice(&receipt).unwrap();
        assert_eq!(
            receipt["archiveSha256"],
            format!("{:x}", Sha256::digest(&archive))
        );
        let approval: NodeSourceApproveParams =
            serde_json::from_value(receipt["sourceApproval"].clone()).unwrap();
        Self::install_signed(
            store,
            profile,
            profile.into(),
            archive,
            approval.source,
            approval.key_id,
            approval.public_key,
        )
    }
}

fn query(client: &HostClient, action: &str, target: &Target, params: Value) -> Query {
    let attached = client.attachment();
    Query {
        protocol_version: attached.protocol_version,
        host_id: attached.host_id.clone(),
        instance_epoch: attached.instance_epoch,
        actor_id: attached.actor_id.clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        action_id: id(action),
        target: target.clone(),
        params: serde_json::from_value(params).unwrap(),
        reveal_target: serde_json::from_value(json!({"pageId":"workbench"})).unwrap(),
    }
}

fn call(client: &HostClient, action: &str, target: &Target, params: Value) -> Call {
    let q = query(client, action, target, params);
    Call {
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
        expected_revision: None,
        lease_id: None,
        execution_mode: (action == "session.toolHandoff").then_some(ExecutionMode::Independent),
        workspace_startup: None,
    }
}

fn accepted(reply: RpcReply) -> Operation {
    let RpcReply::Success { result, .. } = reply else {
        panic!("expected an accepted operation: {reply:?}");
    };
    let RpcResult::Operation(result) = *result else {
        panic!("unexpected reply: {result:?}");
    };
    result.operation
}

fn operation_target(operation: &Operation) -> Target {
    Target {
        host_id: operation.target.host_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        id: operation.operation_id.clone(),
        session_id: None,
        session_epoch: None,
    }
}

async fn inspect_operation(client: &HostClient, operation: &Operation) -> Operation {
    let target = operation_target(operation);
    let reply = client
        .request(RpcRequest::Query(query(
            client,
            "operation.get",
            &target,
            json!({"operationId":target.id}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!(
            "operation {} was not readable: {reply:?}",
            operation.action_id.as_str()
        );
    };
    let RpcResult::Query(QueryResult::Operation(inspection)) = *result else {
        panic!("unexpected operation reply: {result:?}");
    };
    inspection.operation
}

async fn settle(client: &HostClient, operation: Operation) -> Operation {
    settle_with_timeout(client, operation, Duration::from_secs(10)).await
}

async fn settle_with_timeout(
    client: &HostClient,
    mut operation: Operation,
    timeout: Duration,
) -> Operation {
    tokio::time::timeout(timeout, async {
        while !operation.state.is_terminal() {
            operation = inspect_operation(client, &operation).await;
            if !operation.state.is_terminal() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }
    })
    .await
    .unwrap_or_else(|_| panic!("operation did not settle: {operation:?}"));
    operation
}

async fn assert_tx_remains_usable(client: &HostClient, session: &Target) {
    let reply = client
        .request(RpcRequest::Invoke(call(
            client,
            "session.tx",
            session,
            json!({"bytesBase64":"AQID","writeWaitMs":"1000"}),
        )))
        .await
        .unwrap();
    let sent = settle(client, accepted(reply)).await;
    assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
    assert_eq!(sent.target, *session);
    let Some(ActionResult::Tx(receipt)) = sent.result else {
        panic!("expected TX receipt: {sent:?}");
    };
    assert_eq!(Some(receipt.session_epoch), session.session_epoch);
    assert_eq!(Some(&receipt.session_id), session.session_id.as_ref());
    assert_eq!(receipt.outcome, TxOutcome::Accepted);
    assert_eq!(receipt.bytes_base64.as_str(), "AQID");
    assert_eq!(receipt.byte_end.get() - receipt.byte_start.get(), 3);
    assert!(receipt.unknown_ranges.is_empty());
}

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
const WINDOWS_FIRMWARE_LOCATOR: &str = "COM4294967294";

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
#[tokio::test]
#[ignore = "requires the original signed Windows esptool 0.1.0 archive and approval receipt"]
async fn windows_legacy_esptool_receipt_survives_host_restart() {
    use sha2::{Digest as _, Sha256};
    use std::{fs, path::Path};
    use tool_handoff_package::SignedHandoffFixture;
    use windows_sys::Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, GetLastError},
        Storage::FileSystem::QueryDosDeviceW,
    };

    const OPERATOR: &str = "legacy-esptool-operator";
    const FIRMWARE: [u8; 3] = [1, 2, 3];
    const OFFSET: u32 = 0x10000;
    const ERASE_END: u32 = OFFSET + 4096;
    const ARCHIVE_SHA256: &str = "a0a6469470d211d06e399d89bb951a8732ea2fbc754921e8587e17b2f893f9a6";

    // The Host fixture only opens a lock file. The real tool must see an absent native COM port.
    let name = WINDOWS_FIRMWARE_LOCATOR
        .encode_utf16()
        .chain([0])
        .collect::<Vec<_>>();
    let mut paths = [0u16; 1024];
    let count = unsafe { QueryDosDeviceW(name.as_ptr(), paths.as_mut_ptr(), paths.len() as u32) };
    let error = unsafe { GetLastError() };
    assert_eq!(count, 0, "isolated COM name is mapped to a Windows device");
    assert_eq!(error, ERROR_FILE_NOT_FOUND);

    let root = tempfile::Builder::new()
        .prefix("starter-e2e-")
        .tempdir()
        .unwrap();
    let workspace = root.path();
    let profile = workspace.join("host-profile");
    fs::File::create(workspace.join("firmware-device.lock")).unwrap();
    let firmware_path = workspace.join("firmware.bin");
    fs::write(&firmware_path, FIRMWARE).unwrap();

    let seed = HostServer::prepare(&profile).await.unwrap();
    let fixture =
        SignedHandoffFixture::install_reference(&seed.store(), &profile, "LEGACY_ESPTOOL");
    drop(seed);

    let current_executable = Path::new(env!("CARGO_BIN_EXE_serial-workbench-host"));
    let baseline = std::env::var_os("SWB_WINDOWS_LEGACY_ESPTOOL_HOST");
    let initial_executable = baseline.as_deref().map_or(current_executable, Path::new);
    let (host, control) =
        start_windows_legacy_host(workspace, initial_executable, OPERATOR, "initial").await;
    let initial_pid = control.local_process_id();
    let initial_epoch = control.attachment().instance_epoch;
    let actor = control.attachment().actor_id.clone();
    let (data, host_target, session) = open_windows_firmware_session(&control, &profile).await;
    let source = register_firmware(&control, &host_target, &firmware_path).await;
    let mut params = fixture.params(45_000, Some(source.clone()));
    assert!(params.recipe.is_none());
    assert_eq!(params.package_id.as_str(), "swb.reference.esptool");
    assert_eq!(params.tool_id.as_str(), "esptool");
    let reply = control
        .request(RpcRequest::Query(query(
            &control,
            "node.packages.list",
            &host_target,
            json!({}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("installed package list unavailable: {reply:?}");
    };
    let RpcResult::Query(QueryResult::NodePackages(packages)) = *result else {
        panic!("unexpected package list: {result:?}");
    };
    let package = packages
        .packages
        .iter()
        .find(|package| package.id == params.package_id)
        .expect("legacy package missing after startup");
    assert_eq!(package.version.as_deref(), Some("0.1.0"));
    assert_eq!(package.archive_sha256.as_str(), ARCHIVE_SHA256);
    assert!(package.enabled && package.source_verified && package.execution_approved);
    params.expected_install_revision = packages.revision;
    params.esptool = Some(EsptoolFlashParams {
        source_ref: source.clone(),
        offset: OFFSET,
        confirmed_erase_start: OFFSET,
        confirmed_erase_end: ERASE_END,
    });

    let request = call(
        &control,
        "session.toolHandoff",
        &session,
        serde_json::to_value(params).unwrap(),
    );
    let selector = OperationGetParams::ByRequest {
        actor_id: request.actor_id.clone(),
        request_id: request.request_id.clone(),
        request_context: request.request_context.clone(),
    };
    let reply = control.request(RpcRequest::Invoke(request)).await.unwrap();
    let handoff = settle_with_timeout(&control, accepted(reply), Duration::from_secs(55)).await;
    let recorded = inspect_operation(&control, &handoff).await;
    assert_eq!(recorded.state, OperationState::Failed, "{recorded:?}");
    assert!(recorded.started_at.is_some());
    assert_eq!(recorded.error.as_ref().unwrap().code, "TOOL_FAILED");
    let Some(ActionResult::ToolHandoff(receipt)) = &recorded.result else {
        panic!("missing legacy receipt: {recorded:?}");
    };
    assert!(receipt.exit_code.is_some_and(|code| code != 0));
    assert!(!receipt.ownership_unconfirmed);
    assert!(receipt.recipe.is_none());
    let legacy = receipt.esptool.as_ref().expect("missing esptool result");
    assert_eq!(
        serde_json::to_value(legacy).unwrap(),
        json!({
            "sourceRef": source,
            "firmwareSha256": format!("{:x}", Sha256::digest(FIRMWARE)),
            "offset": OFFSET,
            "byteLength": FIRMWARE.len(),
            "eraseStart": OFFSET,
            "eraseEnd": ERASE_END,
            "processStarted": true,
            "writeVerified": false,
        })
    );
    let reopened = receipt
        .reopened
        .as_ref()
        .expect("isolated COM did not reopen");
    assert_windows_firmware_returned(&control, &data, &host_target, &session, reopened).await;
    drop((data, control));
    stop_native_host(host).await;

    let (host, control) =
        start_windows_legacy_host(workspace, current_executable, OPERATOR, "restarted").await;
    assert_ne!(control.local_process_id(), initial_pid);
    assert_eq!(control.attachment().host_id, host_target.host_id);
    assert_eq!(
        control.attachment().instance_epoch,
        initial_epoch.checked_next().unwrap()
    );
    assert_eq!(control.attachment().actor_id, actor);
    assert_eq!(inspect_operation(&control, &recorded).await, recorded);

    let target = operation_target(&recorded);
    let reply = control
        .request(RpcRequest::Query(query(
            &control,
            "operation.get",
            &target,
            serde_json::to_value(selector).unwrap(),
        )))
        .await
        .unwrap();
    // Avoid printing the historical request context in failure output.
    let RpcReply::Success { result, .. } = reply else {
        panic!("original client could not recover its request after restart");
    };
    let RpcResult::Query(QueryResult::Operation(found)) = *result else {
        panic!("query by historical request did not return an operation");
    };
    assert_eq!(found.operation, recorded);

    let other = connect_windows_firmware_control(
        &profile,
        "legacy-esptool-other",
        Some(current_executable),
    )
    .await
    .unwrap();
    assert_eq!(other.attachment().actor_id, actor);
    assert_ne!(other.attachment().client_id, control.attachment().client_id);
    let reply = other
        .request(RpcRequest::Query(query(
            &other,
            "operation.get",
            &target,
            json!({"operationId":target.id}),
        )))
        .await
        .unwrap();
    let RpcReply::Failure { error, .. } = reply else {
        panic!("a different local control client read the firmware receipt");
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    drop((other, control));
    stop_native_host(host).await;
}

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
async fn start_windows_legacy_host(
    workspace: &std::path::Path,
    executable: &std::path::Path,
    actor: &str,
    phase: &str,
) -> (tokio::process::Child, HostClient) {
    use std::{fs, process::Stdio};
    use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

    let profile = workspace.join("host-profile");
    let log = workspace.join(format!("host-{phase}.log"));
    let mut host = tokio::process::Command::new(executable)
        .args(["--owned-run-stdio", "--profile"])
        .arg(&profile)
        .env("SWB_FIRMWARE_E2E", "1")
        .env("STARTER_TEST_DATA_DIR", workspace)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::from(fs::File::create(&log).unwrap()))
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let pid = host.id().unwrap();
    let control = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            if let Some(status) = host.try_wait().unwrap() {
                panic!(
                    "{phase} Host exited: {status}; {}",
                    fs::read_to_string(&log).unwrap_or_default()
                );
            }
            if let Ok(control) =
                connect_windows_firmware_control(&profile, actor, Some(executable)).await
                && control.local_process_id() == pid
            {
                break control;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap_or_else(|_| {
        panic!(
            "{phase} Host did not attach: {}",
            fs::read_to_string(&log).unwrap_or_default()
        )
    });
    (host, control)
}

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
async fn connect_windows_firmware_control(
    profile: &std::path::Path,
    actor: &str,
    executable: Option<&std::path::Path>,
) -> HostResult<HostClient> {
    let mut options = ConnectOptions::new(profile.into(), id(actor), ClientKind::Desktop);
    options.user_control_credential = Some(read_user_control_credential(profile)?);
    options.expected_host_executable = executable.map(std::path::Path::to_path_buf);
    HostClient::connect(options).await
}

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
async fn open_windows_firmware_session(
    control: &HostClient,
    profile: &std::path::Path,
) -> (HostClient, Target, Target) {
    let data = HostClient::connect(ConnectOptions::new(
        profile.into(),
        id("handoff-owner"),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let host_id = control.attachment().host_id.clone();
    let host = Target {
        kind: ResourceKind::try_from("host").unwrap(),
        id: host_id.clone(),
        host_id,
        session_id: None,
        session_epoch: None,
    };
    let descriptor = native_tty(control, &host, WINDOWS_FIRMWARE_LOCATOR).await;
    let device = Target {
        kind: ResourceKind::try_from("device").unwrap(),
        id: descriptor.device_id,
        ..host.clone()
    };
    allow_write(control, &data, &host, &device).await;
    let reply = invoke(
        &data,
        "device.open",
        &device,
        json!({"configuration": SerialConfiguration::default()}),
    )
    .await;
    let result = settle(&data, accepted(reply)).await;
    let Some(ActionResult::Opened(opened)) = result.result else {
        panic!("simulated COM did not open: {result:?}");
    };
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device
    };
    (data, host, session)
}

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
async fn assert_windows_firmware_returned(
    control: &HostClient,
    data: &HostClient,
    host: &Target,
    session: &Target,
    reopened: &OpenResult,
) {
    assert_eq!(reopened.session_id, session.id);
    assert_eq!(
        reopened.session_epoch,
        session.session_epoch.unwrap().checked_next().unwrap()
    );
    let returned = Target {
        session_epoch: Some(reopened.session_epoch),
        ..session.clone()
    };
    allow_write(control, data, host, &returned).await;
    assert_tx_remains_usable(data, &returned).await;
}

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
#[tokio::test]
async fn windows_signed_recipe_rejects_first_byte_before_handoff() {
    check_windows_signed_recipe(false).await;
}

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
#[tokio::test]
async fn windows_signed_recipe_counts_staged_padding_and_reports_original_firmware() {
    check_windows_signed_recipe(true).await;
}

#[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
async fn check_windows_signed_recipe(padded: bool) {
    use sha2::{Digest as _, Sha256};
    use std::{fs, os::windows::fs::OpenOptionsExt};
    use tool_handoff_package::{ArchivePolicy, SignedHandoffFixture};
    use windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION;

    const REJECTED: [u8; 3] = [b'Q', 2, 3];
    let (policy, original, rejection_code): (_, &[u8], _) = if padded {
        (
            ArchivePolicy {
                recipe: true,
                firmware_padding_alignment: Some(16),
                host_protocol: Some(NodePackageHostProtocolVersion::V0_4),
                ..ArchivePolicy::default()
            },
            b"SDK 0.4 odd image",
            "INVALID_ARGUMENT",
        )
    } else {
        (
            ArchivePolicy {
                recipe: true,
                reject_first_byte: Some(REJECTED[0]),
                host_protocol: Some(NodePackageHostProtocolVersion::V0_3),
                tool_id: Some("esptool"),
                ..ArchivePolicy::default()
            },
            &[b':', 2, 3],
            "FIRMWARE_FORMAT_UNSUPPORTED",
        )
    };
    let tool_id = policy.tool_id.unwrap_or("serial-probe");
    let root = tempfile::Builder::new()
        .prefix("starter-e2e-")
        .tempdir()
        .unwrap();
    let profile = root.path().join("host-profile");
    let mut server = HostServer::prepare(&profile).await.unwrap();
    let fixture = SignedHandoffFixture::install_windows_probe(
        &server.store(),
        &profile.join("tool-fixture"),
        WINDOWS_FIRMWARE_LOCATOR,
        policy,
    );
    // Both the simulated COM provider and the real tool process arbitrate the same Windows file.
    fs::hard_link(
        fixture.device_lock(),
        root.path().join("firmware-device.lock"),
    )
    .unwrap();
    let snapshot = serial_workbench_ipc::startup_config::resolve(Some(profile.clone()))
        .unwrap()
        .snapshot();
    let host = Host::with_firmware_e2e_device(server.store(), server.auth(), snapshot, root.path())
        .await
        .unwrap();
    server.publish_discovery().await.unwrap();
    let (stop, stopped) = oneshot::channel();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    let control = connect_windows_firmware_control(&profile, "handoff-operator", None)
        .await
        .unwrap();
    let (data, host_target, session) = open_windows_firmware_session(&control, &profile).await;

    let firmware = root.path().join("supported.bin");
    fs::write(&firmware, original).unwrap();
    let source = register_firmware(&control, &host_target, &firmware).await;
    let mut params = fixture.params(10_000, Some(source.clone()));
    let reply = control
        .request(RpcRequest::Query(query(
            &control,
            "session.toolRecipes",
            &session,
            json!({}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("signed Windows recipe discovery failed: {reply:?}");
    };
    let RpcResult::Query(QueryResult::SerialToolRecipes(list)) = *result else {
        panic!("unexpected recipe discovery reply: {result:?}");
    };
    let [recipe] = list.recipes.as_slice() else {
        panic!("expected one signed Windows recipe: {list:?}");
    };
    assert_eq!(recipe.archive_sha256, params.archive_sha256);
    assert_eq!(recipe.tool_id.as_str(), tool_id);
    params.expected_install_revision = list.install_revision;
    let mut rejected_params = params.clone();
    let rejected_recipe = rejected_params.recipe.as_mut().unwrap();
    if padded {
        // The shorter confirmation covers the source bytes but omits the padded tail.
        rejected_recipe.confirmed_erase_end = rejected_recipe.offset + original.len() as u32;
    } else {
        let disallowed_file = root.path().join("unsupported.bin");
        fs::write(&disallowed_file, REJECTED).unwrap();
        rejected_recipe.source_ref =
            register_firmware(&control, &host_target, &disallowed_file).await;
    }
    let reply = invoke(
        &control,
        "session.toolHandoff",
        &session,
        serde_json::to_value(rejected_params).unwrap(),
    )
    .await;
    let rejected = settle(&control, accepted(reply)).await;
    assert_eq!(rejected.state, OperationState::Interrupted, "{rejected:?}");
    assert_eq!(rejected.target, session);
    assert!(rejected.started_at.is_none() && rejected.result.is_none());
    assert_eq!(rejected.error.unwrap().code, rejection_code);
    let probe_marker = fixture.device_lock().with_file_name("tool-probed");
    let observed_firmware = fixture
        .device_lock()
        .with_file_name("tool-staged-firmware.bin");
    assert!(!probe_marker.exists());
    assert!(!observed_firmware.exists());
    assert!(!fixture.tool_entered() && !fixture.tool_exited());
    assert!(!fs::read_dir(&profile).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("serial-tool-")
    }));
    let competing = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(fixture.device_lock());
    assert_eq!(
        competing.unwrap_err().raw_os_error(),
        Some(ERROR_SHARING_VIOLATION as i32)
    );
    allow_write(&control, &data, &host_target, &session).await;
    assert_tx_remains_usable(&data, &session).await;

    fixture.allow_tool_exit();
    let reply = invoke(
        &control,
        "session.toolHandoff",
        &session,
        serde_json::to_value(&params).unwrap(),
    )
    .await;
    let handoff = settle(&control, accepted(reply)).await;
    assert_eq!(handoff.state, OperationState::Succeeded, "{handoff:?}");
    assert!(handoff.started_at.is_some());
    assert!(probe_marker.is_file());
    assert!(fixture.tool_entered() && fixture.tool_exited());
    let Some(ActionResult::ToolHandoff(receipt)) = handoff.result else {
        panic!("missing handoff receipt: {handoff:?}");
    };
    assert_eq!(receipt.exit_code, Some(0));
    assert!(!receipt.ownership_unconfirmed);
    let recipe = receipt.recipe.unwrap();
    assert!(recipe.process_started && recipe.write_verified);
    assert_eq!(recipe.archive_sha256, params.archive_sha256);
    assert_eq!(recipe.source_ref, source);
    assert_eq!(recipe.byte_length, original.len() as u32);
    assert_eq!(
        (recipe.offset, recipe.erase_start, recipe.erase_end),
        (256, 256, 512)
    );
    assert_eq!(
        recipe.firmware_sha256.as_str(),
        format!("{:x}", Sha256::digest(original))
    );
    if padded {
        let expected = [original, &[0xff; 15]].concat();
        assert_eq!(expected.len(), 32);
        assert_eq!(fs::read(observed_firmware).unwrap(), expected);
    }
    let reopened = receipt.reopened.expect("simulated COM did not reopen");
    assert_windows_firmware_returned(&control, &data, &host_target, &session, &reopened).await;

    drop((data, control));
    stop.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(10), running)
        .await
        .expect("Host did not stop")
        .unwrap()
        .unwrap();
}

#[cfg(target_os = "linux")]
#[derive(Clone, Copy, PartialEq)]
enum NativeSerialScenario {
    Raw,
    Avrdude(optiboot_peer::Scenario),
    EsptoolCancel,
    EsptoolWrite(esp32_qemu::DownloadMode),
    Bossac(sam_ba_peer::Scenario),
}

#[cfg(target_os = "linux")]
const ESP_FLASH_OFFSET: usize = 0x10000;
#[cfg(target_os = "linux")]
const ESP_FLASH_SECTOR: usize = 4096;

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires an isolated Linux runner with native tty0tty endpoints"]
async fn linux_signed_recipe_writes_and_returns_the_real_serial_pair() {
    check_signed_linux_probe(false).await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires an isolated Linux runner with native tty0tty endpoints"]
async fn linux_named_signed_recipe_writes_and_returns_the_real_serial_pair() {
    check_signed_linux_probe(true).await;
}

#[cfg(target_os = "linux")]
async fn check_signed_linux_probe(named_image: bool) {
    use std::{fs, process::Command};
    use tool_handoff_package::{ArchivePolicy, SignedHandoffFixture};

    const BYTES: &[u8] = b"SWB linux signed tool fixture";
    let profile = Profile::isolated("linux-signed-tool-");
    let tool_source = profile.path().join("serial-probe.rs");
    let tool_binary = profile.path().join("serial-probe");
    fs::write(
        &tool_source,
        include_bytes!("support/linux_serial_probe.rs"),
    )
    .unwrap();
    let output = Command::new(std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
        .args(["--edition=2024", "-C", "debuginfo=0"])
        .arg(&tool_source)
        .arg("-o")
        .arg(&tool_binary)
        .env(
            "SWB_LINUX_SERIAL_PROBE_NAMED_IMAGE",
            if named_image { "1" } else { "0" },
        )
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );

    // Prepare the profile through the production initializer so the store and identity pin agree.
    let seed_host = HostServer::prepare(profile.path()).await.unwrap();
    let executable = fs::read(&tool_binary).unwrap();
    let fixture = SignedHandoffFixture::install_archive_with_policy(
        &seed_host.store(),
        profile.path(),
        profile.path().into(),
        "bin/serial-probe",
        executable,
        ArchivePolicy {
            recipe: true,
            named_linux_image: named_image,
            host_protocol: named_image.then_some(NodePackageHostProtocolVersion::V0_3),
            ..ArchivePolicy::default()
        },
    );
    drop(seed_host);
    check_native_linux_recipe(&profile, fixture, BYTES, NativeSerialScenario::Raw).await;
    if named_image {
        eprintln!("signed_linux_named_tool_path=tool-image proc_self_exe_reopened=true");
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the pinned signed Linux AVRDUDE archive and isolated tty0tty endpoints"]
async fn official_linux_avrdude_writes_and_verifies_optiboot_pages() {
    check_official_linux_avrdude(optiboot_peer::Scenario::ExactReadback).await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the pinned signed Linux AVRDUDE archive and isolated tty0tty endpoints"]
async fn official_linux_avrdude_rejects_corrupt_optiboot_readback_and_returns_port() {
    check_official_linux_avrdude(optiboot_peer::Scenario::CorruptReadback).await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the pinned signed Linux AVRDUDE archive and isolated tty0tty endpoints"]
async fn official_linux_avrdude_cancels_mid_write_and_returns_port() {
    check_official_linux_avrdude(optiboot_peer::Scenario::CancelAtSecondPage).await;
}

#[cfg(target_os = "linux")]
async fn check_official_linux_avrdude(scenario: optiboot_peer::Scenario) {
    let profile = Profile::isolated("linux-signed-tool-avrdude-");
    let seed_host = HostServer::prepare(profile.path()).await.unwrap();
    let fixture = tool_handoff_package::SignedHandoffFixture::install_reference(
        &seed_host.store(),
        profile.path(),
        "AVRDUDE",
    );
    drop(seed_host);
    // Two distinct 128-byte pages with a literal trailing 0xff.
    let image: Vec<u8> = (0..=255).collect();
    check_native_linux_recipe(
        &profile,
        fixture,
        &image,
        NativeSerialScenario::Avrdude(scenario),
    )
    .await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the signed official Linux esptool and isolated tty0tty endpoints"]
async fn official_linux_esptool_rejects_hex_and_cancels_after_native_serial_sync() {
    check_official_linux_esptool(&[0; 256], NativeSerialScenario::EsptoolCancel).await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the signed official Linux esptool, Espressif QEMU, and isolated tty0tty endpoints"]
async fn official_linux_esptool_writes_qemu_rom_and_verifies_flash_and_neighbors() {
    check_esptool_write(esp32_qemu::DownloadMode::Rom).await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the signed official Linux esptool, Espressif QEMU, and isolated tty0tty endpoints"]
async fn official_linux_esptool_writes_with_default_stub_and_verifies_flash_and_neighbors() {
    check_esptool_write(esp32_qemu::DownloadMode::Stub).await;
}

#[cfg(target_os = "linux")]
async fn check_esptool_write(mode: esp32_qemu::DownloadMode) {
    let image: Vec<u8> = (0..ESP_FLASH_SECTOR + 3)
        .map(|index| (index % 251) as u8)
        .collect();
    check_official_linux_esptool(&image, NativeSerialScenario::EsptoolWrite(mode)).await;
}

#[cfg(target_os = "linux")]
async fn check_official_linux_esptool(image: &[u8], scenario: NativeSerialScenario) {
    let profile = Profile::isolated("linux-signed-tool-esptool-");
    let seed_host = HostServer::prepare(profile.path()).await.unwrap();
    let archive = match scenario {
        NativeSerialScenario::EsptoolWrite(esp32_qemu::DownloadMode::Rom) => "ESPTOOL_ROM",
        _ => "ESPTOOL",
    };
    let fixture = tool_handoff_package::SignedHandoffFixture::install_reference(
        &seed_host.store(),
        profile.path(),
        archive,
    );
    drop(seed_host);
    check_native_linux_recipe(&profile, fixture, image, scenario).await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the signed Linux BOSSA and isolated tty0tty endpoints"]
async fn official_linux_bossac_writes_and_verifies_due() {
    check_official_linux_bossac(sam_ba_peer::Scenario::Verified).await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the signed Linux BOSSA and isolated tty0tty endpoints"]
async fn official_linux_bossac_rejects_corrupt_readback() {
    check_official_linux_bossac(sam_ba_peer::Scenario::CorruptReadback).await;
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires the signed Linux BOSSA and isolated tty0tty endpoints"]
async fn official_linux_bossac_cancels_during_second_page() {
    check_official_linux_bossac(sam_ba_peer::Scenario::CancelSecondPage).await;
}

#[cfg(target_os = "linux")]
async fn check_official_linux_bossac(scenario: sam_ba_peer::Scenario) {
    let profile = Profile::isolated("linux-signed-tool-bossac-");
    let seed_host = HostServer::prepare(profile.path()).await.unwrap();
    let fixture = tool_handoff_package::SignedHandoffFixture::install_reference(
        &seed_host.store(),
        profile.path(),
        "BOSSAC",
    );
    drop(seed_host);
    let image: Vec<u8> = (0..377).map(|index| (index % 251) as u8).collect();
    check_native_linux_recipe(
        &profile,
        fixture,
        &image,
        NativeSerialScenario::Bossac(scenario),
    )
    .await;
}

#[cfg(target_os = "linux")]
async fn start_native_linux_host(
    profile: &Profile,
    actor: &str,
    tty0tty: Option<&str>,
) -> (tokio::process::Child, HostClient) {
    start_native_host(
        profile,
        actor,
        tty0tty.map(|mode| ("SWB_FIRMWARE_E2E_TTY0TTY", mode)),
    )
    .await
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
async fn start_native_host(
    profile: &Profile,
    actor: &str,
    fixture: Option<(&str, &str)>,
) -> (tokio::process::Child, HostClient) {
    use std::{fs, process::Stdio};
    let log_path = profile.path().join("host.log");
    let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_serial-workbench-host"));
    if let Some((key, mode)) = fixture {
        command.env(key, mode);
    }
    let mut host = command
        .arg("--profile")
        .arg(profile.path())
        .arg("--owned-run-stdio")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::from(fs::File::create(&log_path).unwrap()))
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let control = tokio::time::timeout(Duration::from_secs(12), async {
        loop {
            if let Ok(credential) = read_user_control_credential(profile.path()) {
                let mut options =
                    ConnectOptions::new(profile.path().into(), id(actor), ClientKind::Desktop);
                options.user_control_credential = Some(credential);
                if let Ok(control) = HostClient::connect(options).await {
                    break control;
                }
            }
            if let Some(status) = host.try_wait().unwrap() {
                panic!(
                    "Host exited during startup: {status}; {}",
                    fs::read_to_string(&log_path).unwrap_or_default()
                );
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap_or_else(|_| {
        panic!(
            "independent Host failed to attach: {}",
            fs::read_to_string(&log_path).unwrap_or_default()
        )
    });
    (host, control)
}

#[cfg(target_os = "linux")]
async fn start_signed_usb_host(
    profile: &Profile,
    tool: &str,
    actor: &str,
) -> (tokio::process::Child, HostClient, Target) {
    let seed = HostServer::prepare(profile.path()).await.unwrap();
    tool_handoff_package::SignedHandoffFixture::install_reference(
        &seed.store(),
        profile.path(),
        tool,
    );
    drop(seed);
    let (host, client) = start_native_linux_host(profile, actor, None).await;
    let host_id = client.attachment().host_id.clone();
    let target = Target {
        host_id: host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        id: host_id,
        session_id: None,
        session_epoch: None,
    };
    (host, client, target)
}

#[cfg(any(
    target_os = "linux",
    target_os = "macos",
    all(windows, debug_assertions, feature = "firmware-e2e")
))]
async fn stop_native_host(mut host: tokio::process::Child) {
    drop(host.stdin.take());
    assert!(
        tokio::time::timeout(Duration::from_secs(8), host.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
}

#[cfg(any(
    target_os = "linux",
    target_os = "macos",
    all(windows, debug_assertions, feature = "firmware-e2e")
))]
async fn invoke(client: &HostClient, action: &str, target: &Target, params: Value) -> RpcReply {
    client
        .request(RpcRequest::Invoke(call(client, action, target, params)))
        .await
        .unwrap()
}

#[cfg(any(
    target_os = "linux",
    target_os = "macos",
    all(windows, debug_assertions, feature = "firmware-e2e")
))]
async fn register_firmware(
    control: &HostClient,
    host_target: &Target,
    path: &std::path::Path,
) -> ObjectRef {
    let reply = invoke(
        control,
        "file.register",
        host_target,
        json!({"path": path.to_str().unwrap(), "purpose": "read_file"}),
    )
    .await;
    let file = settle(control, accepted(reply)).await;
    let Some(ActionResult::FileMetadata(file)) = file.result else {
        panic!("firmware registration failed: {file:?}");
    };
    file.file_ref
}

#[cfg(any(
    target_os = "linux",
    target_os = "macos",
    all(windows, debug_assertions, feature = "firmware-e2e")
))]
async fn allow_write(control: &HostClient, data: &HostClient, host: &Target, target: &Target) {
    let mut permissions = vec!["metadata.read", "device.modify"];
    if target.kind.as_str() == "session" {
        permissions.push("content.read");
    }
    let grant = invoke(
        control,
        "auth.authorize",
        host,
        json!({"clientId": data.attachment().client_id, "permissions": permissions, "targets": [target]}),
    )
    .await;
    let granted = settle(control, accepted(grant)).await;
    assert_eq!(granted.state, OperationState::Succeeded, "{granted:?}");
}

#[cfg(any(
    target_os = "linux",
    target_os = "macos",
    all(windows, debug_assertions, feature = "firmware-e2e")
))]
async fn native_tty(control: &HostClient, host: &Target, path: &str) -> DeviceDescriptor {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let reply = control
                .request(RpcRequest::Query(query(
                    control,
                    "device.list",
                    host,
                    json!({}),
                )))
                .await
                .unwrap();
            let RpcReply::Success { result, .. } = reply else {
                panic!("independent Host device discovery failed: {reply:?}");
            };
            let RpcResult::Query(QueryResult::Devices(list)) = *result else {
                panic!("unexpected device list reply: {result:?}");
            };
            if !list.stale
                && let Some(found) = list
                    .devices
                    .into_iter()
                    .find(|device| device.system_name == path)
            {
                #[cfg(target_os = "linux")]
                assert_eq!(found.driver.as_deref(), Some("tty0tty"));
                return found;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("native serial endpoint {path} is absent from the Host directory"))
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires an isolated Linux runner with native tty0tty endpoints"]
async fn linux_signed_recipe_quarantines_the_port_after_host_and_owner_crash() {
    use std::{
        fs, io,
        os::{
            fd::{AsRawFd, FromRawFd, OwnedFd},
            unix::process::ExitStatusExt,
        },
        process::{Command, Stdio},
    };
    use support::node_owner_exit::ParentReaper;
    use tokio::{io::AsyncReadExt, net::UnixListener};

    fn process_handle(pid: i32) -> OwnedFd {
        assert!(pid > 1);
        let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };
        assert!(fd >= 0, "pidfd_open({pid}): {}", io::Error::last_os_error());
        unsafe { OwnedFd::from_raw_fd(fd.try_into().unwrap()) }
    }

    fn signal(process: &OwnedFd, signal: libc::c_int) {
        let result = unsafe {
            libc::syscall(
                libc::SYS_pidfd_send_signal,
                process.as_raw_fd(),
                signal,
                std::ptr::null::<libc::siginfo_t>(),
                0,
            )
        };
        assert_eq!(
            result,
            0,
            "pidfd signal {signal}: {}",
            io::Error::last_os_error()
        );
    }

    fn process_exited(process: &OwnedFd, timeout_ms: libc::c_int) -> bool {
        let mut event = libc::pollfd {
            fd: process.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        let ready = unsafe { libc::poll(&mut event, 1, timeout_ms) };
        assert!(ready >= 0, "pidfd poll: {}", io::Error::last_os_error());
        assert_eq!(event.revents & (libc::POLLNVAL | libc::POLLERR), 0);
        ready == 1
    }

    let _reaper = ParentReaper::install();
    let profile = Profile::isolated("linux-tool-restart-");
    let guard_directory = tempfile::tempdir().unwrap();
    let socket = guard_directory.path().join("ready.sock");
    let listener = UnixListener::bind(&socket).unwrap();
    let executable = profile.path().join("serial-restart-probe");
    let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/support/linux_serial_restart_probe.rs");
    let compiled = Command::new(std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
        .args(["--edition=2024", "-C", "debuginfo=0"])
        .env("SWB_TEST_RESTART_PROBE_SOCKET", &socket)
        .arg(source)
        .arg("-o")
        .arg(&executable)
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(
        compiled.status.success(),
        "{}",
        String::from_utf8_lossy(&compiled.stderr)
    );
    let seed = HostServer::prepare(profile.path()).await.unwrap();
    let fixture = tool_handoff_package::SignedHandoffFixture::install_archive(
        &seed.store(),
        profile.path(),
        profile.path().into(),
        "bin/serial-probe",
        fs::read(executable).unwrap(),
        true,
    );
    drop(seed);

    let firmware = profile.path().join("firmware.bin");
    fs::write(&firmware, b"isolated tty0tty restart fixture").unwrap();
    let mut peer = tty0tty_peer::open("/dev/tnt1", libc::O_NONBLOCK).unwrap();
    let (mut host, control) =
        start_native_linux_host(&profile, "linux-restart-control", Some("restart-isolation")).await;
    let host_pid = i32::try_from(host.id().unwrap()).unwrap();
    let host_process = process_handle(host_pid);
    let first_epoch = control.attachment().instance_epoch;
    let host_id = control.attachment().host_id.clone();
    let host_target = Target {
        host_id: host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        id: host_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let descriptor = native_tty(&control, &host_target, "/dev/tnt0").await;
    assert_eq!(
        descriptor.fingerprint.evidence,
        IdentityEvidence::SerialNumber
    );
    assert_eq!(
        descriptor.fingerprint.serial_number.as_deref(),
        Some("SWB-LINUX-TTY0TTY-FIXTURE")
    );
    let target = Target {
        kind: ResourceKind::try_from("device").unwrap(),
        id: descriptor.device_id.clone(),
        ..host_target.clone()
    };
    let data = HostClient::connect(ConnectOptions::new(
        profile.path().into(),
        id("linux-restart-data"),
        ClientKind::Desktop,
    ))
    .await
    .unwrap();
    allow_write(&control, &data, &host_target, &target).await;
    let open_params = json!({"configuration": SerialConfiguration::default()});
    let open = settle(
        &data,
        accepted(invoke(&data, "device.open", &target, open_params.clone()).await),
    )
    .await;
    let Some(ActionResult::Opened(opened)) = open.result else {
        panic!("initial tty0tty open failed: {open:?}");
    };
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..target
    };
    let source = register_firmware(&control, &host_target, &firmware).await;
    let mut params = fixture.params(30_000, Some(source));
    let reply = control
        .request(RpcRequest::Query(query(
            &control,
            "session.toolRecipes",
            &session,
            json!({}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("signed recipe unavailable: {reply:?}");
    };
    let RpcResult::Query(QueryResult::SerialToolRecipes(recipes)) = *result else {
        panic!("unexpected recipe reply: {result:?}");
    };
    let [recipe] = recipes.recipes.as_slice() else {
        panic!("expected the one fixture recipe: {recipes:?}");
    };
    assert_eq!(recipe.archive_sha256, params.archive_sha256);
    params.expected_install_revision = recipes.install_revision;
    let original = call(
        &control,
        "session.toolHandoff",
        &session,
        serde_json::to_value(params).unwrap(),
    );
    let operation = accepted(
        control
            .request(RpcRequest::Invoke(original.clone()))
            .await
            .unwrap(),
    );

    let (mut guard, _) = tokio::time::timeout(Duration::from_secs(10), listener.accept())
        .await
        .expect("tool did not reach the pre-open guard")
        .unwrap();
    let mut announced = [0; 8];
    tokio::time::timeout(Duration::from_secs(3), guard.read_exact(&mut announced))
        .await
        .unwrap()
        .unwrap();
    let probe_pid = i32::from_ne_bytes(announced[..4].try_into().unwrap());
    let owner_pid = i32::from_ne_bytes(announced[4..].try_into().unwrap());
    assert_eq!(guard.peer_cred().unwrap().pid(), Some(probe_pid));
    let owner_process = process_handle(owner_pid);
    let probe_process = process_handle(probe_pid);
    let owner_command = fs::read(format!("/proc/{owner_pid}/cmdline")).unwrap();
    assert!(
        owner_command
            .split(|byte| *byte == 0)
            .any(|arg| arg == b"--internal-linux-tool-owner")
    );
    let owner_status = fs::read_to_string(format!("/proc/{owner_pid}/status")).unwrap();
    assert_eq!(
        owner_status
            .lines()
            .find_map(|line| line.strip_prefix("PPid:"))
            .unwrap()
            .trim()
            .parse::<i32>()
            .unwrap(),
        host_pid
    );
    assert_eq!(
        inspect_operation(&control, &operation).await.state,
        OperationState::Running
    );

    // Freeze Host before killing the monitor so only restart recovery can settle the old operation.
    signal(&host_process, libc::SIGSTOP);
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let mut event: libc::siginfo_t = unsafe { std::mem::zeroed() };
            let result = unsafe {
                libc::waitid(
                    libc::P_PID,
                    host_pid.try_into().unwrap(),
                    &mut event,
                    libc::WSTOPPED | libc::WNOHANG | libc::WNOWAIT,
                )
            };
            assert_eq!(result, 0, "waitid: {}", io::Error::last_os_error());
            if unsafe { event.si_pid() } == host_pid {
                assert_eq!(event.si_code, libc::CLD_STOPPED);
                assert_eq!(unsafe { event.si_status() }, libc::SIGSTOP);
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("Host failed to stop before the monitor was killed");
    signal(&owner_process, libc::SIGKILL);
    assert!(
        process_exited(&owner_process, 5000),
        "tool monitor survived SIGKILL"
    );
    signal(&host_process, libc::SIGKILL);
    let status = tokio::time::timeout(Duration::from_secs(5), host.wait())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(status.signal(), Some(libc::SIGKILL));
    assert!(
        !process_exited(&probe_process, 0),
        "tool did not survive both crashes"
    );
    fs::rename(
        profile.path().join("host.log"),
        profile.path().join("crashed-host.log"),
    )
    .unwrap();

    let (next_host, control) =
        start_native_linux_host(&profile, "linux-restart-control", Some("restart-isolation")).await;
    assert_eq!(control.attachment().host_id, host_id);
    assert_eq!(
        control.attachment().instance_epoch,
        first_epoch.checked_next().unwrap()
    );
    let recovered = inspect_operation(&control, &operation).await;
    assert_eq!(recovered.state, OperationState::Unknown, "{recovered:?}");
    let replay = control.request(RpcRequest::Invoke(original)).await.unwrap();
    let RpcReply::Failure { error, .. } = replay else {
        panic!("the old request was accepted again: {replay:?}");
    };
    assert_eq!(error.code, "EPOCH_MISMATCH");

    let data = HostClient::connect(ConnectOptions::new(
        profile.path().into(),
        id("linux-restart-data"),
        ClientKind::Desktop,
    ))
    .await
    .unwrap();
    let protected = native_tty(&control, &host_target, "/dev/tnt0").await;
    assert_eq!(protected.fingerprint, descriptor.fingerprint);
    assert_ne!(protected.device_id, descriptor.device_id);
    let protected = Target {
        id: protected.device_id,
        kind: ResourceKind::try_from("device").unwrap(),
        ..host_target.clone()
    };
    allow_write(&control, &data, &host_target, &protected).await;
    let denied = settle(
        &data,
        accepted(invoke(&data, "device.open", &protected, open_params.clone()).await),
    )
    .await;
    assert_eq!(
        denied.error.as_ref().map(|error| error.code.as_str()),
        Some("TOOL_EXIT_UNCONFIRMED"),
        "{denied:?}"
    );
    assert!(denied.result.is_none());

    let mut other_peer = tty0tty_peer::open("/dev/tnt3", libc::O_NONBLOCK).unwrap();
    let other = native_tty(&control, &host_target, "/dev/tnt2").await;
    assert_eq!(other.fingerprint.evidence, IdentityEvidence::SerialNumber);
    assert_ne!(
        other.fingerprint.serial_number,
        descriptor.fingerprint.serial_number
    );
    let other = Target {
        id: other.device_id,
        ..protected
    };
    allow_write(&control, &data, &host_target, &other).await;
    let open = settle(
        &data,
        accepted(invoke(&data, "device.open", &other, open_params).await),
    )
    .await;
    let Some(ActionResult::Opened(opened)) = open.result else {
        panic!("unrelated tty0tty open failed: {open:?}");
    };
    let other_session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..other
    };
    allow_write(&control, &data, &host_target, &other_session).await;
    assert_tx_remains_usable(&data, &other_session).await;
    let mut received = [0; 3];
    tokio::time::timeout(
        Duration::from_secs(3),
        optiboot_peer::read_exact(&mut other_peer, &mut received),
    )
    .await
    .unwrap();
    assert_eq!(received, [1, 2, 3]);
    assert!(
        tokio::time::timeout(
            Duration::from_millis(200),
            optiboot_peer::read_exact(&mut peer, &mut [0])
        )
        .await
        .is_err(),
        "the isolated target received data"
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(200), listener.accept())
            .await
            .is_err(),
        "tool was dispatched again"
    );
    assert!(
        !process_exited(&probe_process, 0),
        "tool exited before the isolation checks"
    );

    drop(guard);
    assert!(
        process_exited(&probe_process, 5000),
        "probe failed to exit after its test guard closed"
    );
    let mut status = 0;
    assert_eq!(
        unsafe { libc::waitpid(probe_pid, &mut status, 0) },
        probe_pid
    );
    assert!(libc::WIFEXITED(status) && libc::WEXITSTATUS(status) == 0);
    assert_eq!(
        unsafe { libc::waitpid(owner_pid, &mut status, 0) },
        owner_pid
    );
    assert!(libc::WIFSIGNALED(status) && libc::WTERMSIG(status) == libc::SIGKILL);
    drop(data);
    drop(control);
    stop_native_host(next_host).await;
    eprintln!(
        "serial_restart_isolation=passed old_operation_unknown=true replay_rejected=true target_open_blocked=true unrelated_serial_bytes=3 target_serial_bytes=0"
    );
}

#[cfg(target_os = "linux")]
async fn check_native_linux_recipe(
    profile: &Profile,
    fixture: tool_handoff_package::SignedHandoffFixture,
    image: &[u8],
    scenario: NativeSerialScenario,
) {
    use optiboot_peer::Scenario;
    use std::{fs, os::fd::AsRawFd};

    let firmware = profile.path().join("unpacked firmware.bin");
    fs::write(&firmware, image).unwrap();
    let tty0tty = if matches!(scenario, NativeSerialScenario::Bossac(_)) {
        "arduino-due"
    } else {
        "1"
    };
    let (mut host, control) = start_native_linux_host(profile, "linux-flash", Some(tty0tty)).await;
    let data = HostClient::connect(ConnectOptions::new(
        profile.path().into(),
        id("linux-flash-session"),
        ClientKind::Desktop,
    ))
    .await
    .unwrap();

    let host_id = control.attachment().host_id.clone();
    let mut peer_file = tty0tty_peer::open("/dev/tnt1", libc::O_NONBLOCK).unwrap();
    let host_target = Target {
        host_id: host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        id: host_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let descriptor = native_tty(&control, &host_target, "/dev/tnt0").await;
    assert_eq!(
        descriptor.fingerprint.serial_number.as_deref(),
        Some("SWB-LINUX-TTY0TTY-FIXTURE")
    );
    if matches!(scenario, NativeSerialScenario::Bossac(_)) {
        assert_eq!(
            (descriptor.fingerprint.vid, descriptor.fingerprint.pid),
            (Some(0x2341), Some(0x003d))
        );
    }
    let device = Target {
        kind: ResourceKind::try_from("device").unwrap(),
        id: descriptor.device_id.clone(),
        ..host_target.clone()
    };
    allow_write(&control, &data, &host_target, &device).await;
    let open = invoke(
        &data,
        "device.open",
        &device,
        json!({"configuration": SerialConfiguration::default()}),
    )
    .await;
    let open = settle(&data, accepted(open)).await;
    let Some(ActionResult::Opened(opened)) = open.result else {
        panic!("native tty0tty open failed: {open:?}");
    };
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device
    };

    let source = register_firmware(&control, &host_target, &firmware).await;
    let timeout_ms = if matches!(scenario, NativeSerialScenario::EsptoolWrite(_)) {
        45_000
    } else {
        10_000
    };
    let mut params = fixture.params(timeout_ms, Some(source));
    if scenario != NativeSerialScenario::Raw {
        let recipe = params.recipe.as_mut().unwrap();
        let (offset, erase_end) = match scenario {
            NativeSerialScenario::EsptoolWrite(_) => {
                (ESP_FLASH_OFFSET, ESP_FLASH_OFFSET + ESP_FLASH_SECTOR * 2)
            }
            NativeSerialScenario::EsptoolCancel => (0, ESP_FLASH_SECTOR),
            NativeSerialScenario::Bossac(_) => (0, sam_ba_peer::FLASH_BYTES),
            _ => (0, 256),
        };
        recipe.offset = offset as u32;
        recipe.confirmed_erase_start = offset as u32;
        recipe.confirmed_erase_end = erase_end as u32;
    }
    let reply = control
        .request(RpcRequest::Query(query(
            &control,
            "session.toolRecipes",
            &session,
            json!({}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("signed Linux recipe discovery failed: {reply:?}");
    };
    let RpcResult::Query(QueryResult::SerialToolRecipes(list)) = *result else {
        panic!("unexpected recipe result: {result:?}");
    };
    let [recipe] = list.recipes.as_slice() else {
        panic!("expected the approved Linux recipe: {list:?}");
    };
    assert_eq!(recipe.archive_sha256, params.archive_sha256);
    assert_eq!(
        Some(&recipe.recipe_id),
        params.recipe.as_ref().map(|value| &value.recipe_id)
    );
    // Startup can reconcile other installed packages. The workbench submits the discovery revision.
    params.expected_install_revision = list.install_revision;
    if scenario == NativeSerialScenario::Bossac(sam_ba_peer::Scenario::Verified) {
        assert!(!recipe.accepts_offset);
        assert_eq!(recipe.sector_size, 524_288);
        let mut shortened = params.clone();
        shortened.recipe.as_mut().unwrap().confirmed_erase_end = image.len() as u32;
        let reply = invoke(
            &control,
            "session.toolHandoff",
            &session,
            serde_json::to_value(shortened).unwrap(),
        )
        .await;
        let rejected = settle(&control, accepted(reply)).await;
        assert_eq!(rejected.state, OperationState::Interrupted, "{rejected:?}");
        assert_eq!(rejected.error.unwrap().code, "INVALID_ARGUMENT");
        assert!(rejected.started_at.is_none() && rejected.result.is_none());
    }
    if scenario == NativeSerialScenario::EsptoolCancel {
        assert_eq!(recipe.tool_version, "5.7.0");
        let hex = profile.path().join("hex named as binary.bin");
        // This Intel HEX image contains a byte at 0x20000, outside the confirmed first sector.
        fs::write(&hex, b":020000040002F8\n:01000000AB54\n:00000001FF\n").unwrap();
        let mut rejected_params = params.clone();
        rejected_params.recipe.as_mut().unwrap().source_ref =
            register_firmware(&control, &host_target, &hex).await;
        let reply = invoke(
            &control,
            "session.toolHandoff",
            &session,
            serde_json::to_value(rejected_params).unwrap(),
        )
        .await;
        let rejected = settle(&control, accepted(reply)).await;
        assert_eq!(rejected.state, OperationState::Interrupted, "{rejected:?}");
        assert!(rejected.started_at.is_none());
        assert_eq!(rejected.error.unwrap().code, "FIRMWARE_FORMAT_UNSUPPORTED");
        assert!(rejected.result.is_none());
        allow_write(&control, &data, &host_target, &session).await;
        assert_tx_remains_usable(&data, &session).await;
        let mut received = [0; 3];
        tokio::time::timeout(
            Duration::from_secs(4),
            optiboot_peer::read_exact(&mut peer_file, &mut received),
        )
        .await
        .expect("original session stopped writing after format rejection");
        assert_eq!(received, [1, 2, 3]);
    }
    let mut qemu = if let NativeSerialScenario::EsptoolWrite(mode) = scenario {
        Some((esp32_qemu::Esp32::start(profile.path(), mode).await, mode))
    } else {
        None
    };
    let handoff = invoke(
        &control,
        "session.toolHandoff",
        &session,
        serde_json::to_value(&params).unwrap(),
    )
    .await;
    let handoff = accepted(handoff);
    let mut sam_ba = None;
    let (handoff, proof) = if matches!(
        scenario,
        NativeSerialScenario::EsptoolCancel
            | NativeSerialScenario::Avrdude(Scenario::CancelAtSecondPage)
            | NativeSerialScenario::Bossac(sam_ba_peer::Scenario::CancelSecondPage)
    ) {
        let proof = if scenario == NativeSerialScenario::EsptoolCancel {
            let mut sync = [0; 46];
            let wire = tokio::time::timeout(
                Duration::from_secs(7),
                optiboot_peer::read_exact(&mut peer_file, &mut sync),
            )
            .await;
            if wire.is_err() {
                let operation = inspect_operation(&control, &handoff).await;
                panic!(
                    "official esptool did not reach serial sync: {operation:?}; Host: {}",
                    fs::read_to_string(profile.path().join("host.log")).unwrap_or_default()
                );
            }
            assert_eq!(
                &sync[..13],
                &[0xc0, 0, 8, 36, 0, 0, 0, 0, 0, 0x07, 0x07, 0x12, 0x20]
            );
            assert_eq!(&sync[13..45], &[0x55; 32]);
            assert_eq!(sync[45], 0xc0);
            None
        } else if let NativeSerialScenario::Bossac(scenario) = scenario {
            sam_ba = Some(
                tokio::time::timeout(
                    Duration::from_secs(8),
                    sam_ba_peer::program(&mut peer_file, scenario),
                )
                .await
                .expect("BOSSA did not send the second page"),
            );
            None
        } else {
            Some(
                tokio::time::timeout(
                    Duration::from_secs(8),
                    optiboot_peer::program(&mut peer_file, Scenario::CancelAtSecondPage),
                )
                .await,
            )
        };
        let active = inspect_operation(&control, &handoff).await;
        assert_eq!(active.state, OperationState::Running, "{active:?}");
        let request = invoke(
            &control,
            "operation.cancel",
            &operation_target(&active),
            json!({"reason":"user"}),
        )
        .await;
        let request = settle(&control, accepted(request)).await;
        assert_eq!(request.state, OperationState::Succeeded, "{request:?}");
        let Some(ActionResult::CancellationRequested(cancellation)) = request.result else {
            panic!("missing cancellation acknowledgement: {request:?}");
        };
        assert_eq!(cancellation.operation_id, active.operation_id);
        assert_eq!(cancellation.state, OperationState::CancelRequested);
        (settle(&control, active).await, proof)
    } else if let NativeSerialScenario::Avrdude(scenario) = scenario {
        let (operation, proof) = tokio::join!(
            settle(&control, handoff),
            tokio::time::timeout(
                Duration::from_secs(8),
                optiboot_peer::program(&mut peer_file, scenario)
            ),
        );
        (operation, Some(proof))
    } else if let NativeSerialScenario::Bossac(scenario) = scenario {
        let (operation, proof) = tokio::join!(
            settle(&control, handoff),
            tokio::time::timeout(
                Duration::from_secs(8),
                sam_ba_peer::program(&mut peer_file, scenario)
            ),
        );
        sam_ba = Some(proof.expect("BOSSA SAM-BA exchange did not finish"));
        (operation, None)
    } else if matches!(scenario, NativeSerialScenario::EsptoolWrite(_)) {
        (
            settle_with_timeout(&control, handoff, Duration::from_secs(55)).await,
            None,
        )
    } else {
        (settle(&control, handoff).await, None)
    };
    let (expected_state, expected_error) = match scenario {
        NativeSerialScenario::EsptoolCancel
        | NativeSerialScenario::Avrdude(Scenario::CancelAtSecondPage)
        | NativeSerialScenario::Bossac(sam_ba_peer::Scenario::CancelSecondPage) => {
            (OperationState::Cancelled, Some("CANCELLED"))
        }
        NativeSerialScenario::Avrdude(Scenario::CorruptReadback)
        | NativeSerialScenario::Bossac(sam_ba_peer::Scenario::CorruptReadback) => {
            (OperationState::Failed, Some("TOOL_FAILED"))
        }
        _ => (OperationState::Succeeded, None),
    };
    if handoff.state != expected_state
        && let Some((machine, esp32_qemu::DownloadMode::Stub)) = qemu.as_mut()
    {
        machine.capture_stalled_download().await;
    }
    assert_eq!(handoff.state, expected_state, "{handoff:?}");
    assert_eq!(
        handoff.error.as_ref().map(|error| error.code.as_str()),
        expected_error
    );
    let verified = expected_state == OperationState::Succeeded;
    if verified {
        assert_eq!(
            handoff
                .progress
                .as_ref()
                .map(|progress| progress.completed.get()),
            Some(100)
        );
    }
    let Some(ActionResult::ToolHandoff(receipt)) = handoff.result else {
        panic!("missing handoff receipt: {handoff:?}");
    };
    assert!(!receipt.ownership_unconfirmed);
    match expected_state {
        OperationState::Cancelled => assert_eq!(receipt.exit_code, None),
        OperationState::Failed => assert!(receipt.exit_code.is_some_and(|code| code != 0)),
        _ => assert_eq!(receipt.exit_code, Some(0)),
    }
    let reopened = receipt.reopened.expect("real serial port was not reopened");
    assert_eq!(Some(&reopened.session_id), session.session_id.as_ref());
    assert_eq!(
        reopened.session_epoch,
        session.session_epoch.unwrap().checked_next().unwrap()
    );
    let recipe = receipt.recipe.unwrap();
    assert!(recipe.process_started);
    assert_eq!(recipe.write_verified, verified);
    assert_eq!(recipe.reopen_error_code, None);
    assert_eq!(recipe.byte_length, image.len() as u32);
    if let Some(proof) = sam_ba {
        use sha2::{Digest as _, Sha256};
        assert_eq!(
            recipe.firmware_sha256.as_str(),
            format!("{:x}", Sha256::digest(image))
        );
        assert_eq!(recipe.tool_version, "1.9.1+g3532de82");
        assert_eq!((recipe.erase_start, recipe.erase_end), (0, 524_288));
        assert_eq!(proof.erased, [0, 1]);
        let written = if let Some(pending) = proof.pending_input {
            let tail = &image[256..];
            assert_eq!(&pending[..tail.len()], tail);
            assert!(pending[tail.len()..].iter().all(|byte| *byte == 0xff));
            assert_eq!(proof.programmed, [0]);
            assert!(proof.readback.is_empty());
            256
        } else {
            assert_eq!(proof.programmed, [0, 1]);
            assert_eq!(proof.readback, [0, 1]);
            image.len()
        };
        assert_eq!(proof.booted, verified);
        assert_eq!(&proof.flash[..written], &image[..written]);
        assert!(proof.flash[written..].iter().all(|byte| *byte == 0xff));
        assert_eq!(
            unsafe { libc::tcflush(peer_file.as_raw_fd(), libc::TCIFLUSH) },
            0
        );
    }
    if matches!(
        scenario,
        NativeSerialScenario::EsptoolCancel | NativeSerialScenario::EsptoolWrite(_)
    ) {
        assert_eq!(recipe.tool_version, "5.7.0");
        let expected = params.recipe.as_ref().unwrap();
        assert_eq!(
            (recipe.erase_start, recipe.erase_end),
            (expected.confirmed_erase_start, expected.confirmed_erase_end)
        );
    }
    if let Some((machine, mode)) = qemu {
        let recipe_id = match mode {
            esp32_qemu::DownloadMode::Rom => "swb.reference.esptool-rom-test.single-image",
            esp32_qemu::DownloadMode::Stub => "swb.reference.esptool.single-image",
        };
        assert_eq!(recipe.recipe_id.as_str(), recipe_id);
        let flash = machine.stop_and_read(mode).await;
        let end = ESP_FLASH_OFFSET + ESP_FLASH_SECTOR * 2;
        assert_eq!(flash.len(), esp32_qemu::FLASH_BYTES);
        assert_eq!(
            &flash[ESP_FLASH_OFFSET..ESP_FLASH_OFFSET + image.len()],
            image
        );
        assert!(
            flash[ESP_FLASH_OFFSET + image.len()..end]
                .iter()
                .all(|byte| *byte == 0xff)
        );
        assert!(
            flash[..ESP_FLASH_OFFSET]
                .iter()
                .chain(&flash[end..])
                .all(|byte| *byte == esp32_qemu::INITIAL_BYTE)
        );
    }
    if matches!(
        scenario,
        NativeSerialScenario::EsptoolCancel | NativeSerialScenario::EsptoolWrite(_)
    ) {
        assert_eq!(
            unsafe { libc::tcflush(peer_file.as_raw_fd(), libc::TCIFLUSH) },
            0
        );
    }
    if let Some(proof) = proof {
        assert_eq!(recipe.tool_version, "8.2");
        assert_eq!(
            recipe.recipe_id.as_str(),
            "swb.reference.avrdude.uno-optiboot"
        );
        assert_eq!((recipe.erase_start, recipe.erase_end), (0, 256));
        let proof = proof.expect("AVRDUDE did not leave programming mode");
        let written = if let Some((address, pending)) = proof.pending_write {
            assert!(scenario == NativeSerialScenario::Avrdude(Scenario::CancelAtSecondPage));
            assert_eq!(proof.written_pages, [0]);
            assert!(proof.read_pages.is_empty());
            assert_eq!(address, 128);
            assert_eq!(pending, image[128..]);
            address
        } else {
            assert!(scenario != NativeSerialScenario::Avrdude(Scenario::CancelAtSecondPage));
            assert_eq!(proof.written_pages, [0, 128]);
            if verified {
                assert_eq!(proof.read_pages, [0, 128]);
            } else {
                assert_eq!(proof.read_pages.first(), Some(&0));
            }
            image.len()
        };
        assert_eq!(&proof.flash[..written], &image[..written]);
        assert!(proof.flash[written..].iter().all(|byte| *byte == 0xff));
    }
    let returned = Target {
        id: reopened.session_id.clone(),
        session_id: Some(reopened.session_id),
        session_epoch: Some(reopened.session_epoch),
        ..session
    };
    allow_write(&control, &data, &host_target, &returned).await;
    assert_tx_remains_usable(&data, &returned).await;
    let expected = if scenario != NativeSerialScenario::Raw {
        vec![1, 2, 3]
    } else {
        [image, &[1, 2, 3]].concat()
    };
    let mut received = vec![0; expected.len()];
    tokio::time::timeout(
        Duration::from_secs(4),
        optiboot_peer::read_exact(&mut peer_file, &mut received),
    )
    .await
    .expect("no tool and Host bytes reached the independent peer");
    assert_eq!(received, expected);
    drop((control, data));
    drop(host.stdin.take());
    assert!(
        tokio::time::timeout(Duration::from_secs(8), host.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
    match scenario {
        NativeSerialScenario::Avrdude(Scenario::ExactReadback) => eprintln!(
            "official_avrdude_version=8.2 written_bytes=256 verified_pages=2 host_bytes=3 port_returned=true"
        ),
        NativeSerialScenario::Avrdude(Scenario::CorruptReadback) => eprintln!(
            "official_avrdude_version=8.2 corrupt_readback_rejected=true host_bytes=3 port_returned=true"
        ),
        NativeSerialScenario::Avrdude(Scenario::CancelAtSecondPage) => eprintln!(
            "official_avrdude_version=8.2 cancelled_mid_write=true committed_bytes=128 host_bytes=3 port_returned=true"
        ),
        NativeSerialScenario::EsptoolCancel => eprintln!(
            "official_esptool_version=5.7.0 hex_rejected=true native_sync=true cancelled=true host_bytes=3 port_returned=true"
        ),
        NativeSerialScenario::EsptoolWrite(mode) => {
            eprintln!(
                "official_esptool_version=5.7.0 qemu_{}_written_bytes={} erase_range_verified=true outside_range_intact=true port_returned=true",
                mode.label(),
                image.len()
            );
        }
        NativeSerialScenario::Bossac(sam_ba_peer::Scenario::Verified) => eprintln!(
            "official_bossac_version=1.9.1+g3532de82 whole_flash_required=true erased_planes=2 firmware_bytes=377 padded_bytes=512 verified_pages=2 booted=true port_returned=true"
        ),
        NativeSerialScenario::Bossac(sam_ba_peer::Scenario::CorruptReadback) => eprintln!(
            "official_bossac_version=1.9.1+g3532de82 corrupt_readback_rejected=true booted=false port_returned=true"
        ),
        NativeSerialScenario::Bossac(sam_ba_peer::Scenario::CancelSecondPage) => eprintln!(
            "official_bossac_version=1.9.1+g3532de82 cancelled_mid_write=true committed_bytes=256 port_returned=true"
        ),
        NativeSerialScenario::Raw => eprintln!(
            "signed_linux_tool_bytes={} host_bytes=3 port_returned=true",
            image.len()
        ),
    }
}

#[tokio::test]
async fn rejected_tool_handoffs_leave_the_original_serial_session_writable() {
    let profile = Profile::isolated("tool-handoff-ipc-");
    let mut server = HostServer::bind(profile.path()).await.unwrap();
    let auth = server.auth();
    let credential = read_user_control_credential(profile.path()).unwrap();
    let operator = auth
        .authenticate_user_control(&id("handoff-operator"), &credential)
        .unwrap();
    let host = Host::new(server.store(), auth.clone()).await.unwrap();
    let (stop, stopped) = oneshot::channel();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    let operator_id = id("handoff-operator");
    let actor_id = id("handoff-ordinary");
    let client = HostClient::connect(ConnectOptions::new(
        profile.path().to_path_buf(),
        actor_id.clone(),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let mut control_options = ConnectOptions::new(
        profile.path().to_path_buf(),
        operator_id,
        ClientKind::Desktop,
    );
    control_options.user_control_credential = Some(credential);
    let control = HostClient::connect(control_options).await.unwrap();

    let device = Target {
        host_id: client.attachment().host_id.clone(),
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
        session_id: None,
        session_epoch: None,
    };
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: actor_id.clone(),
            permissions: vec!["device.modify".into(), "metadata.read".into()],
            targets: vec![device.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let open = client
        .request(RpcRequest::Invoke(call(
            &client,
            "device.open",
            &device,
            json!({"configuration":SerialConfiguration::default()}),
        )))
        .await
        .unwrap();
    let open = settle(&client, accepted(open)).await;
    let Some(ActionResult::Opened(opened)) = open.result else {
        panic!("could not open Virtual Echo: {open:?}");
    };
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device
    };
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: actor_id,
            permissions: vec![
                "device.modify".into(),
                "metadata.read".into(),
                "content.read".into(),
            ],
            targets: vec![session.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let query_recipes = |client: &HostClient| {
        RpcRequest::Query(query(client, "session.toolRecipes", &session, json!({})))
    };
    let unavailable = client.request(query_recipes(&client)).await.unwrap();
    let RpcReply::Failure { error, .. } = unavailable else {
        panic!("an ordinary serial owner queried tool recipes: {unavailable:?}");
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    let recipes = control.request(query_recipes(&control)).await.unwrap();
    let RpcReply::Success { result, .. } = recipes else {
        panic!("a local operator could not query tool recipes: {recipes:?}");
    };
    let RpcResult::Query(QueryResult::SerialToolRecipes(list)) = *result else {
        panic!("unexpected recipe reply: {result:?}");
    };
    assert!(list.recipes.is_empty(), "{list:?}");

    let params = serde_json::to_value(ToolHandoffParams {
        package_id: NodePackageId::try_from("example.tool-handoff").unwrap(),
        expected_install_revision: U64::from(0),
        archive_sha256: Digest::try_from("0".repeat(64).as_str()).unwrap(),
        tool_id: id("serial-probe"),
        timeout_ms: DurationMs::try_from(U64::from(2000)).unwrap(),
        esptool: None,
        recipe: None,
    })
    .unwrap();
    let denied = client
        .request(RpcRequest::Invoke(call(
            &client,
            "session.toolHandoff",
            &session,
            params.clone(),
        )))
        .await
        .unwrap();
    let RpcReply::Failure { error, .. } = denied else {
        panic!("an ordinary serial owner submitted a tool handoff: {denied:?}");
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    assert_tx_remains_usable(&client, &session).await;

    let absent = control
        .request(RpcRequest::Invoke(call(
            &control,
            "session.toolHandoff",
            &session,
            params,
        )))
        .await
        .unwrap();
    #[cfg(target_os = "macos")]
    let process_owner_available = {
        // macOS 监护仅接受未提权的普通用户身份。
        let uid = unsafe { libc::getuid() };
        uid != 0 && unsafe { libc::geteuid() } == uid && unsafe { libc::issetugid() } == 0
    };
    #[cfg(not(target_os = "macos"))]
    let process_owner_available = cfg!(any(windows, target_os = "linux"));
    if process_owner_available {
        let absent = settle(&control, accepted(absent)).await;
        assert!(absent.state.is_terminal());
        assert_ne!(absent.state, OperationState::Succeeded, "{absent:?}");
        assert_eq!(
            absent.error.as_ref().map(|error| error.code.as_str()),
            Some("PERMISSION_DENIED"),
            "{absent:?}",
        );
    } else {
        let RpcReply::Failure { error, .. } = absent else {
            panic!("a platform without a process owner accepted a tool handoff: {absent:?}");
        };
        assert_eq!(error.code, "UNSUPPORTED_CAPABILITY");
    }
    assert_tx_remains_usable(&client, &session).await;

    drop((client, control));
    stop.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(10), running)
        .await
        .expect("Host did not stop")
        .unwrap()
        .unwrap();
}
