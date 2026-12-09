use crate::{
    files::FixedFile, node_packages::VerifiedExternalTool, tool_process::ToolOutput,
    transmission::usb_tool_lease::DeviceLease,
};
use serial_workbench_core::{Digest, HostError, HostResult};
use std::{
    ffi::OsStr,
    fs::File,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Instant,
};

pub(super) struct Invocation<'a> {
    pub(super) args: &'a [&'a OsStr],
    pub(super) firmware: Option<&'a File>,
    pub(super) lease: Option<&'a DeviceLease>,
    pub(super) deadline: Instant,
    pub(super) cancel: &'a AtomicBool,
}

pub(super) struct StagedFirmware {
    pub(super) file: File,
    pub(super) argument: PathBuf,
    pub(super) digest: Digest,
}

fn unsupported() -> HostError {
    HostError::new(
        "UNSUPPORTED_CAPABILITY",
        "USB DFU requires a native dfu-util 0.11 tool",
    )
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

    pub(in super::super) struct Tool {
        executable: PathBuf,
        environment: Vec<u16>,
        _pinned: File,
    }

    impl Tool {
        pub(in super::super) fn stage(
            tool: &VerifiedExternalTool,
            directory: &Path,
            check: impl Fn() -> HostResult<()>,
        ) -> HostResult<Self> {
            if !tool
                .path()
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
            {
                return Err(unsupported());
            }
            let executable = directory.join("dfu-util.exe");
            let pinned = stage_verified_file(
                tool.path(),
                tool.size().get(),
                tool.sha256(),
                &executable,
                check,
            )?;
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
        linux_tool_owner::ToolCommand,
        transmission::serial_tool_recipe::{staging, write_firmware},
    };
    use std::{
        ffi::OsString,
        os::{fd::AsRawFd, unix::fs::FileExt},
    };

    pub(in super::super) struct Tool(File);

    impl Tool {
        pub(in super::super) fn stage(
            tool: &VerifiedExternalTool,
            _directory: &Path,
            check: impl Fn() -> HostResult<()>,
        ) -> HostResult<Self> {
            VerifiedExternalTool::require_process_owner()?;
            let source = File::open(tool.path()).map_err(staging)?;
            let image = linux_exec_image::verified_copy(
                &source,
                tool.size().get(),
                tool.sha256(),
                c"serial-workbench-dfu",
                check,
            )
            .map_err(linux_exec_image::tool_snapshot_error)?;
            let mut marker = [0; 4];
            if image.read_at(&mut marker, 0).map_err(staging)? != marker.len()
                || &marker != b"\x7fELF"
            {
                return Err(unsupported());
            }
            Ok(Self(image))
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
                image: &self.0,
                name: OsStr::new("dfu-util"),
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
            linux_exec_image::create(c"serial-workbench-dfu-firmware").map_err(staging)?;
        let digest = write_firmware(source, &mut file, length, 0, check)?;
        linux_exec_image::seal_data(&file).map_err(staging)?;
        let argument = format!("/proc/self/fd/{}", file.as_raw_fd()).into();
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
