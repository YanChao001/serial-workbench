use super::*;
use crate::test_support::id;
use serial_workbench_core::{Digest, NodePackageId, OpenOcdAdaptersParams, OpenOcdTargetParams};

fn confirmed() -> OpenOcdFlashSelection {
    OpenOcdFlashSelection {
        target: OpenOcdTargetParams {
            probe: OpenOcdAdaptersParams {
                package_id: NodePackageId::try_from("swb.reference.openocd").unwrap(),
                expected_install_revision: 4u64.into(),
                archive_sha256: Digest::try_from("a".repeat(64).as_str()).unwrap(),
                tool_id: id("openocd"),
                probe_id: id("swb.reference.openocd.stlink-v2-1"),
            },
            adapter: OpenOcdAdapter {
                vendor_id: 0x0483,
                product_id: 0x374b,
                instance_id: r"USB\VID_0483&PID_374B\SWBTEST123".into(),
                serial_number: "SWBTEST123".into(),
                location_paths: vec!["PCIROOT(0)#USBROOT(1)#USB(4)".into()],
            },
        },
        device_id_code: 0x1001_6413,
        silicon_uid: "abc1234567890abc78aa0099".into(),
        address: 0x0801_0000,
        confirmed_byte_length: 64 * 1024 + 1,
        confirmed_erase_end: 0x0804_0000,
        timeout_ms: serial_workbench_core::U64::from(10_000u64)
            .try_into()
            .unwrap(),
    }
}

#[test]
fn confirmation_must_cover_exactly_the_necessary_physical_sectors() {
    let selection = confirmed();
    assert_eq!(confirmed_sectors(512, &selection).unwrap(), (4, 5));
    for invalid in [
        OpenOcdFlashSelection {
            confirmed_erase_end: 0x0802_0000,
            ..selection.clone()
        },
        OpenOcdFlashSelection {
            confirmed_erase_end: 0x0806_0000,
            ..selection.clone()
        },
        OpenOcdFlashSelection {
            address: selection.address + 1,
            ..selection.clone()
        },
        OpenOcdFlashSelection {
            address: 0x0806_0000,
            confirmed_byte_length: 128 * 1024 + 1,
            confirmed_erase_end: 0x080a_0000,
            ..selection.clone()
        },
        OpenOcdFlashSelection {
            device_id_code: 0x1001_6419,
            ..selection.clone()
        },
        OpenOcdFlashSelection {
            silicon_uid: "000000000000000000000000".into(),
            ..selection.clone()
        },
        OpenOcdFlashSelection {
            silicon_uid: "{shutdown}".into(),
            ..selection.clone()
        },
        OpenOcdFlashSelection {
            confirmed_byte_length: 0,
            ..selection.clone()
        },
    ] {
        assert_eq!(
            confirmed_sectors(512, &invalid).unwrap_err().code,
            "INVALID_ARGUMENT"
        );
    }
    let start = OpenOcdFlashSelection {
        address: FLASH_START,
        confirmed_byte_length: 1,
        confirmed_erase_end: 0x0800_4000,
        ..selection
    };
    assert_eq!(confirmed_sectors(512, &start).unwrap(), (0, 0));
}

#[test]
fn writes_and_reads_require_independent_unambiguous_receipts() {
    let output = |text: &str| format!("Open On-Chip Debugger 0.12.0\r\n{text}\r\n").into_bytes();
    require_completion(0, &output(WRITE_COMPLETE), WRITE_COMPLETE).unwrap();
    require_completion(0, &output(READBACK_COMPLETE), READBACK_COMPLETE).unwrap();
    for (exit, marker, code) in [
        (1, WRITE_COMPLETE, "TOOL_FAILED"),
        (0, READBACK_COMPLETE, "TOOL_FAILED"),
        (0, "", "TOOL_FAILED"),
        (1, "SWB_OPENOCD_TARGET_CHANGED", "OPENOCD_TARGET_MISMATCH"),
        (
            1,
            "SWB_OPENOCD_TARGET_PROTECTED",
            "OPENOCD_TARGET_PROTECTED",
        ),
    ] {
        assert_eq!(
            require_completion(exit, &output(marker), WRITE_COMPLETE)
                .unwrap_err()
                .code,
            code
        );
    }
    let repeated = output(&format!("{WRITE_COMPLETE}\r\n{WRITE_COMPLETE}"));
    assert_eq!(
        require_completion(0, &repeated, WRITE_COMPLETE)
            .unwrap_err()
            .code,
        "TOOL_FAILED"
    );
}

