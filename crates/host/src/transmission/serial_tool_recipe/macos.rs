use super::{
    FirmwareSize, MAX_CONFIGURATION_BYTES, RecipeMode, check_staged_file, invalid,
    stage_verified_file, staged_integrity_error, staging, write_firmware,
};
use crate::{
    files::FixedFile,
    files::references::file_identity,
    macos_tool_image, macos_tool_owner,
    node_packages::VerifiedExternalTool,
    tool_process::{ToolOutput, stop_reason},
};
use serial_workbench_core::{Digest, HostError, HostResult, NodeSerialToolRecipe};
use std::{
    ffi::{OsStr, OsString},
    fs::{File, OpenOptions, Permissions},
    io::Seek,
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Instant,
};

pub(super) struct ToolFiles {
    executable: StagedInput,
    cdhash: [u8; 20],
    pub(super) firmware: PathBuf,
    pub(super) config: PathBuf,
    inputs: Vec<StagedInput>,
}

const FIRMWARE: &str = "firmware.bin";

impl ToolFiles {
    pub(super) fn stage(
        tool: &VerifiedExternalTool,
        recipe: &NodeSerialToolRecipe,
        _mode: RecipeMode,
        source: &mut FixedFile,
        firmware_size: FirmwareSize,
        directory: &Path,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<(Self, Digest)> {
        if recipe.configuration.is_some() {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "The macOS tool requires a configuration file in the signed package",
            ));
        }
        let executable_directory = directory.join("bin");
        std::fs::create_dir(&executable_directory).map_err(staging)?;
        // Tools such as AVRDUDE derive their version banner from the executable name.
        let image_path = executable_directory.join(tool.path().file_name().ok_or_else(invalid)?);
        let image_size = tool.size().get();
        let mut image =
            stage_verified_file(tool.path(), image_size, tool.sha256(), &image_path, &check)?;
        image.rewind().map_err(staging)?;
        let cdhash = macos_tool_image::signed_cdhash(&mut image).map_err(|_| {
            HostError::new(
                "INTEGRITY_FAILED",
                "The staged Mach-O does not meet the signed tool policy",
            )
        })?;
        let executable =
            StagedInput::new(image_path, &image, image_size, tool.sha256().clone(), 0o500)?;

        let firmware = directory.join(FIRMWARE);
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&firmware)
            .map_err(staging)?;
        let digests = write_firmware(
            source,
            &mut output,
            firmware_size.source,
            firmware_size.padding(),
            &check,
        )?;
        drop(output);
        let mut firmware_file = open_regular(&firmware)?;
        let firmware_size = u64::from(firmware_size.staged);
        check_staged_file(&mut firmware_file, firmware_size, &digests.staged, &check)?;
        let mut inputs = vec![StagedInput::new(
            firmware.clone(),
            &firmware_file,
            firmware_size,
            digests.staged,
            0o400,
        )?];

        let config = if let Some(id) = &recipe.configuration_resource {
            let (source, proof) = tool.configuration_resource(id)?;
            let size = proof.size.get();
            if size == 0 || size > MAX_CONFIGURATION_BYTES {
                return Err(invalid());
            }
            let path = directory.join("tool.cfg");
            let file = stage_verified_file(&source, size, &proof.sha256, &path, &check)?;
            inputs.push(StagedInput::new(
                path.clone(),
                &file,
                size,
                proof.sha256.clone(),
                0o400,
            )?);
            path
        } else {
            PathBuf::new()
        };

        Ok((
            Self {
                executable,
                cdhash,
                firmware,
                config,
                inputs,
            },
            digests.source,
        ))
    }

    pub(super) fn firmware_name(&self) -> OsString {
        FIRMWARE.into()
    }

    pub(super) fn run(
        &self,
        directory: &Path,
        args: &[&OsStr],
        observe: &mut dyn FnMut(ToolOutput<'_>),
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<u32> {
        let check = || stop_reason(deadline, cancel).map_or(Ok(()), Err);
        self.executable.verify(check)?;
        for input in &self.inputs {
            input.verify(check)?;
        }
        macos_tool_owner::run(
            &self.executable.path,
            &self.cdhash,
            directory,
            args,
            observe,
            deadline,
            cancel,
        )
    }
}

struct StagedInput {
    path: PathBuf,
    identity: String,
    size: u64,
    digest: Digest,
}

impl StagedInput {
    fn new(
        path: PathBuf,
        file: &File,
        size: u64,
        digest: Digest,
        permissions: u32,
    ) -> HostResult<Self> {
        file.set_permissions(Permissions::from_mode(permissions))
            .map_err(staging)?;
        let identity = file_identity(file)?;
        Ok(Self {
            path,
            identity,
            size,
            digest,
        })
    }

    fn verify(&self, check: impl Fn() -> HostResult<()>) -> HostResult<()> {
        let mut file = open_regular(&self.path)?;
        if file_identity(&file)? != self.identity {
            return Err(staged_integrity_error());
        }
        check_staged_file(&mut file, self.size, &self.digest, check)
    }
}

pub(super) fn open_regular(path: &Path) -> HostResult<File> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(staging)?;
    if !file.metadata().map_err(staging)?.is_file() {
        return Err(staged_integrity_error());
    }
    Ok(file)
}
