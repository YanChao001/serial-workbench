use super::*;
use crate::{
    auth::AuthService,
    node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
    storage::Store,
    test_support::{Profile, id},
};
use serde_json::{Value, json};
use serial_workbench_core::{
    ContextToken, FilePurpose, NodeSourceApproveParams, RegisterFileParams,
};
use std::time::Duration;

#[test]
#[ignore = "requires a locally signed reference package made from the pinned official esptool ZIP"]
fn official_package_recipe_probes_its_version_through_the_owned_job() {
    let (prepared, _profile) = prepare_reference(
        "SWB_SIGNED_SERIAL_TOOL_ARCHIVE",
        "SWB_SIGNED_SERIAL_TOOL_RECEIPT",
        "esptool",
        "swb.reference.esptool.single-image",
        &[1, 2, 3],
        65536..69632,
    );
    let receipt = prepared.receipt();
    assert_eq!(receipt.tool_version, "5.7.0");
    assert_eq!(receipt.byte_length, 3);
    assert!(!receipt.process_started);
    assert!(!receipt.write_verified);
    drop(prepared);
}

fn prepare_reference(
    archive_env: &str,
    receipt_env: &str,
    tool: &str,
    recipe: &str,
    image: &[u8],
    erase: std::ops::Range<u32>,
) -> (PreparedSerialTool, Profile) {
    let archive = fs::read(std::env::var_os(archive_env).unwrap()).unwrap();
    let approval: Value =
        serde_json::from_slice(&fs::read(std::env::var_os(receipt_env).unwrap()).unwrap()).unwrap();
    let approval: NodeSourceApproveParams =
        serde_json::from_value(approval["sourceApproval"].clone()).unwrap();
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
    let handoff: ToolHandoffParams = serde_json::from_value(json!({
        "packageId": package_id, "expectedInstallRevision": enabled.revision,
        "archiveSha256": archive_sha256, "toolId":tool_id, "timeoutMs":"30000",
        "recipe": { "recipeId":recipe, "sourceRef":source,
            "offset":erase.start, "confirmedEraseStart":erase.start, "confirmedEraseEnd":erase.end }
    }))
    .unwrap();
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
        &tool,
        &handoff,
        &files,
        &actor,
        profile.path(),
        Instant::now() + Duration::from_secs(30),
        &cancel,
    )
    .unwrap();
    let receipt = prepared.receipt();
    assert_eq!(receipt.archive_sha256, archive_sha256);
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
        "swb.reference.avrdude.uno-optiboot",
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
