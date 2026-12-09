use super::{Control, failure, integrity};
use crate::linux_exec_image;
use serial_workbench_core::{HostResult, NodeRuntimeFile};
use sha2::{Digest as _, Sha256};
use std::{
    fs::{self, File},
    io::{self, Write},
    os::{
        fd::AsRawFd,
        unix::{fs::FileExt, process::CommandExt},
    },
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
    control.check()?;
    let mut snapshot = linux_exec_image::create(name)
        .map_err(|_| failure("NODE_RUNTIME_START_FAILED", "executionSnapshot"))?;
    let mut offset = 0;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        control.check()?;
        let count = match input.read_at(&mut buffer, offset) {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            result => result.map_err(|_| integrity("snapshotRead"))?,
        };
        if count == 0 {
            break;
        }
        offset += count as u64;
        if offset > expected.size.get() {
            return Err(integrity("snapshotSize"));
        }
        hash.update(&buffer[..count]);
        snapshot
            .write_all(&buffer[..count])
            .map_err(|_| failure("NODE_RUNTIME_START_FAILED", "snapshotWrite"))?;
    }
    if offset != expected.size.get() || format!("{:x}", hash.finalize()) != expected.sha256.as_str()
    {
        return Err(integrity("snapshotDigest"));
    }
    linux_exec_image::seal(&snapshot)
        .map_err(|_| failure("NODE_RUNTIME_START_FAILED", "snapshotSeal"))?;
    control.check()?;
    Ok(snapshot)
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
