import { setTimeout as delay } from "node:timers/promises";
import type {
  Call,
  NodeRegister,
  NodeTaskContext,
  QueryValue,
} from "@serial-workbench/plugin-sdk/node";

const compareAction = "swb.builtin.file-protocol.verify-readback";
const retryAction = "swb.builtin.file-protocol.verify-readback-retry";

async function verify(
  call: Readonly<Call>,
  task: NodeTaskContext,
  actionId: string,
): Promise<QueryValue> {
  const admitted = await task.actions
    .invokeChild({
      actionId,
      target: call.target,
      params: call.params,
      expectedRevision: call.expectedRevision,
    })
    .catch((cause: unknown) => {
      task.signal.throwIfAborted();
      if (
        typeof cause === "object" &&
        cause !== null &&
        "code" in cause &&
        (cause.code === "PERMISSION_DENIED" ||
          cause.code === "READBACK_EVIDENCE_UNAVAILABLE" ||
          cause.code === "READBACK_RETRY_UNAVAILABLE")
      ) {
        return { errorCode: cause.code };
      }
      throw cause;
    });
  if ("errorCode" in admitted) return { errorCode: admitted.errorCode };
  let operation = admitted;
  while (
    operation.state === "queued" ||
    operation.state === "running" ||
    operation.state === "cancel_requested"
  ) {
    await delay(25, undefined, { signal: task.signal });
    operation = await task.operations.get({
      operationId: admitted.operationId,
    });
  }
  const { operationId, state, result, error } = operation;
  return {
    childOperationId: operationId,
    state,
    ...(result?.kind === "reference"
      ? { resultRef: result.value.resultRef }
      : {}),
    ...(error ? { errorCode: error.code } : {}),
  };
}

export const register: NodeRegister = (context) => {
  context.actions.register(
    "swb.reference.transfer-verification.compare",
    (call, task) => verify(call, task, compareAction),
  );
  context.actions.register(
    "swb.reference.transfer-verification.retry",
    (call, task) => verify(call, task, retryAction),
  );
  return () => undefined;
};
