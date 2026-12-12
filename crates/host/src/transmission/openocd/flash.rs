use super::{
    Invocation, StagedOpenOcd, check_running, error, inventory,
    target::{
        FLASH_START, flash_sectors, require_current, require_signed_adapter, reserve_adapter,
        setup_for_adapter, valid_uid,
    },
    verify_version,
};
use crate::{
    files::FixedFile,
    node_packages::VerifiedExternalTool,
    transmission::{
        serial_tool_recipe::readback_digest,
        usb_tool::{StagedFirmware, firmware},
    },
};
use serial_workbench_core::{
    HostError, HostResult, NodeOpenOcdProbe, NodeOpenOcdTargetProfile, OpenOcdAdapter,
    OpenOcdFlashParams, OpenOcdFlashResult, OpenOcdFlashSelection,
};
use std::{ffi::OsStr, path::Path, sync::atomic::AtomicBool, time::Instant};

// 数值和 UID 由 Host 生成，脚本在当前 SWD 连接里读取实际设备。
const REQUIRE_TARGET: &str = r"
proc swb_require_target {expected_id expected_kib expected_uid mask} {
    if {[swb_chip_id] != $expected_id || [swb_flash_capacity] != $expected_kib} {
        echo SWB_OPENOCD_TARGET_CHANGED
        error {Target identity changed}
    }
    set options [swb_flash_options]
    if {(($options >> 8) & 0xff) != 0xaa || ($options & $mask) != $mask} {
        echo SWB_OPENOCD_TARGET_PROTECTED
        error {Target or selected sectors protected}
    }
    if {![string equal [swb_silicon_uid] $expected_uid]} {
        echo SWB_OPENOCD_TARGET_CHANGED
        error {Target identity changed}
    }
}
";

const WRITE_COMPLETE: &str = "SWB_OPENOCD_WRITE_COMPLETE";
const READBACK_COMPLETE: &str = "SWB_OPENOCD_READBACK_COMPLETE";

pub(crate) struct FlashInput<'a> {
    pub(crate) tool: &'a VerifiedExternalTool,
    pub(crate) probe: &'a NodeOpenOcdProbe,
    pub(crate) params: OpenOcdFlashParams,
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
) -> (Option<OpenOcdFlashResult>, HostResult<()>) {
    let probe = input.probe;
    flash_with_inventory(input, authorize, dispatch, progress, |check| {
        inventory(probe, check)
    })
}

fn flash_with_inventory(
    input: FlashInput<'_>,
    authorize: impl Fn() -> HostResult<()>,
    dispatch: impl FnOnce() -> HostResult<()>,
    progress: impl Fn(u64),
    mut read_inventory: impl FnMut(
        &dyn Fn() -> HostResult<()>,
    ) -> HostResult<(Vec<OpenOcdAdapter>, bool)>,
) -> (Option<OpenOcdFlashResult>, HostResult<()>) {
    let mut receipt = None;
    let result = (|| {
        let Some(NodeOpenOcdTargetProfile::Stm32f40x {
            flash_size_kib,
            enable_flash: true,
        }) = input.probe.target_profile
        else {
            return Err(error(
                "UNSUPPORTED_CAPABILITY",
                "The signed OpenOCD profile does not authorize Flash writes",
            ));
        };
        let selection = &input.params.selection;
        let selected = &selection.target.adapter;
        require_signed_adapter(input.probe, selected)?;
        let setup = setup_for_adapter(selected, flash_size_kib)?;
        let (first, last) = confirmed_sectors(flash_size_kib, selection)?;
        let check = || {
            check_running(input.deadline, input.cancel)?;
            authorize()
        };
        require_current(selected, read_inventory(&check)?)?;
        let stage = StagedOpenOcd::new(input.tool, input.profile, check)?.probe_version(
            input.deadline,
            input.cancel,
            &authorize,
        )?;
        let length = selection.confirmed_byte_length;
        let StagedFirmware {
            file: pinned_firmware,
            argument: image,
            digest: firmware_sha256,
        } = firmware(stage.directory.path(), input.source, length, check)?;
        let mut lease = reserve_adapter(selected)?;
        require_current(selected, read_inventory(&check)?)?;
        check()?;
        dispatch()?;
        check()?;
        let fact = receipt.insert(OpenOcdFlashResult {
            selection: selection.clone(),
            source_ref: input.params.source_ref,
            firmware_sha256,
            write_started: false,
            write_exit_code: None,
            write_completed: false,
            readback_exit_code: None,
            readback_sha256: None,
            write_verified: false,
            device_revalidated: false,
            ownership_unconfirmed: false,
        });
        let guard = guarded_connection(selection, first, last);
        let offset = selection.address - FLASH_START;
        let write = format!(
            "flash bank swb.flash stm32f2x 0x08000000 0 0 0 swb.cpu\n\
             {guard}\nflash erase_sector swb.flash {first} {last}\n\
             flash write_bank swb.flash {image} {offset}\necho {WRITE_COMPLETE}\nshutdown"
        );
        let readback = format!(
            "{guard}\ndump_image readback.bin 0x{:08x} {length}\necho {READBACK_COMPLETE}\nshutdown",
            selection.address,
        );
        let mut run = |script: &str, firmware, started: &mut bool| {
            lease.observe(|lease| {
                stage.run_with_status(
                    Invocation {
                        args: &[
                            OsStr::new("-c"),
                            OsStr::new(&setup),
                            OsStr::new("-c"),
                            OsStr::new(script),
                        ],
                        firmware,
                        lease: Some(lease),
                        deadline: input.deadline,
                        cancel: input.cancel,
                    },
                    || *started = true,
                )
            })
        };
        let outcome = (|| {
            let (exit, output) = run(&write, Some(&pinned_firmware), &mut fact.write_started)?;
            fact.write_exit_code = Some(exit);
            require_completion(exit, &output, WRITE_COMPLETE)?;
            fact.write_completed = true;
            progress(70);

            require_current(selected, read_inventory(&check)?)?;
            check()?;
            let (exit, output) = run(&readback, None, &mut false)?;
            fact.readback_exit_code = Some(exit);
            require_completion(exit, &output, READBACK_COMPLETE)?;
            let digest = readback_digest(
                &stage.directory.path().join("readback.bin"),
                length,
                check,
                unverified,
            )?;
            let matches = digest == fact.firmware_sha256;
            fact.readback_sha256 = Some(digest);
            if !matches {
                return Err(unverified());
            }
            fact.write_verified = true;
            require_current(selected, read_inventory(&check)?)?;
            fact.device_revalidated = true;
            check()?;
            progress(100);
            Ok(())
        })();
        if outcome
            .as_ref()
            .is_err_and(|error: &HostError| error.code == "TOOL_EXIT_UNCONFIRMED")
        {
            // 未证实工具退出时，保留私有暂存和这些只读句柄，设备预留同时隔离到 Host 退出。
            fact.ownership_unconfirmed = true;
            std::mem::forget((stage, pinned_firmware));
        }
        outcome
    })();
    (receipt, result)
}

