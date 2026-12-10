use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

use serial_workbench_core::HostResult;
use sha2::{Digest as _, Sha256};

use super::unavailable;
use crate::files::references::{ChangeStamp, PathGuard, change_stamp, file_identity};

const DATABASE_MAGIC: &[u8; 16] = b"SQLite format 3\0";
const JOURNAL_MAGIC: &[u8; 8] = b"\xd9\xd5\x05\xf9\x20\xa1\x63\xd7";

pub(super) fn check_profile_files(path: &Path) -> HostResult<()> {
    let Some(mut files) = ProfileFiles::open(path, false)? else {
        return Ok(());
    };
    files.check(false)
}

pub(super) struct RollbackSnapshot {
    _directory: tempfile::TempDir,
    path: PathBuf,
    database: Fingerprint,
    journal: Fingerprint,
}

impl RollbackSnapshot {
    pub(super) fn capture(path: &Path) -> HostResult<Self> {
        let mut files = ProfileFiles::open(path, true)?.ok_or_else(unavailable)?;
        files.check(true)?;
        let parent = files.path.parent().ok_or_else(unavailable)?;
        let mut builder = tempfile::Builder::new();
        builder.prefix(".sqlite-rollback-");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(fs::Permissions::from_mode(0o700));
        }
        let directory = builder.tempdir_in(parent).map_err(|_| unavailable())?;
        let path = directory.path().join("state.sqlite3");
        let database = snapshot_file(files.database.as_mut().ok_or_else(unavailable)?, &path)?;
        let journal = snapshot_file(
            files.journal.as_mut().ok_or_else(unavailable)?,
            &sidecar(&path, "-journal")?,
        )?;
        // Validate the exact bytes SQLite will see. The copied journal was not trusted
        // merely because an earlier read of the source showed a single-DB transaction.
        ProfileFiles::open(&path, false)?
            .ok_or_else(unavailable)?
            .check(true)?;
        Ok(Self {
            _directory: directory,
            path,
            database,
            journal,
        })
    }

    pub(super) fn path(&self) -> &Path {
        &self.path
    }

    pub(super) fn verify_source(&self, path: &Path) -> HostResult<()> {
        let mut files = ProfileFiles::open(path, true)?.ok_or_else(unavailable)?;
        files.check(true)?;
        let database = fingerprint(
            files.database.as_mut().ok_or_else(unavailable)?,
            &mut io::sink(),
        )?;
        let journal = fingerprint(
            files.journal.as_mut().ok_or_else(unavailable)?,
            &mut io::sink(),
        )?;
        if database != self.database || journal != self.journal {
            return Err(unavailable());
        }
        Ok(())
    }
}

struct ProfileFiles {
    _directory: PathGuard,
    path: PathBuf,
    database: Option<File>,
    journal: Option<File>,
}

impl ProfileFiles {
    fn open(path: &Path, pinned: bool) -> HostResult<Option<Self>> {
        let parent = path.parent().ok_or_else(unavailable)?;
        let filename = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(unavailable)?;
        let Some(parent_metadata) = metadata_if_present(parent)? else {
            return Ok(None);
        };
        if !parent_metadata.is_dir() || is_alias(&parent_metadata) {
            return Err(unavailable());
        }
        // Resolve the user-selected profile root (including system aliases such as /var).
        // Keep the Host storage directory itself subject to the no-alias checks.
        let profile = parent
            .parent()
            .ok_or_else(unavailable)?
            .canonicalize()
            .map_err(|_| unavailable())?;
        let parent = profile.join(parent.file_name().ok_or_else(unavailable)?);
        let directory = PathGuard::new(&parent).map_err(|_| unavailable())?;
        let path = parent.join(filename);
        for suffix in ["-wal", "-shm"] {
            if metadata_if_present(&sidecar(&path, suffix)?)?.is_some() {
                return Err(unavailable());
            }
        }
        let database = open_source(&directory, filename, pinned)?;
        let journal = open_source(&directory, &format!("{filename}-journal"), pinned)?;
        Ok(Some(Self {
            _directory: directory,
            path,
            database,
            journal,
        }))
    }

