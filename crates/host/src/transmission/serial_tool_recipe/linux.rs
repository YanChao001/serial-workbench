use super::{MAX_CONFIGURATION_BYTES, invalid, staging, write_firmware};
use crate::{
    files::FixedFile,
    linux_exec_image::{self, SnapshotFailure},
    linux_tool_owner::ToolCommand,
    node_packages::VerifiedExternalTool,
    tool_process::ToolOutput,
};
use serial_workbench_core::{Digest, HostError, HostResult, NodeSerialToolRecipe};
use std::{
    ffi::{OsStr, OsString},
    fs::File,
    io::Write,
    os::{fd::AsRawFd, unix::fs::FileExt},
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Instant,
};

pub(super) struct ToolFiles {
    executable: File,
    name: OsString,
    pub(super) firmware: PathBuf,
    pub(super) config: PathBuf,
    inputs: Vec<File>,
    environment: Vec<(String, OsString)>,
}

impl ToolFiles {
    pub(super) fn stage(
        tool: &VerifiedExternalTool,
        recipe: &NodeSerialToolRecipe,
        source: &mut FixedFile,
        length: u32,
        directory: &Path,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<(Self, Digest)> {
        let executable = linux_exec_image::verified_copy(
            &File::open(tool.path()).map_err(staging)?,
            tool.size().get(),
            tool.sha256(),
            c"serial-workbench-tool",
            true,
            &check,
        )
        .map_err(snapshot_error)?;
        let mut format = [0; 4];
        if executable.read_at(&mut format, 0).map_err(staging)? != format.len()
            || &format != b"\x7fELF"
        {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "The signed tool requires a Linux ELF executable",
            ));
        }
        let mut firmware_file =
            linux_exec_image::create(c"serial-workbench-firmware").map_err(staging)?;
        let digest = write_firmware(source, &mut firmware_file, length, &check)?;
        linux_exec_image::seal_data(&firmware_file).map_err(staging)?;
        let firmware = file_path(&firmware_file);
        let mut inputs = vec![firmware_file];
        let mut environment = vec![
            ("LC_ALL".into(), "C".into()),
            ("NO_COLOR".into(), "1".into()),
            ("PYTHONIOENCODING".into(), "utf-8".into()),
            ("TMPDIR".into(), directory.as_os_str().into()),
        ];
        let config_file = if let Some(id) = &recipe.configuration_resource {
            let (path, proof) = tool.configuration_resource(id)?;
            let size = proof.size.get();
            if size == 0 || size > MAX_CONFIGURATION_BYTES {
                return Err(invalid());
            }
            Some(
                linux_exec_image::verified_copy(
                    &File::open(path).map_err(staging)?,
                    size,
                    &proof.sha256,
                    c"serial-workbench-tool-config",
                    false,
                    &check,
                )
                .map_err(snapshot_error)?,
            )
        } else if let Some(settings) = &recipe.configuration {
            let mut file =
                linux_exec_image::create(c"serial-workbench-tool-config").map_err(staging)?;
            file.write_all(settings.content.as_bytes())
                .map_err(staging)?;
            linux_exec_image::seal_data(&file).map_err(staging)?;
            environment.push((
                settings.environment_variable.clone(),
                file_path(&file).into(),
            ));
            Some(file)
        } else {
            None
        };
        let config = config_file.as_ref().map(file_path).unwrap_or_default();
        inputs.extend(config_file);
        Ok((
            Self {
                executable,
                name: tool.path().file_name().ok_or_else(invalid)?.into(),
                firmware,
                config,
                inputs,
                environment,
            },
            digest,
        ))
    }

    pub(super) fn firmware_name(&self) -> OsString {
        // Linux 沿用稳定的 ASCII 参数，文件内容由封存描述符固定。
        self.firmware.as_os_str().into()
    }

    pub(super) fn run(
        &self,
        directory: &Path,
        args: &[&OsStr],
        observe: &mut dyn FnMut(ToolOutput<'_>),
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<u32> {
        ToolCommand {
            image: &self.executable,
            name: &self.name,
            directory,
            inputs: &self.inputs,
            environment: &self.environment,
        }
        .run(args, observe, deadline, cancel)
    }
}

fn file_path(file: &File) -> PathBuf {
    format!("/proc/self/fd/{}", file.as_raw_fd()).into()
}

fn snapshot_error(error: SnapshotFailure) -> HostError {
    match error {
        SnapshotFailure::Stop(error) => error,
        SnapshotFailure::Size | SnapshotFailure::Digest => HostError::new(
            "INTEGRITY_FAILED",
            "The staged tool input does not match its signed file",
        ),
        _ => staging(std::io::Error::other("cannot seal the tool input")),
    }
}
