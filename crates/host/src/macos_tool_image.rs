//! Identity of the staged native executable and the kernel's suspended main image.

use sha2::{Digest as _, Sha256};
use std::{fs::File, io, os::unix::fs::FileExt};

const MACH_HEADER_SIZE: usize = 32;
const MAX_LOAD_COMMAND_BYTES: usize = 256 * 1024;
const MAX_SIGNATURE_BYTES: usize = 4 * 1024 * 1024;
const MH_MAGIC_64: u32 = 0xfeed_facf;
const MH_EXECUTE: u32 = 2;
const MH_DYLDLINK: u32 = 0x4;
const MH_FORCE_FLAT: u32 = 0x100;
const MH_ALLOW_STACK_EXECUTION: u32 = 0x2_0000;
#[cfg(target_arch = "aarch64")]
const NATIVE_CPU: (u32, u32) = (0x0100_000c, 0);
#[cfg(target_arch = "x86_64")]
const NATIVE_CPU: (u32, u32) = (0x0100_0007, 3);

const LC_LOAD_DYLINKER: u32 = 0x0e;
const LC_SEGMENT_64: u32 = 0x19;
const LC_CODE_SIGNATURE: u32 = 0x1d;
const LC_BUILD_VERSION: u32 = 0x32;
const PLATFORM_MACOS: u32 = 1;
const VM_PROT_EXECUTE: u32 = 4;

const CSMAGIC_EMBEDDED_SIGNATURE: u32 = 0xfade_0cc0;
const CSMAGIC_CODE_DIRECTORY: u32 = 0xfade_0c02;
const CSMAGIC_REQUIREMENTS: u32 = 0xfade_0c01;
const CSMAGIC_BLOB_WRAPPER: u32 = 0xfade_0b01;
const CSSLOT_CODE_DIRECTORY: u32 = 0;
const CSSLOT_REQUIREMENTS: u32 = 2;
const CSSLOT_CMS_SIGNATURE: u32 = 0x1_0000;
const SHA256_SIZE: usize = 32;
const CDHASH_SIZE: usize = 20;

const CS_GET_TASK_ALLOW: u32 = 0x4;
const CS_INVALID_ALLOWED: u32 = 0x20;
const CS_HARDENED: u32 = 0x100 | 0x200 | 0x1_0000; // HARD, KILL, RUNTIME
const CS_DEBUGGED: u32 = 0x1000_0000;

fn invalid(reason: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, reason)
}

fn field<const N: usize>(bytes: &[u8], offset: usize) -> io::Result<[u8; N]> {
    bytes
        .get(offset..)
        .and_then(|rest| rest.first_chunk())
        .copied()
        .ok_or_else(|| invalid("Incomplete macOS tool image field"))
}

fn le32(bytes: &[u8], offset: usize) -> io::Result<u32> {
    field(bytes, offset).map(u32::from_le_bytes)
}

fn le64(bytes: &[u8], offset: usize) -> io::Result<u64> {
    field(bytes, offset).map(u64::from_le_bytes)
}

fn be32(bytes: &[u8], offset: usize) -> io::Result<u32> {
    field(bytes, offset).map(u32::from_be_bytes)
}

fn command_path(command: &[u8], header_size: usize) -> io::Result<&[u8]> {
    let offset = le32(command, 8)? as usize;
    let path = command
        .get(offset..)
        .filter(|_| offset >= header_size)
        .ok_or_else(|| invalid("Invalid macOS tool loader path offset"))?;
    let end = path
        .iter()
        .position(|&byte| byte == 0)
        .ok_or_else(|| invalid("Unterminated macOS tool loader path"))?;
    if path[end..].iter().any(|&byte| byte != 0) {
        return Err(invalid("Invalid macOS tool loader path padding"));
    }
    Ok(&path[..end])
}

