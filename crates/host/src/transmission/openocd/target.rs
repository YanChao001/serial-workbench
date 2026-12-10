use super::{Invocation, StagedOpenOcd, check_running, error, inventory, valid_serial};
use crate::{node_packages::VerifiedExternalTool, transmission::usb_tool_lease::DeviceLease};
use serial_workbench_core::{
    HostError, HostResult, NodeOpenOcdProbe, NodeOpenOcdTargetProfile, OpenOcdAdapter,
    OpenOcdFlashSector, OpenOcdTargetParams, OpenOcdTargetResult,
};
use std::{ffi::OsStr, path::Path, sync::atomic::AtomicBool, time::Instant};

pub(super) const FLASH_START: u32 = 0x0800_0000;
const SETUP: &str = r"
gdb_port disabled
tcl_port disabled
telnet_port disabled
adapter driver hla
hla_layout stlink
hla_vid_pid 0x0483 0x374b
transport select hla_swd
adapter speed 1000
reset_config none
swd newdap swb cpu -irlen 4 -ircapture 0x1 -irmask 0xf -expected-id 0x2ba01477
dap create swb.dap -chain-position swb.cpu
target create swb.cpu cortex_m -endian little -dap swb.dap
proc swb_chip_id {} { return [lindex [read_memory 0xe0042000 32 1] 0] }
proc swb_flash_capacity {} { return [lindex [read_memory 0x1fff7a22 16 1] 0] }
proc swb_flash_options {} { return [lindex [read_memory 0x40023c14 32 1] 0] }
proc swb_silicon_uid {} {
    set uid [read_memory 0x1fff7a10 32 3]
    if {[llength $uid] != 3} { error {Incomplete UID} }
    return [format {%08x%08x%08x} [lindex $uid 0] [lindex $uid 1] [lindex $uid 2]]
}
";

// Windows 工具启动器拒绝双引号。固定 Tcl 字符串使用花括号。
const READ_TARGET: &str = r"
init
poll off
set device [swb_chip_id]
echo [format {SWB_OPENOCD_ID %08x} $device]
if {($device & 0xfff) == 0x413} {
    set capacity [swb_flash_capacity]
    set options [swb_flash_options]
    echo [format {SWB_OPENOCD_FLASH %04x %08x} $capacity $options]
    if {($capacity == $swb_capacity) && ((($options >> 8) & 0xff) == 0xaa)} {
        echo [format {SWB_OPENOCD_UID %s} [swb_silicon_uid]]
    }
}
shutdown
";

pub(crate) fn inspect_target(
    tool: &VerifiedExternalTool,
    probe: &NodeOpenOcdProbe,
    params: OpenOcdTargetParams,
    profile: &Path,
    deadline: Instant,
    cancel: &AtomicBool,
    authorize: &dyn Fn() -> HostResult<()>,
) -> HostResult<OpenOcdTargetResult> {
    let Some(NodeOpenOcdTargetProfile::Stm32f40x {
        flash_size_kib,
        enable_flash,
    }) = probe.target_profile
    else {
        return Err(error(
            "UNSUPPORTED_CAPABILITY",
            "The signed OpenOCD probe has no target profile",
        ));
    };
    let selected = &params.adapter;
    require_signed_adapter(probe, selected)?;
    let setup = setup_for_adapter(selected, flash_size_kib)?;
    let check = || {
        check_running(deadline, cancel)?;
        authorize()
    };
    // 先确认候选，复制工具时允许设备状态变动，进程启动之前仍在预留下重新核对。
    require_current(selected, inventory(probe, check)?)?;
    let stage = StagedOpenOcd::new(tool, profile, check)?;
    let output = with_adapter(
        selected,
        || inventory(probe, check),
        |lease| {
            check()?;
            read_target(&stage, &setup, Some(lease), deadline, cancel)
        },
    )?;
    let mut target = parse_target(&output, flash_size_kib, params)?;
    target.flash_enabled = enable_flash;
    Ok(target)
}

pub(super) fn read_target(
    stage: &StagedOpenOcd,
    setup: &str,
    lease: Option<&DeviceLease>,
    deadline: Instant,
    cancel: &AtomicBool,
) -> HostResult<Vec<u8>> {
    stage.run(Invocation {
        args: &[
            OsStr::new("-c"),
            OsStr::new(setup),
            OsStr::new("-c"),
            OsStr::new(READ_TARGET),
        ],
        firmware: None,
        lease,
        deadline,
        cancel,
    })
}

pub(super) fn setup_args(serial: &str, capacity: u16) -> String {
    // serial 已通过 ASCII 白名单，容量来自签名档案的限定值。
    format!("{SETUP}\nadapter serial {{{serial}}}\nset swb_capacity {capacity}")
}

pub(super) fn setup_for_adapter(adapter: &OpenOcdAdapter, capacity: u16) -> HostResult<String> {
    let setup = setup_args(&adapter.serial_number, capacity);
    #[cfg(target_os = "linux")]
    let setup = {
        let location = super::inventory_linux::location(adapter)?;
        format!("{setup}\nadapter usb location {{{location}}}")
    };
    Ok(setup)
}

pub(super) fn reserve_adapter(adapter: &OpenOcdAdapter) -> HostResult<DeviceLease> {
    #[cfg(windows)]
    let key = &adapter.serial_number.to_ascii_uppercase();
    #[cfg(target_os = "linux")]
    let key = super::inventory_linux::location(adapter)?;
    DeviceLease::acquire("OpenOcd", key)
}

