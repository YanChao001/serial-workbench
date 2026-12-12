use serde_json::{Value, json};
use serial_workbench_core::{
    ActionKind, MAX_FIRMWARE_PADDING_ALIGNMENT, NodeLinuxToolLaunch,
    NodePackageHostProtocolVersion, NodePackageManifest, NodePackageResourceKind,
    NodePackageTarget, NodePackageVersion, OPENOCD_012_RUNTIME_PATHS, builtin_catalog,
    parse_node_integrity, parse_node_manifest, parse_node_registration, parse_node_signature,
    validate_node_package_metadata,
};

fn manifest() -> Value {
    json!({
        "schemaVersion": "0.1",
        "id": "example.terminal",
        "version": "1.2.3-beta.1+build.7",
        "displayName": "串口终端",
        "description": "离线终端参考包",
        "license": "MIT",
        "notices": ["许可证/LICENSE.txt"],
        "hostProtocolVersion": "0.1",
        "runtimeRef": "node-26.13.0",
        "main": "dist/main.mjs",
        "webUi": { "entry": "界面/index.html" },
        "dependencies": [],
        "platformResources": [],
        "activation": ["startup"],
        "permissions": {
            "hostApi": [],
            "executionPurposes": ["终端后台处理"],
            "externalTools": []
        },
        "contributes": {
            "actions": [], "queries": [], "transports": [], "parsers": [],
            "views": [], "themes": [], "configuration": []
        },
        "dataSchemaVersion": "1"
    })
}

#[test]
fn formal_manifest_roundtrips_unicode_paths_and_independent_versions() {
    let value = manifest();
    let parsed = parse_node_manifest(&serde_json::to_vec(&value).unwrap()).unwrap();
    assert_eq!(parsed.id.as_str(), "example.terminal");
    assert_eq!(parsed.version.as_str(), "1.2.3-beta.1+build.7");
    assert_eq!(serde_json::to_value(parsed).unwrap(), value);
}

#[test]
fn metadata_rejects_unknown_fields_and_duplicate_keys_before_they_are_lost() {
    let mut value = manifest();
    value["scripts"] = json!({ "postinstall": "must never execute" });
    assert!(parse_node_manifest(&serde_json::to_vec(&value).unwrap()).is_err());
    let mut value = manifest();
    value["permissions"]["grantAll"] = json!(true);
    assert!(parse_node_manifest(&serde_json::to_vec(&value).unwrap()).is_err());

    let raw = serde_json::to_string(&manifest()).unwrap();
    for (from, to) in [
        (
            "\"schemaVersion\":\"0.1\"",
            "\"schemaVersion\":\"0.1\",\"schemaVersion\":\"0.1\"",
        ),
        ("\"hostApi\":[]", "\"hostApi\":[],\"hostApi\":[]"),
    ] {
        assert!(raw.contains(from));
        assert!(parse_node_manifest(raw.replacen(from, to, 1).as_bytes()).is_err());
    }
}

#[test]
fn manifest_paths_reject_absolute_parent_and_ambiguous_components() {
    for path in [
        "../escape.mjs",
        "/absolute.mjs",
        "C:/outside.mjs",
        "x\\main.mjs",
        "dist/../main.mjs",
        "./main.mjs",
        "dist//main.mjs",
        "dist/.",
        "dist/\0main.mjs",
    ] {
        let mut value = manifest();
        value["main"] = json!(path);
        assert!(
            parse_node_manifest(&serde_json::to_vec(&value).unwrap()).is_err(),
            "accepted {path:?}"
        );
    }
}

fn contributed_manifest() -> Value {
    let mut value = manifest();
    let mut action = builtin_catalog()[0].clone();
    action.action_id = "example.terminal.open".try_into().unwrap();
    action.kind = ActionKind::Action;
    action.input_schema = Default::default();
    action.output_schema = Default::default();
    action.state_scopes = vec!["session".into()];
    value["contributes"]["actions"] = json!([action]);
    value["contributes"]["views"] = json!([{
        "id": "example.terminal.view",
        "actionId": "example.terminal.open",
        "stateScopes": ["session"]
    }]);
    value["activation"] = json!(["example.terminal.view"]);
    value
}

