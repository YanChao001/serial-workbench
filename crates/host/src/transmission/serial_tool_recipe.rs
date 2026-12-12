use super::{cancelled, invalid, tool_handoff::tool_deadline};
#[cfg(windows)]
use crate::node_packages::{ObservedOutput, run_observed_tool};
use crate::{
    auth::AuthenticatedActor,
    files::{FileService, FixedFile},
    node_packages::VerifiedExternalTool,
    tool_process::ToolOutput,
};
use serial_workbench_core::{
    DeviceFingerprint, Digest, EsptoolFlashResult, HostError, HostResult,
    MAX_FIRMWARE_PADDING_ALIGNMENT, NodeSerialToolArgument, NodeSerialToolProgress,
    NodeSerialToolRecipe, SerialToolRecipeParams, SerialToolRecipeResult, ToolHandoffParams,
};
use sha2::{Digest as _, Sha256};
use std::{
    ffi::{OsStr, OsString},
    fs::File,
    io::{Read, Write},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};
#[cfg(windows)]
use std::{
    fs::{self, OpenOptions},
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::PathBuf,
};
#[cfg(windows)]
use windows_sys::Win32::{
    Storage::FileSystem::FILE_SHARE_READ, System::SystemInformation::GetWindowsDirectoryW,
};

#[cfg(windows)]
#[path = "esptool.rs"]
mod legacy_esptool;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux::ToolFiles;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos::ToolFiles;

pub(super) const MAX_LINE: usize = 1024;
#[cfg(windows)]
const FIRMWARE: &str = "firmware.bin";
#[cfg(windows)]
const CONFIGURATION: &str = "tool.cfg";
const MAX_CONFIGURATION_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Clone, Copy)]
enum RecipeMode {
    Signed,
    #[cfg(windows)]
    LegacyEsptool,
}

impl RecipeMode {
    fn is_legacy_esptool(self) -> bool {
        match self {
            Self::Signed => false,
            #[cfg(windows)]
            Self::LegacyEsptool => true,
        }
    }
}

pub(super) struct PreparedSerialTool {
    receipt: SerialToolRecipeResult,
    staged_firmware_length: u32,
    recipe: NodeSerialToolRecipe,
    mode: RecipeMode,
    files: ToolFiles,
    directory: tempfile::TempDir,
}

