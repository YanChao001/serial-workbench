//! 从参考清单生成独立标识的首方协议学习包。
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut manifest: serde_json::Value = serde_json::from_slice(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-protocol-learning/manifest.json"
    ))?;
    manifest["id"] = "swb.builtin.protocol-learning".into();
    let action = &mut manifest["contributes"]["actions"][0]["actionId"];
    if action.as_str() != Some("swb.reference.protocol-learning.infer") {
        return Err("Expected the reference protocol learning action".into());
    }
    *action = "swb.builtin.protocol-learning.infer".into();
    reference_package::sign(
        "sign_builtin_protocol_learning",
        &serde_json::to_vec(&manifest)?,
        None,
        &[],
    )
}
