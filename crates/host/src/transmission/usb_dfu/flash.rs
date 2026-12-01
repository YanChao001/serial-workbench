use super::{StagedTool, check_running, port_path};
use crate::{
    files::FixedFile,
    node_packages::{ObservedOutput, ToolOutput, VerifiedExternalTool, run_observed_tool},
    transmission::serial_tool_recipe::{Lines, hex_digest, lock, stage_firmware, staging},
};
use serial_workbench_core::{
    Digest, HostError, HostResult, NodeUsbDfuEraseRegion, NodeUsbDfuFlashProfile, NodeUsbDfuProbe,
    UsbDfuFlashParams, UsbDfuFlashResult, UsbDfuFlashSelection, UsbDfuTarget,
};
use sha2::{Digest as _, Sha256};
use std::{
    ffi::OsStr,
    fs::File,
    io::{Read, Seek, SeekFrom},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::Path,
    ptr::null,
    sync::atomic::AtomicBool,
    time::Instant,
};
use windows_sys::Win32::{
    Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{CreateSemaphoreW, ReleaseSemaphore, WaitForSingleObject},
};

pub(crate) struct FlashInput<'a> {
    pub(crate) tool: &'a VerifiedExternalTool,
    pub(crate) probe: &'a NodeUsbDfuProbe,
    pub(crate) params: UsbDfuFlashParams,
    pub(crate) source: &'a mut FixedFile,
    pub(crate) profile: &'a Path,
    pub(crate) deadline: Instant,
    pub(crate) cancel: &'a AtomicBool,
}

pub(crate) fn flash(
    input: FlashInput<'_>,
    authorize: impl Fn() -> HostResult<()>,
    dispatch: impl FnOnce() -> HostResult<()>,
    progress: impl Fn(u64),
) -> (Option<UsbDfuFlashResult>, HostResult<()>) {
    let mut receipt = None;
    let result = (|| {
        let selection = &input.params.selection;
        let profile = input.probe.flash.as_ref().ok_or_else(|| {
            error(
                "UNSUPPORTED_CAPABILITY",
                "The signed USB DFU probe has no flash profile",
            )
        })?;
        validate_confirmation(profile, input.probe, selection)?;
        let check = || {
            check_running(input.deadline, input.cancel)?;
            authorize()
        };
        let stage = StagedTool::new(input.tool, "usb-dfu-flash-", input.profile, check)?;
        let length = selection.confirmed_byte_length;
        let firmware = stage.directory.path().join("firmware.bin");
        let firmware_sha256 = stage_firmware(input.source, &firmware, length, check)?;
        let mut pinned = lock(&firmware)?;
        require_raw_firmware(&mut pinned, length)?;

        let mut lease = DeviceLease::acquire(&selection.target.path)?;
        let selectors = selectors(&selection.target);
        let revalidate = |lease: &mut DeviceLease| {
            lease.observe(|| {
                let (targets, inaccessible) =
                    stage.list(input.probe, &selectors, input.deadline, input.cancel, check)?;
                if inaccessible || targets.as_slice() != std::slice::from_ref(&selection.target) {
                    return Err(error(
                        "USB_DFU_TARGET_CHANGED",
                        "The confirmed USB DFU interface could not be revalidated",
                    ));
                }
                Ok(())
            })
        };
        revalidate(&mut lease)?;
        check()?;
        dispatch()?;
        check()?;
        let fact = receipt.insert(UsbDfuFlashResult {
            selection: selection.clone(),
            source_ref: input.params.source_ref,
            firmware_sha256,
            write_started: false,
            write_exit_code: None,
            readback_exit_code: None,
            readback_sha256: None,
            write_verified: false,
            device_revalidated: false,
            ownership_unconfirmed: false,
        });

        let pair = format!(
            ",{:04x}:{:04x}",
            input.probe.vendor_id, input.probe.product_id
        );
        let address = format!("0x{:08x}", selection.address);
        let read_address = format!("{address}:{length}");
        let run = |lease: &mut DeviceLease, transfer: Transfer, started: &mut bool| {
            let args = match transfer {
                Transfer::Write => [address.as_str(), "--download", "firmware.bin"],
                Transfer::Readback => [read_address.as_str(), "--upload", "readback.bin"],
            };
            let mut arguments = ["--device", pair.as_str()].map(OsStr::new).to_vec();
            arguments.extend(selectors.iter().map(OsStr::new));
            arguments.push(OsStr::new("--dfuse-address"));
            arguments.extend(args.map(OsStr::new));

            let mut lines = Lines::default();
            let mut last = 0;
            lease.observe(|| {
                run_observed_tool(
                    &stage.executable,
                    &arguments,
                    Some(ObservedOutput {
                        environment: &stage.environment,
                        observe: &mut |output| match output {
                            ToolOutput::Started => *started = true,
                            ToolOutput::Bytes(bytes) => lines.push(bytes, |line| {
                                if let Some(percent) = transfer.progress(line)
                                    && percent > last
                                {
                                    last = percent;
                                    progress(percent);
                                }
                            }),
                        },
                    }),
                    input.deadline,
                    input.cancel,
                )
            })
        };
        let write = run(&mut lease, Transfer::Write, &mut fact.write_started);
        fact.write_exit_code = write.as_ref().ok().copied();
        require_success(write, "The USB DFU write did not complete")?;
        revalidate(&mut lease)?;
        check()?;
        let readback = run(&mut lease, Transfer::Readback, &mut false);
        fact.readback_exit_code = readback.as_ref().ok().copied();
        require_success(readback, "The USB DFU readback did not complete")?;
        let readback = stage.directory.path().join("readback.bin");
        let digest = readback_digest(&readback, length, check)?;
        let matches = digest == fact.firmware_sha256;
        fact.readback_sha256 = Some(digest);
        if !matches {
            return Err(unverified());
        }
        fact.write_verified = true;
        revalidate(&mut lease)?;
        fact.device_revalidated = true;
        check()?;
        progress(100);
        Ok(())
    })();
    if let Some(receipt) = &mut receipt {
        receipt.ownership_unconfirmed = result
            .as_ref()
            .is_err_and(|error| error.code == "TOOL_EXIT_UNCONFIRMED");
    }
    (receipt, result)
}

