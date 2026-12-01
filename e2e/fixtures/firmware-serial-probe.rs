//! 独立 Windows 工具夹具，文件句柄替代实际串口。
use std::{
    env, fs,
    io::{self, Write},
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    process::ExitCode,
    thread,
    time::Duration,
};

fn run() -> Result<u8, Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let data = fs::read_to_string(env::var_os("SWB_TEST_CFGFILE").ok_or("missing config")?)?;
    let data = PathBuf::from(data);
    if !data.is_absolute() {
        return Err("invalid fixture directory".into());
    }
    let hex_mode = cfg!(fixture_hex);
    let label = if hex_mode { "hex" } else { "percent" };
    match args.as_slice() {
        [arg] if hex_mode && arg == "version-hex" => {
            println!("Hex probe 1");
            return Ok(0);
        }
        [arg] if !hex_mode && arg == "version-percent" => {
            println!("Percent probe 1");
            return Ok(0);
        }
        [arg] if !hex_mode && arg == "version-percent-next" => {
            println!("Percent probe 2");
            return Ok(0);
        }
        _ => {}
    }
    let port = "COM4294967294";
    let firmware = match args.as_slice() {
        [command, address, offset, path]
            if hex_mode && command == "flash-hex" && address == port && offset == "0x10000" =>
        {
            Path::new(path)
        }
        [command, address, path] if !hex_mode && command == "flash-percent" && address == port => {
            Path::new(
                path.to_str()
                    .and_then(|value| value.strip_prefix("image="))
                    .ok_or("invalid input arg")?,
            )
        }
        _ => return Err("invalid write args".into()),
    };
    if !firmware.is_absolute()
        || firmware
            .file_name()
            .is_none_or(|name| name != "firmware.bin")
    {
        return Err("firmware was not staged".into());
    }
    let contents = fs::read(firmware)?;
    let &[mode, 0x42, 0x01, 0xfe, 3, 7, 8, 9] = contents.as_slice() else {
        return Err("firmware bytes differ".into());
    };
    let device = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(data.join("firmware-device.lock"))?;
    let bytes: String = contents.iter().map(|byte| format!("{byte:02x}")).collect();
    fs::write(data.join(format!("tool-{label}-{mode}.txt")), bytes)?;
    if hex_mode {
        println!("HEX written 0x00010004");
    } else {
        println!("Flash progress 42%");
    }
    io::stdout().flush()?;
    let code = match mode {
        1 => {
            println!("Flash {label} verified");
            0
        }
        2 => 7,
        3 => {
            thread::sleep(Duration::from_secs(150));
            8
        }
        _ => return Err("invalid fixture mode".into()),
    };
    drop(device);
    Ok(code)
}

fn main() -> ExitCode {
    match run() {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            eprintln!("{error}");
            ExitCode::from(9)
        }
    }
}
