use super::*;
use crate::{
    auth::AuthService,
    node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
    storage::Store,
    test_support::{Profile, id},
    transmission::tool_handoff::resolve_serial_recipe,
};
use serde_json::{Value, json};
use serial_workbench_core::{
    ContextToken, EsptoolFlashResult, FilePurpose, NodePackageHostProtocolVersion,
    NodeSourceApproveParams, RegisterFileParams, ToolHandoffParams,
};
use std::time::Duration;

#[test]
#[ignore = "requires a locally signed reference package made from the pinned official esptool ZIP"]
fn official_package_recipe_probes_its_version_through_the_owned_job() {
    let (prepared, _profile) = prepare_reference(
        "SWB_SIGNED_SERIAL_TOOL_ARCHIVE",
        "SWB_SIGNED_SERIAL_TOOL_RECEIPT",
        "esptool",
        Some("swb.reference.esptool.single-image"),
        &[1, 2, 3],
        65536..69632,
    );
    let receipt = prepared.receipt();
    assert_eq!(receipt.tool_version, "5.7.0");
    assert_eq!(receipt.byte_length, 3);
    assert!(!receipt.process_started);
    assert!(!receipt.write_verified);
    assert!(legacy_esptool::project_receipt(&prepared).is_none());
    drop(prepared);
}

#[test]
#[ignore = "requires the original locally signed esptool 0.1.0 Windows acceptance package"]
fn official_legacy_esptool_package_probes_and_preserves_receipt_shape() {
    let (prepared, _profile) = prepare_reference(
        "SWB_SIGNED_LEGACY_ESPTOOL_ARCHIVE",
        "SWB_SIGNED_LEGACY_ESPTOOL_RECEIPT",
        "esptool",
        None,
        &[1, 2, 3],
        65536..69632,
    );
    let receipt = legacy_esptool::project_receipt(&prepared).unwrap();
    let value = serde_json::to_value(&receipt).unwrap();
    assert_eq!(
        value,
        json!({
            "sourceRef": prepared.receipt().source_ref,
            "firmwareSha256": hex_digest(Sha256::digest([1, 2, 3])).unwrap(),
            "offset": 65536,
            "byteLength": 3,
            "eraseStart": 65536,
            "eraseEnd": 69632,
            "processStarted": false,
            "writeVerified": false
        })
    );
    assert_eq!(
        serde_json::from_value::<EsptoolFlashResult>(value).unwrap(),
        receipt
    );
    let arguments = prepared.write_arguments(r"\\.\COM4294967295");
    let mut expected = [
        "--chip",
        "auto",
        "--port",
        "COM4294967295",
        "write-flash",
        "0x10000",
    ]
    .map(OsString::from)
    .to_vec();
    assert!(prepared.files.firmware.is_absolute());
    expected.push(prepared.files.firmware.as_os_str().into());
    assert_eq!(arguments, expected);
    drop(prepared);
}