fn require_success(result: HostResult<u32>, message: &'static str) -> HostResult<()> {
    if result? == 0 {
        Ok(())
    } else {
        Err(error("TOOL_FAILED", message))
    }
}

fn selectors(target: &UsbDfuTarget) -> [String; 12] {
    [
        "--path".into(),
        target.path.clone(),
        "--devnum".into(),
        target.device_address.to_string(),
        "--serial".into(),
        format!(",{}", target.serial_number),
        "--cfg".into(),
        target.configuration.to_string(),
        "--intf".into(),
        target.interface.to_string(),
        "--alt".into(),
        target.alternate_setting.to_string(),
    ]
}

fn validate_confirmation(
    profile: &NodeUsbDfuFlashProfile,
    probe: &NodeUsbDfuProbe,
    selection: &UsbDfuFlashSelection,
) -> HostResult<()> {
    if !is_writable_target(probe, &selection.target) {
        return Err(error(
            "UNSUPPORTED_CAPABILITY",
            "The confirmed USB DFU interface does not match its signed writable geometry",
        ));
    }
    if erase_end(profile, selection.address, selection.confirmed_byte_length)
        != Some(selection.confirmed_erase_end)
    {
        return Err(error(
            "INVALID_ARGUMENT",
            "USB DFU confirmation requires the exact sector-aligned erase range",
        ));
    }
    Ok(())
}

pub(crate) fn is_writable_target(probe: &NodeUsbDfuProbe, target: &UsbDfuTarget) -> bool {
    let Some(profile) = &probe.flash else {
        return false;
    };
    let serial = target.serial_number.as_str();
    !(target.vendor_id != probe.vendor_id
        || target.product_id != probe.product_id
        || target.configuration != profile.configuration
        || target.interface != profile.interface
        || target.alternate_setting != profile.alternate_setting
        || target.device_address == 0
        || !port_path(&target.path)
        || serial.is_empty()
        || serial == "UNKNOWN"
        || serial.len() > 126
        || !serial
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
        || !matches_geometry(profile, &target.alternate_name))
}

fn matches_geometry(profile: &NodeUsbDfuFlashProfile, descriptor: &str) -> bool {
    if descriptor.len() > 255 {
        return false;
    }
    let Some((name, tail)) = descriptor
        .strip_prefix('@')
        .and_then(|text| text.split_once("/0x"))
    else {
        return false;
    };
    let Some((base, amounts)) = tail.split_once('/') else {
        return false;
    };
    name.trim_end_matches(' ') == profile.memory_name
        && base.len() == 8
        && base.bytes().all(|byte| byte.is_ascii_hexdigit())
        && u32::from_str_radix(base, 16).ok() == Some(profile.base_address)
        && amounts
            .split(',')
            .map(parse_region)
            .eq(profile.regions.iter().cloned().map(Some))
}

fn parse_region(segment: &str) -> Option<NodeUsbDfuEraseRegion> {
    let (count, size) = segment.split_once('*')?;
    let size = size.strip_suffix('g')?;
    let (amount, units) = size.split_at_checked(size.len().checked_sub(1)?)?;
    let factor = match units {
        "B" => 1,
        "K" => 1024,
        "M" => 1024 * 1024,
        _ => return None,
    };
    if !(1..=3).contains(&count.len())
        || !(1..=6).contains(&amount.len())
        || !count
            .bytes()
            .chain(amount.bytes())
            .all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    Some(NodeUsbDfuEraseRegion {
        count: count.parse().ok()?,
        sector_size: amount.parse::<u32>().ok()?.checked_mul(factor)?,
    })
}

fn erase_end(profile: &NodeUsbDfuFlashProfile, start: u32, length: u32) -> Option<u32> {
    let last = start.checked_add(length.checked_sub(1)?)?;
    let mut cursor = profile.base_address;
    let mut aligned = false;
    for region in &profile.regions {
        let end = cursor.checked_add(u32::from(region.count).checked_mul(region.sector_size)?)?;
        if (cursor..end).contains(&start) {
            aligned = (start - cursor).is_multiple_of(region.sector_size);
        }
        if (cursor..end).contains(&last) {
            let sector = (last - cursor) / region.sector_size;
            return aligned.then(|| cursor + (sector + 1) * region.sector_size);
        }
        cursor = end;
    }
    None
}

