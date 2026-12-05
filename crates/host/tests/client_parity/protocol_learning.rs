//! 实际 Host 验签并返回离线学习候选的来源证据。
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::collections::BTreeMap;
use support::node_package::{archive, with_metadata};

#[path = "../../examples/support/protocol_learning_package.rs"]
mod protocol_learning_package;

const PACKAGE: &str = "swb.reference.protocol-learning";
const ACTION: &str = "swb.reference.protocol-learning.infer";
const BUILTIN_ACTION: &str = "swb.builtin.protocol-learning.infer";
const MARKET_PACKAGE: &str = "swb.market.protocol-learning";
const MARKET_ACTION: &str = "swb.market.protocol-learning.infer";

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_protocol_learning_returns_verified_sample_evidence() {
    verify_external_learning(
        PACKAGE,
        ACTION,
        "main.mjs",
        include_bytes!(
            "../../../../packages/plugin-sdk/examples/reference-protocol-learning/manifest.json"
        )
        .to_vec(),
        "SWB_TEST_SIGNED_PROTOCOL_LEARNING",
    )
    .await;
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_protocol_learning_loads_the_signed_market_action() {
    verify_external_learning(
        MARKET_PACKAGE,
        MARKET_ACTION,
        "market.mjs",
        protocol_learning_package::manifest(MARKET_PACKAGE).unwrap(),
        "SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING",
    )
    .await;
}

async fn verify_external_learning(
    package_id: &str,
    action: &str,
    module: &str,
    manifest: Vec<u8>,
    signed_archive_env: &str,
) {
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await;
    fixture.approve_test_source().await;
    let path = fixture.dir.path().join("signed-protocol-learning.zip");
    if let Some(source) = std::env::var_os(signed_archive_env) {
        std::fs::copy(source, &path).unwrap();
    } else {
        let module = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../.cache/plugin-sdk/examples/reference-protocol-learning")
            .join(module);
        let files = BTreeMap::from([
            (
                "dist/main.mjs".into(),
                std::fs::read(module).expect("Bundle the protocol learning worker"),
            ),
            ("manifest.json".into(), manifest),
            (
                "LICENSE".into(),
                include_bytes!("../../../../LICENSE").to_vec(),
            ),
            (
                "NOTICE".into(),
                include_bytes!("../../../../NOTICE").to_vec(),
            ),
        ]);
        std::fs::write(&path, archive(&with_metadata(files, true))).unwrap();
    }
    let installed = fixture
        .install_archive(
            &path,
            json!({"kind":"trusted","source":"test-source","keyId":"test-key"}),
        )
        .await;
    assert_eq!(installed.state, OperationState::Succeeded, "{installed:?}");
    let Some(ActionResult::NodePackageInstalled(installation)) = installed.result else {
        panic!("Expected the signed protocol learning package");
    };
    let package = installation.package;
    assert_eq!(package.id.as_str(), package_id);
    assert!(package.source_verified && !package.enabled && !package.execution_approved);
    let mut identity = json!({"id":package.id,"archiveSha256":&package.archive_sha256});
    let trusted = fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            identity.clone(),
            installation.revision.get(),
        )
        .await;
    let Some(ActionResult::NodePackageChanged(trusted)) = trusted.result else {
        panic!("Expected the execution trust receipt");
    };
    identity["enabled"] = json!(true);
    let enabled = fixture
        .mutate(
            &fixture.client,
            "node.packages.setEnabled",
            identity,
            trusted.revision.get(),
        )
        .await;
    assert_eq!(enabled.state, OperationState::Succeeded, "{enabled:?}");

    verify_report(&fixture, action, package_id, &package.archive_sha256).await;
    let _profile = fixture.finish().await;
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_protocol_learning_does_not_provision_an_empty_profile() {
    let fixture = Fixture::connected_with_bundled_packages(vec![
        "metadata.read".into(),
        "content.read".into(),
        "plugins.manage".into(),
    ])
    .await;
    assert!(!has_builtin_action(&fixture).await);
    let packages = learning_packages(&fixture).await;
    assert!(!packages.packages.iter().any(|package| {
        matches!(
            package.id.as_str(),
            "swb.builtin.protocol-learning" | MARKET_PACKAGE
        )
    }));
    let _profile = fixture.finish().await;
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_protocol_learning_restarts_an_existing_profile() {
    use serial_workbench_host::ipc::HostServer;
    use serial_workbench_host::node_packages::{
        NodePackageInstaller, NodePackageLimits, NodePackageSource, verify_node_package,
    };
    use std::sync::atomic::AtomicBool;

    let profile = support::Profile::isolated("protocol-learning-migrated-");
    let source: NodeSourceApproveParams = serde_json::from_value(
        serde_json::from_str::<Value>(include_str!(
            "../../resources/node-packages/previous/protocol-learning-0.1.0.json"
        ))
        .unwrap()["sourceApproval"]
            .clone(),
    )
    .unwrap();
    let limits = NodePackageLimits::default();
    let cancel = AtomicBool::new(false);
    let archive = include_bytes!("../node_packages/retired-protocol-learning-0.1.0.zip").to_vec();
    let package = verify_node_package(
        archive,
        NodePackageSource::Trusted {
            source: &source.source,
            key_id: &source.key_id,
            public_key: &source.public_key,
        },
        &limits,
        &cancel,
    )
    .unwrap();
    let id = package.manifest().id.clone();
    let digest = package.archive_sha256().clone();
    {
        let old_host = HostServer::bind(profile.path()).await.unwrap();
        let store = old_host.store();
        let installer = NodePackageInstaller::new(store.clone(), profile.path()).unwrap();
        let installed = installer
            .install(package, 0.into(), &limits, &cancel)
            .unwrap();
        let approved = installer
            .confirm_execution_trust(&id, installed.revision, &digest)
            .unwrap();
        installer
            .set_enabled(&id, true, approved.revision, &digest)
            .unwrap();
        store
            .compare_and_swap_document(
                &support::id("node-packages:bundled-protocol-learning"),
                0.into(),
                serde_json::from_value(json!({"formatVersion":"1"})).unwrap(),
            )
            .unwrap();
    }
    let restart = |profile| {
        Fixture::connect_with_profile(
            vec![
                "metadata.read".into(),
                "content.read".into(),
                "plugins.manage".into(),
            ],
            Some(serial_workbench_host::device::DeviceService::virtual_opener()),
            true,
            profile,
        )
    };
    let fixture = restart(profile).await;
    assert!(has_builtin_action(&fixture).await);
    let old_operation = verify_report(&fixture, BUILTIN_ACTION, id.as_str(), &digest).await;
    let old_report = fixture.result(&fixture.client, &old_operation).await;
    let revision = learning_packages(&fixture).await.revision.get();
    let removed_action = fixture
        .mutate(
            &fixture.client,
            "node.packages.setEnabled",
            json!({"id":id,"archiveSha256":digest,"enabled":false}),
            revision,
        )
        .await;
    assert_eq!(
        removed_action.state,
        OperationState::Succeeded,
        "{removed_action:?}"
    );

    let fixture = restart(fixture.finish().await).await;
    assert!(!has_builtin_action(&fixture).await);
    let packages = learning_packages(&fixture).await;
    let retired = packages
        .packages
        .iter()
        .find(|package| package.id == id)
        .unwrap();
    assert_eq!(retired.archive_sha256, digest);
    assert!(!retired.enabled && retired.execution_approved && retired.source_verified);
    let uninstalled = fixture
        .mutate(
            &fixture.client,
            "node.packages.uninstall",
            json!({"id":id,"archiveSha256":digest}),
            packages.revision.get(),
        )
        .await;
    assert_eq!(
        uninstalled.state,
        OperationState::Succeeded,
        "{uninstalled:?}"
    );

    let fixture = restart(fixture.finish().await).await;
    assert!(!has_builtin_action(&fixture).await);
    assert!(
        !learning_packages(&fixture)
            .await
            .packages
            .iter()
            .any(|package| package.id == id)
    );
    assert_eq!(
        fixture.result(&fixture.client, &old_operation).await,
        old_report
    );
    let _profile = fixture.finish().await;
}

async fn learning_packages(fixture: &Fixture) -> NodePackageListResult {
    let QueryResult::NodePackages(installed) = fixture
        .query(
            &fixture.client,
            &fixture.target,
            "node.packages.list",
            json!({"pageSize":"100"}),
        )
        .await
    else {
        panic!("Expected installed packages");
    };
    installed
}

async fn has_builtin_action(fixture: &Fixture) -> bool {
    let QueryResult::Catalog(page) = fixture
        .query(
            &fixture.client,
            &fixture.target,
            "catalog.list",
            json!({"pageSize":"100"}),
        )
        .await
    else {
        panic!("Expected the Host action catalog");
    };
    page.items
        .iter()
        .any(|item| item.action_id.as_str() == BUILTIN_ACTION)
}

async fn verify_report(
    fixture: &Fixture,
    action: &str,
    package_id: &str,
    digest: &Digest,
) -> Operation {
    let samples: Vec<_> = (1..=6_u8)
        .map(|size| {
            let mut frame = vec![0xa5, size, 0x10 + (size % 2) * 0x10, 0x80 + size];
            frame.extend((0..size).map(|index| size * 5 + index * 11));
            frame.push(frame.iter().fold(0_u8, |sum, byte| sum.wrapping_add(*byte)));
            frame.push(0x7e);
            STANDARD.encode(frame)
        })
        .collect();
    let accepted = fixture
        .invoke(
            &fixture.client,
            fixture.call(
                &fixture.client,
                &fixture.target,
                action,
                json!({"samples":samples}),
            ),
        )
        .await;
    let settled = fixture.wait(&fixture.client, &accepted.operation_id).await;
    assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
    assert!(settled.dependencies.as_ref().is_some_and(|dependencies| {
        dependencies
            .iter()
            .any(|dependency| dependency.id.as_str() == package_id && &dependency.digest == digest)
    }));
    let report = fixture.result(&fixture.client, &settled).await;
    assert_eq!(report["status"], "analyzed");
    assert_eq!(report["distinctSamples"], 6);
    let candidates = report["candidates"].as_array().unwrap();
    let length = candidates
        .iter()
        .find(|entry| entry["kind"] == "length" && entry["offset"] == 1)
        .unwrap();
    assert_eq!(length["adjustment"], 6);
    assert_eq!(
        length["evidence"][0],
        json!({"sample":1,"start":1,"end":2,"hex":"01"})
    );
    let checksum = candidates
        .iter()
        .find(|entry| {
            entry["kind"] == "checksum" && entry["algorithm"] == "sum" && entry["offset"] == 1
        })
        .unwrap();
    assert_eq!(checksum["evidence"][5]["start"], 10);
    assert_eq!(report["drafts"].as_array().unwrap().len(), 6);
    assert_eq!(report["drafts"][0]["definition"]["byteLength"], 7);
    eprintln!(
        "protocol_learning action={action} archive={digest} distinct=6 length_adjustment=6 checksum_tail_offset=1 drafts=6",
    );
    settled
}
