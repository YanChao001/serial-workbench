#[cfg(test)]
use super::serial_tool_recipe::MAX_LINE;
use super::serial_tool_recipe::{
    Lines, check_firmware_first_byte, hex_digest, lock, stage_firmware, staging, tool_environment,
};
use super::{cancelled, invalid, tool_handoff::tool_deadline};
use crate::{
    auth::AuthenticatedActor,
    files::FileService,
    node_packages::{ObservedOutput, ToolOutput, VerifiedExternalTool, run_observed_tool},
    reference_esptool::{
        WINDOWS_IMAGE_BYTES as EXECUTABLE_BYTES, WINDOWS_IMAGE_SHA256 as EXECUTABLE_SHA256,
    },
};
use serial_workbench_core::{EsptoolFlashParams, EsptoolFlashResult, HostError, HostResult};
use sha2::{Digest as _, Sha256};
use std::{
    ffi::OsStr,
    fs::{self, File},
    io::Read,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};

pub(super) const TOOL_ID: &str = "esptool";
const VERSION: &[u8] = b"5.7.0";
const SECTOR: u32 = 4096;
const FLASH_LIMIT: u32 = 128 * 1024 * 1024;

pub(super) struct PreparedFlash {
    receipt: EsptoolFlashResult,
    environment: Vec<u16>,
    _files: [File; 3],
    directory: tempfile::TempDir,
}

impl PreparedFlash {
    pub(super) fn prepare(
        tool: &VerifiedExternalTool,
        params: &EsptoolFlashParams,
        files: &FileService,
        actor: &AuthenticatedActor,
        profile: &Path,
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<Self> {
        if !cfg!(target_arch = "x86_64") {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "This esptool build requires Windows x64",
            ));
        }
        if tool.size().get() != EXECUTABLE_BYTES || tool.sha256().as_str() != EXECUTABLE_SHA256 {
            return Err(wrong_tool());
        }
        let check = || {
            if cancel.load(Ordering::Acquire) {
                return Err(cancelled());
            }
            if Instant::now() >= deadline {
                return Err(tool_deadline());
            }
            Ok(())
        };
        let mut source = files.open_tool_firmware(&params.source_ref, actor, check)?;
        let (length, erase_start, erase_end) = checked_range(params, source.len())?;
        check_firmware_first_byte(&mut source, None, true)?;
        let directory = tempfile::Builder::new()
            .prefix("esptool-")
            .tempdir_in(profile)
            .map_err(staging)?;
        let executable = directory.path().join("esptool.exe");
        let firmware = directory.path().join("firmware.bin");
        let config = directory.path().join("esptool.cfg");

        stage_executable(tool.path(), &executable)?;
        fs::write(&config, b"[esptool]\n").map_err(staging)?;
        let firmware_sha256 = stage_firmware(&mut source, &firmware, length, check)?;
        let environment = environment(directory.path(), &config)?;
        let _files = [lock(&executable)?, lock(&firmware)?, lock(&config)?];
        probe_version(&executable, &environment, deadline, cancel)?;
        Ok(Self {
            receipt: EsptoolFlashResult {
                source_ref: params.source_ref.clone(),
                firmware_sha256,
                offset: params.offset,
                byte_length: length,
                erase_start,
                erase_end,
                process_started: false,
                write_verified: false,
                reopen_error_code: None,
            },
            environment,
            _files,
            directory,
        })
    }

    pub(super) fn receipt(&self) -> EsptoolFlashResult {
        self.receipt.clone()
    }

    pub(super) fn run(
        &mut self,
        locator: &str,
        deadline: Instant,
        cancel: &AtomicBool,
        mut progress: impl FnMut(u64),
    ) -> HostResult<u32> {
        let address = format!("0x{:x}", self.receipt.offset);
        let path = self.directory.path().join("firmware.bin");
        let args = write_arguments(locator, &address, &path);
        let offset = self.receipt.offset;
        let length = self.receipt.byte_length;
        let mut lines = Lines::default();
        let mut verified = false;
        let mut percent = 0;
        let result = run_observed_tool(
            &self.directory.path().join("esptool.exe"),
            &args,
            Some(ObservedOutput {
                environment: &self.environment,
                observe: &mut |event| match event {
                    ToolOutput::Started => {
                        self.receipt.process_started = true;
                        progress(0);
                    }
                    ToolOutput::Bytes(bytes) => lines.push(bytes, |line| {
                        verified |= line == b"Hash of data verified.";
                        let Some(current) = writing_progress(line, offset, length) else {
                            return;
                        };
                        if current > percent {
                            percent = current;
                            progress(current);
                        }
                    }),
                },
            }),
            deadline,
            cancel,
        );
        if matches!(result, Ok(0)) && verified {
            self.receipt.write_verified = true;
            progress(100);
        }
        result
    }
}

