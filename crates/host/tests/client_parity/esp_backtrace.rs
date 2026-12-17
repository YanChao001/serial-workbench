//! 通过隔离 Host 验证本地 ESP 回溯包，原始回执可直接交给桌面解码测试。
use super::*;
const PACKAGE: &str = "swb.market.esp-backtrace";
const ACTION: &str = "swb.market.esp-backtrace.convert";
const TRACE: &str = "Backtrace: 0x00001014:0x3ffb5030 0x00001040:0x3ffb5050 0x00001054:0x3ffb5070 0x00001014:0x3ffb5090";

async fn convert(fixture: &Fixture, digest: &Digest, elf: &str, trace: &str) -> Value {
    let settled = local_action(
        fixture,
        &fixture.target,
        PACKAGE,
        digest,
        ACTION,
        json!({"elfSha256":elf,"trace":trace}),
    )
    .await;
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
    let digest =
        install_local_example(&fixture, PACKAGE, "reference-esp-backtrace", "main.js").await;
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
