use super::super::tests::{request, settled};
use super::*;
use crate::transmission::serial_tool_recipe::hex_digest;
use crate::{
    Host,
    auth::AuthService,
    node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
    storage::Store,
    test_support::{Profile, id, node_package},
};
use ed25519_dalek::SigningKey;
use serde_json::{Value, json};
use serial_workbench_core::*;
use sha2::{Digest as _, Sha256};
use std::{fs, process::Command, time::Duration};

fn profile_geometry() -> NodeUsbDfuFlashProfile {
    let manifest: NodePackageManifest = serde_json::from_str(include_str!(
        "../../../../../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json"
    ))
    .unwrap();
    manifest.contributes.usb_dfu_probes[0]
        .flash
        .clone()
        .unwrap()
}

#[test]
fn checks_nonuniform_sector_boundaries_and_exact_writable_geometry() {
    let profile = profile_geometry();
    let base = profile.base_address;
    assert_eq!(erase_end(&profile, base, 1), Some(base + 0x4000));
    assert_eq!(erase_end(&profile, base, 0x10001), Some(base + 0x20000));
    assert_eq!(
        erase_end(&profile, base + 0xc000, 0x14001),
        Some(base + 0x40000)
    );
    assert_eq!(erase_end(&profile, base, 0x100000), Some(base + 0x100000));
    assert_eq!(erase_end(&profile, base + 1, 1), None);
    assert_eq!(erase_end(&profile, base, 0), None);
    assert_eq!(erase_end(&profile, base, 0x100001), None);
    assert_eq!(erase_end(&profile, base - 1, 2), None);
    assert_eq!(erase_end(&profile, base + 0x100000, 1), None);
    assert_eq!(erase_end(&profile, u32::MAX, 2), None);

    let descriptor = "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg";
    assert!(matches_geometry(&profile, descriptor));
    for rejected in [
        descriptor.replace("016Kg", "016Ka"),
        descriptor.replace("08000000", "08100000"),
        descriptor.replace("04*016", "03*016"),
        descriptor.replace("Internal Flash", "External Flash"),
        descriptor.replace("016Kg", "016kg"),
        descriptor.replace("016Kg", "016💾g"),
        format!("{descriptor}/0x08100000/01*128Kg"),
    ] {
        assert!(!matches_geometry(&profile, &rejected), "{rejected}");
    }
}

#[test]
fn rejects_firmware_that_the_tool_could_treat_as_a_container() {
    let profile = Profile::isolated("usb-dfu-raw-");
    let path = profile.path().join("firmware.bin");
    let mut suffix = [0_u8; 24];
    suffix[16..19].copy_from_slice(b"UFD");
    for invalid in [
        b"DfuSe sample".to_vec(),
        vec![1, 0, 0, 0, 2, 0, 0, 0, 42, 42],
        vec![0x1a, 0x3f, 0, 0, 0, 0, 0, 0],
        suffix.to_vec(),
    ] {
        fs::write(&path, &invalid).unwrap();
        assert_eq!(
            require_raw_firmware(&mut File::open(&path).unwrap(), invalid.len() as u32)
                .unwrap_err()
                .code,
            "UNSUPPORTED_CAPABILITY",
        );
    }
    fs::write(&path, [0, 1, 2]).unwrap();
    require_raw_firmware(&mut File::open(&path).unwrap(), 3).unwrap();
}

#[test]
fn retains_usb_lease_when_tool_exit_is_unknown() {
    let path = format!("usb-dfu-lease-test-{}", uuid::Uuid::new_v4());
    {
        let mut lease = DeviceLease::acquire("UsbDfu", &path).unwrap();
        let error = lease
            .observe::<()>(|_| Err(error("TOOL_EXIT_UNCONFIRMED", "Unknown exit")))
            .unwrap_err();
        assert_eq!(error.code, "TOOL_EXIT_UNCONFIRMED");
    }
    assert_eq!(
        DeviceLease::acquire("UsbDfu", &path).err().unwrap().code,
        "DEVICE_BUSY"
    );
}

