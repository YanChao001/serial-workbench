use super::*;
use receive::CHUNKS;

use tokio::time::sleep;

#[path = "rx_recording.rs"]
mod rx_recording;

pub(super) struct Recording {
    path: PathBuf,
    owner: Id,
    live: ObjectRef,
    baseline: HostMetrics,
    active: HostMetrics,
}

async fn metrics(f: &Fixture, control: &HostClient) -> HostMetrics {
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
            let current = f.store.get(&f.operator, &owner).unwrap();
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
    }
}

async fn wait_terminal(f: &Fixture, id: &Id) -> Operation {
    // IPC 查询录制操作详情还需文件内容授权。沿用 Fixture 的测试观察者核对两笔真实终态。
    timeout(Duration::from_secs(8), async {
        loop {
            let current = f.store.get(&f.operator, id).unwrap();
            if current.state.is_terminal() {
                break current;
            }
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .expect("Capture operation did not settle")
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

impl Recording {
    async fn written(&self, f: &Fixture, control: &HostClient, minimum: usize) -> u64 {
        timeout(Duration::from_secs(8), async {
            loop {
                let request = f.query(
                    &f.target("capture", self.live.id.as_str()),
                    "capture.status",
                    json!({"captureRef":self.live}),
                );
                let RpcResult::Query(QueryResult::CaptureStatus(status)) =
                    ipc::success(f.client.request(RpcRequest::Query(request)).await.unwrap())
                else {
                    panic!("Expected recording status")
                };
                if status.summary.state != CaptureState::Recording {
                    let op = wait_terminal(f, &self.owner).await;
                    let peak = metrics(f, control).await.capture_queue.peak_bytes.get();
                    panic!(
                        "Capture ended before {minimum}: {:?}, watermarks={:?}, stop={:?}, queue peak={peak} B, owner={:?}, error={:?}",
                        status.summary.state, status.summary.watermarks,
                        status.summary.storage.and_then(|storage| storage.stop_reason),
                        op.state, op.error.map(|error| (error.code, error.message))
                    );
                }
                let written = status.summary.watermarks.written.get();
                if written >= minimum as u64 {
                    break written;
                }
                sleep(Duration::from_millis(30)).await;
            }
        })
        .await
        .expect("Capture did not reach the expected RX watermark")
    }

    pub(super) async fn exercise(
        &self,
        f: &Fixture,
        target: &Target,
        peer: &PeerInput,
        control: &HostClient,
        origin: Instant,
    ) -> serde_json::Value {
        let (mut report, (midpoint, paired)) =
            tokio::join!(receive::exercise(f, target, peer, origin), async {
                let written = self.written(f, control, CHUNKS / 2).await;
                assert!(written < CHUNKS as u64);
                (written, metrics(f, control).await)
            });
        assert!(paired.reader.used_bytes > self.active.reader.used_bytes);
        let (mut sealed, after) = self.stop_and_verify(f, target, control, CHUNKS).await;
        assert!(after.reader.used_bytes < paired.reader.used_bytes);
        assert_eq!(report["rawSha256"], sealed["rawSha256"]);
        assert_eq!(report["rxBytes"], sealed["rxBytes"]);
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
        // 每次内存对端读取对应一条 RX，最后一次 session.metrics 可能早于录制队列写完。
        let wait = Instant::now();
        self.written(f, control, chunks).await;
        let wait_us = wait.elapsed().as_micros();
        let request = ipc::invoke_request(
            &f.client,
            "capture.stop",
            f.target("capture", self.live.id.as_str()),
            json!({"captureRef":self.live}),
        );
        let issued = Instant::now();
        let RpcResult::Operation(admission) =
            ipc::success(f.client.request(request).await.unwrap())
        else {
            panic!("Expected capture stop admission")
        };
        let admission_us = issued.elapsed().as_micros();
        let ((stop, stop_us), (owner, owner_us)) = tokio::join!(
            settled(f, &admission.operation.operation_id, issued),
            settled(f, &self.owner, issued)
        );
        assert_eq!(stop.summary, owner.summary);
        assert!(owner.capture_ref.revision.is_some());
        assert_eq!(owner.capture_ref.id, self.live.id);
        let after = metrics(f, control).await;
        assert_eq!(
            after.capture_queue.used_bytes,
            self.baseline.capture_queue.used_bytes
        );
        let (count, bytes, digest) =
            rx_recording::verify(self.path.clone(), target, &owner.summary.watermarks).await;
        assert_eq!(count, chunks as u64);
        (
            json!({
                "watermarks":owner.summary.watermarks,
                "rxBytes":bytes, "rawSha256":digest, "lastWriteWaitUs":wait_us,
                "stopAdmissionUs":admission_us, "stopTerminalUs":stop_us,"ownerTerminalUs":owner_us,
                "before":budgets(&self.baseline),"captureOnly":budgets(&self.active),
                "afterStop":budgets(&after)
            }),
            after,
        )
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
