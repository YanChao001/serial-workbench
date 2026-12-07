//! 生成独立市场身份的签名字段标定包。
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_market_calibration",
        include_bytes!("../../../packages/plugin-sdk/examples/reference-calibration/manifest.json"),
        None,
        &[],
    )
}
