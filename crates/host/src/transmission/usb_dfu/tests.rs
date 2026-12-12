use super::*;
#[cfg(windows)]
use crate::{
    Host,
    auth::{AuthService, AuthenticatedActor},
    node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
    storage::Store,
    test_support::{Profile, id},
};
#[cfg(windows)]
use serde_json::Value;
#[cfg(windows)]
use serial_workbench_core::*;
#[cfg(windows)]
use std::{fs, time::Duration};

const PAIR: &str = "0483:df11";
const BANNER: &str = "dfu-util 0.11";
const FIRST: &str = r#"Found DFU: [0483:df11] ver=2200, devnum=15, cfg=1, intf=0, path="1-3.6", alt=0, name="@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg", serial="306E2D5E3137""#;

fn probe() -> NodeUsbDfuProbe {
    NodeUsbDfuProbe {
        id: crate::test_support::id("swb.reference.dfu-util.stm32-rom"),
        tool_id: crate::test_support::id("dfu-util"),
        vendor_id: 0x0483,
        product_id: 0xdf11,
        flash: None,
    }
}

#[test]
fn binds_dfu_rows_to_selected_usb_type_and_all_instance_selectors() {
    let second = FIRST
        .replace("alt=0", "alt=1")
        .replace("Internal Flash", "OTP Memory");
    let unavailable = FIRST
        .replace("path=\"1-3.6\"", "path=\"1-7\"")
        .replace("306E2D5E3137", "UNKNOWN");
    let denied = "dfu-util.exe: Cannot open DFU device 0483:df11 found on devnum 2 (LIBUSB_ERROR_NOT_SUPPORTED)";
    let text = format!("{denied}\r\n{BANNER}\r\n\r\n{second}\r\n{FIRST}\r\n{unavailable}\r\n");
    let (targets, inaccessible) = parse_output(text.as_bytes(), &probe(), PAIR).unwrap();
    assert!(inaccessible);
    assert_eq!(targets.len(), 2);
    assert_eq!(
        targets[0],
        UsbDfuTarget {
            vendor_id: 0x0483,
            product_id: 0xdf11,
            device_release: 0x2200,
            device_address: 15,
            configuration: 1,
            interface: 0,
            path: "1-3.6".into(),
            alternate_setting: 0,
            alternate_name: "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg".into(),
            serial_number: "306E2D5E3137".into(),
        }
    );
    assert_eq!(targets[1].alternate_setting, 1);
    assert_eq!(
        parse_output(BANNER.as_bytes(), &probe(), PAIR).unwrap(),
        (Vec::new(), false)
    );
}

#[test]
fn rejects_runtime_rows_malformed_selectors_and_ambiguous_topology() {
    for record in [
        FIRST.replace("Found DFU:", "Found Runtime:"),
        FIRST.replace("0483:df11", "2341:0001"),
        FIRST.replace("path=\"1-3.6\"", "path=\"1-3.0\""),
        FIRST.replace("devnum=15", "devnum=015"),
        FIRST.replace("cfg=1", "cfg=0"),
        FIRST.replace("306E2D5E3137", ",*"),
        FIRST.replace("@Internal Flash", "Embedded\"quote"),
        format!("{FIRST}\n{FIRST}"),
        format!(
            "{FIRST}\n{}",
            FIRST
                .replace("alt=0", "alt=1")
                .replace("devnum=15", "devnum=16")
        ),
    ] {
        assert_eq!(
            parse_output(format!("{BANNER}\n{record}\n").as_bytes(), &probe(), PAIR)
                .unwrap_err()
                .code,
            "TOOL_OUTPUT_INVALID",
            "{record}"
        );
    }
    let without_version = format!("{FIRST}\n");
    assert_eq!(
        parse_output(without_version.as_bytes(), &probe(), PAIR)
            .unwrap_err()
            .code,
        "TOOL_VERSION_MISMATCH"
    );
}

