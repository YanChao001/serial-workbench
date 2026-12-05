pub fn manifest(package_id: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut manifest: serde_json::Value = serde_json::from_slice(include_bytes!(
        "../../../../packages/plugin-sdk/examples/reference-protocol-learning/manifest.json"
    ))?;
    let actions = manifest["contributes"]["actions"]
        .as_array_mut()
        .ok_or("Expected the reference protocol learning actions")?;
    let [action] = actions.as_mut_slice() else {
        return Err("Expected exactly one protocol learning action".into());
    };
    if action["actionId"].as_str() != Some("swb.reference.protocol-learning.infer") {
        return Err("Expected the reference protocol learning action".into());
    }
    action["actionId"] = format!("{package_id}.infer").into();
    manifest["id"] = package_id.into();
    Ok(serde_json::to_vec(&manifest)?)
}
