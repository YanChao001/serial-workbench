//! 受信任的 dfu-util 0.11 枚举与分阶段烧录。
use super::serial_tool_recipe::{stage_verified_file, staging, tool_environment};
use crate::node_packages::{ObservedOutput, ToolOutput, VerifiedExternalTool, run_observed_tool};
use serial_workbench_core::{HostError, HostResult, NodeUsbDfuProbe, UsbDfuTarget};
use std::{
    ffi::OsStr,
    fs::File,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};

const MAX_OUTPUT: usize = 64 * 1024;
const MAX_TARGETS: usize = 128;
const BANNER: &str = "dfu-util 0.11";

pub(crate) fn discover(
    tool: &VerifiedExternalTool,
    probe: &NodeUsbDfuProbe,
    profile: &Path,
    deadline: Instant,
    cancel: &AtomicBool,
    authorize: impl FnOnce() -> HostResult<()>,
) -> HostResult<(Vec<UsbDfuTarget>, bool)> {
    let stage = StagedTool::new(tool, "usb-dfu-probe-", profile, || {
        check_running(deadline, cancel)
    })?;
    stage.list(probe, &[], deadline, cancel, authorize)
}

struct StagedTool {
    executable: PathBuf,
    environment: Vec<u16>,
    _pinned: File,
    directory: tempfile::TempDir,
}

impl StagedTool {
    fn new(
        tool: &VerifiedExternalTool,
        prefix: &str,
        profile: &Path,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<Self> {
        if tool.version() != "0.11"
            || !tool
                .path()
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
        {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "The USB DFU operation requires a Windows dfu-util 0.11 tool",
            ));
        }

        let directory = tempfile::Builder::new()
            .prefix(prefix)
            .tempdir_in(profile)
            .map_err(staging)?;
        let executable = directory.path().join("dfu-util.exe");
        let pinned = stage_verified_file(
            tool.path(),
            tool.size().get(),
            tool.sha256(),
            &executable,
            check,
        )?;
        let environment = tool_environment(directory.path(), None)?;
        Ok(Self {
            executable,
            environment,
            _pinned: pinned,
            directory,
        })
    }

    fn list(
        &self,
        probe: &NodeUsbDfuProbe,
        selectors: &[String],
        deadline: Instant,
        cancel: &AtomicBool,
        authorize: impl FnOnce() -> HostResult<()>,
    ) -> HostResult<(Vec<UsbDfuTarget>, bool)> {
        let pair = format!("{:04x}:{:04x}", probe.vendor_id, probe.product_id);
        let filter = format!(",{pair}");
        let mut arguments = ["--list", "--device", filter.as_str()]
            .map(OsStr::new)
            .to_vec();
        arguments.extend(selectors.iter().map(OsStr::new));
        let mut output = Vec::new();
        let mut overflow = false;
        check_running(deadline, cancel)?;
        authorize()?;
        let result = run_observed_tool(
            &self.executable,
            &arguments,
            Some(ObservedOutput {
                environment: &self.environment,
                observe: &mut |event| {
                    if let ToolOutput::Bytes(bytes) = event {
                        if bytes.len() > MAX_OUTPUT - output.len() {
                            overflow = true;
                            cancel.store(true, Ordering::Release);
                        } else if !overflow {
                            output.extend_from_slice(bytes);
                        }
                    }
                },
            }),
            deadline,
            cancel,
        );
        let exit = match result {
            Err(error) if error.code == "TOOL_EXIT_UNCONFIRMED" => return Err(error),
            _ if overflow => return Err(limit()),
            result => result?,
        };
        if exit != 0 {
            return Err(HostError::new(
                "TOOL_FAILED",
                "The USB DFU device listing did not complete",
            ));
        }
        parse_output(&output, probe, &pair)
    }
}

pub(crate) fn check_running(deadline: Instant, cancel: &AtomicBool) -> HostResult<()> {
    if cancel.load(Ordering::Acquire) {
        return Err(HostError::new("CANCELLED", "USB DFU operation was stopped"));
    }
    if Instant::now() >= deadline {
        return Err(HostError::new(
            "DEADLINE_EXCEEDED",
            "USB DFU operation reached its deadline",
        ));
    }
    Ok(())
}

mod flash;
pub(crate) use flash::{FlashInput, flash, is_writable_target};

