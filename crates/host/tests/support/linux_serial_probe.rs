use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    os::unix::fs::OpenOptionsExt,
};

fn main() -> io::Result<()> {
    let arguments = std::env::args().skip(1).collect::<Vec<_>>();
    match arguments.as_slice() {
        [command] if command == "identify" => {
            println!("fixture version 1.0.0");
        }
        [command, port, offset, input] if command == "program" => {
            assert_eq!(port, "/dev/tnt0");
            assert_eq!(offset, "0x100");
            let image = fs::read(input.strip_prefix("image=").unwrap())?;
            assert_eq!(image, b"SWB linux signed tool fixture");
            // Linux O_NOCTTY. The fixture uses only the isolated tty0tty driver.
            let mut serial = OpenOptions::new().write(true).custom_flags(0x100).open(port)?;
            serial.write_all(&image)?;
            println!("Programmed 42%");
            println!("Fixture readback verified");
        }
        _ => panic!("unexpected signed tool arguments"),
    }
    Ok(())
}
