//! 从公开 SDK 的构建结果签发设备文件参考包。
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_reference_device_files",
        include_bytes!(
            "../../../packages/plugin-sdk/examples/reference-device-files/manifest.json"
        ),
        None,
        &[],
    )
}
