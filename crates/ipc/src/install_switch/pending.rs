//! 只回收本次创建、尚未移交给更新协调器的完整目录。

use super::{inspect_suite, integrity, storage};
use serial_workbench_core::{Digest, HostResult};
use std::{
    fs::{File, OpenOptions},
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, DELETE, FILE_ATTRIBUTE_REPARSE_POINT, FILE_DISPOSITION_INFO,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
    FILE_SHARE_READ, FileDispositionInfo, GetFileInformationByHandle, SetFileInformationByHandle,
};

/// 持有新建目录的身份。正常移交只释放句柄，不删除后续恢复所需的文件。
pub struct PendingInstallDirectory {
    path: PathBuf,
    directory: File,
}

impl PendingInstallDirectory {
    pub fn create(path: &Path) -> HostResult<Self> {
        Ok(Self {
            path: path.to_owned(),
            directory: crate::create_private_directory_new(path)?,
        })
    }

    /// 清理失败时保留未删除的材料，不按路径递归删除或重试。
    pub fn discard(self, expected: &Digest) -> HostResult<()> {
        let identity = file_id(&self.directory)?;
        // 原目录锁不共享 DELETE，重开后先核对同一卷上的文件 ID。
        drop(self.directory);
        let root = pin(&self.path)?;
        if file_id(&root)? != identity {
            return Err(integrity());
        }
        let mut handles = vec![root];
        let (actual, _) = inspect_suite(&self.path, |child| {
            handles.push(pin(child)?);
            Ok(())
        })?;
        if &actual != expected {
            return Err(integrity());
        }
        // 叶节点先于父目录关闭。核对后新加入的文件没有句柄，非空目录也不会被删除。
        for handle in handles.into_iter().rev() {
            let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
            // SAFETY: 句柄存活且带 DELETE 权限，缓冲区的类型和长度与文件信息类一致。
            if unsafe {
                SetFileInformationByHandle(
                    handle.as_raw_handle(),
                    FileDispositionInfo,
                    (&disposition as *const FILE_DISPOSITION_INFO).cast(),
                    std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32,
                )
            } == 0
            {
                return Err(storage());
            }
        }
        Ok(())
    }
}

fn pin(path: &Path) -> HostResult<File> {
    let file = OpenOptions::new()
        .access_mode(DELETE | FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .map_err(|_| storage())?;
    if super::reparse(&file.metadata().map_err(|_| storage())?) {
        return Err(integrity());
    }
    Ok(file)
}

fn file_id(file: &File) -> HostResult<(u32, u32, u32)> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: file 在调用期间存活，info 是独占的有效输出区。
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
        || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
    {
        return Err(storage());
    }
    Ok((
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ))
}
