//! 通过隔离 Host 验证本地 ESP 回溯包，原始回执可直接交给桌面解码测试。
use super::*;
use std::collections::BTreeMap;
use support::node_package::{archive, with_metadata};

const PACKAGE: &str = "swb.market.esp-backtrace";
const ACTION: &str = "swb.market.esp-backtrace.convert";
const TRACE: &str = "Backtrace: 0x00001014:0x3ffb5030 0x00001040:0x3ffb5050 0x00001054:0x3ffb5070 0x00001014:0x3ffb5090";

async fn install(fixture: &Fixture) -> Digest {
    let module = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.cache/plugin-sdk/examples/reference-esp-backtrace/main.js");
    let files = BTreeMap::from([
        (
            "dist/main.mjs".into(),
            std::fs::read(module).expect("Build the SDK fixture first"),
        ),
        (
            "manifest.json".into(),
            include_bytes!(
                "../../../../packages/plugin-sdk/examples/reference-esp-backtrace/manifest.json"
            )
            .to_vec(),
        ),
        (
            "LICENSE".into(),
            include_bytes!("../../../../LICENSE").to_vec(),
        ),
        (
            "NOTICE".into(),
            include_bytes!("../../../../NOTICE").to_vec(),
        ),
    ]);
    let path = fixture.dir.path().join("esp.zip");
    std::fs::write(&path, archive(&with_metadata(files, false))).unwrap();
    let installed = fixture
        .install_archive(&path, json!({"kind":"local"}))
        .await;
    let Some(ActionResult::NodePackageInstalled(receipt)) = installed.result else {
        panic!("Local installation failed: {installed:?}");
    };
    let package = receipt.package;
    assert_eq!(package.id.as_str(), PACKAGE);
    assert!(!package.source_verified && !package.enabled && !package.execution_approved);
    let mut identity = json!({"id":PACKAGE,"archiveSha256":package.archive_sha256});
    let confirmed = fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            identity.clone(),
            receipt.revision.get(),
        )
        .await;
    let Some(ActionResult::NodePackageChanged(trusted)) = confirmed.result else {
        panic!("Execution approval failed: {confirmed:?}");
    };
    assert!(trusted.package.execution_approved && !trusted.package.enabled);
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
    package.archive_sha256
}

async fn convert(fixture: &Fixture, digest: &Digest, elf: &str, trace: &str) -> Value {
    let accepted = fixture
        .invoke(
            &fixture.client,
            fixture.call(
                &fixture.client,
                &fixture.target,
                ACTION,
                json!({"elfSha256":elf,"trace":trace}),
            ),
        )
        .await;
    let settled = fixture.wait(&fixture.client, &accepted.operation_id).await;
    assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
    assert!(settled.dependencies.as_ref().is_some_and(|deps| {
        deps.iter()
            .any(|dep| dep.id.as_str() == PACKAGE && &dep.digest == digest)
    }));
    fixture.result(&fixture.client, &settled).await
}

#[tokio::test]
#[ignore = "Requires compiled SDK examples and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_esp_backtrace() {
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await;
    let digest = install(&fixture).await;
    let mut reports = Vec::new();
    for elf in [
        "96f195b0cb3d0ac9200d054246571787d4ccd2f6e21ce86647904dbfb798bda5",
        "69338506a147a0b739501b6c64570954719651277fa5d3f52e2c8a643af99015",
    ] {
        let report = convert(&fixture, &digest, elf, TRACE).await;
        assert_eq!(
            report,
            json!({"status":"ok","elfSha256":elf,"frames":[
                {"pc":"0x00001014","sp":"0x3ffb5030"},
                {"pc":"0x00001040","sp":"0x3ffb5050"},
                {"pc":"0x00001054","sp":"0x3ffb5070"},
                {"pc":"0x00001014","sp":"0x3ffb5090"}
            ]})
        );
        reports.push(report);
    }
    assert_eq!(
        convert(
            &fixture,
            &digest,
            reports[0]["elfSha256"].as_str().unwrap(),
            "Backtrace: 0x00001014"
        )
        .await,
        json!({"status":"invalid"})
    );
    let _profile = fixture.finish().await;
    if let Some(path) = std::env::var_os("SWB_TEST_ESP_RECEIPT") {
        use std::io::Write;
        let mut file = std::fs::File::create_new(path).unwrap();
        file.write_all(&serde_json::to_vec_pretty(&reports).unwrap())
            .unwrap();
    }
    eprintln!("esp_backtrace archive={digest} builds=2 frames=4 invalid=1");
}
