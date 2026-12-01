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
    let archive = fs::read(std::env::var_os("SWB_SIGNED_SERIAL_TOOL_ARCHIVE").unwrap()).unwrap();
    let approval: Value = serde_json::from_slice(
        &fs::read(std::env::var_os("SWB_SIGNED_SERIAL_TOOL_RECEIPT").unwrap()).unwrap(),
    )
    .unwrap();
    let approval: NodeSourceApproveParams =
        serde_json::from_value(approval["sourceApproval"].clone()).unwrap();
    let profile = Profile::isolated("signed-esptool-recipe-");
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
    let tool_id = id("esptool");
    let files = FileService::new(store, auth, identity);
    let firmware = profile.path().join("sample firmware.bin");
    fs::write(&firmware, [1, 2, 3]).unwrap();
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
        "recipe": { "recipeId":"swb.reference.esptool.single-image", "sourceRef":source,
            "offset":65536, "confirmedEraseStart":65536, "confirmedEraseEnd":69632 }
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
    assert_eq!(receipt.tool_version, "5.7.0");
    assert_eq!(
        receipt.firmware_sha256,
        hex_digest(Sha256::digest([1, 2, 3])).unwrap()
    );
    assert_eq!(receipt.byte_length, 3);
    assert!(!receipt.process_started);
    assert!(!receipt.write_verified);
}
