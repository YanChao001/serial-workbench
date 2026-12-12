use super::super::*;
use super::{
    FLASH_LIMIT, SECTOR, WINDOWS_IMAGE_BYTES, WINDOWS_IMAGE_SHA256, fixed_recipe, project_receipt,
};
use serial_workbench_core::{NodePackageId, SerialToolRecipeParams};
use std::{process::Command, time::Duration};

fn params() -> SerialToolRecipeParams {
    serde_json::from_value(serde_json::json!({
        "recipeId": "swb.compat.esptool.single-image",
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
    let recipe = fixed_recipe();
    assert_eq!(
        checked_range(&params, &recipe, 4097).unwrap(),
        (4097, 73728)
    );
    for length in [0, 4096, 8193, u64::MAX] {
        assert_eq!(
            checked_range(&params, &recipe, length).unwrap_err().code,
            "INVALID_ARGUMENT"
        );
    }
    params.offset += 1;
    assert!(checked_range(&params, &recipe, 4097).is_err());
    params.offset = FLASH_LIMIT - SECTOR;
    params.confirmed_erase_start = params.offset;
    params.confirmed_erase_end = FLASH_LIMIT;
    assert!(checked_range(&params, &recipe, u64::from(SECTOR)).is_ok());
    assert!(checked_range(&params, &recipe, u64::from(SECTOR) + 1).is_err());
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
    assert_eq!(super::read_progress(&seen[0], 65536, 16), Some(50));
    assert_eq!(
        super::read_progress(b"Writing at 0x0000ffff", 65536, 16),
        None
    );
    assert_eq!(
        super::read_progress(b"Writing at 0x00010013", 65536, 16),
        Some(99)
    );
    assert_eq!(
        super::read_progress(b"Writing at 0x00010014", 65536, 16),
        None
    );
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

    let firmware = directory.path().join("firmware.bin");
    let config = directory.path().join("esptool.cfg");
    fs::write(&config, b"[esptool]\n").unwrap();
    let environment =
        tool_environment(directory.path(), Some(("ESPTOOL_CFGFILE", &config))).unwrap();
    let locks = vec![lock(&executable).unwrap(), lock(&config).unwrap()];
    let mut flash = prepared_flash(
        directory,
        ToolFiles {
            executable,
            firmware: firmware.clone(),
            config,
            environment,
            _locked: locks,
        },
    );
    let cancel = AtomicBool::new(false);
    let probe = |mode| {
        probe_version(
            &flash.files,
            &flash.recipe,
            mode,
            flash.directory.path(),
            deadline(),
            &cancel,
        )
    };
    probe(RecipeMode::LegacyEsptool).unwrap();
    fs::write(flash.directory.path().join("version-at-eof"), b"").unwrap();
    assert_eq!(
        probe(RecipeMode::LegacyEsptool).unwrap_err().code,
        "TOOL_VERSION_MISMATCH"
    );
    probe(RecipeMode::Signed).unwrap();

    for (scenario, exit, verified, first_progress) in [
        (1, 0, true, 50),
        (2, 0, false, 50),
        (3, 2, false, 50),
        (4, 0, false, 50),
        (5, 0, false, 50),
        (6, 0, true, 50),
        (7, 0, true, 75),
    ] {
        fs::write(&firmware, [scenario; 16]).unwrap();
        let _firmware_guard = lock(&firmware).unwrap();
        flash.receipt.process_started = false;
        flash.receipt.write_verified = false;
        let cancelled = AtomicBool::new(false);
        let mut progress = Vec::new();
        let result = flash.run(r"\\.\COM317", deadline(), &cancelled, |percent| {
            progress.push(percent);
            if scenario == 4 && percent == 50 {
                cancelled.store(true, Ordering::Release);
            }
        });
        let receipt = project_receipt(&flash).unwrap();
        assert!(receipt.process_started);
        assert_eq!(receipt.write_verified, verified);
        assert_eq!(receipt.source_ref, params().source_ref);
        assert_eq!(receipt.firmware_sha256, flash.receipt.firmware_sha256);
        assert_eq!(receipt.offset, 65536);
        assert_eq!(receipt.byte_length, 16);
        assert_eq!((receipt.erase_start, receipt.erase_end), (65536, 73728));
        assert_eq!(&progress[..2], &[0, first_progress]);
        match scenario {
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
    assert!(!project_receipt(&flash).unwrap().process_started);

    flash.mode = RecipeMode::Signed;
    assert!(project_receipt(&flash).is_none());
    fs::write(&firmware, [5; 16]).unwrap();
    let _firmware_guard = lock(&firmware).unwrap();
    let mut progress = Vec::new();
    let cancel = AtomicBool::new(false);
    assert_eq!(
        flash
            .run("COM317", deadline(), &cancel, |percent| progress
                .push(percent))
            .unwrap(),
        0
    );
    assert!(flash.receipt().write_verified);
    assert_eq!(progress, [0, 50, 100]);
}

#[test]
#[ignore = "requires the verified Espressif Windows x64 esptool 5.7.0 executable"]
fn official_version_and_write_help_run_in_the_owned_job_without_serial() {
    let original = PathBuf::from(std::env::var_os("SWB_ESPTOOL_ACCEPTANCE_EXE").unwrap());
    let directory = test_directory();
    let executable = directory.path().join("esptool.exe");
    let config = directory.path().join("esptool.cfg");
    let firmware = directory.path().join("firmware.bin");
    let digest = Digest::try_from(WINDOWS_IMAGE_SHA256).unwrap();
    let pinned = stage_verified_file(&original, WINDOWS_IMAGE_BYTES, &digest, &executable, || {
        Ok(())
    })
    .unwrap();
    fs::write(&config, b"[esptool]\n").unwrap();
    fs::write(&firmware, [1, 2, 3]).unwrap();
    let locks = vec![pinned, lock(&firmware).unwrap(), lock(&config).unwrap()];
    let environment =
        tool_environment(directory.path(), Some(("ESPTOOL_CFGFILE", &config))).unwrap();
    let flash = prepared_flash(
        directory,
        ToolFiles {
            executable,
            firmware,
            config,
            environment,
            _locked: locks,
        },
    );
    let cancel = AtomicBool::new(false);
    probe_version(
        &flash.files,
        &flash.recipe,
        flash.mode,
        flash.directory.path(),
        deadline(),
        &cancel,
    )
    .unwrap();

    // Click 在执行子命令或打开串口之前处理帮助选项。
    let mut args = flash.write_arguments("COM4294967295");
    args.push("--help".into());
    let args = args.iter().map(OsString::as_os_str).collect::<Vec<_>>();
    let mut help = Vec::new();
    let exit = flash
        .files
        .run(
            flash.directory.path(),
            &args,
            &mut |event| {
                if let ToolOutput::Bytes(bytes) = event {
                    help.extend_from_slice(bytes);
                }
            },
            deadline(),
            &cancel,
        )
        .unwrap();
    assert_eq!(exit, 0, "{}", String::from_utf8_lossy(&help));
    let help = String::from_utf8_lossy(&help);
    assert!(help.contains("write-flash [OPTIONS]"), "{help}");
}

fn prepared_flash(directory: tempfile::TempDir, files: ToolFiles) -> PreparedSerialTool {
    const FIRMWARE_LENGTH: u32 = 16;
    let params = params();
    let recipe = fixed_recipe();
    PreparedSerialTool {
        receipt: SerialToolRecipeResult {
            package_id: NodePackageId::try_from("example.esptool-compatibility").unwrap(),
            archive_sha256: hex_digest(Sha256::digest(b"test archive")).unwrap(),
            recipe_id: recipe.id.clone(),
            tool_id: recipe.tool_id.clone(),
            tool_version: recipe.probe_output_line.clone(),
            source_ref: params.source_ref,
            firmware_sha256: hex_digest(Sha256::digest([0; FIRMWARE_LENGTH as usize])).unwrap(),
            offset: params.offset,
            byte_length: FIRMWARE_LENGTH,
            erase_start: params.confirmed_erase_start,
            erase_end: params.confirmed_erase_end,
            process_started: false,
            write_verified: false,
            reopen_error_code: None,
        },
        staged_firmware_length: FIRMWARE_LENGTH,
        recipe,
        mode: RecipeMode::LegacyEsptool,
        files,
        directory,
    }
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
