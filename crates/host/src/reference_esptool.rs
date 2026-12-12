use serial_workbench_core::{
    HostError, HostResult, NodePackageFile, NodePackageHostProtocolVersion, NodeSerialToolRecipe,
};

pub(crate) const WINDOWS_IMAGE_BYTES: u64 = 14_555_072;
pub(crate) const WINDOWS_IMAGE_SHA256: &str =
    "a98579b64ff42147e43dabfdcdc17fe9ae697d78af0eed129cf8bc016ac31916";
pub(crate) const LINUX_IMAGE_BYTES: u64 = 17_417_152;
pub(crate) const LINUX_IMAGE_SHA256: &str =
    "d45e57f5f5772027b689c3271d95e6d9c3cd55b5734162afa21a53d72638a2ec";
pub(crate) const INTEL_HEX_MARKER: u8 = b':';

pub(crate) fn legacy_firmware_first_byte(
    protocol: NodePackageHostProtocolVersion,
    image: &NodePackageFile,
    recipe: &NodeSerialToolRecipe,
) -> HostResult<Option<u8>> {
    let official = matches!(
        (image.size.get(), image.sha256.as_str()),
        (WINDOWS_IMAGE_BYTES, WINDOWS_IMAGE_SHA256) | (LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256)
    );
    if protocol >= NodePackageHostProtocolVersion::V0_3 {
        // 该固定映像按首字节启用 Intel HEX，会使用固件内的地址。
        if official && recipe.reject_firmware_first_byte != Some(INTEL_HEX_MARKER) {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "The signed tool recipe must declare the firmware format restriction required by this executable",
            ));
        }
        return Ok(None);
    }
    Ok((official || recipe.tool_id.as_str() == "esptool").then_some(INTEL_HEX_MARKER))
}

pub(crate) fn legacy_binary_required() -> HostError {
    HostError::new(
        "FIRMWARE_BINARY_REQUIRED",
        "Choose a raw binary firmware image for this esptool recipe",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serial_workbench_core::{Id, NodePackageManifest};

    fn recipe() -> NodeSerialToolRecipe {
        let manifest: NodePackageManifest = serde_json::from_slice(include_bytes!(
            "../../../packages/plugin-sdk/examples/reference-esptool/manifest.json"
        ))
        .unwrap();
        manifest
            .contributes
            .tool_recipes
            .into_iter()
            .next()
            .unwrap()
    }

    fn image(size: u64, sha256: &str) -> NodePackageFile {
        NodePackageFile {
            path: "tool-image".try_into().unwrap(),
            size: size.into(),
            sha256: sha256.try_into().unwrap(),
        }
    }

    #[test]
    fn current_recipe_requires_signed_restriction_for_each_known_image() {
        let mut recipe = recipe();
        recipe.tool_id = Id::try_from("renamed-tool").unwrap();
        for image in [
            image(WINDOWS_IMAGE_BYTES, WINDOWS_IMAGE_SHA256),
            image(LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256),
        ] {
            for invalid in [None, Some(0)] {
                recipe.reject_firmware_first_byte = invalid;
                let error = legacy_firmware_first_byte(
                    NodePackageHostProtocolVersion::V0_3,
                    &image,
                    &recipe,
                )
                .unwrap_err();
                assert_eq!(error.code, "UNSUPPORTED_CAPABILITY");
            }
            recipe.reject_firmware_first_byte = Some(INTEL_HEX_MARKER);
            assert_eq!(
                legacy_firmware_first_byte(NodePackageHostProtocolVersion::V0_3, &image, &recipe)
                    .unwrap(),
                None,
            );
        }
    }

    #[test]
    fn tool_id_fallback_is_limited_to_historical_sdk_versions() {
        let mut recipe = recipe();
        recipe.reject_firmware_first_byte = None;
        let different_image = image(LINUX_IMAGE_BYTES - 1, LINUX_IMAGE_SHA256);
        let linux_image = image(LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256);
        for version in [
            NodePackageHostProtocolVersion::V0_1,
            NodePackageHostProtocolVersion::V0_2,
        ] {
            assert_eq!(
                legacy_firmware_first_byte(version, &different_image, &recipe).unwrap(),
                Some(INTEL_HEX_MARKER),
            );
            let mut renamed = recipe.clone();
            renamed.tool_id = Id::try_from("renamed-tool").unwrap();
            assert_eq!(
                legacy_firmware_first_byte(version, &linux_image, &renamed).unwrap(),
                Some(INTEL_HEX_MARKER),
            );
        }
        assert_eq!(
            legacy_firmware_first_byte(
                NodePackageHostProtocolVersion::V0_3,
                &different_image,
                &recipe,
            )
            .unwrap(),
            None,
        );
    }
}
