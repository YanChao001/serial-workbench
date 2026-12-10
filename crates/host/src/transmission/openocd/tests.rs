use super::*;
use crate::{
    Host,
    auth::AuthService,
    node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
    storage::Store,
    test_support::{Profile, id},
};
use serial_workbench_core::*;
use std::fs;

pub(super) fn windows_reference() -> NodePackageManifest {
    let mut manifest: NodePackageManifest = serde_json::from_str(include_str!(
        "../../../../../packages/plugin-sdk/examples/reference-openocd/manifest.json"
    ))
    .unwrap();
    manifest
        .platform_resources
        .retain(|resource| resource.target == NodePackageTarget::WindowsX64);
    manifest
}

fn probe() -> NodeOpenOcdProbe {
    windows_reference()
        .contributes
        .open_ocd_probes
        .into_iter()
        .next()
        .unwrap()
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().collect()
}

#[test]
fn signed_profile_requires_exact_windows_tool_and_every_runtime_dll() {
    let manifest = windows_reference();
    manifest.validate().unwrap();
    for path in OPENOCD_012_RUNTIME_PATHS
        .into_iter()
        .chain(["bin/openocd.exe"])
    {
        let mut missing = manifest.clone();
        missing
            .platform_resources
            .retain(|item| item.path.as_str() != path);
        assert_eq!(
            missing.validate().unwrap_err().code,
            "INVALID_ARGUMENT",
            "{path}"
        );
    }
    let mut discovery_only = manifest.clone();
    discovery_only.contributes.open_ocd_probes[0].target_profile = None;
    discovery_only.validate().unwrap();
    let mut unsupported_capacity = manifest.clone();
    unsupported_capacity.contributes.open_ocd_probes[0].target_profile =
        Some(NodeOpenOcdTargetProfile::Stm32f40x {
            flash_size_kib: 256,
            enable_flash: true,
        });
    assert!(unsupported_capacity.validate().is_err());
    let mut unsupported_adapter = manifest.clone();
    unsupported_adapter.contributes.open_ocd_probes[0].product_id = 0x3748;
    assert!(unsupported_adapter.validate().is_err());
    let mut wrong = manifest.clone();
    wrong.platform_resources[0].version = "0.12.1".into();
    assert!(wrong.validate().is_err());
    let mut shared = manifest;
    let selected = probe();
    shared.contributes.usb_dfu_probes.push(NodeUsbDfuProbe {
        id: id("swb.reference.openocd.other"),
        tool_id: selected.tool_id,
        vendor_id: selected.vendor_id,
        product_id: selected.product_id,
        flash: None,
    });
    assert!(shared.validate().is_err());
}

#[test]
fn accepts_one_exact_version_banner_and_decodes_bounded_usb_lists() {
    verify_version(
        b"Open On-Chip Debugger 0.12.0 (2023-01-14-23:37)\r\nLicensed under GNU GPL v2\r\n",
        "0.12.0",
    )
    .unwrap();
    for output in [
        b"Open On-Chip Debugger 0.12.0-rc1\r\n".as_slice(),
        b"Open On-Chip Debugger 0.12.0\r\nOpen On-Chip Debugger 0.12.0\r\n",
        b"\xff\r\nOpen On-Chip Debugger 0.12.0\r\n",
        b"0.12.0\r\n",
    ] {
        assert_eq!(
            verify_version(output, "0.12.0").unwrap_err().code,
            "TOOL_VERSION_MISMATCH"
        );
    }
    assert_eq!(decode_list(&[0]), Some(vec![]));
    assert_eq!(
        decode_list(&wide("one\0two\0\0")),
        Some(vec!["one".into(), "two".into()])
    );
    assert_eq!(decode_list(&wide("one\0\0two\0\0")), None);
    assert_eq!(decode_list(&[0xd800, 0, 0]), None);
    assert_eq!(decode_list(&wide("no terminator")), None);
}

