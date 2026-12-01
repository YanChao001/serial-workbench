use std::{fs, io::Write, path::Path, time::Duration};

fn main() {
    const PATH: &str = env!("SWB_DFU_TEST_USB_PATH");
    let control = Path::new(env!("SWB_DFU_TEST_CONTROL"));
    let mode = fs::read_to_string(control.join("mode")).unwrap_or_default();
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let (list, selection) = if args.first().is_some_and(|arg| arg == "--list") {
        (true, &args[1..])
    } else {
        (false, args.as_slice())
    };
    let expected = [
        "--device",
        ",0483:df11",
        "--path",
        PATH,
        "--devnum",
        "15",
        "--serial",
        ",SWB-USB-DFU-FIXTURE",
        "--cfg",
        "1",
        "--intf",
        "0",
        "--alt",
        "0",
    ];
    let discovering = list
        && selection
            .iter()
            .map(String::as_str)
            .eq(expected[..2].iter().copied());
    assert!(discovering || selection.starts_with(&expected.map(str::to_owned)));
    let mut trace = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(control.join("trace"))
        .unwrap();
    if list {
        assert!(discovering || selection.len() == expected.len());
        let count = fs::read_to_string(control.join("trace"))
            .unwrap()
            .lines()
            .count();
        writeln!(trace, "{}", if discovering { "discover" } else { "list" }).unwrap();
        let serial = if mode == "replace" && count > 1 {
            "REPLACEMENT"
        } else {
            "SWB-USB-DFU-FIXTURE"
        };
        println!("dfu-util 0.11");
        println!(
            r#"Found DFU: [0483:df11] ver=2200, devnum=15, cfg=1, intf=0, path="{PATH}", alt=0, name="@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg", serial="{serial}""#
        );
        if discovering {
            println!(
                r#"Found DFU: [0483:df11] ver=2200, devnum=15, cfg=1, intf=0, path="{PATH}", alt=1, name="@OTP Memory  /0x1fff7800/01*512Ba", serial="{serial}""#
            );
        }
        return;
    }
    match &selection[expected.len()..]
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()[..]
    {
        [
            "--dfuse-address",
            "0x08000000",
            "--download",
            "firmware.bin",
        ] => {
            writeln!(trace, "write").unwrap();
            if mode == "write-fails" {
                std::process::exit(74);
            }
            fs::write(control.join("flash.bin"), fs::read("firmware.bin").unwrap()).unwrap();
            println!("Download\t[=========================] 100% 47 bytes");
            if mode == "hold" {
                fs::write(control.join("started"), b"true").unwrap();
                std::thread::sleep(Duration::from_secs(30));
            }
        }
        [
            "--dfuse-address",
            "0x08000000:47",
            "--upload",
            "readback.bin",
        ] => {
            writeln!(trace, "read").unwrap();
            if mode == "read-fails" {
                std::process::exit(74);
            }
            let mut image = fs::read(control.join("flash.bin")).unwrap();
            if mode == "corrupt" {
                image[0] ^= 0xff;
            } else if mode == "truncate" {
                image.pop();
            }
            fs::write("readback.bin", image).unwrap();
            println!("Upload\t[=========================] 100% 47 bytes");
        }
        rest => panic!("Unexpected USB DFU arguments: {rest:?}"),
    }
}
