use super::*;
use std::{path::PathBuf, process::Command, time::Duration};

fn params() -> EsptoolFlashParams {
    serde_json::from_value(serde_json::json!({
        "sourceRef": {"hostId":"test", "kind":"file", "id":"sample", "revision":"1"},
        "offset": 65536,
        "confirmedEraseStart": 65536,
        "confirmedEraseEnd": 73728
    }))
    .unwrap()
}

#[test]
fn rejects_unconfirmed_or_unaligned_erase_ranges() {
    let mut params = params();
    assert_eq!(checked_range(&params, 4097).unwrap(), (4097, 65536, 73728));
    for length in [0, 4096, 8193, u64::MAX] {
        assert!(checked_range(&params, length).is_err());
    }
    params.offset += 1;
    assert!(checked_range(&params, 4097).is_err());
    params.offset = FLASH_LIMIT - SECTOR;
    params.confirmed_erase_start = params.offset;
    params.confirmed_erase_end = FLASH_LIMIT;
    assert!(checked_range(&params, u64::from(SECTOR)).is_ok());
    assert!(checked_range(&params, u64::from(SECTOR) + 1).is_err());
}

#[test]
fn bounded_output_does_not_recover_a_marker_from_an_overlong_line() {
    let mut parser = Lines::default();
    let mut seen = Vec::new();
    parser.push(&vec![b' '; MAX_LINE + 1], |line| seen.push(line.to_vec()));
    parser.push(b"Hash of data verified.\r\nWriting at 0x00010", |line| {
        seen.push(line.to_vec())
    });
    parser.push(b"008 [50%]\r\n", |line| seen.push(line.to_vec()));
    assert_eq!(seen, [b"Writing at 0x00010008 [50%]"]);
    assert_eq!(writing_progress(&seen[0], 65536, 16), Some(50));
    assert_eq!(writing_progress(b"Writing at 0x0000ffff", 65536, 16), None);
    assert_eq!(writing_progress(b"Writing at 0x00010014", 65536, 16), None);
}

#[test]
fn simulated_process_preserves_progress_exit_and_verification_evidence() {
    let directory = test_directory();
    let executable = directory.path().join("esptool.exe");
    let source = directory.path().join("fixture.rs");
    fs::write(&source, include_str!("test_probe.rs")).unwrap();
    let compile = Command::new(std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
        .arg("--edition=2024")
        .arg(&source)
        .arg("-o")
        .arg(&executable)
        .output()
        .unwrap();
    assert!(
        compile.status.success(),
        "{}",
        String::from_utf8_lossy(&compile.stderr)
    );

    let params = params();
    let firmware = directory.path().join("firmware.bin");
    let config = directory.path().join("esptool.cfg");
    fs::write(&config, b"[esptool]\n").unwrap();
    let mut flash = PreparedFlash {
        receipt: EsptoolFlashResult {
            source_ref: params.source_ref,
            firmware_sha256: hex_digest(Sha256::digest([0; 16])).unwrap(),
            offset: params.offset,
            byte_length: 16,
            erase_start: params.confirmed_erase_start,
            erase_end: params.confirmed_erase_end,
            process_started: false,
            write_verified: false,
            reopen_error_code: None,
        },
        environment: environment(directory.path(), &config).unwrap(),
        _files: [
            lock(&executable).unwrap(),
            lock(&config).unwrap(),
            lock(&source).unwrap(),
        ],
        directory,
    };
    for (mode, exit, verified) in [(1, 0, true), (2, 0, false), (3, 2, false), (4, 0, false)] {
        fs::write(&firmware, [mode; 16]).unwrap();
        let _firmware_guard = lock(&firmware).unwrap();
        flash.receipt.process_started = false;
        flash.receipt.write_verified = false;
        let cancelled = AtomicBool::new(false);
        let mut progress = Vec::new();
        let result = flash.run(r"\\.\COM317", deadline(), &cancelled, |percent| {
            progress.push(percent);
            if mode == 4 && percent == 50 {
                cancelled.store(true, Ordering::Release);
            }
        });
        assert!(flash.receipt().process_started);
        assert_eq!(flash.receipt().write_verified, verified);
        assert_eq!(&progress[..2], &[0, 50]);
        match mode {
            4 => {
                assert_eq!(result.unwrap_err().code, "CANCELLED");
                assert_eq!(progress, [0, 50]);
            }
            _ => {
                assert_eq!(result.unwrap(), exit);
                assert_eq!(
                    &progress[2..],
                    if verified { &[99, 100][..] } else { &[99][..] }
                );
            }
        }
    }
    let cancelled = AtomicBool::new(true);
    flash.receipt.process_started = false;
    assert_eq!(
        flash
            .run("COM317", deadline(), &cancelled, |_| unreachable!())
            .unwrap_err()
            .code,
        "CANCELLED"
    );
    assert!(!flash.receipt().process_started);
}

#[test]
#[ignore = "requires the verified Espressif Windows x64 esptool 5.7.0 executable"]
fn official_version_and_write_help_run_in_the_owned_job_without_serial() {
    let original = PathBuf::from(std::env::var_os("SWB_ESPTOOL_ACCEPTANCE_EXE").unwrap());
    let directory = test_directory();
    let executable = directory.path().join("esptool.exe");
    let config = directory.path().join("esptool.cfg");
    let firmware = directory.path().join("firmware.bin");
    stage_executable(&original, &executable).unwrap();
    fs::write(&config, b"[esptool]\n").unwrap();
    fs::write(&firmware, [1, 2, 3]).unwrap();
    let _files = [
        lock(&executable).unwrap(),
        lock(&firmware).unwrap(),
        lock(&config).unwrap(),
    ];
    let environment = environment(directory.path(), &config).unwrap();
    let cancel = AtomicBool::new(false);
    probe_version(&executable, &environment, deadline(), &cancel).unwrap();

    // Click 在执行子命令或打开串口之前处理帮助选项。
    let mut args = write_arguments("COM4294967295", "0x10000", &firmware).to_vec();
    args.push(OsStr::new("--help"));
    let mut help = Vec::new();
    let exit = run_observed_tool(
        &executable,
        &args,
        Some(ObservedOutput {
            environment: &environment,
            observe: &mut |event| {
                if let ToolOutput::Bytes(bytes) = event {
                    help.extend_from_slice(bytes);
                }
            },
        }),
        deadline(),
        &cancel,
    )
    .unwrap();
    assert_eq!(exit, 0, "{}", String::from_utf8_lossy(&help));
    let help = String::from_utf8_lossy(&help);
    assert!(help.contains("write-flash [OPTIONS]"), "{help}");
}

fn test_directory() -> tempfile::TempDir {
    tempfile::Builder::new()
        .prefix("esptool 软件验收 ")
        .tempdir_in(std::env::temp_dir().canonicalize().unwrap())
        .unwrap()
}

fn deadline() -> Instant {
    Instant::now() + Duration::from_secs(30)
}
