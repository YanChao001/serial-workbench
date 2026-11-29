//! 从同一参考清单生成独立标识的首方 UART 分析包。
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    const BUILTIN: &str = "swb.builtin.uart-waveform";
    let mut manifest: serde_json::Value = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-uart-waveform/manifest.json"
    ))?;
    manifest["id"] = BUILTIN.into();
    let actions = manifest["contributes"]["actions"]
        .as_array_mut()
        .ok_or("Expected UART waveform action array")?;
    for action in actions {
        let suffix = action["actionId"]
            .as_str()
            .and_then(|id| id.strip_prefix("swb.reference.uart-waveform"))
            .ok_or("Expected reference UART waveform action ID")?;
        action["actionId"] = format!("{BUILTIN}{suffix}").into();
    }
    reference_package::sign(
        "sign_builtin_uart_waveform",
        &serde_json::to_vec(&manifest)?,
        None,
        &[],
    )
}
