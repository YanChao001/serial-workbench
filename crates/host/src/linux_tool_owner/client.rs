use super::{ARGUMENT, NamedImageProof};
use crate::{
    linux_exec_image,
    tool_process::{ToolOutput, start_failed, stop_reason, unix_owner::Owner},
};
use serial_workbench_core::HostResult;
use std::{
    ffi::{OsStr, OsString},
    fs::File,
    io,
    os::{
        fd::{AsRawFd, RawFd},
        unix::process::CommandExt,
    },
    path::Path,
    process::{Command, Stdio},
    sync::atomic::AtomicBool,
    time::Instant,
};

pub(crate) enum ToolImage<'a> {
    Sealed(&'a File),
    Named {
        file: &'a File,
        proof: &'a NamedImageProof,
    },
}

pub(crate) struct ToolCommand<'a> {
    pub(crate) image: ToolImage<'a>,
    pub(crate) name: &'a OsStr,
    pub(crate) inputs: &'a [File],
    pub(crate) reservation: Option<&'a File>,
    pub(crate) directory: &'a Path,
    pub(crate) environment: &'a [(String, OsString)],
}

impl ToolCommand<'_> {
    pub(crate) fn run(
        &self,
        args: &[&OsStr],
        observe: &mut dyn FnMut(ToolOutput<'_>),
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<u32> {
        if let Some(error) = stop_reason(deadline, cancel) {
            return Err(error);
        }
        let mut owner = self.spawn(args).map_err(|_| start_failed())?;
        owner.watch(observe, deadline, cancel)
    }

    fn spawn(&self, args: &[&OsStr]) -> io::Result<Owner> {
        let (image, proof) = match &self.image {
            ToolImage::Sealed(file) => (file.as_raw_fd(), None),
            ToolImage::Named { file, proof } => (file.as_raw_fd(), Some(*proof)),
        };
        let reservation = self.reservation.map(File::as_raw_fd);
        let inputs = self.inputs.iter().map(File::as_raw_fd).collect::<Vec<_>>();
        let list = inputs
            .iter()
            .map(RawFd::to_string)
            .collect::<Vec<_>>()
            .join(",");
        // 复用当前正在运行的 Host 映像。升级替换磁盘路径时仍调用同一版本。
        let mut command = Command::new("/proc/self/exe");
        command.arg(ARGUMENT).arg(image.to_string());
        if let Some(proof) = proof {
            command
                .arg("named")
                .arg(proof.size.to_string())
                .arg(proof.sha256.as_str());
        } else {
            command.arg("sealed");
        }
        command
            .arg(list)
            .arg(reservation.map(|fd| fd.to_string()).unwrap_or_default())
            .arg(self.name)
            .args(args)
            .current_dir(self.directory)
            .process_group(0)
            .env_clear()
            .envs(self.environment.iter().map(|(key, value)| (key, value)))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        unsafe {
            command.pre_exec(move || {
                for descriptor in std::iter::once(image)
                    .chain(inputs.iter().copied())
                    .chain(reservation)
                {
                    linux_exec_image::close_on_exec(descriptor, false)?;
                }
                Ok(())
            });
        }
        Ok(Owner::new(command.spawn()?))
    }
}