impl PreparedSerialTool {
    pub(super) fn prepare(
        tool: &VerifiedExternalTool,
        handoff: &ToolHandoffParams,
        files: &FileService,
        actor: &AuthenticatedActor,
        profile: &Path,
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<Self> {
        let (params, recipe, mode, legacy_first_byte) = if let Some(params) = &handoff.recipe {
            let recipe = tool
                .recipes()
                .iter()
                .find(|item| item.id == params.recipe_id)
                .ok_or_else(|| {
                    HostError::new(
                        "UNSUPPORTED_CAPABILITY",
                        "The signed tool recipe is unavailable",
                    )
                })?;
            let legacy_first_byte = tool.serial_recipe_legacy_firmware_first_byte(recipe)?;
            (
                params.clone(),
                recipe.clone(),
                RecipeMode::Signed,
                legacy_first_byte,
            )
        } else {
            #[cfg(windows)]
            {
                let params = handoff.esptool.as_ref().ok_or_else(invalid)?;
                legacy_esptool::require_official_tool(tool, &handoff.tool_id)?;
                let recipe = legacy_esptool::fixed_recipe();
                let params = SerialToolRecipeParams {
                    recipe_id: recipe.id.clone(),
                    source_ref: params.source_ref.clone(),
                    offset: params.offset,
                    confirmed_erase_start: params.confirmed_erase_start,
                    confirmed_erase_end: params.confirmed_erase_end,
                };
                (
                    params,
                    recipe,
                    RecipeMode::LegacyEsptool,
                    Some(crate::reference_esptool::INTEL_HEX_MARKER),
                )
            }
            #[cfg(not(windows))]
            return Err(invalid());
        };
        let check = || {
            if cancel.load(Ordering::Acquire) {
                return Err(cancelled());
            }
            if Instant::now() >= deadline {
                return Err(tool_deadline());
            }
            Ok(())
        };
        let legacy_source = mode
            .is_legacy_esptool()
            .then(|| files.open_tool_firmware(&params.source_ref, actor, check))
            .transpose()?;
        let declared_length = match &legacy_source {
            Some(source) => source.len(),
            None => files.tool_firmware_length(&params.source_ref, actor)?,
        };
        let (length, erase_end) = checked_range(&params, &recipe, declared_length)?;
        let firmware_size = FirmwareSize::checked(
            length,
            tool.serial_recipe_padding_alignment(&recipe),
            params.offset,
            erase_end,
        )?;
        let mut source = match legacy_source {
            Some(source) => source,
            None => files.open_tool_firmware(&params.source_ref, actor, check)?,
        };
        check_firmware_first_byte(
            &mut source,
            recipe.reject_firmware_first_byte,
            legacy_first_byte,
        )?;
        let mut directory = tempfile::Builder::new();
        directory.prefix(if mode.is_legacy_esptool() {
            "esptool-"
        } else {
            "serial-tool-"
        });
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        {
            use std::os::unix::fs::PermissionsExt;
            directory.permissions(std::fs::Permissions::from_mode(0o700));
        }
        let directory = directory.tempdir_in(profile).map_err(staging)?;
        let (files, firmware_sha256) = ToolFiles::stage(
            tool,
            &recipe,
            mode,
            &mut source,
            firmware_size,
            directory.path(),
            check,
        )?;
        probe_version(&files, &recipe, mode, directory.path(), deadline, cancel)?;

        Ok(Self {
            receipt: SerialToolRecipeResult {
                package_id: handoff.package_id.clone(),
                archive_sha256: handoff.archive_sha256.clone(),
                recipe_id: recipe.id.clone(),
                tool_id: recipe.tool_id.clone(),
                tool_version: tool.version().to_owned(),
                source_ref: params.source_ref,
                firmware_sha256,
                offset: params.offset,
                byte_length: length,
                erase_start: params.offset,
                erase_end,
                process_started: false,
                write_verified: false,
                reopen_error_code: None,
            },
            staged_firmware_length: firmware_size.staged,
            recipe,
            mode,
            files,
            directory,
        })
    }

    pub(super) fn matches_device(&self, device: &DeviceFingerprint) -> bool {
        self.mode.is_legacy_esptool() || self.recipe.matches_serial_device(device)
    }

    pub(super) fn receipt(&self) -> SerialToolRecipeResult {
        self.receipt.clone()
    }

    pub(super) fn legacy_esptool_receipt(&self) -> Option<EsptoolFlashResult> {
        self.mode.is_legacy_esptool().then(|| {
            let receipt = &self.receipt;
            EsptoolFlashResult {
                source_ref: receipt.source_ref.clone(),
                firmware_sha256: receipt.firmware_sha256.clone(),
                offset: receipt.offset,
                byte_length: receipt.byte_length,
                erase_start: receipt.erase_start,
                erase_end: receipt.erase_end,
                process_started: receipt.process_started,
                write_verified: receipt.write_verified,
                reopen_error_code: receipt.reopen_error_code.clone(),
            }
        })
    }

    fn write_arguments(&self, locator: &str) -> Vec<OsString> {
        #[cfg(windows)]
        let locator = locator.strip_prefix(r"\\.\").unwrap_or(locator);
        self.recipe
            .write_arguments
            .iter()
            .map(|arg| match arg {
                NodeSerialToolArgument::Literal { value } => OsString::from(value),
                NodeSerialToolArgument::SerialPort => locator.into(),
                NodeSerialToolArgument::OffsetHex => format!("0x{:x}", self.receipt.offset).into(),
                NodeSerialToolArgument::ConfigurationFile => self.files.config.as_os_str().into(),
                NodeSerialToolArgument::FirmwareFileName => self.files.firmware_name(),
                NodeSerialToolArgument::FirmwareFile { prefix, suffix } => {
                    let mut value = OsString::from(prefix);
                    value.push(&self.files.firmware);
                    value.push(suffix);
                    value
                }
            })
            .collect()
    }

    pub(super) fn run(
        &mut self,
        locator: &str,
        deadline: Instant,
        cancel: &AtomicBool,
        mut progress: impl FnMut(u64),
    ) -> HostResult<u32> {
        let args = self.write_arguments(locator);
        let args = args.iter().map(OsString::as_os_str).collect::<Vec<_>>();
        let verified_line = verification_line(&self.recipe, self.staged_firmware_length)?;
        let mut lines = Lines::default();
        let mut verified = false;
        let mut percent = 0;
        let result = self.files.run(
            self.directory.path(),
            &args,
            &mut |event| match event {
                ToolOutput::Started => {
                    self.receipt.process_started = true;
                    progress(0);
                }
                ToolOutput::Bytes(bytes) => {
                    let mut observe_progress = |line: &[u8]| {
                        if let Some(current) = recipe_progress(
                            &self.recipe.progress,
                            self.mode,
                            line,
                            self.receipt.offset,
                            self.staged_firmware_length,
                        ) && current > percent
                        {
                            percent = current;
                            progress(current);
                        }
                    };
                    lines.push(bytes, |line| {
                        verified |= line == verified_line.as_bytes();
                        observe_progress(line);
                    });
                    // 部分工具向管道逐步追加进度条，换行只在阶段结束时出现。
                    if matches!(
                        self.recipe.progress,
                        NodeSerialToolProgress::AsciiBar { .. }
                            | NodeSerialToolProgress::DelimitedPercent { .. }
                    ) && let Some(partial) = lines.finish()
                    {
                        observe_progress(partial);
                    }
                }
            },
            deadline,
            cancel,
        );
        if !self.mode.is_legacy_esptool() {
            verified |= lines
                .finish()
                .is_some_and(|line| line == verified_line.as_bytes());
        }
        if matches!(result, Ok(0)) && verified {
            self.receipt.write_verified = true;
            progress(100);
        }
        result
    }
}

fn checked_range(
    params: &SerialToolRecipeParams,
    recipe: &NodeSerialToolRecipe,
    declared_length: u64,
) -> HostResult<(u32, u32)> {
    let length = u32::try_from(declared_length).map_err(|_| invalid())?;
    let erase_end = params
        .offset
        .checked_add(length)
        .and_then(|end| end.checked_next_multiple_of(recipe.sector_size))
        .ok_or_else(invalid)?;
    if length == 0
        || !params.offset.is_multiple_of(recipe.sector_size)
        || (params.offset != 0
            && !recipe
                .write_arguments
                .contains(&NodeSerialToolArgument::OffsetHex))
        || erase_end > recipe.address_limit
        || params.confirmed_erase_start != params.offset
        || params.confirmed_erase_end != erase_end
    {
        return Err(invalid());
    }
    Ok((length, erase_end))
}

#[derive(Clone, Copy)]
struct FirmwareSize {
    source: u32,
    staged: u32,
}

impl FirmwareSize {
    fn checked(source: u32, alignment: u32, offset: u32, erase_end: u32) -> HostResult<Self> {
        let staged = source
            .checked_next_multiple_of(alignment)
            .ok_or_else(invalid)?;
        if offset.checked_add(staged).is_none_or(|end| end > erase_end) {
            return Err(invalid());
        }
        Ok(Self { source, staged })
    }

    fn padding(self) -> usize {
        (self.staged - self.source) as usize
    }
}

fn probe_version(
    files: &ToolFiles,
    recipe: &NodeSerialToolRecipe,
    mode: RecipeMode,
    directory: &Path,
    deadline: Instant,
    cancel: &AtomicBool,
) -> HostResult<()> {
    let probe = recipe
        .probe_arguments
        .iter()
        .map(OsStr::new)
        .collect::<Vec<_>>();
    let expected = recipe.probe_output_line.as_bytes();
    let mut confirmed = false;
    let mut lines = Lines::default();
    let exit = files.run(
        directory,
        &probe,
        &mut |event| {
            if let ToolOutput::Bytes(bytes) = event {
                lines.push(bytes, |line| confirmed |= line == expected);
            }
        },
        deadline,
        cancel,
    )?;
    if !mode.is_legacy_esptool() {
        confirmed |= lines.finish() == Some(expected);
    }
    if exit == 0 && confirmed {
        return Ok(());
    }
    #[cfg(windows)]
    if mode.is_legacy_esptool() {
        return Err(legacy_esptool::wrong_tool());
    }
    Err(HostError::new(
        "TOOL_VERSION_MISMATCH",
        "The signed tool version probe did not match",
    ))
}

#[cfg(windows)]
struct ToolFiles {
    executable: PathBuf,
    firmware: PathBuf,
    config: PathBuf,
    environment: Vec<u16>,
    _locked: Vec<File>,
}

#[cfg(windows)]
impl ToolFiles {
    fn stage(
        tool: &VerifiedExternalTool,
        recipe: &NodeSerialToolRecipe,
        mode: RecipeMode,
        source: &mut FixedFile,
        firmware_size: FirmwareSize,
        directory: &Path,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<(Self, Digest)> {
        let executable = if mode.is_legacy_esptool() {
            directory.join("esptool.exe")
        } else {
            let executable = directory.join(tool.path().file_name().ok_or_else(invalid)?);
            if !executable
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
            {
                return Err(HostError::new(
                    "UNSUPPORTED_CAPABILITY",
                    "The signed tool requires a Windows executable",
                ));
            }
            executable
        };
        let firmware = directory.join(FIRMWARE);
        let config = directory.join(if mode.is_legacy_esptool() {
            "esptool.cfg"
        } else {
            CONFIGURATION
        });
        let pinned = stage_verified_file(
            tool.path(),
            tool.size().get(),
            tool.sha256(),
            &executable,
            &check,
        )
        .map_err(|error| {
            if mode.is_legacy_esptool() && error.code == "INTEGRITY_FAILED" {
                legacy_esptool::wrong_tool()
            } else {
                error
            }
        })?;
        let mut output = File::create(&firmware).map_err(staging)?;
        let digest = write_firmware(
            source,
            &mut output,
            firmware_size.source,
            firmware_size.padding(),
            &check,
        )?
        .source;
        drop(output);
        let mut locked = vec![pinned, lock(&firmware)?];
        if let Some(id) = &recipe.configuration_resource {
            let (path, proof) = tool.configuration_resource(id)?;
            let size = proof.size.get();
            if size == 0 || size > MAX_CONFIGURATION_BYTES {
                return Err(invalid());
            }
            locked.push(stage_verified_file(
                &path,
                size,
                &proof.sha256,
                &config,
                &check,
            )?);
        }
        let config_env = if let Some(settings) = &recipe.configuration {
            fs::write(&config, &settings.content).map_err(staging)?;
            locked.push(lock(&config)?);
            Some((settings.environment_variable.as_str(), config.as_path()))
        } else {
            None
        };
        Ok((
            Self {
                executable,
                firmware,
                environment: tool_environment(directory, config_env)?,
                config,
                _locked: locked,
            },
            digest,
        ))
    }

    fn firmware_name(&self) -> OsString {
        FIRMWARE.into()
    }

    fn run(
        &self,
        _directory: &Path,
        args: &[&OsStr],
        observe: &mut dyn FnMut(ToolOutput<'_>),
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<u32> {
        run_observed_tool(
            &self.executable,
            args,
            Some(ObservedOutput {
                environment: &self.environment,
                observe,
            }),
            deadline,
            cancel,
        )
    }
}

fn verification_line(recipe: &NodeSerialToolRecipe, length: u32) -> HostResult<String> {
    if let Some(bytes) = &recipe.verified_output_bytes {
        let suffix = if length == 1 {
            &bytes.singular_suffix
        } else {
            &bytes.plural_suffix
        };
        return Ok(format!("{}{length}{suffix}", bytes.prefix));
    }
    recipe.verified_output_line.clone().ok_or_else(invalid)
}

fn recipe_progress(
    syntax: &NodeSerialToolProgress,
    mode: RecipeMode,
    line: &[u8],
    offset: u32,
    length: u32,
) -> Option<u64> {
    match mode {
        RecipeMode::Signed => read_progress(syntax, line, offset, length),
        #[cfg(windows)]
        RecipeMode::LegacyEsptool => legacy_esptool::read_progress(line, offset, length),
    }
}

fn read_progress(
    syntax: &NodeSerialToolProgress,
    line: &[u8],
    offset: u32,
    length: u32,
) -> Option<u64> {
    match syntax {
        NodeSerialToolProgress::HexAddress { prefix } => {
            let digits = line.strip_prefix(prefix.as_bytes())?;
            let end = digits
                .iter()
                .take_while(|byte| byte.is_ascii_hexdigit())
                .count();
            hex_address_progress(&digits[..end], offset, length)
        }
        NodeSerialToolProgress::Percent { prefix } => {
            parse_percent(line.strip_prefix(prefix.as_bytes())?.strip_suffix(b"%")?)
        }
        NodeSerialToolProgress::DelimitedPercent { prefix, delimiter } => {
            let body = line.strip_prefix(prefix.as_bytes())?;
            let delimiter = delimiter.as_bytes();
            let split = body
                .windows(delimiter.len())
                .position(|part| part == delimiter)?;
            let percent = &body[split + delimiter.len()..];
            let end = percent.iter().position(|&byte| byte == b'%')?;
            let trailing = &percent[end + 1..];
            if trailing
                .first()
                .is_some_and(|byte| !byte.is_ascii_whitespace())
            {
                return None;
            }
            parse_percent(&percent[..end])
        }
        NodeSerialToolProgress::AsciiBar { prefix, width } => {
            let bar = line.strip_prefix(prefix.as_bytes())?;
            let filled = bar.iter().take_while(|byte| **byte == b'#').count();
            let tail = &bar[filled..];
            let width = usize::from(*width);
            (width > 0 && filled <= width && (tail.is_empty() || tail.starts_with(b" |")))
                .then(|| ((filled * 100 / width) as u64).min(99))
        }
    }
}

fn hex_address_progress(digits: &[u8], offset: u32, length: u32) -> Option<u64> {
    let address = u32::from_str_radix(std::str::from_utf8(digits).ok()?, 16).ok()?;
    let completed = address.checked_sub(offset)?;
    (completed <= length.saturating_add(3))
        .then(|| (u64::from(completed) * 100 / u64::from(length)).min(99))
}

fn parse_percent(digits: &[u8]) -> Option<u64> {
    if digits.len() > 3 || !digits.iter().all(u8::is_ascii_digit) {
        return None;
    }
    let percent = std::str::from_utf8(digits).ok()?.parse::<u64>().ok()?;
    (percent <= 100).then(|| percent.min(99))
}

#[cfg(any(windows, target_os = "macos"))]
pub(super) fn stage_verified_file(
    source: &Path,
    size: u64,
    digest: &Digest,
    destination: &Path,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<File> {
    #[cfg(target_os = "macos")]
    use std::os::unix::fs::OpenOptionsExt;
    #[cfg(windows)]
    let input = File::open(source).map_err(staging)?;
    #[cfg(target_os = "macos")]
    let input = macos::open_regular(source)?;
    let mut input = input.take(size + 1);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(target_os = "macos")]
    options.mode(0o600);
    let mut output = options.open(destination).map_err(staging)?;
    let mut buffer = vec![0; 64 * 1024];
    loop {
        check()?;
        let count = input.read(&mut buffer).map_err(staging)?;
        if count == 0 {
            break;
        }
        output.write_all(&buffer[..count]).map_err(staging)?;
    }
    drop(output);

    #[cfg(windows)]
    let mut pinned = lock(destination)?;
    #[cfg(target_os = "macos")]
    let mut pinned = macos::open_regular(destination)?;
    check_staged_file(&mut pinned, size, digest, check)?;
    Ok(pinned)
}

#[cfg(any(windows, target_os = "macos"))]
fn check_staged_file(
    file: &mut File,
    size: u64,
    digest: &Digest,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<()> {
    if &staged_file_digest(file, size, check)? != digest {
        return Err(staged_integrity_error());
    }
    Ok(())
}

#[cfg(any(windows, target_os = "macos"))]
fn staged_file_digest(
    file: &mut File,
    size: u64,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<Digest> {
    let mut hash = Sha256::new();
    let mut image = file.take(size + 1);
    let mut buffer = vec![0; 64 * 1024];
    let mut total = 0;
    loop {
        check()?;
        let count = image.read(&mut buffer).map_err(staging)?;
        if count == 0 {
            break;
        }
        total += count as u64;
        hash.update(&buffer[..count]);
    }
    if total != size {
        return Err(staged_integrity_error());
    }
    hex_digest(hash.finalize())
}

#[cfg(any(windows, target_os = "macos"))]
fn staged_integrity_error() -> HostError {
    HostError::new(
        "INTEGRITY_FAILED",
        "The staged tool input does not match its verified file",
    )
}

#[cfg(any(windows, target_os = "linux"))]
pub(super) fn readback_digest(
    path: &Path,
    length: u32,
    check: impl Fn() -> HostResult<()>,
    unverified: impl Fn() -> HostError,
) -> HostResult<Digest> {
    #[cfg(windows)]
    let file = lock(path).map_err(|_| unverified())?;
    #[cfg(target_os = "linux")]
    let file = {
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
            .map_err(|_| unverified())?
    };
    let metadata = file.metadata().map_err(|_| unverified())?;
    if !metadata.is_file() || metadata.len() != u64::from(length) {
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

fn check_firmware_first_byte(
    source: &mut FixedFile,
    rejected: Option<u8>,
    legacy_rejected: Option<u8>,
) -> HostResult<()> {
    if rejected.is_none() && legacy_rejected.is_none() {
        return Ok(());
    }
    let first = source.read_chunk(0, 1)?;
    if legacy_rejected.is_some_and(|byte| first == [byte]) {
        return Err(crate::reference_esptool::legacy_binary_required());
    }
    if rejected.is_some_and(|byte| first == [byte]) {
        return Err(HostError::new(
            "FIRMWARE_FORMAT_UNSUPPORTED",
            "Choose a firmware file accepted by this recipe",
        ));
    }
    Ok(())
}

#[cfg(windows)]
pub(super) fn stage_firmware(
    source: &mut FixedFile,
    firmware: &Path,
    length: u32,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<Digest> {
    let mut output = File::create(firmware).map_err(staging)?;
    Ok(write_firmware(source, &mut output, length, 0, check)?.source)
}

pub(super) struct FirmwareDigests {
    pub(super) source: Digest,
    #[cfg(target_os = "macos")]
    staged: Digest,
}

pub(super) fn write_firmware(
    source: &mut FixedFile,
    output: &mut File,
    length: u32,
    padding: usize,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<FirmwareDigests> {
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
    #[cfg(target_os = "macos")]
    let mut padded_hash = (padding != 0).then(|| hash.clone());
    if padding != 0 {
        check()?;
        const ERASED_BYTES: [u8; MAX_FIRMWARE_PADDING_ALIGNMENT as usize] =
            [0xff; MAX_FIRMWARE_PADDING_ALIGNMENT as usize];
        let bytes = ERASED_BYTES.get(..padding).ok_or_else(invalid)?;
        output.write_all(bytes).map_err(staging)?;
        #[cfg(target_os = "macos")]
        if let Some(padded_hash) = &mut padded_hash {
            padded_hash.update(bytes);
        }
    }
    let source = hex_digest(hash.finalize())?;
    Ok(FirmwareDigests {
        #[cfg(target_os = "macos")]
        staged: padded_hash
            .map_or_else(|| Ok(source.clone()), |hash| hex_digest(hash.finalize()))?,
        source,
    })
}

#[cfg(windows)]
pub(super) fn tool_environment(
    directory: &Path,
    config: Option<(&str, &Path)>,
) -> HostResult<Vec<u16>> {
    let mut root = [0u16; 260];
    let length = unsafe { GetWindowsDirectoryW(root.as_mut_ptr(), root.len() as u32) } as usize;
    if length == 0 || length >= root.len() {
        return Err(staging(std::io::Error::last_os_error()));
    }
    let mut variables = Vec::new();
    // 环境只继承 Windows 系统路径，配置、临时目录及输出编码均由本次配方确定。
    let mut entries = vec![
        ("NO_COLOR", vec![49]),
        ("PYTHONIOENCODING", "utf-8".encode_utf16().collect()),
        ("SystemRoot", root[..length].to_vec()),
        ("TEMP", directory.as_os_str().encode_wide().collect()),
        ("TMP", directory.as_os_str().encode_wide().collect()),
    ];
    if let Some((name, path)) = config {
        entries.push((name, path.as_os_str().encode_wide().collect()));
    }
    entries.sort_unstable_by_key(|(name, _)| name.to_ascii_uppercase());
    for (name, value) in entries {
        variables.extend(name.encode_utf16());
        variables.push(61);
        variables.extend(value);
        variables.push(0);
    }
    variables.push(0);
    Ok(variables)
}

#[derive(Default)]
pub(super) struct Lines {
    bytes: Vec<u8>,
    too_long: bool,
}

impl Lines {
    fn finish(&self) -> Option<&[u8]> {
        (!self.too_long && !self.bytes.is_empty()).then(|| self.bytes.trim_ascii())
    }

    pub(super) fn push(&mut self, bytes: &[u8], mut observe: impl FnMut(&[u8])) {
        for &byte in bytes {
            if matches!(byte, b'\r' | b'\n') {
                if let Some(line) = self.finish() {
                    observe(line);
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

#[cfg(windows)]
pub(super) fn lock(path: &Path) -> HostResult<File> {
    OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(path)
        .map_err(staging)
}

pub(super) fn hex_digest(bytes: impl std::fmt::LowerHex) -> HostResult<Digest> {
    Digest::try_from(format!("{bytes:x}").as_str()).map_err(|_| invalid())
}

pub(super) fn staging(_error: std::io::Error) -> HostError {
    HostError::new(
        "TOOL_STAGING_FAILED",
        "Cannot stage the verified tool inputs",
    )
}

#[cfg(all(test, windows))]
mod tests;

#[cfg(test)]
mod firmware_size_tests {
    use super::FirmwareSize;

    #[test]
    fn padding_stays_inside_the_confirmed_erase_range() {
        let partial = FirmwareSize::checked(17, 16, 1024, 1056).unwrap();
        assert_eq!(
            (partial.source, partial.staged, partial.padding()),
            (17, 32, 15)
        );
        let aligned = FirmwareSize::checked(16, 16, 1024, 1040).unwrap();
        assert_eq!(
            (aligned.source, aligned.staged, aligned.padding()),
            (16, 16, 0)
        );
        assert!(FirmwareSize::checked(17, 16, 1024, 1041).is_err());
        assert!(FirmwareSize::checked(u32::MAX, 16, 0, u32::MAX).is_err());
        assert!(FirmwareSize::checked(16, 16, u32::MAX - 8, u32::MAX).is_err());
    }
}