#[test]
fn semantic_validation_rejects_unbound_or_conflicting_contributions() {
    assert!(parse_node_manifest(&serde_json::to_vec(&contributed_manifest()).unwrap()).is_ok());
    let mut cases = Vec::new();

    let mut value = contributed_manifest();
    let duplicate = value["contributes"]["actions"][0].clone();
    value["contributes"]["actions"]
        .as_array_mut()
        .unwrap()
        .push(duplicate);
    cases.push(("duplicate contribution", value));

    let mut value = contributed_manifest();
    value["activation"] = json!(["example.terminal.missing"]);
    cases.push(("unknown activation", value));

    let mut value = contributed_manifest();
    value["contributes"]["views"][0]["actionId"] = json!("example.terminal.absent");
    cases.push(("missing view action", value));

    let mut value = contributed_manifest();
    value["contributes"]["views"][0]["stateScopes"] = json!(["settings"]);
    cases.push(("view scope expansion", value));

    let mut value = contributed_manifest();
    value["contributes"]["queries"] = value["contributes"]["actions"].clone();
    value["contributes"]["actions"] = json!([]);
    cases.push(("wrong catalog kind", value));

    let mut value = contributed_manifest();
    value["platformResources"] = json!([{
        "id": "example.terminal.addon",
        "target": "x86_64-pc-windows-msvc",
        "path": "native/addon.node",
        "kind": "nativeAddon",
        "version": "1"
    }]);
    cases.push(("unlocked addon runtime", value));

    let mut value = contributed_manifest();
    value["permissions"]["externalTools"] = json!(["example.terminal.tool"]);
    cases.push(("undeclared tool", value));

    let mut value = contributed_manifest();
    value["contributes"]["actions"][0]["actionId"] = json!("session.tx");
    cases.push(("foreign contribution namespace", value));

    let mut value = contributed_manifest();
    value.as_object_mut().unwrap().remove("webUi");
    cases.push(("view without UI resources", value));

    for (name, value) in cases {
        assert!(
            parse_node_manifest(&serde_json::to_vec(&value).unwrap()).is_err(),
            "accepted {name}"
        );
    }
}

#[test]
fn package_upgrade_uses_semver_precedence_not_text_or_build_metadata_order() {
    let version = |value: &str| NodePackageVersion::try_from(value).unwrap();
    assert!(version("1.10.0").is_upgrade_from(&version("1.9.9")));
    assert!(version("1.0.0").is_upgrade_from(&version("1.0.0-beta.9")));
    assert!(!version("1.0.0+build.9").is_upgrade_from(&version("1.0.0+build.1")));
    assert!(!version("1.0.0").is_upgrade_from(&version("1.0.0")));
    for value in ["1", "1.2", "01.2.3", "v1.2.3", "1.0.0-alpha.01", "latest"] {
        assert!(
            NodePackageVersion::try_from(value).is_err(),
            "accepted {value}"
        );
    }
}

