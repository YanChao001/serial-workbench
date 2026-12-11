//! Arduino Due Programming Port UART peer with independent two-plane Flash state.
use super::optiboot_peer::read_exact;
use std::{fs::File, io::Write, ops::Range};

const SRAM: u32 = 0x2000_1000;
const FLASH_BASE: u32 = 0x0008_0000;
const PAGE: usize = 256;
const PLANE: usize = 256 * 1024;
pub(super) const FLASH_BYTES: usize = 2 * PLANE;
const XMODEM_BLOCK: usize = 128;
const ACK: u8 = 0x06;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Scenario {
    Verified,
    CorruptReadback,
    CancelSecondPage,
}

pub(super) struct Proof {
    pub(super) flash: Vec<u8>,
    pub(super) erased: Vec<usize>,
    pub(super) programmed: Vec<usize>,
    pub(super) readback: Vec<usize>,
    pub(super) pending_input: Option<Vec<u8>>,
    pub(super) booted: bool,
}

pub(super) async fn program(port: &mut File, scenario: Scenario) -> Proof {
    let mut proof = Proof {
        flash: vec![0x5a; FLASH_BYTES],
        erased: Vec::new(),
        programmed: Vec::new(),
        readback: Vec::new(),
        pending_input: None,
        booted: false,
    };
    let mut sram = [0x3c; 1024];
    let mut pending_page = None;
    let mut boot_flash = false;
    for _ in 0..2 {
        assert_eq!(read::<1>(port).await, [0x80]);
        port.write_all(&[0x80]).unwrap();
    }
    assert_eq!(read::<1>(port).await, [b'#']);
    port.write_all(b"\n\r>").unwrap();
    assert_eq!(read::<2>(port).await, *b"N#");
    port.write_all(b"\n\r").unwrap();
    assert_eq!(read::<2>(port).await, *b"V#");
    port.write_all(b"SAM-BA 2.0\n\r").unwrap();

    loop {
        let [command] = read(port).await;
        let (address, value) = read_arguments(port).await;
        match command {
            b'w' => {
                let response = match address {
                    0 => 0x2000_1000,
                    0xe000_ed00 => 0x410f_c231,
                    0x400e_0740 => 0,
                    0x400e_0940 => 0x285e_0a60,
                    0x400e_0944 => 0,
                    0x400e_0a08 | 0x400e_0c08 => 1,
                    0x400e_0a0c => u32::from(boot_flash) << 1,
                    _ => panic!("unexpected SAM-BA word read {address:#010x}"),
                };
                assert_eq!(value, Some(4));
                port.write_all(&u32::to_le_bytes(response)).unwrap();
            }
            b'W' => {
                let value = value.unwrap();
                match address {
                    0x400e_0a00 | 0x400e_0c00 => assert_eq!(value, 6 << 8),
                    0x400e_0a04 | 0x400e_0c04 => {
                        assert_eq!(value >> 24, 0x5a);
                        let plane = usize::from(address == 0x400e_0c04);
                        let argument = (value >> 8) & 0xffff;
                        match value as u8 {
                            5 => {
                                assert_eq!(argument, 0);
                                proof.flash[plane * PLANE..(plane + 1) * PLANE].fill(0xff);
                                proof.erased.push(plane);
                            }
                            1 => {
                                let offset = plane * PLANE + argument as usize * PAGE;
                                let (destination, data): (usize, [u8; PAGE]) =
                                    pending_page.take().unwrap();
                                assert_eq!(destination, offset);
                                assert_eq!(proof.erased, [0, 1]);
                                for (target, source) in
                                    proof.flash[offset..offset + PAGE].iter_mut().zip(data)
                                {
                                    *target &= source;
                                }
                                proof.programmed.push(offset / PAGE);
                            }
                            13 => assert_eq!((plane, argument), (0, 0)),
                            11 => {
                                assert_eq!((plane, argument), (0, 1));
                                boot_flash = true;
                            }
                            _ => panic!("unexpected EEFC command {value:#010x}"),
                        }
                    }
                    0x400e_1a00 => {
                        assert_eq!(value, 0xa500_000d);
                        assert!(boot_flash);
                        proof.booted = true;
                        return proof;
                    }
                    _ => sram[memory_range(address, 4)].copy_from_slice(&value.to_le_bytes()),
                }
            }
            b'G' => {
                assert_eq!((address, value), (SRAM + 0x20, None));
                assert_eq!(word(&sram, 0x24), SRAM | 1);
                assert_eq!(word(&sram, 0x30), (PAGE / 4) as u32);
                let source = word(&sram, 0x2c);
                let destination = word(&sram, 0x28);
                if destination == SRAM + 52 || destination == SRAM + 52 + PAGE as u32 {
                    let offset = (source - FLASH_BASE) as usize;
                    assert_eq!(offset % PAGE, 0);
                    sram[memory_range(destination, PAGE)]
                        .copy_from_slice(&proof.flash[offset..offset + PAGE]);
                    proof.readback.push(offset / PAGE);
                } else {
                    let data: [u8; PAGE] = sram[memory_range(source, PAGE)].try_into().unwrap();
                    let offset = (destination - FLASH_BASE) as usize;
                    assert_eq!(offset % PAGE, 0);
                    assert!(pending_page.replace((offset, data)).is_none());
                }
            }
            b'S' => {
                let length = value.unwrap() as usize;
                assert!(matches!(length, 52 | PAGE));
                assert!(matches!(address - SRAM, 0 | 52 | 308));
                let bytes = receive_xmodem(port, length).await;
                if scenario == Scenario::CancelSecondPage && proof.programmed == [0] {
                    assert_eq!(length, PAGE);
                    proof.pending_input = Some(bytes);
                    return proof;
                }
                sram[memory_range(address, length)].copy_from_slice(&bytes);
                port.write_all(&[ACK]).unwrap();
            }
            b'R' => {
                assert_eq!(value, Some(PAGE as u32));
                assert!(matches!(address - SRAM, 52 | 308));
                let mut data: [u8; PAGE] = sram[memory_range(address, PAGE)].try_into().unwrap();
                if scenario == Scenario::CorruptReadback && proof.readback == [0] {
                    data[0] ^= 1;
                }
                send_xmodem(port, &data).await;
                if scenario == Scenario::CorruptReadback && proof.readback == [0, 1] {
                    return proof;
                }
            }
            _ => panic!("unexpected SAM-BA command {command:#04x}"),
        }
    }
}