fn system_library(path: &[u8]) -> bool {
    path.strip_prefix(b"/usr/lib/")
        .or_else(|| path.strip_prefix(b"/System/Library/Frameworks/"))
        .is_some_and(|name| {
            name.split(|&byte| byte == b'/').all(|part| {
                !part.is_empty()
                    && part != b"."
                    && part != b".."
                    && part.iter().all(|byte| {
                        byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-' | b'+')
                    })
            })
        })
}

fn signature_location(mut commands: &[u8], count: u32, file_len: u64) -> io::Result<(u64, usize)> {
    let command_end = (MACH_HEADER_SIZE + commands.len()) as u64;
    let mut signature = None;
    let mut dyld = false;
    let mut linkedit = None;
    let mut mapped_end = 0;
    for _ in 0..count {
        let kind = le32(commands, 0)?;
        let size = le32(commands, 4)? as usize;
        let Some((command, remaining)) = commands
            .split_at_checked(size)
            .filter(|_| size >= 8 && size.is_multiple_of(8))
        else {
            return Err(invalid("Invalid macOS tool load command size"));
        };
        commands = remaining;
        match kind {
            LC_LOAD_DYLINKER if !dyld && command_path(command, 12)? == b"/usr/lib/dyld" => {
                dyld = true;
            }
            // LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB, LC_REEXPORT_DYLIB, LC_LAZY_LOAD_DYLIB,
            // LC_LOAD_UPWARD_DYLIB.
            0x0c | 0x8000_0018 | 0x8000_001f | 0x20 | 0x8000_0023 => {
                if !system_library(command_path(command, 24)?) {
                    return Err(invalid("macOS tool references a non-system library"));
                }
            }
            LC_CODE_SIGNATURE if signature.is_none() && size == 16 => {
                let offset = u64::from(le32(command, 8)?);
                let length = le32(command, 12)? as usize;
                signature = Some((offset, length));
            }
            LC_SEGMENT_64 => {
                let name = field::<16>(command, 8)?;
                let start = le64(command, 40)?;
                let end = start
                    .checked_add(le64(command, 48)?)
                    .filter(|&end| end <= file_len)
                    .ok_or_else(|| invalid("Invalid macOS tool segment range"))?;
                if size < 72 {
                    return Err(invalid("Invalid macOS tool segment command"));
                }
                if name == *b"__LINKEDIT\0\0\0\0\0\0" {
                    if linkedit.is_some()
                        || (le32(command, 56)? | le32(command, 60)?) & VM_PROT_EXECUTE != 0
                    {
                        return Err(invalid("Invalid macOS tool signature segment"));
                    }
                    linkedit = Some((start, end));
                } else {
                    mapped_end = mapped_end.max(end);
                }
            }
            LC_BUILD_VERSION if le32(command, 8)? == PLATFORM_MACOS => {}
            // Linker metadata and entry point from the supported command-line tool format.
            0x02 | 0x0b | 0x1b | 0x22 | 0x8000_0022 | 0x24 | 0x26 | 0x8000_0028 | 0x29 | 0x2a
            | 0x2b | 0x8000_0033 | 0x8000_0034 => {}
            _ => return Err(invalid("Unsupported macOS tool load command")),
        }
    }
    let (offset, length) = signature.ok_or_else(|| invalid("Missing macOS tool signature"))?;
    if !commands.is_empty()
        || !dyld
        || !(12..=MAX_SIGNATURE_BYTES).contains(&length)
        || offset < command_end.max(mapped_end)
        || offset + length as u64 != file_len
        || !linkedit.is_some_and(|(start, end)| start <= offset && end == file_len)
    {
        return Err(invalid("Invalid macOS tool signature range"));
    }
    Ok((offset, length))
}

