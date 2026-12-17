//! 隔离 Host 只把调用方提供的字节交给包内 Lua，不访问系统串口。
use super::*;

const PACKAGE: &str = "swb.market.lua-codec";
const ACTION: &str = "swb.market.lua-codec.convert";

async fn convert(fixture: &Fixture, digest: &Digest, direction: &str, bytes: &str) -> Value {
    let input = json!({"direction":direction,"bytesBase64":bytes});
    let settled = local_action(fixture, &fixture.target, PACKAGE, digest, ACTION, input).await;
    fixture.result(&fixture.client, &settled).await
}

#[tokio::test]
#[ignore = "Requires compiled SDK examples and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_lua_codec() {
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await;
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.cache/plugin-sdk/examples/reference-lua-codec/lua-codec.zip");
    let archive = fixture.dir.path().join("lua-codec.zip");
    std::fs::copy(path, &archive).expect("Build the Lua package first");
    let digest = local_example::install_local_archive(&fixture, PACKAGE, &archive).await;
    // 00 FF 80 不能经 UTF-8 中转。编码增加 AA 帧头，错误帧不影响下一次解码。
    let frame = convert(&fixture, &digest, "encode", "AP+A").await;
    assert_eq!(frame, json!({"status":"ok","bytesBase64":"qgD/gA=="}));
    assert_eq!(
        convert(&fixture, &digest, "decode", "AP+A").await,
        json!({"status":"scriptError"})
    );
    let bytes = frame["bytesBase64"].as_str().unwrap();
    assert_eq!(
        convert(&fixture, &digest, "decode", bytes).await,
        json!({"status":"ok","bytesBase64":"AP+A"})
    );
    let _profile = fixture.finish().await;
}
