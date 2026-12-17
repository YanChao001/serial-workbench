//! 隔离测试中的插件启停。后台恢复占用管理名额时，停用请求不会排队。
use serial_workbench_core::{
    ActionResult, NodePackageSetEnabledParams, Operation, OperationState, U64,
};
use std::time::Duration;
use tokio::time::{Instant, sleep};

pub async fn set_enabled<S, R>(
    params: &NodePackageSetEnabledParams,
    expected: U64,
    submit: impl Fn() -> S,
    revision: impl Fn() -> R,
) -> U64
where
    S: Future<Output = Operation> + Send,
    R: Future<Output = U64> + Send,
{
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let result = submit().await;
        assert_eq!(result.action_id.as_str(), "node.packages.setEnabled");
        if !params.enabled
            && result.state == OperationState::Interrupted
            && result.started_at.is_none()
            && result
                .error
                .as_ref()
                .is_some_and(|e| e.code == "HOST_BUSY" && e.retryable)
            && Instant::now() < deadline
        {
            sleep(Duration::from_millis(50)).await;
            assert_eq!(revision().await, expected);
            continue;
        }
        assert_eq!(result.state, OperationState::Succeeded, "{result:?}");
        let Some(ActionResult::NodePackageChanged(change)) = result.result else {
            panic!("Expected package change receipt");
        };
        assert_eq!(change.package.id, params.id);
        assert_eq!(change.package.archive_sha256, params.archive_sha256);
        assert_eq!(change.package.enabled, params.enabled);
        return change.revision;
    }
}