#[test]
fn signed_named_linux_image_requires_sdk_03_and_a_linux_serial_tool() {
    use NodePackageHostProtocolVersion::{V0_1, V0_2, V0_3};
    let mut manifest = parse_node_manifest(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-esptool/manifest.json"
    ))
    .unwrap();
    let resource_index = manifest
        .platform_resources
        .iter()
        .position(|resource| resource.target == NodePackageTarget::LinuxX64)
        .unwrap();
    manifest.platform_resources[resource_index].linux_launch = None;
    assert!(
        manifest.contributes.tool_recipes[0]
            .reject_firmware_first_byte
            .is_some()
    );
    manifest.host_protocol_version = V0_1;
    manifest.validate().unwrap();
    assert_eq!(manifest.required_host_protocol_version(), V0_2);
    manifest.host_protocol_version = V0_3;
    manifest.validate().unwrap();
    assert_eq!(manifest.required_host_protocol_version(), V0_3);

    manifest.platform_resources[resource_index].linux_launch =
        Some(NodeLinuxToolLaunch::NamedImage);
    assert_eq!(manifest.required_host_protocol_version(), V0_3);
    let encoded = serde_json::to_value(&manifest).unwrap();
    assert_eq!(
        encoded["platformResources"][resource_index]["linuxLaunch"],
        "namedImage"
    );
    assert_eq!(
        parse_node_manifest(&serde_json::to_vec(&encoded).unwrap()).unwrap(),
        manifest
    );

    for version in [V0_1, V0_2] {
        let mut incompatible = manifest.clone();
        incompatible.host_protocol_version = version;
        assert_eq!(incompatible.required_host_protocol_version(), V0_3);
        assert!(incompatible.validate().is_err(), "accepted {version:?}");
    }
    let mut non_linux = manifest.clone();
    non_linux.platform_resources[resource_index].target = NodePackageTarget::MacosX64;
    assert!(non_linux.validate().is_err());
    let mut data = manifest.clone();
    data.platform_resources[resource_index].kind = NodePackageResourceKind::Data;
    assert!(data.validate().is_err());
    let mut unreferenced = manifest;
    unreferenced.platform_resources[resource_index].id = "unused-tool".try_into().unwrap();
    assert!(unreferenced.validate().is_err());

    for unsupported in [
        Value::Null,
        json!("unrecognized"),
        json!({"path": "bin/other"}),
    ] {
        let mut invalid = encoded.clone();
        invalid["platformResources"][resource_index]["linuxLaunch"] = unsupported;
        assert!(parse_node_manifest(&serde_json::to_vec(&invalid).unwrap()).is_err());
    }
    assert_eq!(NodePackageHostProtocolVersion::from_wire("0.3"), Some(V0_3));
    assert!(NodePackageHostProtocolVersion::from_wire("99.0").is_none());
}

#[test]
fn signed_firmware_padding_requires_sdk_04_and_aligns_with_erase_sectors() {
    use NodePackageHostProtocolVersion::{V0_1, V0_2, V0_3, V0_4};

    let manifest = parse_node_manifest(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-bossac/manifest.json"
    ))
    .unwrap();
    assert_eq!(manifest.version.as_str(), "0.3.0");
    assert_eq!(manifest.host_protocol_version, V0_4);
    assert_eq!(manifest.required_host_protocol_version(), V0_4);
    assert_eq!(
        manifest.contributes.tool_recipes[0].firmware_padding_alignment,
        Some(256)
    );
    let encoded = serde_json::to_value(&manifest).unwrap();
    assert_eq!(encoded["hostProtocolVersion"], "0.4");
    assert_eq!(
        encoded["contributes"]["toolRecipes"][0]["firmwarePaddingAlignment"],
        256
    );
    assert_eq!(
        parse_node_manifest(&serde_json::to_vec(&encoded).unwrap()).unwrap(),
        manifest
    );
    assert_eq!(NodePackageHostProtocolVersion::from_wire("0.4"), Some(V0_4));

    for version in [V0_1, V0_2, V0_3] {
        let mut old = manifest.clone();
        old.host_protocol_version = version;
        assert_eq!(old.required_host_protocol_version(), V0_4);
        assert!(old.validate().is_err(), "accepted {version:?}");

        old.contributes.tool_recipes[0].firmware_padding_alignment = None;
        let legacy = serde_json::to_value(old).unwrap();
        assert!(
            legacy["contributes"]["toolRecipes"][0]
                .get("firmwarePaddingAlignment")
                .is_none()
        );
        let parsed = parse_node_manifest(&serde_json::to_vec(&legacy).unwrap()).unwrap();
        assert_eq!(parsed.required_host_protocol_version(), version);
    }

    for alignment in [2, MAX_FIRMWARE_PADDING_ALIGNMENT] {
        let mut valid = manifest.clone();
        valid.contributes.tool_recipes[0].firmware_padding_alignment = Some(alignment);
        valid.validate().unwrap();
    }

    for value in [
        Value::Null,
        json!(-1),
        json!(0),
        json!(1),
        json!(3),
        json!(256.5),
        json!("256"),
        json!(2 * MAX_FIRMWARE_PADDING_ALIGNMENT),
    ] {
        let mut invalid = encoded.clone();
        invalid["contributes"]["toolRecipes"][0]["firmwarePaddingAlignment"] = value.clone();
        assert!(
            parse_node_manifest(&serde_json::to_vec(&invalid).unwrap()).is_err(),
            "accepted {value}"
        );
    }

    let mut invalid = manifest;
    invalid.contributes.tool_recipes[0].sector_size = 128;
    assert!(invalid.validate().is_err());
}

