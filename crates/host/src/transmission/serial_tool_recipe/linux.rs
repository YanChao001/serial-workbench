use super::{FirmwareSize, MAX_CONFIGURATION_BYTES, RecipeMode, invalid, staging, write_firmware};
use crate::{
    files::FixedFile,
    linux_exec_image::{self, tool_snapshot_error as snapshot_error},
    linux_tool_owner::{NAMED_TOOL_IMAGE, NamedImageProof, ToolCommand, ToolImage},
    node_packages::VerifiedExternalTool,
    tool_process::ToolOutput,
};
use serial_workbench_core::{
    Digest, HostError, HostResult, NodeLinuxToolLaunch, NodeSerialToolRecipe,
};
use std::{
    ffi::{OsStr, OsString},
    fs::{File, OpenOptions},
    io::Write,
    os::{
        fd::AsRawFd,
        unix::fs::{FileExt, MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Instant,
};

pub(super) struct ToolFiles {
    executable: File,
    named_image: Option<NamedImageProof>,
    name: OsString,
    pub(super) firmware: PathBuf,
    pub(super) config: PathBuf,
    named_config: Option<NamedConfiguration>,
    inputs: Vec<File>,
    environment: Vec<(String, OsString)>,
}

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
        let image = File::open(tool.path()).map_err(staging)?;
        let named_image = tool.linux_launch().map(|launch| match launch {
            NodeLinuxToolLaunch::NamedImage => NamedImageProof {
                size: tool.size().get(),
                sha256: tool.sha256().clone(),
            },
        });
        let executable = if let Some(proof) = &named_image {
            let path = directory.join(NAMED_TOOL_IMAGE);
            let created =
                copy_named_input(&image, proof.size, &proof.sha256, &path, 0o500, &check)?;
            let file = open_named_input(&path)?;
            let opened = file.metadata().map_err(|_| integrity_failed())?;
            if (created.dev(), created.ino()) != (opened.dev(), opened.ino()) {
                return Err(integrity_failed());
            }
            file
        } else {
            linux_exec_image::verified_copy(
                &image,
                tool.size().get(),
                tool.sha256(),
                c"serial-workbench-tool",
                &check,
            )
            .map_err(snapshot_error)?
        };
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
        let digest = write_firmware(
            source,
            &mut firmware_file,
            firmware_size.source,
            firmware_size.padding(),
            &check,
        )?
        .source;
        linux_exec_image::seal_data(&firmware_file).map_err(staging)?;
        let firmware = file_path(&firmware_file);
        let mut inputs = vec![firmware_file];
        let mut environment = vec![
            ("LC_ALL".into(), "C".into()),
            ("NO_COLOR".into(), "1".into()),
            ("PYTHONIOENCODING".into(), "utf-8".into()),
            ("TMPDIR".into(), directory.as_os_str().into()),
        ];
        let mut named_config = None;
        let config = if let Some(id) = &recipe.configuration_resource {
            let (path, proof) = tool.configuration_resource(id)?;
            let size = proof.size.get();
            if size == 0 || size > MAX_CONFIGURATION_BYTES {
                return Err(invalid());
            }
            let config = NamedConfiguration::stage(
                &File::open(path).map_err(staging)?,
                size,
                &proof.sha256,
                directory,
                &check,
            )?;
            let path = config.path.clone();
            named_config = Some(config);
            path
        } else if let Some(settings) = &recipe.configuration {
            let mut file =
                linux_exec_image::create(c"serial-workbench-tool-config").map_err(staging)?;
            file.write_all(settings.content.as_bytes())
                .map_err(staging)?;
            linux_exec_image::seal_data(&file).map_err(staging)?;
            let path = file_path(&file);
            environment.push((settings.environment_variable.clone(), path.clone().into()));
            inputs.push(file);
            path
        } else {
            PathBuf::new()
        };
        Ok((
            Self {
                executable,
                named_image,
                name: tool.path().file_name().ok_or_else(invalid)?.into(),
                firmware,
                config,
                named_config,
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
        if let Some(config) = &self.named_config {
            config.verify(|| {
                crate::tool_process::stop_reason(deadline, cancel).map_or(Ok(()), Err)
            })?;
        }
        let image = match &self.named_image {
            Some(proof) => ToolImage::Named {
                file: &self.executable,
                proof,
            },
            None => ToolImage::Sealed(&self.executable),
        };
        ToolCommand {
            image,
            name: &self.name,
            directory,
            inputs: &self.inputs,
            reservation: None,
            environment: &self.environment,
        }
        .run(args, observe, deadline, cancel)
    }
}

struct NamedConfiguration {
    path: PathBuf,
    size: u64,
    sha256: Digest,
    identity: (u64, u64),
}

impl NamedConfiguration {
    fn stage(
        source: &File,
        size: u64,
        sha256: &Digest,
        directory: &Path,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<Self> {
        // AVRDUDE resolves -C with realpath before opening it. Keep a regular file
        // in the Host's private staging directory for programs using this convention.
        let path = directory.join("tool.cfg");
        let metadata = copy_named_input(source, size, sha256, &path, 0o400, check)?;
        Ok(Self {
            path,
            size,
            sha256: sha256.clone(),
            identity: (metadata.dev(), metadata.ino()),
        })
    }

    fn verify(&self, check: impl Fn() -> HostResult<()>) -> HostResult<()> {
        let input = open_named_input(&self.path)?;
        let metadata = input.metadata().map_err(|_| integrity_failed())?;
        if !metadata.is_file()
            || (metadata.dev(), metadata.ino()) != self.identity
            || metadata.mode() & 0o777 != 0o400
            || metadata.len() != self.size
        {
            return Err(integrity_failed());
        }
        linux_exec_image::copy_verified(
            &input,
            self.size,
            &self.sha256,
            &mut std::io::sink(),
            check,
        )
        .map_err(snapshot_error)
    }
}

fn copy_named_input(
    source: &File,
    size: u64,
    sha256: &Digest,
    path: &Path,
    mode: u32,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<std::fs::Metadata> {
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(mode)
        .open(path)
        .map_err(staging)?;
    linux_exec_image::copy_verified(source, size, sha256, &mut output, check)
        .map_err(snapshot_error)?;
    output.metadata().map_err(staging)
}

fn open_named_input(path: &Path) -> HostResult<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| integrity_failed())
}

fn file_path(file: &File) -> PathBuf {
    format!("/proc/self/fd/{}", file.as_raw_fd()).into()
}

fn integrity_failed() -> HostError {
    HostError::new(
        "INTEGRITY_FAILED",
        "The staged tool input does not match its signed file",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest as _, Sha256};
    use std::{fs, os::unix::fs::PermissionsExt};

    #[test]
    fn named_configuration_is_canonical_and_rejects_modified_or_replaced_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let contents = b"signed tool configuration";
        let mut source = tempfile::tempfile().unwrap();
        source.write_all(contents).unwrap();
        let sha256 = format!("{:x}", Sha256::digest(contents));
        let sha256 = Digest::try_from(sha256.as_str()).unwrap();
        let config = NamedConfiguration::stage(
            &source,
            contents.len() as u64,
            &sha256,
            directory.path(),
            || Ok(()),
        )
        .unwrap();
        assert_eq!(
            fs::read(fs::canonicalize(&config.path).unwrap()).unwrap(),
            contents
        );
        config.verify(|| Ok(())).unwrap();

        fs::set_permissions(&config.path, fs::Permissions::from_mode(0o600)).unwrap();
        let edited: Vec<u8> = contents.iter().map(|byte| byte ^ 0x80).collect();
        fs::write(&config.path, edited).unwrap();
        fs::set_permissions(&config.path, fs::Permissions::from_mode(0o400)).unwrap();
        assert_eq!(
            config.verify(|| Ok(())).unwrap_err().code,
            "INTEGRITY_FAILED"
        );

        fs::rename(&config.path, directory.path().join("previous.cfg")).unwrap();
        fs::write(&config.path, contents).unwrap();
        fs::set_permissions(&config.path, fs::Permissions::from_mode(0o400)).unwrap();
        assert_eq!(
            config.verify(|| Ok(())).unwrap_err().code,
            "INTEGRITY_FAILED"
        );
    }
}
