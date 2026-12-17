//! 隔离 Host 只把调用方提供的字节交给包内编解码器，不访问系统串口。
use super::*;

#[tokio::test]
#[ignore = "Requires compiled SDK examples and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_lua_codec() {
    check_codec("lua-codec").await;
}

#[tokio::test]
#[ignore = "Requires compiled SDK examples and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_python_codec() {
    check_codec("python-codec").await;
}

#[tokio::test]
#[ignore = "Requires compiled SDK examples and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_sensor_scripts() {
    for name in ["lua-codec", "python-codec"] {
        check_archive(name, "sensor").await;
    }
}

async fn check_codec(name: &str) {
    check_archive(name, name).await;
}

async fn check_archive(name: &str, variant: &str) {
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await;
    let package = format!("swb.market.{name}");
    let action = format!("{package}.convert");
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!(
        "../../.cache/plugin-sdk/examples/reference-{name}/{variant}.zip"
    ));
    let archive = fixture.dir.path().join(format!("{name}.zip"));
    std::fs::copy(path, &archive).expect("Build the codec package first");
    let digest = local_example::install_local_archive(&fixture, &package, &archive).await;
    let convert = async |direction: &str, bytes: &str| {
        let input = json!({"direction":direction,"bytesBase64":bytes});
        let settled =
            local_action(&fixture, &fixture.target, &package, &digest, &action, input).await;
        fixture.result(&fixture.client, &settled).await
    };
    if variant == "sensor" {
        let csv = STANDARD.encode(b"-1250,3300");
        let frame = STANDARD.encode([0xa5, 1, 0x1e, 0xfb, 0xe4, 0x0c, 0xa9]);
        let damaged = STANDARD.encode([0xa5, 1, 0x1e, 0xfb, 0xe4, 0x0c, 0xa8]);
        assert_eq!(
            convert("decode", &damaged).await,
            json!({"status":"scriptError"})
        );
        assert_eq!(
            convert("decode", &frame).await,
            json!({"status":"ok","bytesBase64":csv})
        );
        assert_eq!(
            convert("encode", &csv).await,
            json!({"status":"ok","bytesBase64":frame})
        );
        eprintln!(
            "sensor_script package={package} archive={digest} damaged_rejected=true roundtrip=true"
        );
    } else {
        // 00 FF 80 不能经 UTF-8 中转。编码增加 AA 帧头，错误帧不影响下一次解码。
        let frame = convert("encode", "AP+A").await;
        assert_eq!(frame, json!({"status":"ok","bytesBase64":"qgD/gA=="}));
        assert_eq!(
            convert("decode", "AP+A").await,
            json!({"status":"scriptError"})
        );
        let bytes = frame["bytesBase64"].as_str().unwrap();
        assert_eq!(
            convert("decode", bytes).await,
            json!({"status":"ok","bytesBase64":"AP+A"})
        );
        // 帧头计入输出上限，完整帧再作为解码输入，核对两个方向的边界。
        let payload: Vec<u8> = (0..=255).cycle().take(16 * 1024 - 1).collect();
        let encoded = STANDARD.encode(&payload);
        let mut full = vec![0xaa];
        full.extend_from_slice(&payload);
        let wire = STANDARD.encode(full);
        let result = convert("encode", &encoded).await;
        assert_eq!(result["status"], "ok");
        assert_eq!(result["bytesBase64"], wire);
        let result = convert("decode", &wire).await;
        assert_eq!(result["status"], "ok");
        assert_eq!(result["bytesBase64"], encoded);
    }
    let _profile = fixture.finish().await;
}
