use super::{Control, failure, integrity};
use crate::linux_exec_image::{self, SnapshotFailure};
use serial_workbench_core::{HostResult, NodeRuntimeFile};
use std::{
    fs::{self, File},
    os::{fd::AsRawFd, unix::process::CommandExt},
    path::PathBuf,
    process::Command,
};

/// 只读 fd 不能冻结 Unix inode；执行与 loader 只消费核哈希后封印的匿名快照。
#[derive(Debug)]
pub(super) struct LinuxRuntimeImage {
    node: File,
    library: File,
}

fn sealed_copy(
    input: &File,
    expected: &NodeRuntimeFile,
    name: &std::ffi::CStr,
    control: &Control<'_>,
) -> HostResult<File> {
    linux_exec_image::verified_copy(
        input,
        expected.size.get(),
        &expected.sha256,
        name,
        true,
        || control.check(),
    )
    .map_err(|error| match error {
        SnapshotFailure::Create => failure("NODE_RUNTIME_START_FAILED", "executionSnapshot"),
        SnapshotFailure::Read => integrity("snapshotRead"),
        SnapshotFailure::Size => integrity("snapshotSize"),
        SnapshotFailure::Write => failure("NODE_RUNTIME_START_FAILED", "snapshotWrite"),
        SnapshotFailure::Digest => integrity("snapshotDigest"),
        SnapshotFailure::Seal => failure("NODE_RUNTIME_START_FAILED", "snapshotSeal"),
        SnapshotFailure::Stop(error) => error,
    })
}

impl LinuxRuntimeImage {
    pub(super) fn new(
        node: &File,
        executable: &NodeRuntimeFile,
        library: &File,
        library_spec: &NodeRuntimeFile,
        control: &Control<'_>,
    ) -> HostResult<Self> {
        Ok(Self {
            node: sealed_copy(node, executable, c"serial-workbench-node", control)?,
            library: sealed_copy(
                library,
                library_spec,
                c"serial-workbench-libatomic",
                control,
            )?,
        })
    }

    pub(super) fn executable(&self) -> PathBuf {
        PathBuf::from(format!("/proc/self/fd/{}", self.node.as_raw_fd()))
    }

    pub(super) fn library(&self) -> String {
        format!("/proc/self/fd/{}", self.library.as_raw_fd())
    }

    pub(super) fn configure(&self, command: &mut Command) {
        let descriptor = self.library.as_raw_fd();
        command.env("LD_PRELOAD", self.library());
        // 只改变 fork 子进程的 fd 标志；父进程仍 CLOEXEC，其他子进程不会继承它。
        unsafe {
            command.pre_exec(move || linux_exec_image::close_on_exec(descriptor, false));
        }
    }

    pub(super) fn matches_executable(&self, actual: &str) -> HostResult<bool> {
        let path = fs::read_link(self.executable()).map_err(|_| integrity("snapshotIdentity"))?;
        let path = path.to_str().ok_or_else(|| integrity("snapshotIdentity"))?;
        // libuv 的版本可能省略内核给匿名 inode 附加的 deleted 标记。
        Ok(actual == path || Some(actual) == path.strip_suffix(" (deleted)"))
    }
}
