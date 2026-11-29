//! 签发从公开 SDK 编译的离线协议学习参考包。
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_reference_protocol_learning",
        include_bytes!(
            "../../../packages/plugin-sdk/examples/reference-protocol-learning/manifest.json"
        ),
        None,
        &[],
    )
}