fn install_fixture(
    store: &Store,
    directory: &Path,
    target: &UsbDfuTarget,
) -> (UsbDfuTargetsParams, NodeSourceApproveParams) {
    let program = directory.join("dfu_test_tool.rs");
    let executable = directory.join("dfu-util.exe");
    fs::write(&program, include_bytes!("test_tool.rs")).unwrap();
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let output = Command::new(compiler)
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args([
            "--edition",
            "2024",
            "--crate-name",
            "dfu_test_tool",
            "-C",
            "debuginfo=0",
        ])
        .arg(&program)
        .arg("-o")
        .arg(&executable)
        .env("SWB_DFU_TEST_CONTROL", directory)
        .env("SWB_DFU_TEST_USB_PATH", &target.path)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut manifest: Value = serde_json::from_str(include_str!(
        "../../../../../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json"
    ))
    .unwrap();
    manifest["notices"] = json!(["许可证/LICENSE.txt"]);
    manifest["dependencies"] = json!([]);
    let resources = manifest["platformResources"].as_array_mut().unwrap();
    let windows_target = json!(NodePackageTarget::WindowsX64);
    resources.retain(|resource| resource["target"] == windows_target);
    assert_eq!(resources.len(), 1);
    let mut files = node_package::payloads();
    files.insert(
        "manifest.json".into(),
        serde_json::to_vec(&manifest).unwrap(),
    );
    files.insert("bin/dfu-util.exe".into(), fs::read(executable).unwrap());
    let archive = node_package::archive(&node_package::with_metadata(files, true));
    let public_key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    let approval = NodeSourceApproveParams {
        source: id("test-source"),
        key_id: id("test-key"),
        public_key,
        public_key_sha256: hex_digest(Sha256::digest(public_key)).unwrap(),
    };
    let sources = NodePackageSources::new(store.clone());
    sources
        .approve_key(
            approval.source.clone(),
            approval.key_id.clone(),
            approval.public_key,
            sources.snapshot().unwrap().revision,
        )
        .unwrap();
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
    let installer = NodePackageInstaller::new(store.clone(), store.profile()).unwrap();
    let installed = installer
        .install(
            verified,
            installer.snapshot().unwrap().revision,
            &limits,
            &cancel,
        )
        .unwrap();
    let package_id = installed.package.manifest.id.clone();
    let archive_sha256 = installed.package.archive_sha256;
    let trusted = installer
        .confirm_execution_trust(&package_id, installed.revision, &archive_sha256)
        .unwrap();
    let enabled = installer
        .set_enabled(&package_id, true, trusted.revision, &archive_sha256)
        .unwrap();
    (
        UsbDfuTargetsParams {
            package_id,
            expected_install_revision: enabled.revision,
            archive_sha256,
            tool_id: id("dfu-util"),
            probe_id: id("swb.reference.dfu-util.stm32-rom"),
        },
        approval,
    )
}

fn receipt(operation: &Operation) -> &UsbDfuFlashResult {
    let Some(ActionResult::UsbDfuFlash(result)) = &operation.result else {
        panic!("Missing USB DFU receipt: {operation:?}");
    };
    result
}

