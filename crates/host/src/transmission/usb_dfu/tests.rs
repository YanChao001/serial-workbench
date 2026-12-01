use super::*;
use crate::{
    Host,
    auth::AuthService,
    node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
    storage::Store,
    test_support::{Profile, id},
};
use serde_json::Value;
use serial_workbench_core::{
    BuiltinAction, ContextToken, NodeSourceApproveParams, ProtocolVersion, Query, QueryResult,
    RequestId, ResourceKind, Target, UsbDfuTargetsParams,
};
use std::fs;

const PAIR: &str = "0483:df11";
const FIRST: &str = r#"Found DFU: [0483:df11] ver=2200, devnum=15, cfg=1, intf=0, path="1-3.6", alt=0, name="@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg", serial="306E2D5E3137""#;

fn probe() -> NodeUsbDfuProbe {
    NodeUsbDfuProbe {
        id: id("swb.reference.dfu-util.stm32-rom"),
        tool_id: id("dfu-util"),
        vendor_id: 0x0483,
        product_id: 0xdf11,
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
    let host = Host::new(store, auth).await.unwrap();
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
