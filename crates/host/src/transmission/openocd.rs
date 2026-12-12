//! 已签名 OpenOCD 工具与 USB 探针发现。
mod flash;
#[cfg(target_os = "linux")]
mod inventory_linux;
mod target;
use super::{
    usb_identity::valid_serial,
    usb_tool::{self, Invocation},
};
use crate::{node_packages::VerifiedExternalTool, tool_process::ToolOutput};
pub(crate) use flash::{FlashInput, flash};
#[cfg(target_os = "linux")]
use inventory_linux::inventory;
use serial_workbench_core::{
    HostError, HostResult, NodeOpenOcdProbe, OPENOCD_012_RUNTIME_PATHS, OPENOCD_TOOL_VERSION,
    OpenOcdAdapter,
};
#[cfg(windows)]
use std::collections::HashSet;
use std::{
    ffi::OsStr,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};
pub(crate) use target::inspect_target;
#[cfg(windows)]
use windows_sys::Win32::{
    Devices::{DeviceAndDriverInstallation::*, Properties::*},
    System::Registry::REG_DWORD,
};

const MAX_OUTPUT: usize = 8192;
const MAX_ADAPTERS: usize = 128;
#[cfg(windows)]
const MAX_PNP_LIST: u32 = 65_536;

pub(crate) fn discover(
    tool: &VerifiedExternalTool,
    probe: &NodeOpenOcdProbe,
    profile: &Path,
    deadline: Instant,
    cancel: &AtomicBool,
    authorize: &dyn Fn() -> HostResult<()>,
) -> HostResult<(Vec<OpenOcdAdapter>, bool)> {
    let check = || check_running(deadline, cancel);
    let _stage =
        StagedOpenOcd::new(tool, profile, check)?.probe_version(deadline, cancel, authorize)?;
    inventory(probe, check)
}

#[cfg(windows)]
fn inventory(
    probe: &NodeOpenOcdProbe,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<(Vec<OpenOcdAdapter>, bool)> {
    check()?;
    #[cfg(all(debug_assertions, feature = "firmware-e2e"))]
    if probe.id.as_str() == "swb.test.firmware-openocd.stlink-v2-1"
        && std::env::var_os("SWB_FIRMWARE_E2E").as_deref() == Some(OsStr::new("1"))
    {
        return collect(
            probe,
            vec![r"USB\VID_0483&PID_374B\SWBTEST123".into()],
            |_| {
                check()?;
                Ok(Some(vec!["PCIROOT(0)#USBROOT(1)#USB(4)".into()]))
            },
        );
    }
    let ids = present_usb_ids()?;
    let found = collect(probe, ids, |id| {
        check()?;
        Ok(adapter_properties(id))
    })?;
    check()?;
    Ok(found)
}

pub(crate) fn check_running(deadline: Instant, cancel: &AtomicBool) -> HostResult<()> {
    if cancel.load(Ordering::Acquire) {
        return Err(error("CANCELLED", "OpenOCD operation was cancelled"));
    }
    if Instant::now() >= deadline {
        return Err(error(
            "DEADLINE_EXCEEDED",
            "OpenOCD operation exceeded its deadline",
        ));
    }
    Ok(())
}

struct StagedOpenOcd {
    tool: usb_tool::Tool,
    directory: tempfile::TempDir,
}

impl StagedOpenOcd {
    fn new(
        tool: &VerifiedExternalTool,
        profile: &Path,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<Self> {
        if tool.version() != OPENOCD_TOOL_VERSION {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                format!("OpenOCD {OPENOCD_TOOL_VERSION} is required"),
            ));
        }
        let directory = usb_tool::work_directory(profile, "openocd-probe-")?;
        let tool = usb_tool::Tool::stage(
            tool,
            directory.path(),
            "openocd",
            &OPENOCD_012_RUNTIME_PATHS,
            check,
        )?;
        Ok(Self { directory, tool })
    }

    fn probe_version(
        self,
        deadline: Instant,
        cancel: &AtomicBool,
        authorize: impl Fn() -> HostResult<()>,
    ) -> HostResult<Self> {
        check_running(deadline, cancel)?;
        authorize()?;
        if let Err(error) = self.run(Invocation {
            args: &[OsStr::new("--version")],
            firmware: None,
            lease: None,
            deadline,
            cancel,
        }) {
            if error.code == "TOOL_EXIT_UNCONFIRMED" {
                // 版本进程无设备预约。只保留仍可能被它使用的工具和目录。
                std::mem::forget(self);
            }
            return Err(error);
        }
        check_running(deadline, cancel)?;
        authorize()?;
        Ok(self)
    }

    fn run(&self, invocation: Invocation<'_>) -> HostResult<Vec<u8>> {
        let (exit, output) = self.run_with_status(invocation, || {})?;
        if exit != 0 {
            return Err(error(
                "TOOL_FAILED",
                "OpenOCD did not complete the inspection",
            ));
        }
        verify_version(&output)?;
        Ok(output)
    }

    fn run_with_status(
        &self,
        invocation: Invocation<'_>,
        mut on_start: impl FnMut(),
    ) -> HostResult<(u32, Vec<u8>)> {
        let mut output = Vec::new();
        let mut overflow = false;
        let cancel = invocation.cancel;
        let result = self.tool.run(
            self.directory.path(),
            invocation,
            &mut |event| match event {
                ToolOutput::Started => on_start(),
                ToolOutput::Bytes(bytes) if bytes.len() > MAX_OUTPUT - output.len() => {
                    overflow = true;
                    cancel.store(true, Ordering::Release);
                }
                ToolOutput::Bytes(bytes) if !overflow => output.extend_from_slice(bytes),
                ToolOutput::Bytes(_) => {}
            },
        );
        let exit = match result {
            Err(error) if error.code == "TOOL_EXIT_UNCONFIRMED" => return Err(error),
            _ if overflow => {
                return Err(error("LIMIT_EXCEEDED", "OpenOCD output exceeds its budget"));
            }
            result => result?,
        };
        Ok((exit, output))
    }
}