#[cfg(windows)]
pub(super) fn request(
    store: &Store,
    actor: &AuthenticatedActor,
    action: BuiltinAction,
    target_id: Option<Id>,
    params: impl serde::Serialize,
) -> Call {
    let identity = store.identity().unwrap();
    Call {
        protocol_version: ProtocolVersion::V1_0,
        host_id: identity.host_id.clone(),
        instance_epoch: identity.instance_epoch,
        actor_id: actor.id().clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        request_context: store.issue_context(actor).unwrap().token,
        action_id: id(action.action_id()),
        target: Target {
            host_id: identity.host_id.clone(),
            kind: ResourceKind::try_from(if target_id.is_some() {
                "operation"
            } else {
                "host"
            })
            .unwrap(),
            id: target_id.unwrap_or(identity.host_id),
            session_id: None,
            session_epoch: None,
        },
        params: serde_json::from_value(serde_json::to_value(params).unwrap()).unwrap(),
        reveal_target: action.spec().reveal_target.clone(),
        expected_revision: None,
        execution_mode: None,
        lease_id: None,
        workspace_startup: None,
    }
}

#[cfg(windows)]
pub(super) async fn settled(
    store: &Store,
    actor: &AuthenticatedActor,
    accepted: &Operation,
) -> Operation {
    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let current = store.get(actor, &accepted.operation_id).unwrap();
            if current.state.is_terminal() {
                return current;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("USB DFU operation did not settle: {accepted:?}"))
}

