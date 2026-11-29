//! 签发通过公开 SDK 构建的离线 UART 波形分析参考包。
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_reference_uart_waveform",
        include_bytes!(
            "../../../packages/plugin-sdk/examples/reference-uart-waveform/manifest.json"
        ),
        None,
        &[],
    )
}
