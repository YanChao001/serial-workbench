//! 由签名交接用例预先编译并安装的独立 Windows 测试工具。
use std::{
    fs::{self, OpenOptions},
    os::windows::fs::OpenOptionsExt,
    path::Path,
    process::{self, ExitCode},
    thread,
    time::{Duration, Instant},
};

fn main() -> ExitCode {
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    let locator = env!("SWB_TOOL_HANDOFF_PROBE_LOCATOR");
    let directory = Path::new(env!("SWB_TOOL_HANDOFF_PROBE_DIRECTORY"));
    let report_staged_bytes =
        option_env!("SWB_TOOL_HANDOFF_PROBE_REPORT_STAGED_BYTES") == Some("1");
    let mut firmware = None;
    match args.as_slice() {
        [first] if first == "identify" => {
            if fs::File::create(directory.join("tool-probed")).is_err() {
                return ExitCode::from(3);
            }
            println!("fixture version 1.0.0");
            return ExitCode::SUCCESS;
        }
        [port] if port == locator => {}
        [operation, port, offset, input]
            if operation == "program" && port == locator && offset == "0x100" =>
        {
            let Some(path) = input
                .to_str()
                .and_then(|value| value.strip_prefix("image="))
            else {
                return ExitCode::from(2);
            };
            let path = Path::new(path);
            if !path.is_absolute() || path.file_name().is_none_or(|name| name != "firmware.bin") {
                return ExitCode::from(2);
            }
            let Ok(bytes) = fs::read(path) else {
                return ExitCode::from(2);
            };
            if !report_staged_bytes
                && !matches!(
                    bytes.as_slice(),
                    [1, 2, 3] | [1, 2, 4] | [1, 2, 5] | [b':', 2, 3]
                )
            {
                return ExitCode::from(2);
            }
            firmware = Some(bytes);
        }
        _ => return ExitCode::from(2),
    }
    let Ok(device) = OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(directory.join("device.lock"))
    else {
        return ExitCode::from(3);
    };
    if firmware.is_some() {
        println!("Programmed 50%");
    }
    let entered = directory.join("tool-entered");
    let pending = directory.join("tool-entered.tmp");
    if fs::write(&pending, process::id().to_string())
        .and_then(|()| fs::rename(pending, entered))
        .is_err()
    {
        return ExitCode::from(4);
    }
    let release = directory.join("tool-release");
    let deadline = Instant::now() + Duration::from_secs(60);
    while !release.is_file() {
        if Instant::now() >= deadline {
            return ExitCode::from(5);
        }
        thread::sleep(Duration::from_millis(10));
    }
    drop(device);
    if fs::File::create(directory.join("tool-exited")).is_err() {
        return ExitCode::from(6);
    }
    match firmware.as_deref() {
        Some(bytes) if report_staged_bytes => {
            if fs::write(directory.join("tool-staged-firmware.bin"), bytes).is_err() {
                return ExitCode::from(8);
            }
            println!("Fixture verified {} bytes", bytes.len());
        }
        Some([1, 2, 3] | [b':', 2, 3]) => println!("Fixture readback verified"),
        Some([1, 2, 4]) => return ExitCode::from(7),
        _ => {}
    }
    ExitCode::SUCCESS
}
