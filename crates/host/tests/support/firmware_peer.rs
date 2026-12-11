//! Independent Flash proofs shared by native Host and desktop acceptance.
use std::fs::File;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Tool {
    Avrdude,
    Bossac,
}

impl Tool {
    pub(super) fn image(self) -> Vec<u8> {
        match self {
            Self::Avrdude => (0..=255).collect(),
            Self::Bossac => (0..377).map(|index| (index % 251) as u8).collect(),
        }
    }

    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Avrdude => "avrdude",
            Self::Bossac => "bossac",
        }
    }

    pub(super) fn erase_end(self) -> u32 {
        match self {
            Self::Avrdude => 256,
            Self::Bossac => super::sam_ba_peer::FLASH_BYTES as u32,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Scenario {
    Write,
    Corrupt,
    Cancel,
}

pub(super) enum Proof {
    Avrdude(super::optiboot_peer::ProgramProof),
    Bossac(super::sam_ba_peer::Proof),
}

pub(super) async fn program(port: &mut File, tool: Tool, scenario: Scenario) -> Proof {
    use super::{optiboot_peer, sam_ba_peer};
    match tool {
        Tool::Avrdude => Proof::Avrdude(
            optiboot_peer::program(
                port,
                match scenario {
                    Scenario::Write => optiboot_peer::Scenario::ExactReadback,
                    Scenario::Corrupt => optiboot_peer::Scenario::CorruptReadback,
                    Scenario::Cancel => optiboot_peer::Scenario::CancelAtSecondPage,
                },
            )
            .await,
        ),
        Tool::Bossac => Proof::Bossac(
            sam_ba_peer::program(
                port,
                match scenario {
                    Scenario::Write => sam_ba_peer::Scenario::Verified,
                    Scenario::Corrupt => sam_ba_peer::Scenario::CorruptReadback,
                    Scenario::Cancel => sam_ba_peer::Scenario::CancelSecondPage,
                },
            )
            .await,
        ),
    }
}

impl Proof {
    pub(super) fn check(self, scenario: Scenario, image: &[u8]) -> Vec<u8> {
        let cancelled = scenario == Scenario::Cancel;
        let verified = scenario == Scenario::Write;
        let (flash, written) = match self {
            Self::Avrdude(proof) => {
                let written = if let Some((address, pending)) = proof.pending_write {
                    assert!(cancelled);
                    assert_eq!(proof.written_pages, [0]);
                    assert!(proof.read_pages.is_empty());
                    assert_eq!(address, 128);
                    assert_eq!(pending, image[128..]);
                    address
                } else {
                    assert!(!cancelled);
                    assert_eq!(proof.written_pages, [0, 128]);
                    if verified {
                        assert_eq!(proof.read_pages, [0, 128]);
                    } else {
                        assert_eq!(proof.read_pages.first(), Some(&0));
                    }
                    image.len()
                };
                (proof.flash, written)
            }
            Self::Bossac(proof) => {
                assert_eq!(proof.erased, [0, 1]);
                assert_eq!(proof.booted, verified);
                let written = if let Some(pending) = proof.pending_input {
                    assert!(cancelled);
                    assert_eq!(proof.programmed, [0]);
                    assert!(proof.readback.is_empty());
                    assert_eq!(pending.len(), 256);
                    assert_eq!(&pending[..image.len() - 256], &image[256..]);
                    assert!(
                        pending[image.len() - 256..]
                            .iter()
                            .all(|byte| *byte == 0xff)
                    );
                    256
                } else {
                    assert!(!cancelled);
                    assert_eq!(proof.programmed, [0, 1]);
                    assert_eq!(proof.readback, [0, 1]);
                    image.len()
                };
                (proof.flash, written)
            }
        };
        assert_eq!(&flash[..written], &image[..written]);
        assert!(flash[written..].iter().all(|byte| *byte == 0xff));
        flash[..written].to_vec()
    }
}