#[test]
fn named_linux_image_cannot_be_shared_with_usb_firmware_probes() {
    let reference = parse_node_manifest(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-esptool/manifest.json"
    ))
    .unwrap();
    for package in [
        include_bytes!("../../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json")
            .as_slice(),
        include_bytes!("../../../packages/plugin-sdk/examples/reference-openocd/manifest.json")
            .as_slice(),
    ] {
        let mut manifest = parse_node_manifest(package).unwrap();
        manifest.host_protocol_version = NodePackageHostProtocolVersion::V0_3;
        manifest.validate().unwrap();
        let tool = manifest
            .platform_resources
            .iter_mut()
            .find(|resource| {
                resource.target == NodePackageTarget::LinuxX64
                    && resource.kind == NodePackageResourceKind::Tool
            })
            .unwrap();
        tool.linux_launch = Some(NodeLinuxToolLaunch::NamedImage);
        let mut serial = reference.contributes.tool_recipes[0].clone();
        serial.id = format!("{}.serial-check", manifest.id.as_str())
            .as_str()
            .try_into()
            .unwrap();
        serial.tool_id = tool.id.clone();
        assert!(manifest.validate().is_err());
        manifest.contributes.tool_recipes.push(serial);
        assert!(manifest.validate().is_err());
    }
}

#[test]
fn usb_dfu_installation_accepts_native_tools_and_ignores_unrelated_resources() {
    let mut manifest = parse_node_manifest(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json"
    ))
    .unwrap();
    let tool_id = manifest.contributes.usb_dfu_probes[0].tool_id.clone();
    manifest.validate_usb_dfu_installation().unwrap();

    for target in [NodePackageTarget::WindowsX64, NodePackageTarget::LinuxX64] {
        let mut single_target = manifest.clone();
        single_target
            .platform_resources
            .retain(|resource| resource.target == target);
        single_target.validate().unwrap();
        single_target.validate_usb_dfu_installation().unwrap();
        assert!(single_target.tool_for_target(&tool_id, target).is_some());
    }

    let mut data = manifest
        .tool_for_target(&tool_id, NodePackageTarget::LinuxX64)
        .unwrap()
        .clone();
    data.target = NodePackageTarget::MacosArm64;
    data.kind = NodePackageResourceKind::Data;
    data.path = "tools/dfu-data".try_into().unwrap();
    data.version = "1.0.0".into();
    let mut unrelated = data.clone();
    unrelated.id = "unrelated-tool".try_into().unwrap();
    unrelated.kind = NodePackageResourceKind::Tool;
    unrelated.path = "tools/unrelated".try_into().unwrap();
    manifest.platform_resources.extend([data, unrelated]);
    manifest.validate().unwrap();
    manifest.validate_usb_dfu_installation().unwrap();
    assert!(
        manifest
            .tool_for_target(&tool_id, NodePackageTarget::MacosArm64)
            .is_none()
    );
}