fn checked_range(params: &EsptoolFlashParams, length: u64) -> HostResult<(u32, u32, u32)> {
    let length = u32::try_from(length).map_err(|_| invalid())?;
    let erase_start = params.offset / SECTOR * SECTOR;
    let erase_end = params
        .offset
        .checked_add(length)
        .and_then(|end| end.checked_add(SECTOR - 1))
        .map(|end| end / SECTOR * SECTOR)
        .ok_or_else(invalid)?;
    if length == 0
        || !params.offset.is_multiple_of(SECTOR)
        || erase_end > FLASH_LIMIT
        || erase_start != params.confirmed_erase_start
        || erase_end != params.confirmed_erase_end
    {
        return Err(invalid());
    }
    Ok((length, erase_start, erase_end))
}

fn write_arguments<'a>(locator: &'a str, address: &'a str, path: &'a Path) -> [&'a OsStr; 7] {
    let port = locator.strip_prefix(r"\\.\").unwrap_or(locator);
    [
        OsStr::new("--chip"),
        OsStr::new("auto"),
        OsStr::new("--port"),
        OsStr::new(port),
        OsStr::new("write-flash"),
        OsStr::new(address),
        path.as_os_str(),
    ]
}

fn stage_executable(source: &Path, destination: &Path) -> HostResult<()> {
    let mut image = Vec::with_capacity(EXECUTABLE_BYTES as usize);
    File::open(source)
        .map_err(staging)?
        .take(EXECUTABLE_BYTES + 1)
        .read_to_end(&mut image)
        .map_err(staging)?;
    if image.len() != EXECUTABLE_BYTES as usize
        || hex_digest(Sha256::digest(&image))?.as_str() != EXECUTABLE_SHA256
    {
        return Err(wrong_tool());
    }
    fs::write(destination, image).map_err(staging)
}

fn environment(directory: &Path, config: &Path) -> HostResult<Vec<u16>> {
    tool_environment(directory, Some(("ESPTOOL_CFGFILE", config)))
}

fn probe_version(
    executable: &Path,
    environment: &[u16],
    deadline: Instant,
    cancel: &AtomicBool,
) -> HostResult<()> {
    let mut lines = Lines::default();
    let mut version = false;
    let exit = run_observed_tool(
        executable,
        &[OsStr::new("version")],
        Some(ObservedOutput {
            environment,
            observe: &mut |event| {
                if let ToolOutput::Bytes(bytes) = event {
                    lines.push(bytes, |line| version |= line == VERSION);
                }
            },
        }),
        deadline,
        cancel,
    )?;
    if exit != 0 || !version {
        return Err(wrong_tool());
    }
    Ok(())
}

fn writing_progress(line: &[u8], offset: u32, length: u32) -> Option<u64> {
    if line == b"Verifying written data..." {
        return Some(99);
    }
    let address = line.strip_prefix(b"Writing at 0x")?.get(..8)?;
    if !address.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    let count = u32::from_str_radix(std::str::from_utf8(address).ok()?, 16)
        .ok()?
        .checked_sub(offset)?;
    if count > length.checked_add(3)? {
        return None;
    }
    Some((u64::from(count) * 100 / u64::from(length)).min(99))
}

fn wrong_tool() -> HostError {
    HostError::new(
        "TOOL_VERSION_MISMATCH",
        "The Windows esptool executable must match Espressif 5.7.0",
    )
}

#[cfg(test)]
mod tests;
