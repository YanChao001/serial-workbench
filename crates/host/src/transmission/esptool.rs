//! 旧 Windows esptool 请求的固定策略。执行由通用串口烧录器负责。

use super::invalid;
use crate::{
    node_packages::VerifiedExternalTool,
    reference_esptool::image::{WINDOWS_IMAGE_BYTES, WINDOWS_IMAGE_SHA256},
};
use serial_workbench_core::{
    HostError, HostResult, Id, NodeSerialToolArgument, NodeSerialToolConfiguration,
    NodeSerialToolProgress, NodeSerialToolRecipe,
};

const TOOL_ID: &str = "esptool";
const PROGRESS_PREFIX: &str = "Writing at 0x";
pub(super) const SECTOR: u32 = 4096;
pub(super) const FLASH_LIMIT: u32 = 128 * 1024 * 1024;

pub(super) fn fixed_recipe() -> NodeSerialToolRecipe {
    use NodeSerialToolArgument::{FirmwareFile, Literal, OffsetHex, SerialPort};

    let literal = |value: &str| Literal {
        value: value.into(),
    };
    NodeSerialToolRecipe {
        id: Id::try_from("swb.compat.esptool.single-image")
            .expect("static compatibility recipe id"),
        tool_id: Id::try_from(TOOL_ID).expect("static esptool id"),
        sector_size: SECTOR,
        address_limit: FLASH_LIMIT,
        firmware_padding_alignment: None,
        reject_firmware_first_byte: None,
        usb_ids: None,
        probe_arguments: vec!["version".into()],
        probe_output_line: "5.7.0".into(),
        write_arguments: vec![
            literal("--chip"),
            literal("auto"),
            literal("--port"),
            SerialPort,
            literal("write-flash"),
            OffsetHex,
            FirmwareFile {
                prefix: String::new(),
                suffix: String::new(),
            },
        ],
        progress: NodeSerialToolProgress::HexAddress {
            prefix: PROGRESS_PREFIX.into(),
        },
        verified_output_line: Some("Hash of data verified.".into()),
        verified_output_bytes: None,
        configuration_resource: None,
        configuration: Some(NodeSerialToolConfiguration {
            environment_variable: "ESPTOOL_CFGFILE".into(),
            content: "[esptool]\n".into(),
        }),
    }
}

pub(super) fn require_official_tool(tool: &VerifiedExternalTool, tool_id: &Id) -> HostResult<()> {
    if tool_id.as_str() != TOOL_ID {
        return Err(invalid());
    }
    if !cfg!(target_arch = "x86_64") {
        return Err(HostError::new(
            "UNSUPPORTED_CAPABILITY",
            "This esptool build requires Windows x64",
        ));
    }
    if tool.size().get() != WINDOWS_IMAGE_BYTES || tool.sha256().as_str() != WINDOWS_IMAGE_SHA256 {
        return Err(wrong_tool());
    }
    Ok(())
}

pub(super) fn wrong_tool() -> HostError {
    HostError::new(
        "TOOL_VERSION_MISMATCH",
        "The Windows esptool executable must match Espressif 5.7.0",
    )
}

pub(super) fn read_progress(line: &[u8], offset: u32, length: u32) -> Option<u64> {
    if line == b"Verifying written data..." {
        return Some(99);
    }
    let digits = line.strip_prefix(PROGRESS_PREFIX.as_bytes())?.get(..8)?;
    if !digits.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    super::hex_address_progress(digits, offset, length)
}

#[cfg(test)]
#[path = "esptool/tests.rs"]
mod tests;