fn code_directory(signature: &[u8]) -> io::Result<&[u8]> {
    let length = be32(signature, 4)? as usize;
    let count = be32(signature, 8)? as usize;
    // LC_CODE_SIGNATURE reserves storage beyond the SuperBlob's declared length.
    // Only the declared extent contains slots. The package digest covers the entire file.
    if be32(signature, 0)? != CSMAGIC_EMBEDDED_SIGNATURE
        || !(1..=3).contains(&count)
        || !(12 + count * 8..=signature.len()).contains(&length)
    {
        return Err(invalid("Invalid macOS tool embedded signature"));
    }
    let index_end = 12 + count * 8;
    let mut slots = [None; 3];
    for index in 0..count {
        let slot = be32(signature, 12 + index * 8)?;
        let offset = be32(signature, 16 + index * 8)? as usize;
        let (entry, expected_magic) = match slot {
            CSSLOT_CODE_DIRECTORY => (0, CSMAGIC_CODE_DIRECTORY),
            CSSLOT_REQUIREMENTS => (1, CSMAGIC_REQUIREMENTS),
            CSSLOT_CMS_SIGNATURE => (2, CSMAGIC_BLOB_WRAPPER),
            // In particular, reject alternate CodeDirectories and XML/DER entitlements.
            _ => return Err(invalid("Unsupported macOS tool signature slot")),
        };
        let blob = signature
            .get(offset..length)
            .filter(|_| offset >= index_end)
            .ok_or_else(|| invalid("Invalid macOS tool signature blob offset"))?;
        let blob_len = be32(blob, 4)? as usize;
        if be32(blob, 0)? != expected_magic || !(8..=blob.len()).contains(&blob_len) {
            return Err(invalid("Invalid macOS tool signature blob"));
        }
        let end = offset + blob_len;
        if slots[entry].is_some()
            || slots
                .iter()
                .flatten()
                .any(|&(prior_start, prior_end)| offset < prior_end && prior_start < end)
        {
            return Err(invalid("Overlapping macOS tool signature blobs"));
        }
        slots[entry] = Some((offset, end));
    }
    let (start, end) = slots[0].ok_or_else(|| invalid("Missing macOS tool CodeDirectory"))?;
    Ok(&signature[start..end])
}

fn cdhash(directory: &[u8], signature_offset: u64) -> io::Result<[u8; CDHASH_SIZE]> {
    let min_size = match be32(directory, 8)? {
        0x2_0500 => 96,
        0x2_0600 if field::<12>(directory, 96)? == [0; 12] => 108,
        _ => return Err(invalid("Unsupported macOS tool CodeDirectory version")),
    };
    let flags = be32(directory, 12)?;
    let hash_start = be32(directory, 16)? as usize;
    let identifier = be32(directory, 20)? as usize;
    let special = be32(directory, 24)? as usize;
    let pages = be32(directory, 28)? as usize;
    let team = be32(directory, 48)? as usize;
    let page_shift = field::<1>(directory, 39)?[0];
    let special_start = hash_start.checked_sub(special.saturating_mul(SHA256_SIZE));
    let seal_end = hash_start.checked_add(pages.saturating_mul(SHA256_SIZE));
    if flags & CS_HARDENED != CS_HARDENED
        || flags & (CS_GET_TASK_ALLOW | CS_INVALID_ALLOWED | CS_DEBUGGED) != 0
        || field::<3>(directory, 36)? != [SHA256_SIZE as u8, 2, 0] // SHA-256, non-platform
        || !matches!(page_shift, 12 | 14)
        || u64::from(be32(directory, 32)?) != signature_offset
        || be32(directory, 40)? != 0 // spare
        || be32(directory, 44)? != 0 // scatter
        || field::<12>(directory, 52)? != [0; 12] // spare and 64-bit code limit
        || u64::from_be_bytes(field(directory, 80)?) & !1 != 0 // only MAIN_BINARY permitted
        || be32(directory, 92)? != 0 // pre-encrypted hashes
        || pages as u64 != signature_offset.div_ceil(1 << page_shift)
        || special > 2 // only Info.plist and requirements hashes
        || seal_end != Some(directory.len())
    {
        return Err(invalid("Invalid macOS tool CodeDirectory policy"));
    }
    let strings_end = special_start.ok_or_else(|| invalid("Invalid macOS tool hash offset"))?;
    let valid_string = |offset| {
        directory
            .get(offset..strings_end)
            .filter(|path| offset >= min_size && path.first().is_some_and(|byte| *byte != 0))
            .is_some_and(|path| path.contains(&0))
    };
    if !valid_string(identifier) || (team != 0 && !valid_string(team)) {
        return Err(invalid("Invalid macOS tool CodeDirectory identifier"));
    }
    field(&Sha256::digest(directory), 0)
}

