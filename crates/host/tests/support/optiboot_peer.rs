//! A bounded STK500v1 peer for the signed Arduino Uno recipe.
use std::{
    fs::File,
    io::{self, Read, Write},
    time::Duration,
};

pub(super) struct ProgramProof {
    pub(super) flash: Vec<u8>,
    pub(super) written_pages: Vec<usize>,
    pub(super) read_pages: Vec<usize>,
    pub(super) pending_write: Option<(usize, [u8; PAGE_SIZE])>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Scenario {
    ExactReadback,
    CorruptReadback,
    CancelAtSecondPage,
}

const END_OF_FRAME: u8 = 0x20;
const IN_SYNC: u8 = 0x14;
const OK: u8 = 0x10;
const PAGE_SIZE: usize = 128;

pub(super) async fn program(port: &mut File, scenario: Scenario) -> ProgramProof {
    let mut proof = ProgramProof {
        flash: vec![0xff; 32 * 1024],
        written_pages: Vec::new(),
        read_pages: Vec::new(),
        pending_write: None,
    };
    let mut address = 0;

    loop {
        let [command] = read(port).await;
        let mut reply = vec![IN_SYNC];
        match command {
            0x30 | 0x50 | 0x51 => {} // Synchronize, enter, and leave programming mode.
            0x41 => {
                let [parameter] = read(port).await;
                reply.push(match parameter {
                    0x81 => 8,
                    0x82 => 0,
                    _ => 3,
                });
            }
            0x42 => {
                let _: [u8; 20] = read(port).await;
            }
            0x45 => {
                let [length] = read(port).await;
                assert!(
                    (4..=5).contains(&length),
                    "unexpected device extension length"
                );
                let mut parameters = [0; 4];
                read_exact(port, &mut parameters[..usize::from(length - 1)]).await;
            }
            0x55 => address = usize::from(u16::from_le_bytes(read(port).await)) * 2,
            0x56 => {
                let _: [u8; 4] = read(port).await;
                reply.push(0);
            }
            0x64 | 0x74 => {
                let [high, low, memory] = read(port).await;
                let length = usize::from(u16::from_be_bytes([high, low]));
                assert_eq!(memory, b'F');
                assert_eq!(length, PAGE_SIZE);
                assert_eq!(address % PAGE_SIZE, 0);
                let page = &mut proof.flash[address..address + length];
                if command == 0x64 {
                    let data = read(port).await;
                    if scenario == Scenario::CancelAtSecondPage && address == PAGE_SIZE {
                        assert_eq!(read(port).await, [END_OF_FRAME]);
                        // The tool is waiting for an acknowledgement. Preserve the first
                        // page and expose the second request without committing it.
                        proof.pending_write = Some((address, data));
                        return proof;
                    }
                    page.copy_from_slice(&data);
                    proof.written_pages.push(address);
                } else {
                    reply.extend_from_slice(page);
                    if scenario == Scenario::CorruptReadback && address == 0 {
                        reply[1] ^= 1;
                    }
                    proof.read_pages.push(address);
                }
            }
            0x75 => reply.extend([0x1e, 0x95, 0x0f]), // ATmega328P signature.
            other => panic!("unexpected STK500v1 command {other:#04x}"),
        }
        assert_eq!(read(port).await, [END_OF_FRAME], "command {command:#04x}");
        reply.push(OK);
        port.write_all(&reply).unwrap();
        if command == 0x51 {
            return proof;
        }
    }
}

async fn read<const SIZE: usize>(port: &mut File) -> [u8; SIZE] {
    let mut buffer = [0; SIZE];
    read_exact(port, &mut buffer).await;
    buffer
}

pub(super) async fn read_exact(port: &mut File, mut destination: &mut [u8]) {
    while !destination.is_empty() {
        match port.read(destination) {
            Ok(0) => tokio::time::sleep(Duration::from_millis(5)).await,
            Ok(count) => destination = &mut destination[count..],
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            Err(error) => panic!("independent serial read: {error}"),
        }
    }
}