#[test]
fn usb_dfu_installation_rejects_unsupported_tools_without_invalidating_legacy_manifests() {
    let manifest = parse_node_manifest(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json"
    ))
    .unwrap();
    let tool_id = &manifest.contributes.usb_dfu_probes[0].tool_id;
    let reject_legacy = |legacy: &NodePackageManifest| {
        let decoded = parse_node_manifest(&serde_json::to_vec(legacy).unwrap()).unwrap();
        assert_eq!(&decoded, legacy);
        assert_eq!(
            decoded.validate_usb_dfu_installation().unwrap_err().code,
            "INVALID_ARGUMENT"
        );
    };

    for target in [NodePackageTarget::WindowsX64, NodePackageTarget::LinuxX64] {
        let mut mixed = manifest.clone();
        let wrong_version = mixed
            .platform_resources
            .iter_mut()
            .find(|tool| &tool.id == tool_id && tool.target == target)
            .unwrap();
        wrong_version.version = "0.12".into();
        reject_legacy(&mixed);
    }

    for target in [NodePackageTarget::MacosArm64, NodePackageTarget::MacosX64] {
        let mut macos_tool = manifest
            .tool_for_target(tool_id, NodePackageTarget::LinuxX64)
            .unwrap()
            .clone();
        macos_tool.target = target;
        macos_tool.path = "tools/dfu-macos".try_into().unwrap();
        let mut mixed = manifest.clone();
        mixed.platform_resources.push(macos_tool.clone());
        reject_legacy(&mixed);

        let mut macos_only = manifest.clone();
        macos_only.platform_resources = vec![macos_tool];
        macos_only.contributes.usb_dfu_probes[0].flash = None;
        reject_legacy(&macos_only);
    }

    let mut missing = manifest;
    missing.platform_resources.clear();
    assert_eq!(
        missing.validate_usb_dfu_installation().unwrap_err().code,
        "INVALID_ARGUMENT"
    );
}

#[test]
fn openocd_bundle_validates_the_tool_for_each_declared_target() {
    let manifest = parse_node_manifest(include_bytes!(
        "../../../packages/plugin-sdk/examples/reference-openocd/manifest.json"
    ))
    .unwrap();
    for target in [NodePackageTarget::WindowsX64, NodePackageTarget::LinuxX64] {
        let mut single_target = manifest.clone();
        single_target
            .platform_resources
            .retain(|resource| resource.target == target);
        single_target.validate().unwrap();
    }

    for path in OPENOCD_012_RUNTIME_PATHS {
        let mut missing_windows_runtime = manifest.clone();
        missing_windows_runtime
            .platform_resources
            .retain(|resource| resource.path.as_str() != path);
        assert!(missing_windows_runtime.validate().is_err(), "{path}");
    }

    for (target, wrong_path) in [
        (NodePackageTarget::WindowsX64, "bin/not-openocd.exe"),
        (NodePackageTarget::LinuxX64, "bin/not-openocd"),
    ] {
        let mut wrong_tool = manifest.clone();
        let tool = wrong_tool
            .platform_resources
            .iter_mut()
            .find(|resource| {
                resource.target == target && resource.kind == NodePackageResourceKind::Tool
            })
            .unwrap();
        tool.path = wrong_path.try_into().unwrap();
        assert!(wrong_tool.validate().is_err(), "{target:?}");
    }

    let mut wrong_linux_version = manifest;
    let linux_tool = wrong_linux_version
        .platform_resources
        .iter_mut()
        .find(|resource| {
            resource.target == NodePackageTarget::LinuxX64
                && resource.kind == NodePackageResourceKind::Tool
        })
        .unwrap();
    linux_tool.version = "0.12.1".into();
    assert!(wrong_linux_version.validate().is_err());
}

fn integrity() -> Value {
    let files = [
        "dist/main.mjs",
        "manifest.json",
        "界面/index.html",
        "许可证/LICENSE.txt",
    ]
    .map(|path| json!({ "path": path, "size": "1", "sha256": "0".repeat(64) }));
    json!({
        "schemaVersion": "0.1", "id": "example.terminal", "version": "1.2.3-beta.1+build.7",
        "source": "local", "keyId": "local-unverified", "files": files
    })
}

