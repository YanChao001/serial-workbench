use super::{
    Duration, HostClient, Profile, accepted, id, invoke, operation_target, query,
    register_firmware, settle, settle_with_timeout, start_signed_usb_host, stop_native_host,
};
use serde_json::{Value, json};
use serial_workbench_core::*;
use sha2::{Digest as _, Sha256};
use std::{fs, path::PathBuf};

const FLASH_BASE: u32 = 0x0800_0000;
const SECTOR_BYTES: usize = 16 * 1024;
const FLASH_BYTES: usize = 1024 * 1024;

async fn read(client: &HostClient, target: &Target, action: &str, params: Value) -> QueryResult {
    let reply = client
        .request(RpcRequest::Query(query(client, action, target, params)))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("{action} failed: {reply:?}");
    };
    let RpcResult::Query(result) = *result else {
        panic!("unexpected {action} result: {result:?}");
    };
    result
}

async fn discover_profile(client: &HostClient, target: &Target) -> OpenOcdAdaptersParams {
    let QueryResult::OpenOcdProfiles(mut list) =
        read(client, target, "debug.openOcdProfiles", json!({})).await
    else {
        panic!("missing signed OpenOCD recipe");
    };
    assert_eq!(list.profiles.len(), 1, "{list:?}");
    let recipe = list.profiles.pop().unwrap();
    assert_eq!(recipe.tool_version, "0.12.0");
    assert_eq!(recipe.probe.tool_id, id("openocd"));
    recipe.probe
}

async fn submit(client: &HostClient, target: &Target, params: &OpenOcdFlashParams) -> Operation {
    accepted(invoke(client, "debug.openOcdFlash", target, json!(params)).await)
}

