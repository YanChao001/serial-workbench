//! 从公开 SDK 的构建结果签发发送前预处理参考包。
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_reference_send_preprocess",
        include_bytes!(
            "../../../packages/plugin-sdk/examples/reference-send-preprocess/manifest.json"
        ),
        None,
        &[],
    )
}