fn verify_version(output: &[u8]) -> HostResult<()> {
    let mut banners = std::str::from_utf8(output)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| line.strip_prefix("Open On-Chip Debugger "));
    if banners
        .next()
        .and_then(|banner| banner.split_ascii_whitespace().next())
        == Some(OPENOCD_TOOL_VERSION)
        && banners.next().is_none()
    {
        return Ok(());
    }
    Err(error(
        "TOOL_VERSION_MISMATCH",
        "OpenOCD did not report its signed version",
    ))
}

#[cfg(windows)]
fn present_usb_ids() -> HostResult<Vec<String>> {
    const USB: [u16; 4] = [85, 83, 66, 0];
    const OPTIONS: u32 = CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT;
    // 设备可能在长度查询和读取之间插入，重新测量一次。
    for _ in 0..2 {
        let mut length = 0;
        if unsafe { CM_Get_Device_ID_List_SizeW(&mut length, USB.as_ptr(), OPTIONS) } != CR_SUCCESS
        {
            break;
        }
        if length == 0 || length > MAX_PNP_LIST {
            return Err(error(
                "LIMIT_EXCEEDED",
                "USB PnP inventory exceeds its budget",
            ));
        }
        let mut buffer = vec![0u16; length as usize];
        match unsafe { CM_Get_Device_ID_ListW(USB.as_ptr(), buffer.as_mut_ptr(), length, OPTIONS) }
        {
            CR_SUCCESS => return decode_list(&buffer).ok_or_else(inventory_error),
            CR_BUFFER_SMALL => {}
            _ => break,
        }
    }
    Err(inventory_error())
}