#[tokio::test]
#[ignore = "requires a pinned signed Linux OpenOCD package and the isolated dummy ST-Link USB peer"]
async fn signed_openocd_uses_the_linux_stlink_device() {
    let scenario = std::env::var("SWB_STLINK_ACCEPTANCE_MODE").unwrap();
    assert!(matches!(scenario.as_str(), "write" | "corrupt" | "cancel"));
    let flash = PathBuf::from(std::env::var_os("SWB_STLINK_ACCEPTANCE_FLASH").unwrap());
    let trace = PathBuf::from(std::env::var_os("SWB_STLINK_ACCEPTANCE_TRACE").unwrap());
    let profile = Profile::isolated("linux-usb-stlink-");
    let (host, client, host_target) =
        start_signed_usb_host(&profile, "OPENOCD", "linux-openocd").await;
    let probe = discover_profile(&client, &host_target).await;
    let QueryResult::OpenOcdAdapters(found) =
        read(&client, &host_target, "debug.openOcdAdapters", json!(probe)).await
    else {
        panic!("missing kernel USB inventory");
    };
    let [adapter] = found.adapters.as_slice() else {
        panic!("expected one accessible ST-Link: {found:?}");
    };
    assert!(!found.inaccessible);
    assert_eq!((adapter.vendor_id, adapter.product_id), (0x0483, 0x374b));
    assert_eq!(adapter.serial_number, "SWBSTLINK01");
    let location = std::env::var("SWB_STLINK_ACCEPTANCE_PATH").unwrap();
    assert_eq!(
        adapter.location_paths.as_slice(),
        std::slice::from_ref(&location)
    );
    assert!(adapter.instance_id.starts_with(&format!("usb:{location}:")));
    let target = OpenOcdTargetParams {
        probe,
        adapter: adapter.clone(),
    };
    let QueryResult::OpenOcdTarget(observation) =
        read(&client, &host_target, "debug.openOcdTarget", json!(target)).await
    else {
        panic!("no chip observation from official OpenOCD");
    };
    assert_eq!(&observation.adapter, adapter);
    assert_eq!(observation.device_id_code, 0x1001_6413);
    assert_eq!(observation.silicon_uid, "00112233445566778899aabb");
    assert_eq!(observation.flash_start_address, FLASH_BASE);
    assert_eq!(observation.flash_byte_length as usize, FLASH_BYTES);
    assert_eq!(observation.sectors.len(), 12);
    assert_eq!(observation.sectors[0].byte_length as usize, SECTOR_BYTES);
    assert!(!observation.sectors[0].write_protected && observation.flash_enabled);

    let image: Vec<u8> = (0..257).map(|index| (index % 251) as u8).collect();
    let file = profile.path().join("stlink firmware.bin");
    fs::write(&file, &image).unwrap();
    let params = OpenOcdFlashParams {
        selection: OpenOcdFlashSelection {
            target,
            device_id_code: observation.device_id_code,
            silicon_uid: observation.silicon_uid,
            address: FLASH_BASE,
            confirmed_byte_length: image.len() as u32,
            confirmed_erase_end: FLASH_BASE + SECTOR_BYTES as u32,
            timeout_ms: DurationMs::try_from(U64::from(45_000)).unwrap(),
        },
        source_ref: register_firmware(&client, &host_target, &file).await,
    };
    if scenario == "write" {
        let mut wrong_chip = params.clone();
        wrong_chip.selection.silicon_uid = "deadbeefdeadbeefdeadbeef".into();
        let failed = settle(&client, submit(&client, &host_target, &wrong_chip).await).await;
        assert_eq!(
            failed.error.as_ref().unwrap().code,
            "OPENOCD_TARGET_MISMATCH",
            "{failed:?}"
        );
        assert!(
            !fs::read_to_string(&trace)
                .unwrap()
                .lines()
                .any(|line| line.starts_with("erase ") || line.starts_with("write "))
        );
    }
    if scenario == "cancel" {
        let other = Profile::isolated("linux-stlink-contender-");
        let (contender, other_client, other_target) =
            start_signed_usb_host(&other, "OPENOCD", "linux-openocd-contender").await;
        let mut competing_params = params.clone();
        competing_params.selection.target.probe =
            discover_profile(&other_client, &other_target).await;
        competing_params.source_ref = register_firmware(&other_client, &other_target, &file).await;

        let writing = submit(&client, &host_target, &params).await;
        tokio::time::timeout(Duration::from_secs(12), async {
            while !fs::read_to_string(&trace)
                .unwrap()
                .lines()
                .any(|line| line == "pause")
            {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap_or_else(|_| {
            panic!(
                "ST-Link never committed the first halfword: {}",
                fs::read_to_string(&trace).unwrap()
            )
        });
        let busy = settle(
            &other_client,
            submit(&other_client, &other_target, &competing_params).await,
        )
        .await;
        assert_eq!(busy.error.as_ref().unwrap().code, "DEVICE_BUSY", "{busy:?}");
        assert!(busy.started_at.is_none());
        let reply = invoke(
            &client,
            "operation.cancel",
            &operation_target(&writing),
            json!(OperationCancelParams {
                reason: CancelReason::User
            }),
        )
        .await;
        assert_eq!(
            settle(&client, accepted(reply)).await.state,
            OperationState::Succeeded
        );
        let stopped = settle(&client, writing).await;
        assert_eq!(stopped.state, OperationState::Cancelled, "{stopped:?}");
        let Some(ActionResult::OpenOcdFlash(receipt)) = stopped.result else {
            panic!("missing cancellation receipt: {stopped:?}");
        };
        assert!(
            receipt.write_started && !receipt.write_completed && !receipt.ownership_unconfirmed
        );
        assert_eq!(receipt.readback_exit_code, None);
        let partial = fs::read(&flash).unwrap();
        assert_eq!(&partial[..2], &image[..2]);
        assert!(partial[2..SECTOR_BYTES].iter().all(|&byte| byte == 0xff));
        stop_native_host(contender).await;
    }

    let finished = settle_with_timeout(
        &client,
        submit(&client, &host_target, &params).await,
        Duration::from_secs(48),
    )
    .await;
    let Some(ActionResult::OpenOcdFlash(receipt)) = finished.result.as_ref() else {
        panic!(
            "no signed OpenOCD receipt: {finished:?}; USB trace: {}",
            fs::read_to_string(&trace).unwrap()
        );
    };
    assert_eq!(
        receipt.firmware_sha256.as_str(),
        format!("{:x}", Sha256::digest(&image))
    );
    assert_eq!(receipt.write_exit_code, Some(0), "{finished:?}");
    assert_eq!(receipt.readback_exit_code, Some(0), "{finished:?}");
    assert!(receipt.write_started && receipt.write_completed && !receipt.ownership_unconfirmed);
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
    assert_eq!(physical.len(), FLASH_BYTES);
    assert_eq!(&physical[..image.len()], image.as_slice());
    assert!(
        physical[image.len()..SECTOR_BYTES]
            .iter()
            .all(|&byte| byte == 0xff)
    );
    assert!(physical[SECTOR_BYTES..].iter().all(|&byte| byte == 0x5a));
    let recorded = fs::read_to_string(&trace).unwrap();
    let erases = recorded
        .lines()
        .filter(|line| line.starts_with("erase "))
        .collect::<Vec<_>>();
    assert_eq!(
        erases,
        vec!["erase 0 16384"; if scenario == "cancel" { 2 } else { 1 }]
    );
    stop_native_host(host).await;
    eprintln!(
        "openocd=0.12.0 scenario={scenario} firmware_bytes={} erased_bytes={SECTOR_BYTES} neighboring_flash_intact=true",
        image.len()
    );
}