fn with_adapter<T>(
    selected: &OpenOcdAdapter,
    mut read_inventory: impl FnMut() -> HostResult<(Vec<OpenOcdAdapter>, bool)>,
    run: impl FnOnce(&DeviceLease) -> HostResult<T>,
) -> HostResult<T> {
    let mut lease = reserve_adapter(selected)?;
    require_current(selected, read_inventory()?)?;
    let observation = lease.observe(run)?;
    require_current(selected, read_inventory()?)?;
    Ok(observation)
}

pub(super) fn require_current(
    selected: &OpenOcdAdapter,
    (current, inaccessible): (Vec<OpenOcdAdapter>, bool),
) -> HostResult<()> {
    if inaccessible || current.len() > 1 {
        return Err(error(
            "AMBIGUOUS_DEVICE",
            "OpenOCD requires one unambiguous USB adapter",
        ));
    }
    if current.as_slice() != std::slice::from_ref(selected) {
        return Err(error(
            "OPENOCD_ADAPTER_CHANGED",
            "The selected OpenOCD adapter is no longer at its confirmed USB location",
        ));
    }
    Ok(())
}

fn parse_target(
    bytes: &[u8],
    expected_kib: u16,
    params: OpenOcdTargetParams,
) -> HostResult<OpenOcdTargetResult> {
    let output = std::str::from_utf8(bytes).map_err(|_| invalid_observation())?;
    let device_id_code = hex(report(output, "SWB_OPENOCD_ID ")?, 8)?;
    // 0x413 是 STM32F40x/F41x 的 DEV_ID。保留实际 REV_ID，不使用烧录器估算的容量。
    if device_id_code & 0xfff != 0x413 {
        return Err(error(
            "OPENOCD_TARGET_MISMATCH",
            "The connected chip does not match the signed OpenOCD target family",
        ));
    }
    let flash = report(output, "SWB_OPENOCD_FLASH ")?;
    let (size, options) = flash.split_once(' ').ok_or_else(invalid_observation)?;
    let capacity_kib = hex(size, 4)?;
    let options = hex(options, 8)?;
    if capacity_kib != u32::from(expected_kib) {
        return Err(error(
            "OPENOCD_TARGET_MISMATCH",
            "The chip Flash size does not match the signed OpenOCD profile",
        ));
    }
    if (options >> 8) & 0xff != 0xaa {
        return Err(error(
            "OPENOCD_TARGET_PROTECTED",
            "The chip has Flash read protection enabled",
        ));
    }
    let uid = report(output, "SWB_OPENOCD_UID ")?;
    if !valid_uid(uid) {
        return Err(invalid_observation());
    }
    Ok(OpenOcdTargetResult {
        install_revision: params.probe.expected_install_revision,
        adapter: params.adapter,
        device_id_code,
        silicon_uid: uid.to_ascii_lowercase(),
        flash_start_address: FLASH_START,
        flash_byte_length: capacity_kib * 1024,
        sectors: flash_sectors(expected_kib, options),
        flash_enabled: false,
    })
}

pub(super) fn require_signed_adapter(
    probe: &NodeOpenOcdProbe,
    selected: &OpenOcdAdapter,
) -> HostResult<()> {
    if (selected.vendor_id, selected.product_id) != (probe.vendor_id, probe.product_id)
        || !valid_serial(&selected.serial_number)
    {
        return Err(error(
            "INVALID_ARGUMENT",
            "The selected probe does not match the signed USB adapter",
        ));
    }
    Ok(())
}

pub(super) fn valid_uid(uid: &str) -> bool {
    uid.len() == 24
        && uid.bytes().all(|byte| byte.is_ascii_hexdigit())
        && uid != "000000000000000000000000"
        && !uid.eq_ignore_ascii_case("ffffffffffffffffffffffff")
}

pub(super) fn flash_sectors(capacity_kib: u16, options: u32) -> Vec<OpenOcdFlashSector> {
    let flash_byte_length = u32::from(capacity_kib) * 1024;
    let mut address = FLASH_START;
    let mut sectors = Vec::new();
    for (index, size_kib) in [16, 16, 16, 16, 64, 128, 128, 128, 128, 128, 128, 128]
        .into_iter()
        .enumerate()
    {
        if address == FLASH_START + flash_byte_length {
            break;
        }
        let byte_length = size_kib * 1024;
        sectors.push(OpenOcdFlashSector {
            address,
            byte_length,
            write_protected: options & (1 << (16 + index)) == 0,
        });
        address += byte_length;
    }
    sectors
}

fn report<'a>(output: &'a str, prefix: &str) -> HostResult<&'a str> {
    let mut rows = output.lines().filter_map(|line| line.strip_prefix(prefix));
    let row = rows.next().ok_or_else(invalid_observation)?;
    if rows.next().is_some() {
        return Err(invalid_observation());
    }
    Ok(row)
}

fn hex(value: &str, width: usize) -> HostResult<u32> {
    if value.len() != width || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(invalid_observation());
    }
    u32::from_str_radix(value, 16).map_err(|_| invalid_observation())
}

fn invalid_observation() -> HostError {
    error(
        "OPENOCD_TARGET_UNVERIFIED",
        "OpenOCD did not return a complete and unambiguous chip observation",
    )
}

#[cfg(test)]
mod tests;
