use super::{serial_tool_recipe::staging, usb_tool_lease::DeviceLease};
use crate::{files::FixedFile, node_packages::VerifiedExternalTool, tool_process::ToolOutput};
use serial_workbench_core::{Digest, HostError, HostResult};
use std::{ffi::OsStr, fs::File, path::Path, sync::atomic::AtomicBool, time::Instant};

pub(super) struct Invocation<'a> {
    pub(super) args: &'a [&'a OsStr],
    pub(super) firmware: Option<&'a File>,
    pub(super) lease: Option<&'a DeviceLease>,
    pub(super) deadline: Instant,
    pub(super) cancel: &'a AtomicBool,
}

pub(super) struct StagedFirmware {
    pub(super) file: File,
    pub(super) argument: String,
    pub(super) digest: Digest,
}

fn unsupported() -> HostError {
    HostError::new(
        "UNSUPPORTED_CAPABILITY",
        "The signed USB tool must be a native executable",
    )
}

pub(super) fn work_directory(profile: &Path, prefix: &str) -> HostResult<tempfile::TempDir> {
    let mut builder = tempfile::Builder::new();
    builder.prefix(prefix);
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(std::fs::Permissions::from_mode(0o700));
    }
    builder.tempdir_in(profile).map_err(staging)
}

#[cfg(windows)]
mod windows {
    use super::*;
    use crate::{
        node_packages::{ObservedOutput, run_observed_tool},
        transmission::serial_tool_recipe::{
            lock, stage_firmware, stage_verified_file, tool_environment,
        },
    };
    use std::path::PathBuf;

    pub(in super::super) struct Tool {
        executable: PathBuf,
        environment: Vec<u16>,
        _pinned: Vec<File>,
    }

    impl Tool {
        pub(in super::super) fn stage(
            tool: &VerifiedExternalTool,
            directory: &Path,
            name: &'static str,
            runtime: &[&str],
            check: impl Fn() -> HostResult<()>,
        ) -> HostResult<Self> {
            if !tool
                .path()
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
            {
                return Err(unsupported());
            }
            let executable = directory.join(format!("{name}.exe"));
            let mut pinned = vec![stage_verified_file(
                tool.path(),
                tool.size().get(),
                tool.sha256(),
                &executable,
                &check,
            )?];
            for path in runtime {
                let (source, proof) = tool.runtime_resource(path)?;
                let name = path.strip_prefix("bin/").expect("fixed USB runtime path");
                pinned.push(stage_verified_file(
                    &source,
                    proof.size.get(),
                    &proof.sha256,
                    &directory.join(name),
                    &check,
                )?);
            }
            let environment = tool_environment(directory, None)?;
            Ok(Self {
                executable,
                environment,
                _pinned: pinned,
            })
        }

        pub(in super::super) fn run(
            &self,
            _directory: &Path,
            invocation: Invocation<'_>,
            observe: &mut dyn FnMut(ToolOutput<'_>),
        ) -> HostResult<u32> {
            let Invocation {
                args,
                firmware,
                lease,
                deadline,
                cancel,
            } = invocation;
            let _guards = (firmware, lease);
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

    pub(in super::super) fn firmware(
        directory: &Path,
        source: &mut FixedFile,
        length: u32,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<StagedFirmware> {
        let path = directory.join("firmware.bin");
        let digest = stage_firmware(source, &path, length, check)?;
        let file = lock(&path)?;
        Ok(StagedFirmware {
            file,
            argument: "firmware.bin".into(),
            digest,
        })
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use crate::{
        linux_exec_image,
        linux_tool_owner::{ToolCommand, ToolImage},
        transmission::serial_tool_recipe::write_firmware,
    };
    use std::{
        ffi::OsString,
        os::{fd::AsRawFd, unix::fs::FileExt},
    };

    pub(in super::super) struct Tool {
        image: File,
        name: &'static str,
    }

    impl Tool {
        pub(in super::super) fn stage(
            tool: &VerifiedExternalTool,
            _directory: &Path,
            name: &'static str,
            _runtime: &[&str],
            check: impl Fn() -> HostResult<()>,
        ) -> HostResult<Self> {
            VerifiedExternalTool::require_process_owner()?;
            let source = File::open(tool.path()).map_err(staging)?;
            let image = linux_exec_image::verified_copy(
                &source,
                tool.size().get(),
                tool.sha256(),
                c"serial-workbench-usb-tool",
                check,
            )
            .map_err(linux_exec_image::tool_snapshot_error)?;
            let mut marker = [0; 4];
            if image.read_at(&mut marker, 0).map_err(staging)? != marker.len()
                || &marker != b"\x7fELF"
            {
                return Err(unsupported());
            }
            Ok(Self { image, name })
        }

        pub(in super::super) fn run(
            &self,
            directory: &Path,
            invocation: Invocation<'_>,
            observe: &mut dyn FnMut(ToolOutput<'_>),
        ) -> HostResult<u32> {
            let Invocation {
                args,
                firmware,
                lease,
                deadline,
                cancel,
            } = invocation;
            let environment = [("LC_ALL".into(), OsString::from("C"))];
            ToolCommand {
                image: ToolImage::Sealed(&self.image),
                name: OsStr::new(self.name),
                directory,
                inputs: firmware.map(std::slice::from_ref).unwrap_or_default(),
                reservation: lease.map(DeviceLease::file),
                environment: &environment,
            }
            .run(args, observe, deadline, cancel)
        }
    }

    pub(in super::super) fn firmware(
        _directory: &Path,
        source: &mut FixedFile,
        length: u32,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<StagedFirmware> {
        let mut file =
            linux_exec_image::create(c"serial-workbench-usb-firmware").map_err(staging)?;
        let digest = write_firmware(source, &mut file, length, 0, check)?.source;
        linux_exec_image::seal_data(&file).map_err(staging)?;
        let argument = format!("/proc/self/fd/{}", file.as_raw_fd());
        Ok(StagedFirmware {
            file,
            argument,
            digest,
        })
    }
}

#[cfg(target_os = "linux")]
pub(super) use linux::{Tool, firmware};
#[cfg(windows)]
pub(super) use windows::{Tool, firmware};
