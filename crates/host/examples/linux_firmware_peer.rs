//! Independent tty0tty peer for the isolated Linux desktop firmware suite.
#[cfg(target_os = "linux")]
#[path = "../tests/support/optiboot_peer.rs"]
mod optiboot_peer;
#[cfg(target_os = "linux")]
#[path = "../tests/support/tty0tty_peer.rs"]
mod tty0tty_peer;

#[cfg(target_os = "linux")]
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    use optiboot_peer::{Scenario, read_exact};
    use std::{io::Write, time::Duration};

    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        || std::env::var("RUNNER_ENVIRONMENT").as_deref() != Ok("github-hosted")
    {
        return Err("The firmware peer requires an isolated GitHub-hosted Linux VM".into());
    }
    let [mode, payload] = <[String; 2]>::try_from(std::env::args().skip(1).collect::<Vec<_>>())
        .map_err(|_| "Expected firmware mode and post-handoff payload")?;
    let scenario = match mode.as_str() {
        "raw" => None,
        "success" => Some(Scenario::ExactReadback),
        "failure" => Some(Scenario::CorruptReadback),
        "cancel" => Some(Scenario::CancelAtSecondPage),
        _ => return Err("Invalid isolated firmware mode".into()),
    };
    let mut port = tty0tty_peer::open("/dev/tnt1", libc::O_NONBLOCK)?;
    println!("{}", serde_json::json!({"event":"ready"}));
    let written = tokio::time::timeout(Duration::from_secs(75), async {
        if let Some(scenario) = scenario {
            let proof = optiboot_peer::program(&mut port, scenario).await;
            if let Some((address, pending)) = proof.pending_write {
                assert_eq!(scenario, Scenario::CancelAtSecondPage);
                assert_eq!(proof.written_pages, [0]);
                assert!(proof.read_pages.is_empty());
                assert_eq!(address, 128);
                assert_eq!(pending, std::array::from_fn::<_, 128, _>(|i| i as u8 + 128));
            } else {
                assert_ne!(scenario, Scenario::CancelAtSecondPage);
                assert_eq!(proof.written_pages, [0, 128]);
                if scenario == Scenario::ExactReadback {
                    assert_eq!(proof.read_pages, [0, 128]);
                } else {
                    assert_eq!(proof.read_pages.first(), Some(&0));
                }
            }
            let bytes = 128 * proof.written_pages.len();
            assert!(proof.flash[bytes..].iter().all(|byte| *byte == 0xff));
            proof.flash[..bytes].to_vec()
        } else {
            let mut bytes = vec![0; b"SWB linux signed tool fixture".len()];
            read_exact(&mut port, &mut bytes).await;
            bytes
        }
    })
    .await?;
    let hex: String = written.iter().map(|byte| format!("{byte:02x}")).collect();
    println!("{}", serde_json::json!({"event":"written", "hex":hex}));
    let mut resumed = vec![0; payload.len()];
    tokio::time::timeout(Duration::from_secs(40), read_exact(&mut port, &mut resumed)).await?;
    assert_eq!(resumed, payload.as_bytes());
    port.write_all(&resumed)?;
    println!(
        "{}",
        serde_json::json!({"event":"returned", "payload":payload})
    );
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    Err("The firmware peer requires Linux tty0tty".into())
}