fn prepare_reference(
    archive_env: &str,
    receipt_env: &str,
    tool: &str,
    recipe: Option<&str>,
    image: &[u8],
    erase: std::ops::Range<u32>,
) -> (PreparedSerialTool, Profile) {
    let archive = fs::read(std::env::var_os(archive_env).unwrap()).unwrap();
    let signing: Value =
        serde_json::from_slice(&fs::read(std::env::var_os(receipt_env).unwrap()).unwrap()).unwrap();
    let approval: NodeSourceApproveParams =
        serde_json::from_value(signing["sourceApproval"].clone()).unwrap();
    let profile = Profile::isolated("signed-serial-recipe-");
    let store = Store::open(profile.path()).unwrap();
    let identity = store.begin_instance().unwrap();
    let key = ContextToken::try_from("signed-tool-reference-test").unwrap();
    let auth = AuthService::new(store.clone(), key.clone());
    let actor = auth
        .authenticate_user_control(&id("operator"), &key)
        .unwrap();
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
    let archive_sha256 = verified.archive_sha256().clone();
    assert_eq!(signing["archiveSha256"], archive_sha256.as_str());
    if recipe.is_none() {
        assert_eq!(
            archive_sha256.as_str(),
            "a0a6469470d211d06e399d89bb951a8732ea2fbc754921e8587e17b2f893f9a6"
        );
        let manifest = verified.manifest();
        assert_eq!(manifest.id.as_str(), "swb.reference.esptool");
        assert_eq!(manifest.version.as_str(), "0.1.0");
        assert!(manifest.contributes.tool_recipes.is_empty());
    }
    let installed = installer
        .install(
            verified,
            installer.snapshot().unwrap().revision,
            &limits,
            &cancel,
        )
        .unwrap();
    let package_id = installed.package.manifest.id;
    let trust = installer
        .confirm_execution_trust(&package_id, installed.revision, &archive_sha256)
        .unwrap();
    let enabled = installer
        .set_enabled(&package_id, true, trust.revision, &archive_sha256)
        .unwrap();
    let tool_id = id(tool);
    let files = FileService::new(store, auth, identity);
    let firmware = profile.path().join("sample firmware.bin");
    fs::write(&firmware, image).unwrap();
    let source = files
        .register(
            RegisterFileParams {
                path: firmware.to_str().unwrap().into(),
                purpose: FilePurpose::ReadFile,
            },
            &actor,
        )
        .unwrap();
    let mut handoff = json!({
        "packageId": package_id, "expectedInstallRevision": enabled.revision,
        "archiveSha256": archive_sha256, "toolId":tool_id, "timeoutMs":"30000",
    });
    let mut flash = json!({
        "sourceRef":source, "offset":erase.start,
        "confirmedEraseStart":erase.start, "confirmedEraseEnd":erase.end
    });
    if let Some(recipe) = recipe {
        flash["recipeId"] = json!(recipe);
        handoff["recipe"] = flash;
    } else {
        handoff["esptool"] = flash;
    }
    let handoff: ToolHandoffParams = serde_json::from_value(handoff).unwrap();
    let tool = installer
        .verify_external_tool(
            &package_id,
            enabled.revision,
            &archive_sha256,
            &tool_id,
            &limits,
            &cancel,
        )
        .unwrap();
    let prepared = PreparedSerialTool::prepare(
        resolve_serial_recipe(&tool, &handoff).unwrap(),
        &files,
        &actor,
        profile.path(),
        Instant::now() + Duration::from_secs(30),
        &cancel,
    )
    .unwrap();
    let receipt = prepared.receipt();
    assert_eq!(receipt.archive_sha256, archive_sha256);
    assert_eq!(receipt.source_ref, source);
    assert_eq!(
        receipt.firmware_sha256,
        hex_digest(Sha256::digest(image)).unwrap()
    );
    // The staged fixture outlives its temporary installation for the tool execution below.
    // Keep the containing profile until the staging directory and its handles are dropped.
    (prepared, profile)
}

#[test]
#[ignore = "requires a locally signed reference package made from the pinned official AVRDUDE ZIP"]
fn official_avrdude_recipe_stages_signed_config_and_verifies_dryrun_bytes() {
    let image = [0, 0, 1, 1, 2, 2, 255, 255];
    let (mut prepared, _profile) = prepare_reference(
        "SWB_SIGNED_AVRDUDE_ARCHIVE",
        "SWB_SIGNED_AVRDUDE_RECEIPT",
        "avrdude",
        Some("swb.reference.avrdude.uno-optiboot"),
        &image,
        0..128,
    );
    assert_eq!(prepared.receipt().tool_version, "8.2");
    assert_eq!(
        hex_digest(Sha256::digest(
            fs::read(prepared.directory.path().join(CONFIGURATION)).unwrap()
        ))
        .unwrap()
        .as_str(),
        "3538ab9debe47b22080b7dd626929c5c1bf6e64213031c5b4de762ea74e74aa9"
    );
    // 仅把已验证的测试副本改成 AVRDUDE 内存干跑，仍通过 Host 的真实 Windows Job 捕获输出。
    let programmer = prepared
        .recipe
        .write_arguments
        .iter_mut()
        .find_map(|argument| match argument {
            NodeSerialToolArgument::Literal { value } if value == "arduino" => Some(value),
            _ => None,
        })
        .unwrap();
    *programmer = "dryrun".into();
    let mut progress = Vec::new();
    let exit = prepared
        .run(
            "COM4294967294",
            Instant::now() + Duration::from_secs(30),
            &AtomicBool::new(false),
            |value| progress.push(value),
        )
        .unwrap();
    assert_eq!(exit, 0);
    let receipt = prepared.receipt();
    assert!(receipt.process_started && receipt.write_verified);
    assert_eq!(receipt.byte_length, 8);
    assert_eq!(progress.first(), Some(&0));
    assert!(progress.contains(&99));
    assert_eq!(progress.last(), Some(&100));
    assert!(progress.windows(2).all(|pair| pair[0] < pair[1]));
    drop(prepared);
}