#[test]
fn retains_only_present_unambiguous_probe_identity_candidates() {
    let attached = r"USB\VID_0483&PID_374B\A100B200";
    let second = r"usb\vid_0483&pid_374b\Serial-2";
    let (adapters, inaccessible) = collect(
        &probe(),
        [
            r"USB\VID_0483&PID_374B&MI_00\8&01234&0&0000",
            r"USB\VID_0483&PID_374B\8&01234&0&0000",
            r"USB\VID_0483&PID_3748\IGNORED",
            r"PCI\VID_0483&PID_374B\OTHERBUS",
            r"USB\VID_0483&PID_374B\MISSING-DRIVER",
            attached,
            second,
        ]
        .into_iter()
        .map(str::to_owned)
        .collect(),
        |id| match id {
            instance if instance == attached => {
                Ok(Some(vec!["PCIROOT(0)#USBROOT(1)#USB(2)".into()]))
            }
            instance if instance == second => Ok(Some(vec![
                "PCIROOT(0)#USBROOT(1)#USB(4)".into(),
                "ACPI(_SB_)#USB(4)".into(),
            ])),
            r"USB\VID_0483&PID_374B\MISSING-DRIVER" => Ok(None),
            _ => panic!("Ineligible device requested properties: {id}"),
        },
    )
    .unwrap();
    assert!(inaccessible);
    assert_eq!(adapters.len(), 2);
    assert_eq!(adapters[0].instance_id, attached);
    assert_eq!(adapters[0].serial_number, "A100B200");
    assert_eq!(adapters[1].serial_number, "Serial-2");
    assert_eq!(adapters[1].location_paths[0], "ACPI(_SB_)#USB(4)");
    let duplicate_serial = collect(
        &probe(),
        [attached, r"USB\VID_0483&PID_374B\a100b200"]
            .map(str::to_owned)
            .into(),
        |_| Ok(None),
    );
    assert_eq!(duplicate_serial.unwrap_err().code, "AMBIGUOUS_DEVICE");
    let duplicate_location = collect(
        &probe(),
        [attached, second].map(str::to_owned).into(),
        |id| {
            let path = if id == second { "path-1" } else { "PATH-1" };
            Ok(Some(vec![path.into()]))
        },
    );
    assert_eq!(duplicate_location.unwrap_err().code, "AMBIGUOUS_DEVICE");
}

