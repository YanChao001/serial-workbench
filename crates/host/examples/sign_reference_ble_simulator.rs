//! 制作BLE 模拟器的签名插件包。
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_reference_ble_simulator",
        include_bytes!(
            "../../../packages/plugin-sdk/examples/reference-ble-simulator/manifest.json"
        ),
        None,
        &[],
    )
}