#[cfg(windows)]
fn adapter_properties(instance_id: &str) -> Option<Vec<String>> {
    let instance: Vec<u16> = instance_id.encode_utf16().chain([0]).collect();
    let mut node = 0;
    if unsafe { CM_Locate_DevNodeW(&mut node, instance.as_ptr(), CM_LOCATE_DEVNODE_NORMAL) }
        != CR_SUCCESS
    {
        return None;
    }
    let mut status = 0;
    let mut problem = 0;
    if unsafe { CM_Get_DevNode_Status(&mut status, &mut problem, node, 0) } != CR_SUCCESS
        || status & DN_STARTED == 0
        || problem != 0
    {
        return None;
    }
    let mut capabilities = 0u32;
    let mut kind = 0;
    let mut bytes = 4;
    if unsafe {
        CM_Get_DevNode_Registry_PropertyW(
            node,
            CM_DRP_CAPABILITIES,
            &mut kind,
            (&raw mut capabilities).cast(),
            &mut bytes,
            0,
        )
    } != CR_SUCCESS
        || bytes != 4
        || kind != REG_DWORD
        || capabilities & CM_DEVCAP_UNIQUEID == 0
    {
        return None;
    }

    let mut buffer = [0u16; 2048];
    let mut bytes = std::mem::size_of_val(&buffer) as u32;
    if unsafe {
        CM_Get_DevNode_PropertyW(
            node,
            &DEVPKEY_Device_LocationPaths,
            &mut kind,
            buffer.as_mut_ptr().cast(),
            &mut bytes,
            0,
        )
    } != CR_SUCCESS
        || kind != DEVPROP_TYPE_STRING_LIST
        || !bytes.is_multiple_of(2)
    {
        return None;
    }
    decode_list(buffer.get(..bytes as usize / 2)?)
}

#[cfg(windows)]
fn decode_list(buffer: &[u16]) -> Option<Vec<String>> {
    if buffer.last() != Some(&0) {
        return None;
    }
    let mut items = Vec::new();
    let mut ended = false;
    for entry in buffer.split(|wide| *wide == 0) {
        if entry.is_empty() {
            ended = true;
        } else {
            if ended {
                return None;
            }
            items.push(String::from_utf16(entry).ok()?);
        }
    }
    Some(items)
}

#[cfg(windows)]
fn collect(
    probe: &NodeOpenOcdProbe,
    ids: Vec<String>,
    mut properties: impl FnMut(&str) -> HostResult<Option<Vec<String>>>,
) -> HostResult<(Vec<OpenOcdAdapter>, bool)> {
    let matcher = format!("VID_{:04X}&PID_{:04X}", probe.vendor_id, probe.product_id);
    let mut adapters = Vec::new();
    let mut inaccessible = false;
    let mut serials = HashSet::new();
    let mut locations = HashSet::new();
    for instance_id in ids {
        let Some((scope, leaf)) = instance_id.split_once('\\') else {
            continue;
        };
        let Some((hardware, serial)) = leaf.split_once('\\') else {
            continue;
        };
        // 复合设备的 MI 子接口不是另一支探针。
        if !scope.eq_ignore_ascii_case("USB") || !hardware.eq_ignore_ascii_case(&matcher) {
            continue;
        }
        if !valid_serial(serial) {
            inaccessible = true;
            continue;
        }
        if !serials.insert(serial.to_ascii_uppercase()) {
            return Err(error(
                "AMBIGUOUS_DEVICE",
                "Multiple USB probes claim the same serial",
            ));
        }
        let Some(mut paths) = properties(&instance_id)? else {
            inaccessible = true;
            continue;
        };
        if !(1..=8).contains(&paths.len())
            || paths.iter().any(|path| {
                path.is_empty()
                    || path.len() > 512
                    || !path.bytes().all(|byte| byte.is_ascii_graphic())
            })
        {
            inaccessible = true;
            continue;
        }
        paths.sort_unstable();
        paths.dedup();
        if paths
            .iter()
            .any(|path| !locations.insert(path.to_ascii_uppercase()))
        {
            return Err(error(
                "AMBIGUOUS_DEVICE",
                "Multiple USB probes claim the same location",
            ));
        }
        if adapters.len() == MAX_ADAPTERS {
            return Err(error(
                "LIMIT_EXCEEDED",
                "USB probe discovery exceeds its budget",
            ));
        }
        adapters.push(OpenOcdAdapter {
            vendor_id: probe.vendor_id,
            product_id: probe.product_id,
            serial_number: serial.into(),
            instance_id,
            location_paths: paths,
        });
    }
    adapters.sort_unstable_by(|a, b| a.instance_id.cmp(&b.instance_id));
    Ok((adapters, inaccessible))
}

#[cfg(windows)]
fn inventory_error() -> HostError {
    error(
        "DEVICE_DISCOVERY_FAILED",
        "Cannot read the current USB PnP inventory",
    )
}

fn error(code: &'static str, message: &'static str) -> HostError {
    HostError::new(code, message)
}

#[cfg(all(test, windows))]
mod tests;
