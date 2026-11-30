use super::{cancelled, invalid, tool_handoff::tool_deadline};
use crate::{
    auth::AuthenticatedActor,
    files::{FileService, FixedFile},
    node_packages::{ObservedOutput, ToolOutput, VerifiedExternalTool, run_observed_tool},
};
use serial_workbench_core::{
    Digest, EsptoolFlashParams, EsptoolFlashResult, HostError, HostResult,
};
use sha2::{Digest as _, Sha256};
use std::{
    ffi::OsStr,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};
use windows_sys::Win32::{
    Storage::FileSystem::FILE_SHARE_READ, System::SystemInformation::GetWindowsDirectoryW,
};

pub(super) const TOOL_ID: &str = "esptool";
const VERSION: &[u8] = b"5.7.0";
const EXECUTABLE_SHA256: &str = "a98579b64ff42147e43dabfdcdc17fe9ae697d78af0eed129cf8bc016ac31916";
const EXECUTABLE_BYTES: u64 = 14_555_072;
const SECTOR: u32 = 4096;
const FLASH_LIMIT: u32 = 128 * 1024 * 1024;
const MAX_LINE: usize = 1024;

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
        let mut source = files.open_fixed_checked(&params.source_ref, actor, check)?;
        let (length, erase_start, erase_end) = checked_range(params, source.len())?;
        let directory = tempfile::Builder::new()
            .prefix("esptool-")
            .tempdir_in(profile)
            .map_err(staging)?;
        let executable = directory.path().join("esptool.exe");
        let firmware = directory.path().join("firmware.bin");
        let config = directory.path().join("esptool.cfg");

        stage_executable(tool.path(), &executable)?;
        fs::write(&config, b"[esptool]\n").map_err(staging)?;
        let mut output = File::create(&firmware).map_err(staging)?;
        let mut hash = Sha256::new();
        let mut offset = 0;
        while offset < u64::from(length) {
            check()?;
            let size = (u64::from(length) - offset).min(FixedFile::MAX_CHUNK_BYTES as u64) as usize;
            let chunk = source.read_chunk(offset, size)?;
            output.write_all(&chunk).map_err(staging)?;
            hash.update(&chunk);
            offset += size as u64;
        }
        drop(output);
        let environment = environment(directory.path(), &config)?;
        let _files = [lock(&executable)?, lock(&firmware)?, lock(&config)?];
        probe_version(&executable, &environment, deadline, cancel)?;
        Ok(Self {
            receipt: EsptoolFlashResult {
                source_ref: params.source_ref.clone(),
                firmware_sha256: hex_digest(hash.finalize())?,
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
    let mut root = [0u16; 260];
    let length = unsafe { GetWindowsDirectoryW(root.as_mut_ptr(), root.len() as u32) } as usize;
    if length == 0 || length >= root.len() {
        return Err(staging(std::io::Error::last_os_error()));
    }
    let mut variables = Vec::new();
    // 环境只继承 Windows 系统路径，配置、临时目录及输出编码均由本次配方确定。
    let entries = [
        (
            "ESPTOOL_CFGFILE",
            config.as_os_str().encode_wide().collect(),
        ),
        ("NO_COLOR", vec![49]),
        ("PYTHONIOENCODING", "utf-8".encode_utf16().collect()),
        ("SystemRoot", root[..length].to_vec()),
        ("TEMP", directory.as_os_str().encode_wide().collect()),
        ("TMP", directory.as_os_str().encode_wide().collect()),
    ];
    for (name, value) in entries {
        variables.extend(name.encode_utf16());
        variables.push(61);
        variables.extend(value);
        variables.push(0);
    }
    variables.push(0);
    Ok(variables)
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

#[derive(Default)]
struct Lines {
    bytes: Vec<u8>,
    too_long: bool,
}

impl Lines {
    fn push(&mut self, bytes: &[u8], mut observe: impl FnMut(&[u8])) {
        for &byte in bytes {
            if matches!(byte, b'\r' | b'\n') {
                if !self.too_long && !self.bytes.is_empty() {
                    observe(self.bytes.trim_ascii());
                }
                self.bytes.clear();
                self.too_long = false;
            } else if self.bytes.len() < MAX_LINE {
                self.bytes.push(byte);
            } else {
                self.too_long = true;
            }
        }
    }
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

fn lock(path: &Path) -> HostResult<File> {
    OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(path)
        .map_err(staging)
}

fn hex_digest(bytes: impl std::fmt::LowerHex) -> HostResult<Digest> {
    Digest::try_from(format!("{bytes:x}").as_str()).map_err(|_| invalid())
}

fn wrong_tool() -> HostError {
    HostError::new(
        "TOOL_VERSION_MISMATCH",
        "The Windows esptool executable must match Espressif 5.7.0",
    )
}

fn staging(_error: std::io::Error) -> HostError {
    HostError::new(
        "TOOL_STAGING_FAILED",
        "Cannot stage the verified esptool inputs",
    )
}

#[cfg(test)]
mod tests;