/// Derives a native identity from the same private descriptor used for the exact package hash.
/// The kernel checks the code pages and signature when loading the image.
pub(crate) fn signed_cdhash(file: &mut File) -> io::Result<[u8; CDHASH_SIZE]> {
    let mut header = [0; MACH_HEADER_SIZE];
    file.read_exact_at(&mut header, 0)?;
    let flags = le32(&header, 24)?;
    if le32(&header, 0)? != MH_MAGIC_64
        || (le32(&header, 4)?, le32(&header, 8)?) != NATIVE_CPU
        || le32(&header, 12)? != MH_EXECUTE
        || flags & MH_DYLDLINK == 0
        || flags & (MH_FORCE_FLAT | MH_ALLOW_STACK_EXECUTION) != 0
    {
        return Err(invalid("macOS tool must be a native thin executable"));
    }
    let command_count = le32(&header, 16)?;
    let command_bytes = le32(&header, 20)? as usize;
    if !(8..=MAX_LOAD_COMMAND_BYTES).contains(&command_bytes)
        || !(1..=command_bytes / 8).contains(&(command_count as usize))
    {
        return Err(invalid("Invalid macOS tool load command table"));
    }
    let mut commands = vec![0; command_bytes];
    file.read_exact_at(&mut commands, MACH_HEADER_SIZE as u64)?;
    let (offset, length) = signature_location(&commands, command_count, file.metadata()?.len())?;
    let mut signature = vec![0; length];
    file.read_exact_at(&mut signature, offset)?;
    cdhash(code_directory(&signature)?, offset)
}