fn confirmed_sectors(
    capacity_kib: u16,
    selection: &OpenOcdFlashSelection,
) -> HostResult<(usize, usize)> {
    let invalid = || {
        error(
            "INVALID_ARGUMENT",
            "OpenOCD requires a confirmed chip and an exact sector-aligned erase range",
        )
    };
    let length = selection.confirmed_byte_length;
    if selection.device_id_code & 0xfff != 0x413
        || !valid_uid(&selection.silicon_uid)
        || length == 0
    {
        return Err(invalid());
    }
    let end = selection.address.checked_add(length).ok_or_else(invalid)?;
    let sectors = flash_sectors(capacity_kib, u32::MAX);
    let start = sectors
        .iter()
        .position(|sector| sector.address == selection.address)
        .ok_or_else(invalid)?;
    let last = sectors
        .iter()
        .position(|sector| end <= sector.address + sector.byte_length)
        .ok_or_else(invalid)?;
    if selection.confirmed_erase_end != sectors[last].address + sectors[last].byte_length {
        return Err(invalid());
    }
    Ok((start, last))
}

fn guarded_connection(selection: &OpenOcdFlashSelection, first: usize, last: usize) -> String {
    let call = target_check(selection, first, last);
    format!("{REQUIRE_TARGET}\ninit\npoll off\n{call}\nhalt 2000\n{call}")
}

fn target_check(selection: &OpenOcdFlashSelection, first: usize, last: usize) -> String {
    let protection_mask = (first..=last).fold(0u32, |mask, index| mask | (1 << (16 + index)));
    format!(
        "swb_require_target 0x{:08x} $swb_capacity {{{}}} 0x{protection_mask:08x}",
        selection.device_id_code,
        selection.silicon_uid.to_ascii_lowercase(),
    )
}

fn require_completion(exit: u32, output: &[u8], expected: &str) -> HostResult<()> {
    verify_version(output)?;
    let output = std::str::from_utf8(output).map_err(|_| unverified())?;
    let markers = output
        .lines()
        .filter(|line| {
            matches!(
                *line,
                WRITE_COMPLETE
                    | READBACK_COMPLETE
                    | "SWB_OPENOCD_TARGET_CHANGED"
                    | "SWB_OPENOCD_TARGET_PROTECTED"
            )
        })
        .collect::<Vec<_>>();
    match (exit, markers.as_slice()) {
        (0, [marker]) if *marker == expected => Ok(()),
        (_, ["SWB_OPENOCD_TARGET_CHANGED"]) => Err(error(
            "OPENOCD_TARGET_MISMATCH",
            "The current chip does not match the confirmed OpenOCD target",
        )),
        (_, ["SWB_OPENOCD_TARGET_PROTECTED"]) => Err(error(
            "OPENOCD_TARGET_PROTECTED",
            "The confirmed OpenOCD range is protected",
        )),
        _ => Err(error(
            "TOOL_FAILED",
            "OpenOCD did not confirm completion of the requested stage",
        )),
    }
}

fn unverified() -> HostError {
    error(
        "TOOL_WRITE_UNVERIFIED",
        "The OpenOCD readback does not match the confirmed firmware",
    )
}

#[cfg(all(test, windows))]
mod tests;
#[cfg(all(test, windows))]
pub(super) use tests::exercise_guard;