    fn check(&mut self, require_hot: bool) -> HostResult<()> {
        let Some(database) = &mut self.database else {
            return if self.journal.is_none() && !require_hot {
                Ok(())
            } else {
                Err(unavailable())
            };
        };
        let size = database.metadata().map_err(|_| unavailable())?.len();
        if size == 0 {
            return if self.journal.is_none() && !require_hot {
                Ok(())
            } else {
                // SQLite can delete a sidecar for a zero-page database on a read-only open.
                Err(unavailable())
            };
        }
        let mut header = [0; 20];
        read_at(database, 0, &mut header)?;
        let page_size = match u16::from_be_bytes([header[16], header[17]]) {
            1 => 65_536,
            size => u32::from(size),
        };
        if &header[..16] != DATABASE_MAGIC
            || header[18..20] != [1, 1]
            || !valid_page_size(page_size)
            || size < u64::from(page_size)
        {
            return Err(unavailable());
        }
        if let Some(journal) = &mut self.journal {
            check_journal(journal, size, require_hot)?;
        } else if require_hot {
            return Err(unavailable());
        }
        Ok(())
    }
}

fn sidecar(path: &Path, suffix: &str) -> HostResult<PathBuf> {
    let mut name = path.file_name().ok_or_else(unavailable)?.to_os_string();
    name.push(suffix);
    Ok(path.with_file_name(name))
}

fn metadata_if_present(path: &Path) -> HostResult<Option<Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => Ok(Some(metadata)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(unavailable()),
    }
}

fn is_alias(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(unix)]
    {
        metadata.file_type().is_symlink()
    }
}

fn open_source(directory: &PathGuard, name: &str, pinned: bool) -> HostResult<Option<File>> {
    let guard = directory.child(name).map_err(|_| unavailable())?;
    let Some(metadata) = metadata_if_present(guard.checked_path())? else {
        return Ok(None);
    };
    if !metadata.is_file() || is_alias(&metadata) {
        return Err(unavailable());
    }
    let file = if pinned {
        guard.open_pinned_file()
    } else {
        guard.open_file()
    }
    .map_err(|_| unavailable())?;
    source_size(&file)?;
    Ok(Some(file))
}

fn source_size(file: &File) -> HostResult<u64> {
    let metadata = file.metadata().map_err(|_| unavailable())?;
    if !metadata.is_file() || is_alias(&metadata) {
        return Err(unavailable());
    }
    #[cfg(unix)]
    let single_link = {
        use std::os::unix::fs::MetadataExt;
        metadata.nlink() == 1
    };
    #[cfg(windows)]
    let single_link = {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
        };
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
            return Err(unavailable());
        }
        info.nNumberOfLinks == 1
    };
    if !single_link {
        return Err(unavailable());
    }
    Ok(metadata.len())
}

fn valid_page_size(size: u32) -> bool {
    (512..=65_536).contains(&size) && size.is_power_of_two()
}

fn read_at(file: &mut File, offset: u64, bytes: &mut [u8]) -> HostResult<()> {
    file.seek(SeekFrom::Start(offset))
        .map_err(|_| unavailable())?;
    file.read_exact(bytes).map_err(|_| unavailable())
}