#[tokio::test]
async fn signed_dfu_tool_requires_fresh_identity_exact_readback_and_confirmed_exit() {
    let workspace = Profile::isolated("usb-dfu-flash-");
    let directory = workspace.path().join("fixture");
    fs::create_dir(&directory).unwrap();
    let serial = "SWB-USB-DFU-FIXTURE";
    let unique = uuid::Uuid::new_v4();
    let path = unique.as_bytes()[..7]
        .iter()
        .map(|byte| byte.max(&1).to_string())
        .collect::<Vec<_>>()
        .join(".");
    let target = UsbDfuTarget {
        vendor_id: 0x0483,
        product_id: 0xdf11,
        device_release: 0x2200,
        device_address: 15,
        configuration: 1,
        interface: 0,
        path: format!("247-{path}"),
        alternate_setting: 0,
        alternate_name: "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg".into(),
        serial_number: serial.into(),
    };
    let store = Store::open(workspace.path()).unwrap();
    store.begin_instance().unwrap();
    let secret = ContextToken::try_from("usb-dfu-flash-test-control").unwrap();
    let auth = AuthService::new(store.clone(), secret.clone());
    let actor = auth
        .authenticate_user_control(&id("dfu-operator"), &secret)
        .unwrap();
    let other = auth
        .authenticate_user_control(&id("other-operator"), &secret)
        .unwrap();
    let ordinary = auth.authenticate(&id("ordinary"), None).unwrap().actor;
    let (probe, approval) = install_fixture(&store, &directory, &target);
    let host = Host::new(store.clone(), auth).await.unwrap();
    let firmware = directory.join("test.bin");
    let image = [0x42u8; 47];
    fs::write(&firmware, image).unwrap();
    let source_ref = host
        .files()
        .register(
            RegisterFileParams {
                path: firmware.to_str().unwrap().into(),
                purpose: FilePurpose::ReadFile,
            },
            &actor,
        )
        .unwrap();
    let params = UsbDfuFlashParams {
        selection: UsbDfuFlashSelection {
            probe,
            target,
            address: 0x08000000,
            confirmed_byte_length: image.len() as u32,
            confirmed_erase_end: 0x08004000,
            timeout_ms: DurationMs::try_from(U64::from(10_000)).unwrap(),
        },
        source_ref,
    };
    let query = |who: &crate::auth::AuthenticatedActor, action: BuiltinAction, params: Value| {
        let call = request(&store, who, action, None, params);
        Query {
            protocol_version: call.protocol_version,
            host_id: call.host_id,
            instance_epoch: call.instance_epoch,
            actor_id: call.actor_id,
            request_id: call.request_id,
            action_id: call.action_id,
            target: call.target,
            params: call.params,
            reveal_target: call.reveal_target,
        }
    };
    let catalog = |who| query(who, BuiltinAction::UsbDfuProfiles, json!({}));
    assert_eq!(
        host.query(&ordinary, catalog(&ordinary))
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED",
    );
    let QueryResult::UsbDfuProfiles(found) = host.query(&actor, catalog(&actor)).await.unwrap()
    else {
        panic!("Missing signed DFU profiles");
    };
    assert_eq!(found.profiles.len(), 1);
    assert_eq!(found.profiles[0].probe, params.selection.probe);
    assert_eq!(found.profiles[0].profile, profile_geometry());
    let discover = |action| query(&actor, action, json!(&params.selection.probe));
    let QueryResult::UsbDfuTargets(all) = host
        .query(&actor, discover(BuiltinAction::UsbDfuTargets))
        .await
        .unwrap()
    else {
        panic!("Missing DFU results");
    };
    assert_eq!(all.targets.len(), 2);
    let QueryResult::UsbDfuTargets(writable) = host
        .query(&actor, discover(BuiltinAction::UsbDfuWritableTargets))
        .await
        .unwrap()
    else {
        panic!("Missing writable DFU results");
    };
    assert_eq!(writable.targets, vec![params.selection.target.clone()]);
    fs::remove_file(directory.join("trace")).unwrap();

    let request_for = |who, params: &UsbDfuFlashParams| {
        request(&store, who, BuiltinAction::UsbDfuFlash, None, params)
    };
    let submit = |params: &UsbDfuFlashParams| {
        let call = request_for(&actor, params);
        let host = &host;
        let actor = &actor;
        async move { host.invoke(actor, call).await.unwrap() }
    };
    for wrong_actor in [&other, &ordinary] {
        assert_eq!(
            host.invoke(wrong_actor, request_for(wrong_actor, &params))
                .await
                .unwrap_err()
                .code,
            "PERMISSION_DENIED"
        );
    }

    for rejected in [
        UsbDfuFlashParams {
            selection: UsbDfuFlashSelection {
                confirmed_erase_end: 0x08008000,
                ..params.selection.clone()
            },
            ..params.clone()
        },
        UsbDfuFlashParams {
            selection: UsbDfuFlashSelection {
                confirmed_byte_length: 48,
                ..params.selection.clone()
            },
            ..params.clone()
        },
    ] {
        let accepted = submit(&rejected).await;
        let rejected = settled(&store, &actor, &accepted).await;
        assert_eq!(rejected.error.unwrap().code, "INVALID_ARGUMENT");
        assert!(rejected.result.is_none());
        assert!(!directory.join("trace").exists());
    }

    let reused = request_for(&actor, &params);
    let accepted = host.invoke(&actor, reused.clone()).await.unwrap();
    let success = settled(&store, &actor, &accepted).await;
    assert_eq!(success.state, OperationState::Succeeded, "{success:?}");
    let confirmed = receipt(&success);
    assert!(confirmed.write_started && confirmed.write_verified && confirmed.device_revalidated);
    assert!(!confirmed.ownership_unconfirmed);
    assert_eq!(confirmed.write_exit_code, Some(0));
    assert_eq!(confirmed.readback_exit_code, Some(0));
    assert_eq!(
        confirmed.readback_sha256.as_ref(),
        Some(&confirmed.firmware_sha256)
    );
    assert_eq!(success.progress.as_ref().unwrap().completed, U64::from(100));
    assert_eq!(
        fs::read_to_string(directory.join("trace")).unwrap(),
        "list
write
list
read
list
"
    );
    let repeated = host.invoke(&actor, reused).await.unwrap();
    assert_eq!(repeated.operation_id, accepted.operation_id);
    assert_eq!(fs::read(&firmware).unwrap(), image);

    for (mode, error, expected, write_exit_code, readback_exit_code) in [
        ("write-fails", "TOOL_FAILED", "list\nwrite\n", 74, None),
        (
            "read-fails",
            "TOOL_FAILED",
            "list\nwrite\nlist\nread\n",
            0,
            Some(74),
        ),
        (
            "corrupt",
            "TOOL_WRITE_UNVERIFIED",
            "list\nwrite\nlist\nread\n",
            0,
            Some(0),
        ),
        (
            "truncate",
            "TOOL_WRITE_UNVERIFIED",
            "list\nwrite\nlist\nread\n",
            0,
            Some(0),
        ),
        (
            "replace",
            "USB_DFU_TARGET_CHANGED",
            "list\nwrite\nlist\n",
            0,
            None,
        ),
    ] {
        fs::write(directory.join("mode"), mode).unwrap();
        fs::remove_file(directory.join("trace")).unwrap();
        let accepted = submit(&params).await;
        let failed = settled(&store, &actor, &accepted).await;
        assert_eq!(failed.state, OperationState::Failed);
        assert_eq!(failed.error.as_ref().unwrap().code, error);
        assert!(receipt(&failed).write_started);
        assert_eq!(receipt(&failed).write_exit_code, Some(write_exit_code));
        assert_eq!(receipt(&failed).readback_exit_code, readback_exit_code);
        assert!(!receipt(&failed).write_verified);
        assert_eq!(
            fs::read_to_string(directory.join("trace")).unwrap(),
            expected
        );
    }

    for mode in ["cancel", "revoke"] {
        fs::write(directory.join("mode"), "hold").unwrap();
        fs::remove_file(directory.join("trace")).unwrap();
        let writing = submit(&params).await;
        tokio::time::timeout(Duration::from_secs(6), async {
            while !directory.join("started").exists() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        let competing = submit(&params).await;
        let busy = settled(&store, &actor, &competing).await;
        assert_eq!(busy.error.unwrap().code, "DEVICE_BUSY");
        let device_guard_path = &params.selection.target.path;
        assert_eq!(
            DeviceLease::acquire("UsbDfu", device_guard_path)
                .err()
                .unwrap()
                .code,
            "DEVICE_BUSY"
        );
        if mode == "cancel" {
            let accepted = host
                .invoke(
                    &actor,
                    request(
                        &store,
                        &actor,
                        BuiltinAction::OperationCancel,
                        Some(writing.operation_id.clone()),
                        OperationCancelParams {
                            reason: CancelReason::User,
                        },
                    ),
                )
                .await
                .unwrap();
            assert_eq!(
                settled(&store, &actor, &accepted).await.state,
                OperationState::Succeeded
            );
        } else {
            let sources = NodePackageSources::new(store.clone());
            sources
                .revoke_key(
                    &approval.source,
                    &approval.key_id,
                    sources.snapshot().unwrap().revision,
                )
                .unwrap();
        }
        let stopped = settled(&store, &actor, &writing).await;
        let expected = if mode == "cancel" {
            OperationState::Cancelled
        } else {
            OperationState::Interrupted
        };
        assert_eq!(stopped.state, expected, "{stopped:?}");
        assert!(receipt(&stopped).write_started);
        assert!(!receipt(&stopped).ownership_unconfirmed);
        assert!(!receipt(&stopped).write_verified);
        assert_eq!(
            fs::read_to_string(directory.join("trace")).unwrap(),
            "list
write
"
        );
        assert!(DeviceLease::acquire("UsbDfu", device_guard_path).is_ok());
        fs::remove_file(directory.join("started")).unwrap();
    }
    assert_eq!(
        host.query(&actor, catalog(&actor)).await.unwrap(),
        QueryResult::UsbDfuProfiles(UsbDfuProfileList {
            profiles: Vec::new()
        }),
    );
    host.shutdown().await.unwrap();
}
