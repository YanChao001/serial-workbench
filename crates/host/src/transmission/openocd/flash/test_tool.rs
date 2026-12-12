use std::{fs, io::Write, path::Path};

fn main() {
    let control = Path::new(env!("SWB_OPENOCD_TEST_CONTROL"));
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let mut trace = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(control.join("trace"))
        .unwrap();
    let id = std::process::id();
    let version = if control.join("wrong-version").exists() {
        "0.12.1"
    } else {
        "0.12.0"
    };
    println!("Open On-Chip Debugger {version}");
    if args == ["--version"] {
        assert!(!Path::new("firmware.bin").exists());
        writeln!(trace, "version {id}").unwrap();
        return;
    }
    let [first, setup, second, script] = args.as_slice() else {
        panic!("Expected fixed OpenOCD arguments");
    };
    assert_eq!((first.as_str(), second.as_str()), ("-c", "-c"));
    assert!(setup.contains("adapter serial {SWBTEST123}"));
    if script.contains("SWB_OPENOCD_ID") {
        writeln!(trace, "inspect {id}").unwrap();
        println!("SWB_OPENOCD_ID 10016413");
        println!("SWB_OPENOCD_FLASH 0400 0fffaaed");
        println!("SWB_OPENOCD_UID abc1234567890abc78aa0099");
        return;
    }
    assert_eq!(script.matches("swb_require_target 0x10016413").count(), 2);
    let flash = control.join("simulated-flash");
    if script.contains("SWB_OPENOCD_WRITE_COMPLETE") {
        assert!(script.contains(
            "flash erase_sector swb.flash 4 5\nflash write_bank swb.flash firmware.bin 65536"
        ));
        assert!(!script.contains("dump_image"));
        assert!(
            script.rfind("swb_require_target 0x10016413").unwrap()
                < script.find("flash erase_sector").unwrap()
        );
        writeln!(trace, "write {id}").unwrap();
        fs::write(&flash, fs::read("firmware.bin").unwrap()).unwrap();
        if control.join("hold-write").exists() {
            std::thread::sleep(std::time::Duration::from_secs(90));
        }
        println!("SWB_OPENOCD_WRITE_COMPLETE");
    } else {
        assert!(script.contains("dump_image readback.bin 0x08010000 65537"));
        assert!(!script.contains("flash write_bank"));
        writeln!(trace, "readback {id}").unwrap();
        let mut data = fs::read(&flash).unwrap();
        if control.join("corrupt-readback").exists() {
            data[0] ^= 1;
        }
        fs::write("readback.bin", data).unwrap();
        println!("SWB_OPENOCD_READBACK_COMPLETE");
    }
}
