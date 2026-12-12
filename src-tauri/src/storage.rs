//! Application paths and atomic file replacement.
use crate::error::{ErrorCode, NativeError, NativeResult};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};
#[cfg(not(feature = "e2e"))]
use tauri::Manager;

#[derive(Clone)]
pub struct DataPaths {
    pub config: PathBuf,
    pub data: PathBuf,
    pub logs: PathBuf,
}

impl DataPaths {
    pub fn resolve(app: &tauri::AppHandle) -> NativeResult<Self> {
        #[cfg(feature = "e2e")]
        {
            if !app.config().identifier.ends_with(".e2e") {
                return Err(NativeError::new(
                    ErrorCode::InvalidArgument,
                    "E2E builds require a separate .e2e application identifier",
                ));
            }
            let root = std::env::var_os("STARTER_TEST_DATA_DIR")
                .map(PathBuf::from)
                .filter(|path| path.is_absolute() && path.parent().is_some())
                .ok_or_else(|| {
                    NativeError::new(
                        ErrorCode::InvalidArgument,
                        "STARTER_TEST_DATA_DIR must be an absolute test directory",
                    )
                })?;
            let paths = Self {
                config: root.join("config"),
                data: root.join("data"),
                logs: root.join("logs"),
            };
            Ok(paths)
        }
        #[cfg(not(feature = "e2e"))]
        {
            let paths = Self {
                config: app.path().app_config_dir().map_err(|e| {
                    NativeError::operation(
                        ErrorCode::StorageIo,
                        "Cannot locate configuration directory",
                        e,
                    )
                })?,
                data: app.path().app_data_dir().map_err(|e| {
                    NativeError::operation(
                        ErrorCode::StorageIo,
                        "Cannot locate application data directory",
                        e,
                    )
                })?,
                logs: app.path().app_log_dir().map_err(|e| {
                    NativeError::operation(ErrorCode::StorageIo, "Cannot locate log directory", e)
                })?,
            };
            Ok(paths)
        }
    }
}

pub fn atomic_write(path: &Path, contents: &[u8]) -> NativeResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| NativeError::new(ErrorCode::StorageIo, "Invalid storage path"))?;
    fs::create_dir_all(parent).map_err(|e| {
        NativeError::operation(ErrorCode::StorageIo, "Cannot create storage directory", e)
    })?;
    // Windows 临时文件和目标沿用同一个扩展路径目录，兼容深层缓存目录。
    #[cfg(windows)]
    let path = &{
        let name = path
            .file_name()
            .ok_or_else(|| NativeError::new(ErrorCode::StorageIo, "Invalid storage path"))?;
        fs::canonicalize(if parent.as_os_str().is_empty() {
            Path::new(".")
        } else {
            parent
        })
        .map_err(|e| {
            NativeError::operation(ErrorCode::StorageIo, "Cannot resolve storage directory", e)
        })?
        .join(name)
    };
    #[cfg(windows)]
    let parent = path
        .parent()
        .ok_or_else(|| NativeError::new(ErrorCode::StorageIo, "Invalid storage path"))?;
    let mut temporary = create_temporary_file(parent).map_err(|e| {
        NativeError::operation(
            ErrorCode::StorageIo,
            "Cannot create temporary settings file",
            e,
        )
    })?;
    temporary
        .write_all(contents)
        .and_then(|()| temporary.as_file().sync_all())
        .map_err(|e| NativeError::operation(ErrorCode::StorageIo, "Cannot write settings", e))?;
    replace_file(temporary, path).map_err(|e| {
        NativeError::operation(ErrorCode::StorageIo, "Cannot replace settings file", e)
    })
}

pub(crate) fn create_temporary_file(parent: &Path) -> io::Result<tempfile::NamedTempFile> {
    #[cfg(windows)]
    {
        // 创建普通文件。重命名后会直接沿用文件属性，无须再清除临时属性。
        tempfile::Builder::new().make_in(parent, |path| {
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
        })
    }
    #[cfg(not(windows))]
    tempfile::NamedTempFile::new_in(parent)
}

pub(crate) fn replace_file(
    temporary: tempfile::NamedTempFile,
    destination: &Path,
) -> io::Result<()> {
    #[cfg(windows)]
    {
        // 和 Host 录制替换一样，标准库支持目标仍有允许删除的读句柄。
        let mut source = temporary.into_temp_path();
        fs::rename(&source, destination)?;
        source.disable_cleanup(true);
        Ok(())
    }
    #[cfg(not(windows))]
    temporary
        .persist(destination)
        .map(|_| ())
        .map_err(|error| error.error)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{io::Read, os::windows::fs::OpenOptionsExt};
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_TEMPORARY, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };

    #[test]
    fn atomic_write_publishes_complete_contents_while_reader_is_open() {
        use std::os::windows::fs::MetadataExt;

        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        atomic_write(&path, b"original").unwrap();
        let mut reader = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
            .open(&path)
            .unwrap();

        atomic_write(&path, b"replacement").unwrap();

        let mut original = Vec::new();
        reader.read_to_end(&mut original).unwrap();
        assert_eq!(original, b"original");
        assert_eq!(fs::read(&path).unwrap(), b"replacement");
        let attributes = fs::metadata(&path).unwrap().file_attributes();
        assert_eq!(attributes & FILE_ATTRIBUTE_TEMPORARY, 0);
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[test]
    fn atomic_write_preserves_destination_when_reader_denies_replacement() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        atomic_write(&path, b"original").unwrap();
        let reader = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .open(&path)
            .unwrap();

        assert_eq!(
            atomic_write(&path, b"rejected").unwrap_err().code,
            ErrorCode::StorageIo
        );
        assert_eq!(fs::read(&path).unwrap(), b"original");
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
        drop(reader);
        atomic_write(&path, b"replacement").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"replacement");
    }

    #[test]
    fn atomic_write_replaces_long_windows_paths_without_changing_system_settings() {
        use std::os::windows::ffi::OsStrExt;

        let directory = tempfile::tempdir().unwrap();
        let raw = directory.path().to_string_lossy();
        let mut parent = PathBuf::from(raw.trim_start_matches(r"\\?\"));
        while parent.as_os_str().encode_wide().count() < 230 {
            parent.push("nested-attachment-cache");
        }
        let path = parent.join("f".repeat(64));
        assert!(!path.to_string_lossy().starts_with(r"\\?\"));
        assert!(path.as_os_str().encode_wide().count() > 260);

        atomic_write(&path, b"original attachment").unwrap();
        atomic_write(&path, b"replacement attachment").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"replacement attachment");
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 1);
    }
}
