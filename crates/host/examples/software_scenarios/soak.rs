//! Short, two-process IPC rehearsal. Never starts system serial discovery.
use super::{
    client::{action, ask, connect, grant, host_target, open, operator, raw_ask},
    containment::rss,
    process::{Owned, Result, checked},
    runner::target,
    scenarios::tx,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use serial_workbench_client::HostClient;
use serial_workbench_core::*;
use serial_workbench_host::{Host, clock::SystemClock, device::DeviceService, ipc::HostServer};
use std::{
    fs::{self, File},
    io::{BufRead, Write},
    path::Path,
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{ChildStdout, Command},
    time::{sleep, timeout},
};

const ROUNDS: u64 = 6;
const BLOCK: usize = 1024;

pub(super) async fn run(root: &Path) -> Result<()> {
    checked(fs::create_dir(root))?;
    let output = root.join(target());
    checked(fs::create_dir(&output))?;
    let profile = checked(tempfile::tempdir_in(checked(
        std::env::temp_dir().canonicalize(),
    )?))?;
    let mut command = Command::new(checked(std::env::current_exe())?);
    command
        .arg("--owned-soak-host")
        .arg(profile.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    let mut host = Owned::spawn(command, "Host", &output)?;
    let pid = host.record.pid;
    let result = timeout(
        Duration::from_secs(45),
        collect(profile.path(), &output, &mut host),
    )
    .await;
    // EOF on the private request pipe is the normal shutdown signal, even on sampling errors.
    drop(host.child.stdin.take());
    if let Err(error) = host.wait(15).await {
        host.force_stop().await?;
        return Err(error);
    }
    checked(profile.close())?;
    result.map_err(|_| "Timed out collecting virtual echo samples")??;
    let receipt = json!({
        "mode":"smoke", "target":target(), "sampleCount":ROUNDS,
        "pid":std::process::id(),"hostPid":pid, "blockBytes":BLOCK,
        "hostStopped":true, "profileRemoved":true,
    });
    checked(fs::write(
        root.join("smoke.json"),
        checked(serde_json::to_vec(&receipt))?,
    ))
}

pub(super) async fn owned_host(profile: &Path) -> Result<()> {
    let mut server = checked(HostServer::bind(profile).await)?;
    let host = checked(
        Host::with_runtime(
            server.store(),
            server.auth(),
            Arc::new(checked(SystemClock::new())?),
            DeviceService::virtual_opener(),
        )
        .await,
    )?;
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let sampler = tokio::task::spawn_blocking(move || -> Result<()> {
        let _stop = stop;
        let mut output = std::io::stdout().lock();
        for line in std::io::stdin().lock().lines() {
            if checked(line)? != "measure" {
                return Err("Unknown sampler request".into());
            }
            let sample = measure("Host")?;
            checked(serde_json::to_writer(&mut output, &sample))?;
            checked(writeln!(output))?;
            checked(output.flush())?;
        }
        Ok(())
    });
    checked(
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await,
    )?;
    checked(sampler.await)?
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Measurement {
    pid: u32,
    role: String,
    rss_bytes: u64,
    handles: u64,
    cpu: Duration,
}

fn measure(role: &str) -> Result<Measurement> {
    let pid = std::process::id();
    let (cpu, handles) = usage()?;
    Ok(Measurement {
        pid,
        role: role.into(),
        rss_bytes: rss(pid)?,
        handles,
        cpu,
    })
}

async fn measure_host(
    host: &mut Owned,
    output: &mut BufReader<ChildStdout>,
) -> Result<Measurement> {
    let pipe = host
        .child
        .stdin
        .as_mut()
        .ok_or("Missing Host request pipe")?;
    checked(pipe.write_all(b"measure\n").await)?;
    let mut line = String::new();
    checked(output.read_line(&mut line).await)?;
    let sample: Measurement = checked(serde_json::from_str(&line))?;
    if sample.pid != host.record.pid || sample.role != "Host" {
        return Err("Unexpected Host sample identity".into());
    }
    Ok(sample)
}

async fn collect(profile: &Path, output: &Path, host: &mut Owned) -> Result<()> {
    let mut pipe = BufReader::new(host.child.stdout.take().ok_or("Missing Host sample pipe")?);
    let user = connect(profile, "scenario-user", ClientKind::Desktop).await?;
    let control = operator(profile, "scenario-user").await?;
    grant(&control, "scenario-user", vec![host_target(&user)]).await?;
    let mut session = open(&user, "virtual:echo").await?;
    let mut raw = checked(user.connect_raw().await)?;
    let mut file = checked(File::create_new(output.join("samples.jsonl")))?;
    let mut next = 1_u64;
    let mut observed = 0_u64;
    let mut sent = 0_u64;
    let mut previous_cpu = measure_host(host, &mut pipe).await?.cpu + usage()?.0;
    let mut prior_rx = 0;
    let start = Instant::now();
    let mut previous = start;
    for round in 1..=ROUNDS {
        if round == ROUNDS / 2 + 1 {
            action(&user, "session.close", &session, json!({})).await?;
            drop(raw);
            let reopened = open(&user, "virtual:echo").await?;
            if reopened.id == session.id && reopened.session_epoch == session.session_epoch {
                return Err("Reopened the same session instance".into());
            }
            session = reopened;
            raw = checked(user.connect_raw().await)?;
            next = 1;
            prior_rx = observed;
            observed = 0;
        }
        let block = [round as u8; BLOCK];
        let write = tx(&user, &session, &block).await?;
        let Some(ActionResult::Tx(receipt)) = write.result else {
            return Err("Missing virtual write receipt".into());
        };
        if write.state != OperationState::Succeeded
            || receipt.operation_id != write.operation_id
            || receipt.accepted_ranges
                != [ByteRange {
                    start: 0.into(),
                    end: (BLOCK as u64).into(),
                }]
            || !receipt.unknown_ranges.is_empty()
            || checked(STANDARD.decode(receipt.bytes_base64.as_str()))? != block
        {
            return Err(format!("Incomplete virtual write at round {round}"));
        }
        sent += BLOCK as u64;
        let mut echo = Vec::new();
        while echo.len() < BLOCK {
            let params = json!({"sessionId":session.id,"sessionEpoch":session.session_epoch,
                "startEventSeq":next.to_string(),"maxEvents":"100","maxBytes":"262144"});
            let QueryResult::StreamRead(read) =
                raw_ask(&user, &raw, "stream.read", &session, params).await?
            else {
                return Err("Missing virtual echo stream".into());
            };
            for event in read.events {
                if event.event_seq.get() != next {
                    return Err(format!("Non-contiguous event at {next}"));
                }
                next += 1;
                match event.payload {
                    RawPayload::Rx(rx) => {
                        let bytes = checked(STANDARD.decode(rx.bytes_base64.as_str()))?;
                        if rx.byte_start.get() != observed
                            || rx.byte_end.get() != observed + bytes.len() as u64
                        {
                            return Err("Non-contiguous virtual RX".into());
                        }
                        observed = rx.byte_end.get();
                        echo.extend(bytes);
                    }
                    RawPayload::Gap(_) => return Err("Virtual RX gap".into()),
                    _ => {}
                }
            }
            if !read.has_more && echo.len() < BLOCK {
                sleep(Duration::from_millis(10)).await;
            }
        }
        if echo != block {
            return Err(format!("Echo mismatch at round {round}"));
        }
        sleep(Duration::from_secs(1)).await;
        let mut sample = metrics(&user, host.record.pid).await?;
        let server = measure_host(host, &mut pipe).await?;
        let client = measure("Rust client")?;
        let cpu = server.cpu + client.cpu;
        let now = Instant::now();
        let used = cpu
            .checked_sub(previous_cpu)
            .ok_or("Process CPU counter went backwards")?;
        sample["cpuPercent"] = json!(100. * used.as_secs_f64() / (now - previous).as_secs_f64());
        previous_cpu = cpu;
        previous = now;
        sample["elapsedSeconds"] = json!((now - start).as_secs_f64());
        sample["processTreeRssBytes"] = json!(server.rss_bytes + client.rss_bytes);
        sample["processTreeHandles"] = json!(server.handles + client.handles);
        sample["ownedProcesses"] = json!([server, client]);
        sample["sessionId"] = json!(session.id);
        sample["sessionEpoch"] = json!(session.session_epoch);
        sample["bytesObserved"] = json!(prior_rx + observed);
        sample["bytesSent"] = json!(sent);
        checked(writeln!(file, "{sample}"))?;
    }
    action(&user, "session.close", &session, json!({})).await?;
    Ok(())
}

async fn metrics(user: &HostClient, pid: u32) -> Result<Value> {
    let sent = Instant::now();
    let QueryResult::HostMetrics(metrics) =
        ask(user, "host.metrics", &host_target(user), json!({})).await?
    else {
        return Err("Missing host.metrics".into());
    };
    let latency = sent.elapsed().as_secs_f64() * 1000.;
    super::load::verify_owner(&metrics, user, pid)?;
    Ok(json!({
        "mode":"smoke", "target":target(), "controlLatencyMs":latency,
        "sourceQueueBytes":metrics.source.used_bytes.get(),
        "readerQueueBytes":metrics.reader.used_bytes.get(),
        "captureQueueBytes":metrics.capture_queue.used_bytes.get(),
    }))
}

#[cfg(windows)]
fn usage() -> Result<(Duration, u64)> {
    use windows_sys::Win32::{
        Foundation::FILETIME,
        System::Threading::{GetCurrentProcess, GetProcessHandleCount, GetProcessTimes},
    };
    let ticks =
        |value: FILETIME| (u64::from(value.dwHighDateTime) << 32) | u64::from(value.dwLowDateTime);
    let mut created = FILETIME::default();
    let mut exit = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    let mut count = 0;
    // The current-process pseudo handle is borrowed. All output buffers live through both calls.
    unsafe {
        let process = GetCurrentProcess();
        if GetProcessTimes(process, &mut created, &mut exit, &mut kernel, &mut user) == 0
            || GetProcessHandleCount(process, &mut count) == 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    Ok((
        Duration::from_nanos((ticks(kernel) + ticks(user)) * 100),
        u64::from(count),
    ))
}

#[cfg(unix)]
fn usage() -> Result<(Duration, u64)> {
    let mut usage = std::mem::MaybeUninit::<libc::rusage>::uninit();
    // getrusage initializes the entire output on success.
    if unsafe { libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr()) } != 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let usage = unsafe { usage.assume_init() };
    let elapsed = |t: libc::timeval| Duration::new(t.tv_sec as u64, t.tv_usec as u32 * 1000);
    let path = if cfg!(target_os = "macos") {
        "/dev/fd"
    } else {
        "/proc/self/fd"
    };
    let mut count = 0_u64;
    for entry in checked(fs::read_dir(path))? {
        checked(entry)?;
        count += 1;
    }
    // Exclude the descriptor opened by read_dir itself.
    let handles = count
        .checked_sub(1)
        .ok_or("Missing descriptor directory entries")?;
    Ok((elapsed(usage.ru_utime) + elapsed(usage.ru_stime), handles))
}