/// Checks the actual main image while the owner still holds the unreaped, suspended child.
pub(crate) fn authenticate(pid: u32, expected: &[u8; CDHASH_SIZE]) -> io::Result<()> {
    let signature = crate::darwin_signature::process_signature(pid)?;
    if !crate::darwin_signature::hardened_process(signature.flags?)
        || &signature.cdhash? != expected
    {
        return Err(invalid("Unverified running macOS tool image"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    const SIGNATURE_OFFSET: usize = 4096;
    const CD_SIZE: usize = 144;
    const TOOL_PATH: &[u8] = b"/usr/lib/libSystem.B.dylib";

    fn put(bytes: &mut [u8], offset: usize, value: [u8; 4]) {
        bytes[offset..offset + 4].copy_from_slice(&value);
    }

    fn command(kind: u32, len: usize) -> Vec<u8> {
        let mut bytes = vec![0; len];
        put(&mut bytes, 0, kind.to_le_bytes());
        put(&mut bytes, 4, (len as u32).to_le_bytes());
        bytes
    }

    fn path(kind: u32, header: usize, path: &[u8]) -> Vec<u8> {
        let mut bytes = command(kind, (header + path.len() + 1).next_multiple_of(8));
        put(&mut bytes, 8, (header as u32).to_le_bytes());
        bytes[header..header + path.len()].copy_from_slice(path);
        bytes
    }

    fn directory() -> [u8; CD_SIZE] {
        let mut cd = [0; CD_SIZE];
        put(&mut cd, 0, CSMAGIC_CODE_DIRECTORY.to_be_bytes());
        put(&mut cd, 4, (CD_SIZE as u32).to_be_bytes());
        put(&mut cd, 8, 0x2_0500_u32.to_be_bytes());
        put(&mut cd, 12, CS_HARDENED.to_be_bytes());
        put(&mut cd, 16, 112_u32.to_be_bytes());
        put(&mut cd, 20, 96_u32.to_be_bytes());
        put(&mut cd, 28, 1_u32.to_be_bytes());
        put(&mut cd, 32, (SIGNATURE_OFFSET as u32).to_be_bytes());
        cd[36..40].copy_from_slice(&[32, 2, 0, 12]);
        cd[96..100].copy_from_slice(b"tool");
        cd
    }

    fn signature(cd: &[u8], other: Option<u32>) -> Vec<u8> {
        let index_end = if other.is_some() { 28 } else { 20 };
        let length = index_end + cd.len() + if other.is_some() { 8 } else { 0 };
        let mut bytes = vec![0; length.next_multiple_of(16)];
        put(&mut bytes, 0, CSMAGIC_EMBEDDED_SIGNATURE.to_be_bytes());
        put(&mut bytes, 4, (length as u32).to_be_bytes());
        put(
            &mut bytes,
            8,
            (1 + u32::from(other.is_some())).to_be_bytes(),
        );
        put(&mut bytes, 16, (index_end as u32).to_be_bytes());
        bytes[index_end..index_end + cd.len()].copy_from_slice(cd);
        if let Some(slot) = other {
            put(&mut bytes, 20, slot.to_be_bytes());
            put(&mut bytes, 24, ((length - 8) as u32).to_be_bytes());
            put(&mut bytes, length - 8, CSMAGIC_BLOB_WRAPPER.to_be_bytes());
            put(&mut bytes, length - 4, 8_u32.to_be_bytes());
        }
        bytes
    }

    fn image(signature: &[u8], dyld: &[u8], dylib: &[u8], extra: Option<Vec<u8>>) -> Vec<u8> {
        let mut linkedit = command(LC_SEGMENT_64, 72);
        linkedit[8..24].copy_from_slice(b"__LINKEDIT\0\0\0\0\0\0");
        linkedit[40..48].copy_from_slice(&(SIGNATURE_OFFSET as u64).to_le_bytes());
        linkedit[48..56].copy_from_slice(&(signature.len() as u64).to_le_bytes());
        let mut embedded = command(LC_CODE_SIGNATURE, 16);
        put(&mut embedded, 8, (SIGNATURE_OFFSET as u32).to_le_bytes());
        put(&mut embedded, 12, (signature.len() as u32).to_le_bytes());
        let commands = [
            path(LC_LOAD_DYLINKER, 12, dyld),
            path(0x0c, 24, dylib),
            linkedit,
            embedded,
        ]
        .into_iter()
        .chain(extra)
        .collect::<Vec<_>>();
        let mut bytes = vec![0; MACH_HEADER_SIZE];
        put(&mut bytes, 0, MH_MAGIC_64.to_le_bytes());
        put(&mut bytes, 4, NATIVE_CPU.0.to_le_bytes());
        put(&mut bytes, 8, NATIVE_CPU.1.to_le_bytes());
        put(&mut bytes, 12, MH_EXECUTE.to_le_bytes());
        put(&mut bytes, 16, (commands.len() as u32).to_le_bytes());
        put(
            &mut bytes,
            20,
            (commands.iter().map(Vec::len).sum::<usize>() as u32).to_le_bytes(),
        );
        put(&mut bytes, 24, MH_DYLDLINK.to_le_bytes());
        bytes.extend(commands.into_iter().flatten());
        bytes.resize(SIGNATURE_OFFSET, 0);
        bytes.extend_from_slice(signature);
        bytes
    }

    fn extract(bytes: &[u8]) -> io::Result<[u8; CDHASH_SIZE]> {
        let mut file = tempfile::tempfile()?;
        file.write_all(bytes)?;
        signed_cdhash(&mut file)
    }

    #[test]
    fn extracts_sha256_code_directory_identity_from_native_descriptor() {
        let directory = directory();
        let signature = signature(&directory, Some(CSSLOT_CMS_SIGNATURE));
        let result = extract(&image(&signature, b"/usr/lib/dyld", TOOL_PATH, None)).unwrap();
        assert_eq!(result, Sha256::digest(directory)[..CDHASH_SIZE]);
    }

    #[test]
    fn outer_signature_storage_cannot_change_identity_or_extend_a_slot() {
        let directory = directory();
        let mut allocation = signature(&directory, None);
        let length = be32(&allocation, 4).unwrap() as usize;
        allocation.truncate(length);
        allocation.extend_from_slice(&directory);

        let result = extract(&image(&allocation, b"/usr/lib/dyld", TOOL_PATH, None)).unwrap();
        assert_eq!(result, Sha256::digest(directory)[..CDHASH_SIZE]);

        let mut outside = allocation.clone();
        put(&mut outside, 16, (length as u32).to_be_bytes());
        assert!(code_directory(&outside).is_err());

        let directory_start = be32(&allocation, 16).unwrap() as usize;
        put(
            &mut allocation,
            directory_start + 4,
            ((CD_SIZE + 8) as u32).to_be_bytes(),
        );
        assert!(code_directory(&allocation).is_err());
    }

    #[test]
    fn rejects_non_system_loader_paths_and_load_environment() {
        let signature = signature(&directory(), None);
        for path in [
            b"@rpath/libPlug.dylib".as_slice(),
            b"/usr/local/lib/libPlug.dylib",
            b"/usr/lib/../local/lib/libPlug.dylib",
            b"/usr/lib//libPlug.dylib",
        ] {
            assert!(extract(&image(&signature, b"/usr/lib/dyld", path, None)).is_err());
        }
        assert!(extract(&image(&signature, b"/tmp/dyld", TOOL_PATH, None)).is_err());
        for kind in [0x8000_001c, 0x27] {
            // LC_RPATH and LC_DYLD_ENVIRONMENT
            assert!(
                extract(&image(
                    &signature,
                    b"/usr/lib/dyld",
                    TOOL_PATH,
                    Some(command(kind, 16))
                ))
                .is_err()
            );
        }
    }

    #[test]
    fn rejects_incomplete_code_seals_and_non_hardened_signatures() {
        for (offset, replacement) in [
            (12, 0_u32.to_be_bytes()),                           // signing flags
            (16, u32::MAX.to_be_bytes()),                        // hash offset
            (28, 0_u32.to_be_bytes()),                           // number of sealed pages
            (32, ((SIGNATURE_OFFSET - 1) as u32).to_be_bytes()), // signing limit
            (36, [20, 1, 0, 12]),                                // SHA-1
            (44, 100_u32.to_be_bytes()),                         // scatter table
        ] {
            let mut directory = directory();
            put(&mut directory, offset, replacement);
            let image = image(
                &signature(&directory, None),
                b"/usr/lib/dyld",
                TOOL_PATH,
                None,
            );
            assert!(extract(&image).is_err());
        }
        for slot in [CSSLOT_CODE_DIRECTORY, 5, 7, 0x1000] {
            let image = image(
                &signature(&directory(), Some(slot)),
                b"/usr/lib/dyld",
                TOOL_PATH,
                None,
            );
            assert!(extract(&image).is_err());
        }
    }

    #[test]
    fn rejects_oversized_truncated_and_foreign_images() {
        let signed = image(
            &signature(&directory(), None),
            b"/usr/lib/dyld",
            TOOL_PATH,
            None,
        );
        assert!(extract(&signed[..signed.len() - 1]).is_err());
        for (offset, replacement) in [
            (0, 0xcafe_babe_u32.to_be_bytes()), // universal magic
            (4, 0x0100_0000_u32.to_le_bytes()), // foreign CPU
            (12, 6_u32.to_le_bytes()),          // dylib filetype
            (20, u32::MAX.to_le_bytes()),       // load table size
        ] {
            let mut malformed = signed.clone();
            put(&mut malformed, offset, replacement);
            assert!(extract(&malformed).is_err());
        }
    }
}