#[test]
fn integrity_and_manifest_bind_identity_and_every_referenced_payload() {
    let parsed_manifest = parse_node_manifest(&serde_json::to_vec(&manifest()).unwrap()).unwrap();
    let parsed_integrity =
        parse_node_integrity(&serde_json::to_vec(&integrity()).unwrap()).unwrap();
    validate_node_package_metadata(&parsed_manifest, &parsed_integrity).unwrap();

    let mut value = integrity();
    value["files"].as_array_mut().unwrap().remove(0);
    let missing = parse_node_integrity(&serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(validate_node_package_metadata(&parsed_manifest, &missing).is_err());
    let mut value = integrity();
    value["id"] = json!("other.package");
    let other = parse_node_integrity(&serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(validate_node_package_metadata(&parsed_manifest, &other).is_err());
}

#[test]
fn integrity_rejects_unsorted_aliases_reserved_entries_and_numeric_sizes() {
    let mut cases = Vec::new();
    let mut value = integrity();
    value["files"].as_array_mut().unwrap().swap(0, 1);
    cases.push(value);
    let mut value = integrity();
    value["files"][0]["size"] = json!(1);
    cases.push(value);
    let mut value = integrity();
    value["files"][0]["path"] = json!("integrity.json");
    cases.push(value);
    let mut value = integrity();
    let mut alias = value["files"][0].clone();
    alias["path"] = json!("DIST/main.mjs");
    value["files"].as_array_mut().unwrap().insert(0, alias);
    cases.push(value);
    for value in cases {
        assert!(parse_node_integrity(&serde_json::to_vec(&value).unwrap()).is_err());
    }
}

#[test]
fn signature_metadata_has_a_fixed_algorithm_and_canonical_64_byte_payload() {
    let value = json!({
        "algorithm": "Ed25519", "keyId": "release-key",
        "signatureBase64": format!("{}==", "A".repeat(86))
    });
    assert!(parse_node_signature(&serde_json::to_vec(&value).unwrap()).is_ok());
    for (key, replacement) in [
        ("algorithm", json!("none")),
        ("signatureBase64", json!(format!("{}B==", "A".repeat(85)))),
        ("signatureBase64", json!("AA==")),
        (
            "publicKey",
            json!("a package cannot establish its own source trust"),
        ),
    ] {
        let mut invalid = value.clone();
        invalid[key] = replacement;
        assert!(parse_node_signature(&serde_json::to_vec(&invalid).unwrap()).is_err());
    }
}

#[test]
fn dynamic_registration_selects_declared_contributions_without_replacing_metadata() {
    let parsed =
        parse_node_manifest(&serde_json::to_vec(&contributed_manifest()).unwrap()).unwrap();
    let value = json!({
        "id": "example.terminal", "version": "1.2.3-beta.1+build.7",
        "contributes": {
            "actions": ["example.terminal.open"], "queries": [], "transports": [], "parsers": [],
            "views": ["example.terminal.view"], "themes": [], "configuration": []
        }
    });
    let registration = parse_node_registration(&serde_json::to_vec(&value).unwrap()).unwrap();
    registration.validate_against(&parsed).unwrap();
    for (category, ids) in [
        ("actions", json!(["session.tx"])),
        ("queries", json!(["example.terminal.open"])),
        (
            "actions",
            json!(["example.terminal.open", "example.terminal.open"]),
        ),
    ] {
        let mut invalid = value.clone();
        invalid["contributes"][category] = ids;
        let registration = parse_node_registration(&serde_json::to_vec(&invalid).unwrap()).unwrap();
        assert!(registration.validate_against(&parsed).is_err());
    }
    let mut replacement = value;
    replacement["contributes"]["actions"] = json!([{
        "actionId": "example.terminal.open", "permissions": []
    }]);
    assert!(parse_node_registration(&serde_json::to_vec(&replacement).unwrap()).is_err());
}