fn parse_output(
    output: &[u8],
    probe: &NodeUsbDfuProbe,
    pair: &str,
) -> HostResult<(Vec<UsbDfuTarget>, bool)> {
    let text = std::str::from_utf8(output).map_err(|_| invalid_output())?;
    let mut targets = Vec::new();
    let mut banner = false;
    let mut inaccessible = false;
    for line in text.lines().filter(|line| !line.is_empty()) {
        match line {
            BANNER if !banner => banner = true,
            "Copyright 2005-2009 Weston Schmidt, Harald Welte and OpenMoko Inc."
            | "Copyright 2010-2021 Tormod Volden and Stefan Schmidt"
            | "This program is Free Software and has ABSOLUTELY NO WARRANTY"
            | "Please report bugs to http://sourceforge.net/p/dfu-util/tickets/"
            | "Deducing device DFU version from functional descriptor length" => {}
            _ if line.starts_with("Found DFU: ") => {
                let target = parse_target(line).ok_or_else(invalid_output)?;
                if target.vendor_id != probe.vendor_id || target.product_id != probe.product_id {
                    return Err(invalid_output());
                }
                if target.serial_number == "UNKNOWN" {
                    inaccessible = true;
                    continue;
                }
                if targets.len() == MAX_TARGETS {
                    return Err(limit());
                }
                targets.push(target);
            }
            _ => {
                if !open_failure(line, pair) {
                    return Err(invalid_output());
                }
                inaccessible = true;
            }
        }
    }
    if !banner {
        return Err(HostError::new(
            "TOOL_VERSION_MISMATCH",
            "The USB DFU tool did not report its signed version",
        ));
    }
    targets.sort_unstable_by(|left, right| {
        left.path.cmp(&right.path).then(
            (left.configuration, left.interface, left.alternate_setting).cmp(&(
                right.configuration,
                right.interface,
                right.alternate_setting,
            )),
        )
    });
    // 同一位置不能同时声称两个设备地址或两套描述符。
    if targets
        .iter()
        .zip(targets.iter().skip(1))
        .any(|(left, right)| {
            left.path == right.path
                && (left.device_address != right.device_address
                    || left.serial_number != right.serial_number
                    || left.device_release != right.device_release
                    || (left.configuration, left.interface, left.alternate_setting)
                        == (
                            right.configuration,
                            right.interface,
                            right.alternate_setting,
                        ))
        })
    {
        return Err(invalid_output());
    }
    Ok((targets, inaccessible))
}

fn parse_target(mut input: &str) -> Option<UsbDfuTarget> {
    fn field<'a>(input: &mut &'a str, start: &str, next: &str) -> Option<&'a str> {
        let (value, rest) = input.strip_prefix(start)?.split_once(next)?;
        *input = rest;
        Some(value)
    }
    fn hex(value: &str) -> Option<u16> {
        (value.len() == 4 && value.bytes().all(|byte| byte.is_ascii_hexdigit()))
            .then(|| u16::from_str_radix(value, 16).ok())
            .flatten()
    }
    let pair = field(&mut input, "Found DFU: [", "] ver=")?;
    let (vendor_id, product_id) = pair.split_once(':')?;
    let vendor_id = hex(vendor_id)?;
    let product_id = hex(product_id)?;
    let device_release = hex(field(&mut input, "", ", devnum=")?)?;
    let device_address = decimal(field(&mut input, "", ", cfg=")?)?;
    let configuration = decimal(field(&mut input, "", ", intf=")?)?;
    let interface = decimal(field(&mut input, "", ", path=\"")?)?;
    let path = field(&mut input, "", "\", alt=")?;
    let alternate_setting = decimal(field(&mut input, "", ", name=\"")?)?;
    let alternate_name = field(&mut input, "", "\", serial=\"")?;
    let serial_number = input.strip_suffix('"')?;
    if device_address == 0
        || configuration == 0
        || !port_path(path)
        || serial_number.is_empty()
        || serial_number.len() > 126
        || !serial_number
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
        || alternate_name.is_empty()
        || alternate_name.len() > 255
        || !alternate_name
            .bytes()
            .all(|byte| byte == b' ' || (byte.is_ascii_graphic() && byte != b'"'))
    {
        return None;
    }
    Some(UsbDfuTarget {
        vendor_id,
        product_id,
        device_release,
        device_address,
        configuration,
        interface,
        path: path.into(),
        alternate_setting,
        alternate_name: alternate_name.into(),
        serial_number: serial_number.into(),
    })
}

fn decimal(value: &str) -> Option<u8> {
    if value.is_empty()
        || value.len() > 3
        || (value.len() > 1 && value.starts_with('0'))
        || !value.bytes().all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    value.parse().ok()
}

fn port_path(path: &str) -> bool {
    let Some((bus, ports)) = path.split_once('-') else {
        return false;
    };
    decimal(bus).is_some_and(|bus| bus > 0)
        && (1..=7).contains(&ports.split('.').count())
        && ports
            .split('.')
            .all(|port| decimal(port).is_some_and(|port| port > 0))
}

fn open_failure(line: &str, expected_pair: &str) -> bool {
    let Some((program, rest)) = line.split_once(": Cannot open DFU device ") else {
        return false;
    };
    if !matches!(program, "dfu-util" | "dfu-util.exe") {
        return false;
    }
    let Some((pair, rest)) = rest.split_once(" found on devnum ") else {
        return false;
    };
    let Some((device, reason)) = rest.split_once(" (LIBUSB_ERROR_") else {
        return false;
    };
    pair == expected_pair
        && decimal(device).is_some_and(|device| device > 0)
        && reason.strip_suffix(')').is_some_and(|code| {
            !code.is_empty()
                && code
                    .bytes()
                    .all(|byte| byte.is_ascii_uppercase() || byte == b'_')
        })
}

fn invalid_output() -> HostError {
    HostError::new(
        "TOOL_OUTPUT_INVALID",
        "Unexpected or ambiguous USB DFU device listing",
    )
}

fn limit() -> HostError {
    HostError::new(
        "LIMIT_EXCEEDED",
        "USB DFU device listing exceeds its budget",
    )
}

#[cfg(test)]
mod tests;