fn require_raw_firmware(file: &mut File, length: u32) -> HostResult<()> {
    let mut prefix = [0; 8];
    let prefix_len = (length as usize).min(prefix.len());
    file.read_exact(&mut prefix[..prefix_len])
        .map_err(staging)?;
    let vendor_prefix = prefix_len == prefix.len()
        && ((prefix[..2] == [1, 0]
            && u32::from_le_bytes([prefix[4], prefix[5], prefix[6], prefix[7]]) == length - 8)
            || (prefix[0] & 0x3f == 0x1a && prefix[1] & 0x3f == 0x3f));
    let mut suffix = [0; 3];
    if length >= 16 {
        file.seek(SeekFrom::End(-8)).map_err(staging)?;
        file.read_exact(&mut suffix).map_err(staging)?;
    }
    if vendor_prefix || prefix.starts_with(b"DfuSe") || &suffix == b"UFD" {
        return Err(error(
            "UNSUPPORTED_CAPABILITY",
            "USB DFU requires a raw firmware binary",
        ));
    }
    Ok(())
}

fn readback_digest(
    path: &Path,
    length: u32,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<Digest> {
    let file = lock(path).map_err(|_| unverified())?;
    if file.metadata().map_err(|_| unverified())?.len() != u64::from(length) {
        return Err(unverified());
    }
    let mut read = file.take(u64::from(length) + 1);
    let mut buffer = [0; 32 * 1024];
    let mut total = 0;
    let mut digest = Sha256::new();
    loop {
        check()?;
        let count = read.read(&mut buffer).map_err(|_| unverified())?;
        if count == 0 {
            break;
        }
        total += count as u64;
        digest.update(&buffer[..count]);
    }
    if total != u64::from(length) {
        return Err(unverified());
    }
    hex_digest(digest.finalize())
}

#[derive(Clone, Copy)]
enum Transfer {
    Write,
    Readback,
}

impl Transfer {
    fn progress(self, line: &[u8]) -> Option<u64> {
        let line = std::str::from_utf8(line).ok()?;
        let (phase, rest) = line.split_once('\t')?;
        let phase = phase.trim_end();
        let (_, rest) = rest.split_once(']')?;
        let (percent, _) = rest.split_once('%')?;
        let percent: u64 = percent.trim().parse().ok()?;
        if percent > 100 {
            return None;
        }
        match (self, phase) {
            (Self::Write, "Erase") => Some(percent * 19 / 100),
            (Self::Write, "Download") => Some(20 + percent * 59 / 100),
            (Self::Readback, "Upload") => Some(80 + percent * 19 / 100),
            _ => None,
        }
    }
}

struct DeviceLease {
    handle: Option<OwnedHandle>,
    released_by_tool: bool,
}

impl DeviceLease {
    fn acquire(path: &str) -> HostResult<Self> {
        let name = format!(
            r"Global\SerialWorkbench.UsbDfu.{:x}",
            Sha256::digest(path.as_bytes())
        )
        .encode_utf16()
        .chain([0])
        .collect::<Vec<_>>();
        let raw = unsafe { CreateSemaphoreW(null(), 1, 1, name.as_ptr()) };
        if raw.is_null() {
            return Err(error("DEVICE_BUSY", "Could not reserve the USB DFU device"));
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        match unsafe { WaitForSingleObject(handle.as_raw_handle(), 0) } {
            WAIT_OBJECT_0 => Ok(Self {
                handle: Some(handle),
                released_by_tool: true,
            }),
            WAIT_TIMEOUT => Err(error(
                "DEVICE_BUSY",
                "The USB DFU device is already reserved",
            )),
            _ => Err(error("DEVICE_BUSY", "Could not reserve the USB DFU device")),
        }
    }

    fn observe<T>(&mut self, run: impl FnOnce() -> HostResult<T>) -> HostResult<T> {
        self.released_by_tool = false;
        let result = run();
        self.released_by_tool = !result
            .as_ref()
            .is_err_and(|error| error.code == "TOOL_EXIT_UNCONFIRMED");
        result
    }
}

impl Drop for DeviceLease {
    fn drop(&mut self) {
        let Some(handle) = self.handle.take() else {
            return;
        };
        if self.released_by_tool {
            unsafe { ReleaseSemaphore(handle.as_raw_handle(), 1, std::ptr::null_mut()) };
        } else {
            // 工具退出未证实时锁预留保留到 Host 进程退出。
            std::mem::forget(handle);
        }
    }
}

fn unverified() -> HostError {
    error(
        "TOOL_WRITE_UNVERIFIED",
        "The USB DFU readback does not match the firmware",
    )
}

fn error(code: &'static str, message: &'static str) -> HostError {
    HostError::new(code, message)
}

#[cfg(test)]
mod tests;