pub(in crate::transmission::openocd) fn exercise_guard(stage: &StagedOpenOcd, setup: &str) {
    let selection = confirmed();
    let call = target_check(&selection, 4, 5);
    for (uid, options, rejected) in [
        ("abc1234567890abc78aa0099", "0x0fffaaed", None),
        (
            "bbc1234567890abc78aa0099",
            "0x0fffaaed",
            Some("OPENOCD_TARGET_MISMATCH"),
        ),
        (
            "abc1234567890abc78aa0099",
            "0x0fdfaaed",
            Some("OPENOCD_TARGET_PROTECTED"),
        ),
        (
            "abc1234567890abc78aa0099",
            "0x0fffcced",
            Some("OPENOCD_TARGET_PROTECTED"),
        ),
    ] {
        // Real Jim Tcl interpreter, with direct observations stubbed before init.
        let script = format!(
            "noinit\nflash bank swb.flash stm32f2x 0x08000000 0 0 0 swb.cpu\n\
             proc swb_chip_id {{}} {{return 0x10016413}}\n\
             proc swb_flash_capacity {{}} {{return 1024}}\n\
             proc swb_flash_options {{}} {{return {options}}}\n\
             proc swb_silicon_uid {{}} {{return {uid}}}\n\
             {REQUIRE_TARGET}\n{call}\necho {WRITE_COMPLETE}\nshutdown"
        );
        let cancel = AtomicBool::new(false);
        let (exit, output) = stage
            .run_with_status(
                Invocation {
                    args: &[
                        OsStr::new("-c"),
                        OsStr::new(setup),
                        OsStr::new("-c"),
                        OsStr::new(&script),
                    ],
                    firmware: None,
                    lease: None,
                    deadline: Instant::now() + std::time::Duration::from_secs(8),
                    cancel: &cancel,
                },
                || {},
            )
            .unwrap();
        let result = require_completion(exit, &output, WRITE_COMPLETE);
        if let Some(expected) = rejected {
            assert!(
                !std::str::from_utf8(&output)
                    .unwrap()
                    .lines()
                    .any(|line| line == WRITE_COMPLETE)
            );
            assert_eq!(
                result.unwrap_err().code,
                expected,
                "{}",
                String::from_utf8_lossy(&output)
            );
        } else {
            assert!(result.is_ok(), "{}", String::from_utf8_lossy(&output));
        }
    }
}

#[test]
fn legacy_signed_target_configuration_remains_read_only() {
    let legacy = serde_json::json!({ "family": "stm32f40x", "flashSizeKib": 1024 });
    let profile = serde_json::from_value::<NodeOpenOcdTargetProfile>(legacy.clone()).unwrap();
    assert_eq!(
        profile,
        NodeOpenOcdTargetProfile::Stm32f40x {
            flash_size_kib: 1024,
            enable_flash: false,
        }
    );
    assert_eq!(serde_json::to_value(profile).unwrap(), legacy);
}

