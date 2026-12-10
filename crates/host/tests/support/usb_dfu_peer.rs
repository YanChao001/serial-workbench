use super::{
    Duration, HostClient, HostServer, Profile, accepted, id, invoke, operation_target, query,
    register_firmware, settle, start_native_linux_host, tool_handoff_package::SignedHandoffFixture,
};
use serde_json::json;
use serial_workbench_core::*;
use sha2::{Digest as _, Sha256};
use std::{fs, path::PathBuf};

const FLASH_BASE: u32 = 0x0800_0000;
const SECTOR_BYTES: usize = 16 * 1024;
const TRANSFER_BYTES: usize = 1024;

async fn start_dfu_host(
    profile: &Profile,
    actor: &str,
) -> (
    tokio::process::Child,
    HostClient,
    Target,
    UsbDfuTargetsParams,
) {
    let seed_host = HostServer::prepare(profile.path()).await.unwrap();
    SignedHandoffFixture::install_reference(&seed_host.store(), profile.path(), "DFU_UTIL");
    drop(seed_host);
    let (host, control) = start_native_linux_host(profile, actor, None).await;

    let host_id = control.attachment().host_id.clone();
    let target = Target {
        host_id: host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        id: host_id,
        session_id: None,
        session_epoch: None,
    };
    let list = control
        .request(RpcRequest::Query(query(
            &control,
            "usb.dfuProfiles",
            &target,
            json!({}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = list else {
        panic!("signed dfu-util profile lookup failed: {list:?}");
    };
    let RpcResult::Query(QueryResult::UsbDfuProfiles(list)) = *result else {
        panic!("unexpected signed profile reply: {result:?}");
    };
    let [profile_summary] = list.profiles.as_slice() else {
        panic!("expected one signed profile: {list:?}");
    };
    assert_eq!(profile_summary.tool_version, "0.11");
    assert_eq!(profile_summary.probe.tool_id, id("dfu-util"));
    (host, control, target, profile_summary.probe.clone())
}

async fn stop_host(mut host: tokio::process::Child) {
    drop(host.stdin.take());
    assert!(
        tokio::time::timeout(Duration::from_secs(8), host.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
}

#[tokio::test]
#[ignore = "requires a signed Linux dfu-util package and the isolated dummy USB DFU peer"]
async fn signed_dfu_util_uses_the_linux_usb_device() {
    let scenario = std::env::var("SWB_DFU_ACCEPTANCE_MODE").unwrap();
    assert!(matches!(scenario.as_str(), "write" | "corrupt" | "cancel"));
    let flash = PathBuf::from(std::env::var_os("SWB_DFU_ACCEPTANCE_FLASH").unwrap());
    let trace = PathBuf::from(std::env::var_os("SWB_DFU_ACCEPTANCE_TRACE").unwrap());
    let profile = Profile::isolated("linux-usb-dfu-");
    let (host, control, target, probe) = start_dfu_host(&profile, "linux-usb-dfu").await;
    let discovered = control
        .request(RpcRequest::Query(query(
            &control,
            "usb.dfuWritableTargets",
            &target,
            json!(probe),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = discovered else {
        panic!("real USB DFU discovery failed: {discovered:?}");
    };
    let RpcResult::Query(QueryResult::UsbDfuTargets(discovered)) = *result else {
        panic!("unexpected USB discovery reply: {result:?}");
    };
    let [device] = discovered.targets.as_slice() else {
        panic!("expected a single writable USB fixture: {discovered:?}");
    };
    assert!(!discovered.inaccessible);
    assert_eq!(device.serial_number, "SWBDFUTEST001");
    assert_eq!(
        device.path,
        std::env::var("SWB_DFU_ACCEPTANCE_PATH").unwrap()
    );
    assert_eq!(device.device_release, 0x2200);
    assert_eq!(
        (
            device.configuration,
            device.interface,
            device.alternate_setting
        ),
        (1, 0, 0)
    );

    let image: Vec<u8> = (0..SECTOR_BYTES + 3)
        .map(|index| (index % 251) as u8)
        .collect();
    let firmware = profile.path().join("dfu firmware.bin");
    fs::write(&firmware, &image).unwrap();
    let params = UsbDfuFlashParams {
        selection: UsbDfuFlashSelection {
            probe,
            target: device.clone(),
            address: FLASH_BASE,
            confirmed_byte_length: image.len() as u32,
            confirmed_erase_end: FLASH_BASE + 2 * SECTOR_BYTES as u32,
            timeout_ms: DurationMs::try_from(U64::from(15_000)).unwrap(),
        },
        source_ref: register_firmware(&control, &target, &firmware).await,
    };
    let submit =
        |params: &UsbDfuFlashParams| invoke(&control, "usb.dfuFlash", &target, json!(params));
    if scenario == "write" {
        let mut stale = params.clone();
        stale.selection.target.serial_number = "UNPLUGGEDFIXTURE".into();
        let rejected = settle(&control, accepted(submit(&stale).await)).await;
        assert_eq!(
            rejected.error.as_ref().unwrap().code,
            "USB_DFU_TARGET_CHANGED",
            "{rejected:?}"
        );
        assert!(
            rejected.started_at.is_none() && rejected.result.is_none(),
            "{rejected:?}"
        );
        assert!(fs::read_to_string(&trace).unwrap().is_empty());
    }

    if scenario == "cancel" {
        let other = Profile::isolated("linux-usb-dfu-contender-");
        let (contender, other_client, other_target, other_probe) =
            start_dfu_host(&other, "linux-usb-dfu-contender").await;
        let mut other_params = params.clone();
        other_params.selection.probe = other_probe;
        other_params.source_ref = register_firmware(&other_client, &other_target, &firmware).await;
        let writing = accepted(submit(&params).await);
        tokio::time::timeout(Duration::from_secs(7), async {
            while !fs::read_to_string(&trace)
                .unwrap()
                .lines()
                .any(|line| line.starts_with("write "))
            {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("DFU tool did not reach the device write");
        let competing = invoke(
            &other_client,
            "usb.dfuFlash",
            &other_target,
            json!(other_params),
        )
        .await;
        let competing = settle(&other_client, accepted(competing)).await;
        assert_eq!(
            competing.error.as_ref().unwrap().code,
            "DEVICE_BUSY",
            "{competing:?}"
        );
        assert!(competing.started_at.is_none());
        let reply = invoke(
            &control,
            "operation.cancel",
            &operation_target(&writing),
            json!(OperationCancelParams {
                reason: CancelReason::User
            }),
        )
        .await;
        assert_eq!(
            settle(&control, accepted(reply)).await.state,
            OperationState::Succeeded
        );
        let cancelled = settle(&control, writing).await;
        assert_eq!(cancelled.state, OperationState::Cancelled, "{cancelled:?}");
        let Some(ActionResult::UsbDfuFlash(receipt)) = cancelled.result.as_ref() else {
            panic!("missing cancellation receipt: {cancelled:?}");
        };
        assert!(receipt.write_started && !receipt.write_verified && !receipt.ownership_unconfirmed);
        assert_eq!(receipt.readback_exit_code, None);
        let partial = fs::read(&flash).unwrap();
        assert!(partial[..TRANSFER_BYTES] == image[..TRANSFER_BYTES]);
        assert!(
            partial[TRANSFER_BYTES..2 * SECTOR_BYTES]
                .iter()
                .all(|&byte| byte == 0xff)
        );
        assert_eq!(
            fs::read_to_string(&trace).unwrap(),
            "erase 0 16384\nerase 16384 16384\nwrite 0 1024\n"
        );
        stop_host(contender).await;
    }
    let writing = accepted(submit(&params).await);
    let finished = settle(&control, writing).await;
    let Some(ActionResult::UsbDfuFlash(receipt)) = finished.result.as_ref() else {
        panic!(
            "no receipt for Linux dfu-util: {finished:?}; USB control trace: {}",
            fs::read_to_string(&trace).unwrap()
        );
    };
    let sha = format!("{:x}", Sha256::digest(&image));
    assert_eq!(receipt.firmware_sha256.as_str(), sha);
    assert_eq!(receipt.write_exit_code, Some(0));
    assert_eq!(receipt.readback_exit_code, Some(0));
    assert!(receipt.write_started && !receipt.ownership_unconfirmed);
    if scenario == "corrupt" {
        assert_eq!(finished.state, OperationState::Failed, "{finished:?}");
        assert_eq!(
            finished.error.as_ref().unwrap().code,
            "TOOL_WRITE_UNVERIFIED"
        );
        assert!(!receipt.write_verified);
        assert_ne!(
            receipt.readback_sha256.as_ref().unwrap(),
            &receipt.firmware_sha256
        );
    } else {
        assert_eq!(finished.state, OperationState::Succeeded, "{finished:?}");
        assert!(receipt.write_verified && receipt.device_revalidated);
        assert_eq!(
            receipt.readback_sha256.as_ref(),
            Some(&receipt.firmware_sha256)
        );
    }

    let physical = fs::read(&flash).unwrap();
    assert!(physical[..image.len()] == image);
    assert!(
        physical[image.len()..2 * SECTOR_BYTES]
            .iter()
            .all(|&byte| byte == 0xff)
    );
    assert!(
        physical[2 * SECTOR_BYTES..]
            .iter()
            .all(|&byte| byte == 0x5a)
    );
    let recorded = fs::read_to_string(&trace).unwrap();
    let expected_frames = |operation| {
        image
            .chunks(TRANSFER_BYTES)
            .enumerate()
            .map(move |(block, payload)| {
                format!("{operation} {} {}\n", block * TRANSFER_BYTES, payload.len())
            })
            .collect::<String>()
    };
    let current_trace = if scenario == "cancel" {
        recorded
            .strip_prefix("erase 0 16384\nerase 16384 16384\nwrite 0 1024\n")
            .unwrap()
    } else {
        recorded.as_str()
    };
    assert_eq!(
        current_trace,
        format!(
            "erase 0 16384\nerase 16384 16384\n{}{}",
            expected_frames("write"),
            expected_frames("read")
        )
    );
    stop_host(host).await;
    eprintln!(
        "dfu_util=0.11 scenario={scenario} firmware_bytes={} erased_bytes={} neighboring_flash_intact=true",
        image.len(),
        2 * SECTOR_BYTES
    );
}