fn memory_range(address: u32, length: usize) -> Range<usize> {
    let start = address.checked_sub(SRAM).expect("expected SRAM address") as usize;
    start..start + length
}

fn word(bytes: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap())
}

async fn read<const SIZE: usize>(port: &mut File) -> [u8; SIZE] {
    let mut buffer = [0; SIZE];
    read_exact(port, &mut buffer).await;
    buffer
}

async fn read_arguments(port: &mut File) -> (u32, Option<u32>) {
    let mut buffer = [0; 17];
    let mut length = 0;
    loop {
        let [byte] = read(port).await;
        if byte == b'#' {
            break;
        }
        assert!(byte.is_ascii_hexdigit() || byte == b',');
        *buffer.get_mut(length).expect("oversized SAM-BA command") = byte;
        length += 1;
    }
    let mut args = std::str::from_utf8(&buffer[..length]).unwrap().split(',');
    let address = u32::from_str_radix(args.next().unwrap(), 16).unwrap();
    let value = args
        .next()
        .map(|text| u32::from_str_radix(text, 16).unwrap());
    assert!(args.next().is_none());
    (address, value)
}

fn crc16(bytes: &[u8]) -> [u8; 2] {
    let mut crc = 0u16;
    for &byte in bytes {
        crc ^= u16::from(byte) << 8;
        for _ in 0..8 {
            let carry = if crc & 0x8000 == 0 { 0 } else { 0x1021 };
            crc = (crc << 1) ^ carry;
        }
    }
    crc.to_be_bytes()
}

async fn receive_xmodem(port: &mut File, length: usize) -> Vec<u8> {
    port.write_all(b"C").unwrap();
    let mut received = Vec::with_capacity(length);
    for index in 0..length.div_ceil(XMODEM_BLOCK) {
        let block = read::<{ XMODEM_BLOCK + 5 }>(port).await;
        let sequence = index as u8 + 1;
        assert_eq!(&block[..3], &[1, sequence, !sequence]);
        let data = &block[3..3 + XMODEM_BLOCK];
        assert_eq!(block[3 + XMODEM_BLOCK..], crc16(data));
        received.extend_from_slice(data);
        port.write_all(&[ACK]).unwrap();
    }
    assert_eq!(read::<1>(port).await, [0x04]);
    received.truncate(length);
    received
}

async fn send_xmodem(port: &mut File, bytes: &[u8; PAGE]) {
    assert_eq!(read::<1>(port).await, [b'C']);
    for (index, block) in bytes.as_chunks::<XMODEM_BLOCK>().0.iter().enumerate() {
        let sequence = index as u8 + 1;
        let mut frame = [0; XMODEM_BLOCK + 5];
        frame[..3].copy_from_slice(&[1, sequence, !sequence]);
        frame[3..3 + XMODEM_BLOCK].copy_from_slice(block);
        frame[3 + XMODEM_BLOCK..].copy_from_slice(&crc16(block));
        port.write_all(&frame).unwrap();
        assert_eq!(read::<1>(port).await, [ACK]);
    }
    port.write_all(&[0x04]).unwrap();
    assert_eq!(read::<1>(port).await, [ACK]);
}