#[test]
fn signed_fixture_writes_then_reads_back_with_a_second_process() {
    use crate::{
        auth::AuthService,
        files::FileService,
        node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
        storage::Store,
        test_support::{Profile, node_package},
    };
    use ed25519_dalek::SigningKey;
    use serial_workbench_core::{ContextToken, FilePurpose, RegisterFileParams};
    use std::{
        cell::{Cell, RefCell},
        fs,
        process::Command,
        time::Duration,
    };

    let workspace = Profile::isolated("signed-openocd-flash-");
    let profile = workspace.path();
    let fixture = profile.join("fixture");
    fs::create_dir(&fixture).unwrap();
    let program = fixture.join("tool.rs");
    let executable = fixture.join("openocd.exe");
    fs::write(&program, include_bytes!("test_tool.rs")).unwrap();
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let compiled = Command::new(compiler)
        .args(["--edition", "2024", "-C", "debuginfo=0"])
        .arg(&program)
        .arg("-o")
        .arg(&executable)
        .env("SWB_OPENOCD_TEST_CONTROL", &fixture)
        .output()
        .unwrap();
    assert!(
        compiled.status.success(),
        "{}",
        String::from_utf8_lossy(&compiled.stderr)
    );

    let manifest = super::super::tests::windows_reference();
    let mut files = node_package::payloads();
    files.remove("界面/index.html");
    files.remove("许可证/LICENSE.txt");
    files.insert(
        "manifest.json".into(),
        serde_json::to_vec(&manifest).unwrap(),
    );
    for path in &manifest.notices {
        files.insert(path.as_str().into(), b"isolated fixture notice".to_vec());
    }
    for resource in &manifest.platform_resources {
        files.insert(
            resource.path.as_str().into(),
            b"isolated fixture resource".to_vec(),
        );
    }
    files.insert("bin/openocd.exe".into(), fs::read(&executable).unwrap());
    let archive = node_package::archive(&node_package::with_metadata(files, true));

    let store = Store::open(profile).unwrap();
    let identity = store.begin_instance().unwrap();
    let secret = ContextToken::try_from("openocd-flash-fixture-control").unwrap();
    let auth = AuthService::new(store.clone(), secret.clone());
    let actor = auth
        .authenticate_user_control(&id("fixture-operator"), &secret)
        .unwrap();
    let sources = NodePackageSources::new(store.clone());
    let source = id("test-source");
    let key_id = id("test-key");
    let public_key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    sources
        .approve_key(
            source.clone(),
            key_id.clone(),
            public_key,
            sources.snapshot().unwrap().revision,
        )
        .unwrap();

    let installer = NodePackageInstaller::new(store.clone(), profile).unwrap();
    let limits = NodePackageLimits::default();
    let cancel = AtomicBool::new(false);
    let verified = sources
        .verify(archive, &source, &key_id, &limits, &cancel)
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
    let package_id = installed.package.manifest.id;
    let trusted = installer
        .confirm_execution_trust(&package_id, installed.revision, &archive_sha256)
        .unwrap();
    let enabled = installer
        .set_enabled(&package_id, true, trusted.revision, &archive_sha256)
        .unwrap();
    let tool = installer
        .verify_external_tool(
            &package_id,
            enabled.revision,
            &archive_sha256,
            &id("openocd"),
            &limits,
            &cancel,
        )
        .unwrap();

    let files = FileService::new(store, auth, identity);
    let mut selection = confirmed();
    selection.target.probe.expected_install_revision = enabled.revision;
    selection.target.probe.archive_sha256 = archive_sha256;
    let probe = tool
        .open_ocd_probe(&selection.target.probe.probe_id)
        .unwrap();
    let firmware = fixture.join("source.bin");
    fs::write(
        &firmware,
        vec![0x73; selection.confirmed_byte_length as usize],
    )
    .unwrap();
    let source_ref = files
        .register(
            RegisterFileParams {
                path: firmware.to_str().unwrap().into(),
                purpose: FilePurpose::ReadFile,
            },
            &actor,
        )
        .unwrap();
    let run = |probe| {
        let mut source = files
            .open_tool_firmware(&source_ref, &actor, || Ok(()))
            .unwrap();
        let progress = RefCell::new(Vec::new());
        let dispatched = Cell::new(false);
        let outcome = flash_with_inventory(
            FlashInput {
                tool: &tool,
                probe,
                params: OpenOcdFlashParams {
                    selection: selection.clone(),
                    source_ref: source_ref.clone(),
                },
                source: &mut source,
                profile,
                deadline: Instant::now() + Duration::from_secs(10),
                cancel: &cancel,
            },
            || Ok(()),
            || {
                dispatched.set(true);
                Ok(())
            },
            |completed| progress.borrow_mut().push(completed),
            |check| {
                check()?;
                Ok((vec![selection.target.adapter.clone()], false))
            },
        );
        (outcome, progress.into_inner(), dispatched.get())
    };

    let mut read_only = probe.clone();
    read_only.target_profile = Some(NodeOpenOcdTargetProfile::Stm32f40x {
        flash_size_kib: 1024,
        enable_flash: false,
    });
    let ((receipt, result), _, dispatched) = run(&read_only);
    assert!(receipt.is_none());
    assert_eq!(result.unwrap_err().code, "UNSUPPORTED_CAPABILITY");
    assert!(!dispatched);
    assert!(!fixture.join("trace").exists());

    let flash = fixture.join("simulated-flash");
    let original = b"unchanged simulated flash";
    fs::write(&flash, original).unwrap();
    let wrong_version = fixture.join("wrong-version");
    fs::write(&wrong_version, b"").unwrap();
    let ((receipt, result), progress, dispatched) = run(probe);
    assert_eq!(result.unwrap_err().code, "TOOL_VERSION_MISMATCH");
    assert!(receipt.is_none());
    assert!(progress.is_empty());
    assert!(!dispatched);
    assert_eq!(fs::read(flash).unwrap().as_slice(), original.as_slice());
    let trace_path = fixture.join("trace");
    let trace = fs::read_to_string(&trace_path).unwrap();
    let mut lines = trace.lines();
    let pid = lines.next().unwrap().strip_prefix("version ").unwrap();
    assert!(pid.parse::<u32>().is_ok());
    assert!(lines.next().is_none());
    fs::remove_file(wrong_version).unwrap();
    fs::remove_file(&trace_path).unwrap();

    let stage = StagedOpenOcd::new(&tool, profile, || Ok(())).unwrap();
    let setup = setup_for_adapter(&selection.target.adapter, 1024).unwrap();
    let output = super::super::target::read_target(
        &stage,
        &setup,
        None,
        Instant::now() + Duration::from_secs(8),
        &cancel,
    )
    .unwrap();
    assert!(
        std::str::from_utf8(&output)
            .unwrap()
            .lines()
            .any(|line| line == "SWB_OPENOCD_UID abc1234567890abc78aa0099")
    );
    drop(stage);

    let ((receipt, result), progress, dispatched) = run(probe);
    result.unwrap();
    let receipt = receipt.unwrap();
    assert!(dispatched);
    assert_eq!(progress, [70, 100]);
    assert!(receipt.write_started && receipt.write_completed && receipt.write_verified);
    assert!(receipt.device_revalidated && !receipt.ownership_unconfirmed);
    assert_eq!(
        receipt.readback_sha256.as_ref(),
        Some(&receipt.firmware_sha256)
    );
    let trace = fs::read_to_string(trace_path).unwrap();
    let events = trace.lines().collect::<Vec<_>>();
    let [inspect, preflight, writer, reader] = events.as_slice() else {
        panic!("Unexpected OpenOCD process trace: {trace}");
    };
    assert!(inspect.starts_with("inspect "));
    assert!(preflight.starts_with("version "));
    assert_ne!(
        writer.strip_prefix("write ").unwrap().trim(),
        reader.strip_prefix("readback ").unwrap()
    );

    fs::write(fixture.join("corrupt-readback"), b"").unwrap();
    let ((receipt, result), progress, dispatched) = run(probe);
    assert_eq!(result.unwrap_err().code, "TOOL_WRITE_UNVERIFIED");
    let receipt = receipt.unwrap();
    assert!(dispatched);
    assert_eq!(progress, [70]);
    assert!(receipt.write_completed && !receipt.write_verified && !receipt.device_revalidated);
    assert_ne!(
        receipt.readback_sha256.as_ref(),
        Some(&receipt.firmware_sha256)
    );
}