fn check_journal(file: &mut File, database_size: u64, require_hot: bool) -> HostResult<()> {
    let length = file.metadata().map_err(|_| unavailable())?.len();
    if let Some(offset) = length.checked_sub(16) {
        let mut trailer = [0; 16];
        read_at(file, offset, &mut trailer)?;
        let name_length = u64::from(journal_word(&trailer, 0));
        // The pager reads a super-journal name directly from this trailer. It neither
        // checks a preceding page-number marker nor confines the name to the DB directory.
        if &trailer[8..] == JOURNAL_MAGIC && name_length != 0 && name_length <= offset {
            return Err(unavailable());
        }
    }
    if length == 0 {
        return if require_hot {
            Err(unavailable())
        } else {
            Ok(())
        };
    }
    let mut first = [0];
    read_at(file, 0, &mut first)?;
    if first[0] == 0 && !require_hot {
        return Ok(());
    }
    let mut header = [0; 28];
    read_at(file, 0, &mut header)?;
    let pages = journal_word(&header, 16);
    let sector_size = journal_word(&header, 20);
    let page_size = journal_word(&header, 24);
    let recoverable_size = database_size.checked_add(length).ok_or_else(unavailable)?;
    if &header[..8] != JOURNAL_MAGIC
        || !valid_page_size(page_size)
        || !(32..=65_536).contains(&sector_size)
        || !sector_size.is_power_of_two()
        || length < u64::from(sector_size)
        || u64::from(pages) * u64::from(page_size) > recoverable_size
    {
        return Err(unavailable());
    }
    Ok(())
}

fn journal_word(bytes: &[u8], offset: usize) -> u32 {
    u32::from_be_bytes(bytes[offset..offset + 4].try_into().unwrap())
}

#[derive(PartialEq, Eq)]
struct SourceStamp {
    identity: String,
    change: ChangeStamp,
    size: u64,
}

#[derive(PartialEq, Eq)]
struct Fingerprint {
    stamp: SourceStamp,
    sha256: [u8; 32],
}

fn source_stamp(file: &File) -> HostResult<SourceStamp> {
    Ok(SourceStamp {
        identity: file_identity(file).map_err(|_| unavailable())?,
        change: change_stamp(file).map_err(|_| unavailable())?,
        size: source_size(file)?,
    })
}

fn snapshot_file(source: &mut File, destination: &Path) -> HostResult<Fingerprint> {
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)
        .map_err(|_| unavailable())?;
    fingerprint(source, &mut output)
}

fn fingerprint(file: &mut File, output: &mut impl Write) -> HostResult<Fingerprint> {
    let stamp = source_stamp(file)?;
    file.seek(SeekFrom::Start(0)).map_err(|_| unavailable())?;
    let mut left = stamp.size;
    let mut hash = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    while left > 0 {
        let size = left.min(buffer.len() as u64) as usize;
        let bytes = &mut buffer[..size];
        file.read_exact(bytes).map_err(|_| unavailable())?;
        hash.update(&*bytes);
        output.write_all(bytes).map_err(|_| unavailable())?;
        left -= size as u64;
    }
    if file.read(&mut [0]).map_err(|_| unavailable())? != 0 || stamp != source_stamp(file)? {
        return Err(unavailable());
    }
    Ok(Fingerprint {
        stamp,
        sha256: hash.finalize().into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn journal(original_pages: u32) -> tempfile::NamedTempFile {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        let mut header = [0; 512];
        header[..8].copy_from_slice(JOURNAL_MAGIC);
        header[16..20].copy_from_slice(&original_pages.to_be_bytes());
        header[20..24].copy_from_slice(&512u32.to_be_bytes());
        header[24..28].copy_from_slice(&4096u32.to_be_bytes());
        file.write_all(&header).unwrap();
        file
    }

    #[test]
    fn rejects_potential_super_journal_even_without_a_page_marker() {
        let mut file = journal(1);
        check_journal(file.as_file_mut(), 4096, true).unwrap();
        file.seek(SeekFrom::End(0)).unwrap();
        file.write_all(b"name").unwrap();
        file.write_all(&4u32.to_be_bytes()).unwrap();
        file.write_all(&0u32.to_be_bytes()).unwrap();
        file.write_all(JOURNAL_MAGIC).unwrap();
        assert!(check_journal(file.as_file_mut(), 4096, true).is_err());
    }

    #[test]
    fn rejects_unbounded_rollback_growth() {
        let mut file = journal(u32::MAX);
        assert!(check_journal(file.as_file_mut(), 4096, true).is_err());
    }
}