#[test]
fn ascii_bar_reports_completed_segments_and_byte_verification_is_exact() {
    let manifest = serial_workbench_core::parse_node_manifest(include_bytes!(
        "../../../../../packages/plugin-sdk/examples/reference-avrdude/manifest.json"
    ))
    .unwrap();
    let recipe = &manifest.contributes.tool_recipes[0];
    assert_eq!(
        read_progress(&recipe.progress, b"Writing | ###", 0, 8),
        Some(6)
    );
    assert_eq!(
        read_progress(&recipe.progress, b"Writing | ###-- | 6% 1.00s", 0, 8),
        None
    );
    assert_eq!(
        read_progress(&recipe.progress, b"Reading | ##########", 0, 8),
        None
    );
    assert_eq!(
        verification_line(recipe, 1).unwrap(),
        "1 byte of flash verified"
    );
    assert_eq!(
        verification_line(recipe, 8).unwrap(),
        "8 bytes of flash verified"
    );
}

#[test]
#[ignore = "requires the SDK 0.4 BOSSA package built from the pinned upstream commit"]
fn official_bossac_probes_and_fails_cleanly_on_an_absent_port() {
    check_official_bossac(
        "SWB_SIGNED_BOSSAC_ARCHIVE",
        "SWB_SIGNED_BOSSAC_RECEIPT",
        NodePackageHostProtocolVersion::V0_4,
    );
}

#[test]
#[ignore = "requires an original SDK 0.1 BOSSA package and its signing receipt"]
fn official_legacy_bossac_probes_and_keeps_implicit_padding() {
    check_official_bossac(
        "SWB_SIGNED_LEGACY_BOSSAC_ARCHIVE",
        "SWB_SIGNED_LEGACY_BOSSAC_RECEIPT",
        NodePackageHostProtocolVersion::V0_1,
    );
}