#[cfg(windows)]
#[tokio::test]
#[ignore = "requires a locally signed reference package with the pinned Windows dfu-util binary"]
async fn official_dfu_util_query_uses_verified_installation_and_current_local_control() {
    let profile = Profile::isolated("signed-usb-dfu-");
    let store = Store::open(profile.path()).unwrap();
    let identity = store.begin_instance().unwrap();
    let secret = ContextToken::try_from("usb-dfu-probe-test-control").unwrap();
    let auth = AuthService::new(store.clone(), secret.clone());
    let operator = auth
        .authenticate_user_control(&id("operator"), &secret)
        .unwrap();
    let ordinary = auth.authenticate(&id("ordinary"), None).unwrap().actor;

    let archive = fs::read(std::env::var_os("SWB_SIGNED_DFU_UTIL_ARCHIVE").unwrap()).unwrap();
    let signing: Value = serde_json::from_slice(
        &fs::read(std::env::var_os("SWB_SIGNED_DFU_UTIL_RECEIPT").unwrap()).unwrap(),
    )
    .unwrap();
    let approval: NodeSourceApproveParams =
        serde_json::from_value(signing["sourceApproval"].clone()).unwrap();
    let sources = NodePackageSources::new(store.clone());
    sources
        .approve_key(
            approval.source.clone(),
            approval.key_id.clone(),
            approval.public_key,
            sources.snapshot().unwrap().revision,
        )
        .unwrap();
    let installer = NodePackageInstaller::new(store.clone(), profile.path()).unwrap();
    let limits = NodePackageLimits::default();
    let cancel = AtomicBool::new(false);
    let verified = sources
        .verify(
            archive,
            &approval.source,
            &approval.key_id,
            &limits,
            &cancel,
        )
        .unwrap();
    let sha256 = verified.archive_sha256().clone();
    let installed = installer
        .install(
            verified,
            installer.snapshot().unwrap().revision,
            &limits,
            &cancel,
        )
        .unwrap();
    let package_id = installed.package.manifest.id.clone();
    let trusted = installer
        .confirm_execution_trust(&package_id, installed.revision, &sha256)
        .unwrap();
    let enabled = installer
        .set_enabled(&package_id, true, trusted.revision, &sha256)
        .unwrap();
    let params = UsbDfuTargetsParams {
        package_id,
        expected_install_revision: enabled.revision,
        archive_sha256: sha256,
        tool_id: probe().tool_id,
        probe_id: probe().id,
    };
    let action = BuiltinAction::UsbDfuTargets;
    let query = |actor_id, params: &UsbDfuTargetsParams| Query {
        protocol_version: ProtocolVersion::V1_0,
        host_id: identity.host_id.clone(),
        instance_epoch: identity.instance_epoch,
        actor_id,
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        action_id: id(action.action_id()),
        target: Target {
            host_id: identity.host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            id: identity.host_id.clone(),
            session_id: None,
            session_epoch: None,
        },
        reveal_target: action.spec().reveal_target.clone(),
        params: serde_json::from_value(serde_json::to_value(params).unwrap()).unwrap(),
    };
    let host = Host::new(store.clone(), auth).await.unwrap();
    let denied = host
        .query(&ordinary, query(ordinary.id().clone(), &params))
        .await
        .unwrap_err();
    assert_eq!(denied.code, "PERMISSION_DENIED");
    let mut stale = params.clone();
    stale.expected_install_revision = installed.revision;
    let conflict = host
        .query(&operator, query(operator.id().clone(), &stale))
        .await
        .unwrap_err();
    assert_eq!(conflict.code, "REVISION_CONFLICT");
    let mut unknown = params.clone();
    unknown.probe_id = id("swb.reference.dfu-util.no-such-probe");
    let unsupported = host
        .query(&operator, query(operator.id().clone(), &unknown))
        .await
        .unwrap_err();
    assert_eq!(unsupported.code, "UNSUPPORTED_CAPABILITY");

    let verified = host
        .query(&operator, query(operator.id().clone(), &params))
        .await
        .unwrap();
    let QueryResult::UsbDfuTargets(result) = verified else {
        panic!("{verified:?}")
    };
    assert_eq!(result.install_revision, enabled.revision);
    assert!(
        result
            .targets
            .iter()
            .all(|target| target.vendor_id == 0x0483 && target.product_id == 0xdf11)
    );
    eprintln!(
        "verified USB DFU targets={}, inaccessible={}",
        result.targets.len(),
        result.inaccessible
    );
    // 只有实际枚举为空时运行缺席目标保护。使用唯一序列号，避免接触新接入的板卡。
    if result.targets.is_empty() && !result.inaccessible {
        let fixture = profile.path().join("missing-target.bin");
        fs::write(&fixture, [0x42; 47]).unwrap();
        let source_ref = host
            .files()
            .register(
                RegisterFileParams {
                    path: fixture.to_str().unwrap().into(),
                    purpose: FilePurpose::ReadFile,
                },
                &operator,
            )
            .unwrap();
        let target = UsbDfuTarget {
            serial_number: uuid::Uuid::new_v4().simple().to_string(),
            path: "255-255.255.255.255.255.255.255".into(),
            ..parse_target(FIRST).unwrap()
        };
        let missing = host
            .invoke(
                &operator,
                request(
                    &store,
                    &operator,
                    BuiltinAction::UsbDfuFlash,
                    None,
                    UsbDfuFlashParams {
                        selection: UsbDfuFlashSelection {
                            probe: params.clone(),
                            target,
                            address: 0x08000000,
                            confirmed_byte_length: 47,
                            confirmed_erase_end: 0x08004000,
                            timeout_ms: DurationMs::try_from(U64::from(10_000)).unwrap(),
                        },
                        source_ref,
                    },
                ),
            )
            .await
            .unwrap();
        let rejected = settled(&store, &operator, &missing).await;
        assert_eq!(rejected.state, OperationState::Interrupted, "{rejected:?}");
        assert_eq!(
            rejected.error.as_ref().unwrap().code,
            "USB_DFU_TARGET_CHANGED"
        );
        assert!(rejected.result.is_none());
        eprintln!("verified official USB DFU missing-target preflight rejected before dispatch");
    }
    sources
        .revoke_key(
            &approval.source,
            &approval.key_id,
            sources.snapshot().unwrap().revision,
        )
        .unwrap();
    let revoked = host
        .query(&operator, query(operator.id().clone(), &params))
        .await
        .unwrap_err();
    assert_eq!(revoked.code, "PERMISSION_DENIED");
    host.shutdown().await.unwrap();
}
