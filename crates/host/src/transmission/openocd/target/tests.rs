use super::*;
use crate::test_support::id;
use serial_workbench_core::{Digest, NodePackageId, OpenOcdAdaptersParams};
#[cfg(windows)]
use std::cell::Cell;

fn params() -> OpenOcdTargetParams {
    let serial = uuid::Uuid::new_v4().simple().to_string();
    OpenOcdTargetParams {
        probe: OpenOcdAdaptersParams {
            package_id: NodePackageId::try_from("swb.reference.openocd").unwrap(),
            expected_install_revision: 7u64.into(),
            archive_sha256: Digest::try_from("a".repeat(64).as_str()).unwrap(),
            tool_id: id("openocd"),
            probe_id: id("swb.reference.openocd.stlink-v2-1"),
        },
        adapter: OpenOcdAdapter {
            vendor_id: 0x0483,
            product_id: 0x374b,
            instance_id: format!(r"USB\VID_0483&PID_374B\{serial}"),
            serial_number: serial,
            location_paths: vec!["PCIROOT(0)#USBROOT(1)#USB(4)".into()],
        },
    }
}

fn reply(capacity: &str, options: &str) -> String {
    format!(
        "Open On-Chip Debugger 0.12.0\r\nSWB_OPENOCD_ID 10016413\r\nSWB_OPENOCD_FLASH {capacity} {options}\r\nSWB_OPENOCD_UID ABC1234567890abc78aa0099\r\n"
    )
}

#[test]
fn computes_full_nonuniform_geometry_and_preserves_write_protection() {
    for (capacity, register, count, last) in [
        (512, "0200", 8, 0x0806_0000),
        (1024, "0400", 12, 0x080e_0000),
    ] {
        let input = params();
        let target = parse_target(
            reply(register, "0fefaaed").as_bytes(),
            capacity,
            input.clone(),
        )
        .unwrap();
        assert_eq!(
            target.install_revision,
            input.probe.expected_install_revision
        );
        assert_eq!(target.adapter, input.adapter);
        assert_eq!(target.silicon_uid, "abc1234567890abc78aa0099");
        assert_eq!(target.device_id_code, 0x1001_6413);
        assert_eq!(target.flash_start_address, FLASH_START);
        assert_eq!(target.flash_byte_length, u32::from(capacity) * 1024);
        assert_eq!(target.sectors.len(), count);
        assert_eq!(target.sectors[0].byte_length, 16384);
        assert_eq!(target.sectors[4].byte_length, 65536);
        assert!(target.sectors[4].write_protected);
        assert!(!target.sectors[0].write_protected);
        assert_eq!(target.sectors.last().unwrap().address, last);
        assert_eq!(target.sectors.last().unwrap().byte_length, 131072);
        for pair in target.sectors.windows(2) {
            assert_eq!(pair[0].address + pair[0].byte_length, pair[1].address);
        }
    }
}

#[test]
fn rejects_wrong_identity_and_capacity_protection_or_lossy_output() {
    let good = reply("0400", "0fffaaed");
    for (output, expected) in [
        (
            good.replace("10016413", "20016419"),
            "OPENOCD_TARGET_MISMATCH",
        ),
        (good.replace("0400", "ffff"), "OPENOCD_TARGET_MISMATCH"),
        (good.replace("0400", "0200"), "OPENOCD_TARGET_MISMATCH"),
        (reply("0400", "0fff00ed"), "OPENOCD_TARGET_PROTECTED"),
        (
            good.replace("ABC1234567890abc78aa0099", "000000000000000000000000"),
            "OPENOCD_TARGET_UNVERIFIED",
        ),
        (
            good.replace("ABC1234567890abc78aa0099", "ffffffffffffffffffffffff"),
            "OPENOCD_TARGET_UNVERIFIED",
        ),
        (
            good.lines().take(3).collect::<Vec<_>>().join("\n"),
            "OPENOCD_TARGET_UNVERIFIED",
        ),
        (
            format!("{good}SWB_OPENOCD_ID 10016413\n"),
            "OPENOCD_TARGET_UNVERIFIED",
        ),
    ] {
        assert_eq!(
            parse_target(output.as_bytes(), 1024, params())
                .unwrap_err()
                .code,
            expected
        );
    }
}

#[test]
#[cfg(windows)]
fn confirmed_adapter_is_reserved_across_launch_and_revalidated_after_exit() {
    let selected = params().adapter;
    let reads = Cell::new(0);
    let result = with_adapter(
        &selected,
        || {
            let mut current = selected.clone();
            reads.set(reads.get() + 1);
            if reads.get() == 2 {
                current.location_paths = vec!["PCIROOT(0)#USBROOT(1)#USB(5)".into()];
            }
            Ok((vec![current], false))
        },
        |_| {
            let contender =
                DeviceLease::acquire("OpenOcd", &selected.serial_number.to_ascii_uppercase());
            assert!(contender.is_err_and(|error| error.code == "DEVICE_BUSY"));
            Ok(true)
        },
    );
    assert_eq!(result.unwrap_err().code, "OPENOCD_ADAPTER_CHANGED");
    assert_eq!(reads.get(), 2);
    assert!(DeviceLease::acquire("OpenOcd", &selected.serial_number.to_ascii_uppercase()).is_ok());
    for (inventory, code) in [
        (
            (vec![selected.clone(), selected.clone()], false),
            "AMBIGUOUS_DEVICE",
        ),
        ((vec![selected.clone()], true), "AMBIGUOUS_DEVICE"),
        ((vec![], false), "OPENOCD_ADAPTER_CHANGED"),
    ] {
        let admission = with_adapter::<()>(
            &selected,
            || Ok(inventory.clone()),
            |_| panic!("unexpected tool launch"),
        );
        assert_eq!(admission.unwrap_err().code, code);
    }
}
