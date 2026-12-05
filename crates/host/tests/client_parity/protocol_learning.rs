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
async fn native_node_dynamic_protocol_learning_loads_bundled_action_from_empty_profile() {
    let fixture = Fixture::connected_with_bundled_packages(vec![
        "metadata.read".into(),
        "content.read".into(),
    ])
    .await;
    let descriptor: Value = serde_json::from_str(include_str!(
        "../../resources/node-packages/protocol-learning.json"
    ))
    .unwrap();
    let digest = Digest::try_from(descriptor["archiveSha256"].as_str().unwrap()).unwrap();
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
    assert!(
        page.items
            .iter()
            .any(|item| item.action_id.as_str() == BUILTIN_ACTION),
        "Bundled protocol learning action is missing from the catalog"
    );
    verify_report(
        &fixture,
        BUILTIN_ACTION,
        "swb.builtin.protocol-learning",
        &digest,
    )
    .await;
    let _profile = fixture.finish().await;
}

async fn verify_report(fixture: &Fixture, action: &str, package_id: &str, digest: &Digest) {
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
}
