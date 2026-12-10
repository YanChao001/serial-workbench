use std::{
    io::{self, Read, Write},
    os::unix::net::UnixStream,
};

unsafe extern "C" {
    fn getppid() -> i32;
}

fn main() -> io::Result<()> {
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    match arguments.as_slice() {
        [command] if command == "identify" => println!("fixture version 1.0.0"),
        [command, port, offset, image] if command == "program" => {
            assert_eq!(port, "/dev/tnt0");
            assert_eq!(offset, "0x100");
            assert!(image.starts_with("image="));
            let mut guard = UnixStream::connect(env!("SWB_TEST_RESTART_PROBE_SOCKET"))?;
            guard.write_all(&std::process::id().to_ne_bytes())?;
            guard.write_all(&unsafe { getppid() }.to_ne_bytes())?;
            // A fixture-controlled guard keeps the program here before opening any device.
            assert_eq!(guard.read(&mut [0])?, 0);
        }
        _ => panic!("unexpected signed restart probe arguments"),
    }
    Ok(())
}