fn check_official_bossac(
    archive_env: &str,
    receipt_env: &str,
    expected_sdk: NodePackageHostProtocolVersion,
) {
    use windows_sys::Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, GetLastError},
        Storage::FileSystem::QueryDosDeviceW,
    };

    const IMAGE: [u8; 4] = [0x01, 0x02, 0x03, 0xff];
    let (mut prepared, profile) = prepare_reference(
        archive_env,
        receipt_env,
        "bossac",
        Some("swb.reference.bossac.due-programming"),
        &IMAGE,
        0..524_288,
    );
    let receipt = prepared.receipt();
    assert_eq!(receipt.tool_version, "1.9.1+g3532de82");
    assert_eq!(receipt.byte_length, 4);
    assert_eq!((receipt.erase_start, receipt.erase_end), (0, 524_288));
    assert!(!receipt.process_started && !receipt.write_verified);
    let staged_image = std::fs::read(&prepared.files.firmware).unwrap();
    assert_eq!(staged_image.len(), 256);
    assert_eq!(&staged_image[..IMAGE.len()], &IMAGE);
    assert!(staged_image[IMAGE.len()..].iter().all(|byte| *byte == 0xff));

    let store = Store::open(profile.path()).unwrap();
    let snapshot = NodePackageInstaller::read_snapshot(&store).unwrap();
    let [package] = snapshot.packages.as_slice() else {
        panic!("expected only the signed BOSSA installation");
    };
    assert_eq!(package.manifest.host_protocol_version, expected_sdk);
    let [recipe] = package.manifest.contributes.tool_recipes.as_slice() else {
        panic!("expected only the signed BOSSA recipe");
    };
    let uses_declaration = expected_sdk == NodePackageHostProtocolVersion::V0_4;
    assert_eq!(
        recipe.firmware_padding_alignment,
        uses_declaration.then_some(256)
    );
    let version = package.manifest.version.as_str();
    if uses_declaration {
        assert_eq!(version, "0.3.0");
    } else {
        assert!(matches!(version, "0.1.0" | "0.2.0"));
    }
    let mut device = due_programming_port();
    let recipes = |device: Option<&DeviceFingerprint>| {
        NodePackageInstaller::list_serial_tool_recipes(&store, device)
            .unwrap()
            .recipes
    };
    assert_eq!(recipes(Some(&device)).len(), 1);
    assert!(prepared.matches_device(&device));
    device.vid = Some(0x2a03);
    assert_eq!(recipes(Some(&device)).len(), 1);
    device.pid = Some(0x003e);
    assert!(recipes(Some(&device)).is_empty());
    assert!(!prepared.matches_device(&device));
    device.pid = Some(0x003d);
    device.evidence = serial_workbench_core::IdentityEvidence::Topology;
    assert!(recipes(Some(&device)).is_empty());
    assert!(recipes(None).is_empty());

    let locator = "COM4294967295";
    let name = locator.encode_utf16().chain([0]).collect::<Vec<_>>();
    let mut paths = [0u16; 1024];
    assert_eq!(
        unsafe { QueryDosDeviceW(name.as_ptr(), paths.as_mut_ptr(), paths.len() as u32) },
        0
    );
    assert_eq!(unsafe { GetLastError() }, ERROR_FILE_NOT_FOUND);
    let mut progress = Vec::new();
    let exit = prepared
        .run(
            locator,
            Instant::now() + Duration::from_secs(30),
            &AtomicBool::new(false),
            |value| progress.push(value),
        )
        .unwrap();
    assert_eq!(exit, 1);
    let receipt = prepared.receipt();
    assert!(receipt.process_started);
    assert!(!receipt.write_verified);
    assert_eq!(progress, [0]);
    drop(prepared);
}

fn due_programming_port() -> DeviceFingerprint {
    use serial_workbench_core::{DeviceTransportKind, IdentityEvidence};
    DeviceFingerprint {
        transport: DeviceTransportKind::Serial,
        vid: Some(0x2341),
        pid: Some(0x003d),
        serial_number: Some("signed-tool-test-device".into()),
        topology_path: None,
        evidence: IdentityEvidence::SerialNumber,
    }
}

#[test]
fn delimited_percent_parses_bossa_progress_without_inventing_completion() {
    let manifest = serial_workbench_core::parse_node_manifest(include_bytes!(
        "../../../../../packages/plugin-sdk/examples/reference-bossac/manifest.json"
    ))
    .unwrap();
    let recipe = &manifest.contributes.tool_recipes[0];
    let syntax = &recipe.progress;
    assert_eq!(
        read_progress(
            syntax,
            b"[=======                       ] 25% (1/4 pages)",
            0,
            769
        ),
        Some(25)
    );
    assert_eq!(
        read_progress(syntax, b"[==============================] 100%", 0, 769),
        Some(99)
    );
    for invalid in [
        b"[====== ] 25".as_slice(),
        b"[====== ] 0250%",
        b"[====== ] 25%error",
        b"other [====== ] 25%",
        b"[====== ] 101%",
        b"[====== ] -1%",
    ] {
        assert_eq!(read_progress(syntax, invalid, 0, 769), None);
    }
    let supposed_success = verification_line(recipe, 769).unwrap();
    assert_eq!(supposed_success, "Verify successful");
    let mut outputs = Lines::default();
    let mut values = Vec::new();
    outputs.push(
        b"Write 769 bytes to flash\r[=======                       ] 25",
        |_| {},
    );
    assert_eq!(
        read_progress(syntax, outputs.finish().unwrap(), 0, 769),
        None
    );
    outputs.push(
        b"% (1/4 pages)\r[==============================] 100% (4/4 pages)\r\nVerify successful\n",
        |line| {
            if let Some(percent) = read_progress(syntax, line, 0, 769) {
                values.push(percent);
            }
            if line == supposed_success.as_bytes() {
                values.push(100);
            }
        },
    );
    assert_eq!(values, [25, 99, 100]);
}
