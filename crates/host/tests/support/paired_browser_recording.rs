use super::*;
use receive::CHUNKS;

use tokio::time::sleep;

const STOP_LIMIT: Duration = Duration::from_secs(8);

#[path = "rx_recording.rs"]
mod rx_recording;

pub(super) struct Recording {
    path: PathBuf,
    owner: Id,
    live: ObjectRef,
    baseline: HostMetrics,
    active: HostMetrics,
    pub(super) sequence_bytes: Option<usize>,
}

pub(super) async fn metrics(f: &Fixture, control: &HostClient) -> HostMetrics {
    let request = ipc::query(control.attachment(), f.host(), "host.metrics", json!({}));
    let RpcResult::Query(QueryResult::HostMetrics(sample)) =
        ipc::success(control.request(RpcRequest::Query(request)).await.unwrap())
    else {
        panic!("Expected Host budget metrics")
    };
    for budget in [&sample.source, &sample.reader, &sample.capture_queue] {
        assert!(budget.used_bytes <= budget.peak_bytes && budget.peak_bytes <= budget.limit_bytes);
    }
    sample
}

fn budgets(sample: &HostMetrics) -> serde_json::Value {
    json!({"reader": sample.reader, "captureQueue": sample.capture_queue, "source": sample.source})
}

pub(super) async fn start(f: &Fixture, target: &Target, control: &HostClient) -> Recording {
    let baseline = metrics(f, control).await;
    let path = f._dir.path().join("slow-view.swbc");
    let registration = ipc::invoke(
        control,
        "file.register",
        f.host(),
        json!({"path":path, "purpose":"capture_target"}),
    )
    .await;
    let Some(ActionResult::FileMetadata(destination)) = registration.result else {
        panic!("Expected a temporary recording target")
    };
    // 仅本场景的 IPC 客户端读取当前内存会话，不给它其他会话或文件的内容权限。
    f.auth
        .authorize(
            &f.operator,
            AuthorizeParams {
                client_id: f.client.attachment().client_id.clone(),
                permissions: vec!["content.read".into()],
                targets: vec![target.clone()],
                expires_at: None,
            },
        )
        .unwrap();
    let RpcRequest::Invoke(mut request) = ipc::invoke_request(
        &f.client,
        "capture.start",
        f.target("file", destination.file_ref.id.as_str()),
        json!({"sessionRefs":[target], "targetRef":destination.file_ref, "mode":"raw", "overflowPolicy":"stop"}),
    ) else {
        unreachable!()
    };
    request.execution_mode = Some(ExecutionMode::Independent);
    let RpcResult::Operation(admission) =
        ipc::success(f.client.request(RpcRequest::Invoke(request)).await.unwrap())
    else {
        panic!("Expected a capture owner")
    };
    let owner = admission.operation.operation_id;
    let live = timeout(Duration::from_secs(5), async {
        loop {
            let current = read_operation(f, &owner).await;
            assert!(
                !current.state.is_terminal(),
                "Recording stopped before input: {:?}",
                current.error
            );
            if let Some(ActionResult::Reference(reference)) = current.result {
                assert_eq!(current.state, OperationState::Running);
                break reference.result_ref;
            }
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("Capture did not publish its live reference");
    let active = metrics(f, control).await;
    assert!(active.capture_queue.used_bytes > baseline.capture_queue.used_bytes);
    assert!(active.reader.used_bytes > baseline.reader.used_bytes);
    Recording {
        path,
        owner,
        live,
        baseline,
        active,
        sequence_bytes: None,
    }
}

async fn read_operation(f: &Fixture, id: &Id) -> Operation {
    // 存储查询同步等待数据库线程，不能阻塞同一任务中的供数、控制采样和停录计时。
    let (store, actor, id) = (f.store.clone(), f.operator.clone(), id.clone());
    tokio::task::spawn_blocking(move || store.get(&actor, &id))
        .await
        .unwrap()
        .unwrap()
}

async fn wait_terminal(f: &Fixture, id: &Id) -> Operation {
    // IPC 查询录制操作详情还需文件内容授权。沿用 Fixture 的测试观察者核对两笔真实终态。
    loop {
        let current = read_operation(f, id).await;
        if current.state.is_terminal() {
            return current;
        }
        sleep(Duration::from_millis(2)).await;
    }
}

async fn settled(f: &Fixture, id: &Id, issued: Instant) -> (CaptureStatusResult, u128) {
    let op = wait_terminal(f, id).await;
    let elapsed = issued.elapsed().as_micros();
    assert_eq!(op.state, OperationState::Succeeded, "{:?}", op.error);
    let Some(ActionResult::CaptureStatus(status)) = op.result else {
        panic!("Expected terminal capture status")
    };
    assert_eq!(status.summary.state, CaptureState::Complete);
    assert!(status.summary.container_complete && status.summary.source_continuous);
    (status, elapsed)
}

// 只计现有轮询，区分第一笔状态查询耗时和随后追赶水位的时间。
#[derive(Debug, Default)]
struct WriteWait {
    first: Option<CaptureWatermarks>,
    first_us: u128,
    max_us: u128,
    polls: u32,
    written: u64,
}

impl Recording {
    pub(super) async fn status(&self, f: &Fixture) -> (CaptureStatusResult, u128) {
        let request = f.query(
            &f.target("capture", self.live.id.as_str()),
            "capture.status",
            json!({"captureRef":self.live}),
        );
        let issued = Instant::now();
        let RpcResult::Query(QueryResult::CaptureStatus(status)) =
            ipc::success(f.client.request(RpcRequest::Query(request)).await.unwrap())
        else {
            panic!("Expected recording status")
        };
        (status, issued.elapsed().as_micros())
    }

    async fn written(&self, f: &Fixture, control: &HostClient, minimum: usize) -> WriteWait {
        let mut wait = WriteWait::default();
        timeout(Duration::from_secs(8), async {
            loop {
                let (status, elapsed) = self.status(f).await;
                if wait.first.is_none() {
                    wait.first = Some(status.summary.watermarks.clone());
                    wait.first_us = elapsed;
                }
                wait.max_us = wait.max_us.max(elapsed);
                wait.polls += 1;
                wait.written = status.summary.watermarks.written.get();
                if status.summary.state != CaptureState::Recording {
                    let op = wait_terminal(f, &self.owner).await;
                    let peak = metrics(f, control).await.capture_queue.peak_bytes.get();
                    panic!(
                        "Capture ended before {minimum}, {wait:?}: {:?}, watermarks={:?}, stop={:?}, queue peak={peak} B, owner={:?}, error={:?}",
                        status.summary.state, status.summary.watermarks,
                        status.summary.storage.and_then(|storage| storage.stop_reason),
                        op.state, op.error.map(|error| (error.code, error.message, error.details))
                    );
                }
                if wait.written >= minimum as u64 {
                    break;
                }
                sleep(Duration::from_millis(30)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("Capture did not reach {minimum}: {wait:?}"));
        wait
    }

    pub(super) async fn exercise(
        &self,
        f: &Fixture,
        target: &Target,
        peer: &PeerInput,
        control: &HostClient,
        start: Instant,
        stop_during_receive: bool,
    ) -> serde_json::Value {
        let (mut report, (midpoint, paired, stopped)) =
            tokio::join!(receive::exercise(f, target, peer, start), async {
                let written = self.written(f, control, CHUNKS / 2).await.written;
                assert!(written < CHUNKS as u64);
                let paired = metrics(f, control).await;
                let stopped = if stop_during_receive {
                    Some(self.seal(f, target, control, STOP_LIMIT).await)
                } else {
                    None
                };
                (written, paired, stopped)
            });
        assert!(paired.reader.used_bytes > self.active.reader.used_bytes);
        let (mut sealed, after) = if let Some((mut sealed, after, count, finished)) = stopped {
            // 请求在途仍允许接纳 RX。按实际封存数核对连续前缀，不要求刚好一半。
            assert!((midpoint..CHUNKS as u64).contains(&count));
            let (bytes, digest) = receive::prefix_digest(count as usize);
            assert_eq!(sealed["rxBytes"], bytes);
            assert_eq!(sealed["rawSha256"], digest);
            // 两笔终态均已观察到之后，仍须实际送入新批次，并看到同一代次继续接收。
            let at = finished.duration_since(start).as_micros() as u64;
            let sent = report["sourceSentUs"].as_array().unwrap();
            let before = sent.partition_point(|time| time.as_u64().unwrap() <= at);
            assert!((count as usize..CHUNKS).contains(&before));
            let sent_bytes = before as u64 * report["chunkBytes"].as_u64().unwrap();
            let sample = report["control"]
                .as_array()
                .unwrap()
                .iter()
                .find(|sample| {
                    sample["issuedUs"].as_u64().unwrap() > at
                        && sample["rxBytes"].as_u64().unwrap() > sent_bytes
                })
                .expect("No further RX after recording stopped");
            assert!(sample["rxBytes"].as_u64().unwrap() < report["rxBytes"].as_u64().unwrap());
            sealed["bothTerminalUsFromStart"] = json!(at);
            sealed["bytesSentByStop"] = json!(sent_bytes);
            sealed["chunksSentAfterStop"] = json!(CHUNKS - before);
            sealed["rxProgressAfterStop"] = sample.clone();
            (sealed, after)
        } else {
            let (sealed, after) = self.stop_and_verify(f, target, control, CHUNKS).await;
            assert_eq!(report["rawSha256"], sealed["rawSha256"]);
            assert_eq!(report["rxBytes"], sealed["rxBytes"]);
            (sealed, after)
        };
        assert!(after.reader.used_bytes < paired.reader.used_bytes);
        sealed["writtenDuringReceive"] = json!(midpoint);
        sealed["withBrowser"] = budgets(&paired);
        report["recording"] = sealed;
        report
    }

    pub(super) async fn stop_and_verify(
        &self,
        f: &Fixture,
        target: &Target,
        control: &HostClient,
        chunks: usize,
    ) -> (serde_json::Value, HostMetrics) {
        self.stop_and_verify_with_limit(f, target, control, chunks, STOP_LIMIT)
            .await
    }

    pub(super) async fn stop_and_verify_with_limit(
        &self,
        f: &Fixture,
        target: &Target,
        control: &HostClient,
        chunks: usize,
        limit: Duration,
    ) -> (serde_json::Value, HostMetrics) {
        // 每次内存对端读取对应一条 RX，最后一次 session.metrics 可能早于录制队列写完。
        let wait = Instant::now();
        let progress = self.written(f, control, chunks).await;
        let wait_us = wait.elapsed().as_micros();
        let (mut sealed, after, count, _) = self.seal(f, target, control, limit).await;
        assert_eq!(count, chunks as u64);
        sealed["lastWriteWaitUs"] = json!(wait_us);
        sealed["writeWait"] = json!({
            "firstWatermarks": progress.first, "firstStatusUs": progress.first_us,
            "maxStatusUs": progress.max_us, "polls": progress.polls
        });
        (sealed, after)
    }

    async fn seal(
        &self,
        f: &Fixture,
        target: &Target,
        control: &HostClient,
        limit: Duration,
    ) -> (serde_json::Value, HostMetrics, u64, Instant) {
        let request = ipc::invoke_request(
            &f.client,
            "capture.stop",
            f.target("capture", self.live.id.as_str()),
            json!({"captureRef":self.live}),
        );
        let issued = Instant::now();
        let reply = timeout(STOP_LIMIT, f.client.request(request))
            .await
            .expect("Capture stop admission timed out")
            .unwrap();
        let RpcResult::Operation(admission) = ipc::success(reply) else {
            panic!("Expected capture stop admission")
        };
        let admission_us = issued.elapsed().as_micros();
        assert_ne!(admission.operation.operation_id, self.owner);
        let ((stop, stop_us), (owner, owner_us)) = tokio::time::timeout_at(
            (issued + limit).into(),
            async {tokio::join!(
                settled(f, &admission.operation.operation_id, issued),
                settled(f, &self.owner, issued)
            )},
        ).await.unwrap_or_else(|_| panic!("Capture stop and owner did not both settle within {limit:?}, admitted after {admission_us} us"));
        let finished = Instant::now();
        assert_eq!(stop.summary, owner.summary);
        assert_eq!(stop.capture_ref, owner.capture_ref);
        assert_eq!(stop.owner_operation_id.as_ref(), Some(&self.owner));
        assert_eq!(owner.owner_operation_id.as_ref(), Some(&self.owner));
        assert!(owner.capture_ref.revision.is_some());
        assert_eq!(owner.capture_ref.id, self.live.id);
        let after = metrics(f, control).await;
        assert_eq!(
            after.capture_queue.used_bytes,
            self.baseline.capture_queue.used_bytes
        );
        let watermarks = &owner.summary.watermarks;
        let ((count, bytes, digest), sequence) = if let Some(length) = self.sequence_bytes {
            let (result, audit) = rx_recording::verify_with(
                self.path.clone(),
                target,
                watermarks,
                sequence_audit::SequenceAudit::new(length),
                sequence_audit::SequenceAudit::observe,
            )
            .await;
            (result, Some(audit.report()))
        } else {
            (
                rx_recording::verify(self.path.clone(), target, watermarks).await,
                None,
            )
        };
        let mut receipt = json!({
            "watermarks":owner.summary.watermarks,
            "rxBytes":bytes, "rawSha256":digest,
            "stopAdmissionUs":admission_us, "stopTerminalUs":stop_us,"ownerTerminalUs":owner_us,
            "before":budgets(&self.baseline),"captureOnly":budgets(&self.active),
            "afterStop":budgets(&after)
        });
        if let Some(sequence) = sequence {
            receipt["sequence"] = sequence;
        }
        (receipt, after, count, finished)
    }

    pub(super) async fn after_exit(&self, f: &Fixture, control: &HostClient) -> serde_json::Value {
        // 会话仍开着，源缓冲继续保留；只校验两个独立读者和录制队列的归还。
        timeout(Duration::from_secs(5), async {
            loop {
                let after = metrics(f, control).await;
                if after.reader.used_bytes == self.baseline.reader.used_bytes
                    && after.capture_queue.used_bytes == self.baseline.capture_queue.used_bytes
                {
                    break budgets(&after);
                }
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("Browser reader or recording queue budget remained charged")
    }
}
