use std::{
    env, fs,
    io::{self, Write},
    path::Path,
    process, thread,
    time::Duration,
};

fn main() {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let config = env::var_os("ESPTOOL_CFGFILE").unwrap();
    let config = Path::new(&config);
    assert_eq!(&fs::read(config).unwrap(), b"[esptool]\n");
    assert!(env::var_os("ESPTOOL_PORT").is_none());
    let mut stdout = io::stdout().lock();
    if args.as_slice() == ["version"] {
        stdout.write_all(b"5.7.0").unwrap();
        if !config.with_file_name("version-at-eof").exists() {
            stdout.write_all(b"\r\n").unwrap();
        }
        return;
    }

    assert_eq!(args.len(), 7);
    assert_eq!(
        &args[..6],
        [
            "--chip",
            "auto",
            "--port",
            "COM317",
            "write-flash",
            "0x10000"
        ]
    );
    let path = Path::new(&args[6]);
    assert!(path.is_absolute());
    assert_eq!(path.file_name().unwrap(), "firmware.bin");
    let firmware = fs::read(path).unwrap();
    assert_eq!(firmware.len(), 16);
    assert_eq!(firmware, [firmware[0]; 16]);
    stdout
        .write_all(b"Writing at 0x0000ffff\rWriting at 0x00010014\r")
        .unwrap();
    if firmware[0] == 6 {
        stdout.write_all(b"Writing at 0x001000c [75%]\r").unwrap();
    }
    if firmware[0] == 7 {
        stdout.write_all(b"Writing at 0x0001000cf [75%]\r").unwrap();
    }
    stdout.write_all(b"Writing at 0x00010008 [50%]\r").unwrap();
    stdout.flush().unwrap();
    if firmware[0] == 4 {
        thread::sleep(Duration::from_secs(60));
        unreachable!("the owning Job should have stopped the probe");
    }
    stdout
        .write_all(b"Writing at 0x00010004 [25%]\rVerifying written data...\n")
        .unwrap();
    if firmware[0] != 2 {
        stdout.write_all(b"Hash of data ").unwrap();
        stdout.flush().unwrap();
        thread::sleep(Duration::from_millis(30));
        stdout.write_all(b"verified.").unwrap();
        if firmware[0] != 5 {
            stdout.write_all(b"\r\n").unwrap();
        }
    }
    stdout.flush().unwrap();
    if firmware[0] == 3 {
        process::exit(2);
    }
}