#[tokio::test]
#[ignore = "requires a locally signed reference package made from the pinned official OpenOCD release"]
async fn official_openocd_requires_signed_runtime_and_current_local_control() {
    let workspace = Profile::isolated("signed-openocd-probe-");
    let store = Store::open(workspace.path()).unwrap();
    let identity = store.begin_instance().unwrap();
    let secret = ContextToken::try_from("openocd-probe-test-control").unwrap();
    let auth = AuthService::new(store.clone(), secret.clone());
    let operator = auth
        .authenticate_user_control(&id("operator"), &secret)
        .unwrap();
    let ordinary = auth.authenticate(&id("ordinary"), None).unwrap().actor;

    let archive = fs::read(std::env::var_os("SWB_SIGNED_OPENOCD_ARCHIVE").unwrap()).unwrap();
    let signing: serde_json::Value = serde_json::from_slice(
        &fs::read(std::env::var_os("SWB_SIGNED_OPENOCD_RECEIPT").unwrap()).unwrap(),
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
    let installer = NodePackageInstaller::new(store.clone(), workspace.path()).unwrap();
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
    let archive_sha256 = verified.archive_sha256().clone();
    let installed = installer
        .install(
            verified,
            installer.snapshot().unwrap().revision,
            &limits,
            &cancel,
        )
        .unwrap();
    let package_id = installed.package.manifest.id.clone();
    let can_write = installed
        .package
        .manifest
        .contributes
        .open_ocd_probes
        .iter()
        .any(|probe| {
            matches!(
                probe.target_profile,
                Some(NodeOpenOcdTargetProfile::Stm32f40x {
                    enable_flash: true,
                    ..
                })
            )
        });
    assert!(
        NodePackageInstaller::list_open_ocd_profiles(&store)
            .unwrap()
            .profiles
            .is_empty()
    );
    let trusted = installer
        .confirm_execution_trust(&package_id, installed.revision, &archive_sha256)
        .unwrap();
    assert!(
        NodePackageInstaller::list_open_ocd_profiles(&store)
            .unwrap()
            .profiles
            .is_empty()
    );
    let enabled = installer
        .set_enabled(&package_id, true, trusted.revision, &archive_sha256)
        .unwrap();
    let params = OpenOcdAdaptersParams {
        package_id,
        expected_install_revision: enabled.revision,
        archive_sha256,
        tool_id: probe().tool_id,
        probe_id: probe().id,
    };
    let action = BuiltinAction::OpenOcdAdapters;
    let query = |actor_id, params: &OpenOcdAdaptersParams| Query {
        protocol_version: ProtocolVersion::CURRENT,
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
    let profile_query = |actor_id| {
        let mut request = query(actor_id, &params);
        let action = BuiltinAction::OpenOcdProfiles;
        request.action_id = id(action.action_id());
        request.reveal_target = action.spec().reveal_target.clone();
        request.params = Default::default();
        request
    };
    assert_eq!(
        host.query(&ordinary, profile_query(ordinary.id().clone()))
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );
    let QueryResult::OpenOcdProfiles(list) = host
        .query(&operator, profile_query(operator.id().clone()))
        .await
        .unwrap()
    else {
        panic!("Expected an OpenOCD profile list");
    };
    assert_eq!(list.profiles.len(), usize::from(can_write));
    if let Some(profile) = list.profiles.first() {
        assert_eq!(profile.probe, params);
        assert_eq!(profile.source, approval.source);
        assert_eq!(profile.tool_version, "0.12.0");
        assert!(!profile.licenses.is_empty());
    }
    assert_eq!(
        host.query(&ordinary, query(ordinary.id().clone(), &params))
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );
    let stale = OpenOcdAdaptersParams {
        expected_install_revision: installed.revision,
        ..params.clone()
    };
    assert_eq!(
        host.query(&operator, query(operator.id().clone(), &stale))
            .await
            .unwrap_err()
            .code,
        "REVISION_CONFLICT"
    );
    let unknown = OpenOcdAdaptersParams {
        probe_id: id("wrong-probe"),
        ..params.clone()
    };
    assert_eq!(
        host.query(&operator, query(operator.id().clone(), &unknown))
            .await
            .unwrap_err()
            .code,
        "UNSUPPORTED_CAPABILITY"
    );
    let reply = host
        .query(&operator, query(operator.id().clone(), &params))
        .await
        .unwrap();
    let QueryResult::OpenOcdAdapters(result) = reply else {
        panic!("Expected adapter list");
    };
    assert_eq!(result.install_revision, enabled.revision);
    assert!(
        result
            .adapters
            .iter()
            .all(|a| (a.vendor_id, a.product_id) == (0x0483, 0x374b))
    );
    eprintln!(
        "verified signed OpenOCD 0.12.0 and companion DLLs, adapters={}, inaccessible={}",
        result.adapters.len(),
        result.inaccessible
    );
    let serial = format!("SWB-OFFLINE-{}", uuid::Uuid::new_v4().simple());
    let target = OpenOcdTargetParams {
        probe: params.clone(),
        adapter: OpenOcdAdapter {
            vendor_id: 0x0483,
            product_id: 0x374b,
            instance_id: format!(r"USB\VID_0483&PID_374B\{serial}"),
            serial_number: serial.clone(),
            location_paths: vec!["SWB-OFFLINE-LOCATION".into()],
        },
    };
    let inspect = |actor_id, target: &OpenOcdTargetParams| {
        let mut request = query(actor_id, &target.probe);
        let action = BuiltinAction::OpenOcdTarget;
        request.action_id = id(action.action_id());
        request.reveal_target = action.spec().reveal_target.clone();
        request.params = serde_json::from_value(serde_json::to_value(target).unwrap()).unwrap();
        request
    };
    assert_eq!(
        host.query(&ordinary, inspect(ordinary.id().clone(), &target))
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );
    let stale_target = OpenOcdTargetParams {
        probe: stale,
        ..target.clone()
    };
    assert_eq!(
        host.query(&operator, inspect(operator.id().clone(), &stale_target))
            .await
            .unwrap_err()
            .code,
        "REVISION_CONFLICT"
    );
    let absent = host
        .query(&operator, inspect(operator.id().clone(), &target))
        .await
        .unwrap_err();
    assert!(matches!(
        absent.code.as_str(),
        "OPENOCD_ADAPTER_CHANGED" | "AMBIGUOUS_DEVICE"
    ));

    // Reuse the signed/staged official executable and parse the actual configuration
    // before any debug transport is allowed to initialize.
    {
        let tool = installer
            .verify_external_tool(
                &params.package_id,
                enabled.revision,
                &params.archive_sha256,
                &params.tool_id,
                &limits,
                &cancel,
            )
            .unwrap();
        let stage = StagedOpenOcd::new(&tool, workspace.path(), || Ok(())).unwrap();
        let prepared = super::target::setup_args(&serial, 1024);
        let output = stage
            .run(Invocation {
                args: &[
                    OsStr::new("-c"),
                    OsStr::new(&prepared),
                    OsStr::new("-c"),
                    OsStr::new("noinit; echo SWB_CONFIG_READY; shutdown"),
                ],
                firmware: None,
                lease: None,
                deadline: Instant::now() + std::time::Duration::from_secs(8),
                cancel: &cancel,
            })
            .unwrap();
        assert!(
            std::str::from_utf8(&output)
                .unwrap()
                .lines()
                .any(|line| line == "SWB_CONFIG_READY")
        );
        super::flash::exercise_guard(&stage, &prepared);
        eprintln!(
            "verified signed OpenOCD SWD setup, Flash bank and same-connection Tcl guards without attaching a device"
        );
    }

    sources
        .revoke_key(
            &approval.source,
            &approval.key_id,
            sources.snapshot().unwrap().revision,
        )
        .unwrap();
    let QueryResult::OpenOcdProfiles(list) = host
        .query(&operator, profile_query(operator.id().clone()))
        .await
        .unwrap()
    else {
        panic!("Expected an OpenOCD profile list after revocation");
    };
    assert!(list.profiles.is_empty());
    assert_eq!(
        host.query(&operator, query(operator.id().clone(), &params))
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );
    assert_eq!(
        host.query(&operator, inspect(operator.id().clone(), &target))
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );
    host.shutdown().await.unwrap();
}
