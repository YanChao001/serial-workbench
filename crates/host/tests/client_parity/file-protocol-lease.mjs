import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const markers = __TEST_MARKERS__;
const pending = (operation) =>
  ["queued", "running", "cancel_requested"].includes(operation.state);

async function poll(task, receipt, ready) {
  while (pending(receipt) && !ready(receipt)) {
    await delay(10, undefined, { signal: task.signal });
    receipt = await task.operations.get({ operationId: receipt.operationId });
  }
  return receipt;
}

async function waitFor(task, marker) {
  while (!existsSync(join(markers, marker))) {
    await delay(10, undefined, { signal: task.signal });
  }
}

export function register(context) {
  context.actions.register(
    "example.terminal.fileProtocol",
    async (call, task) => {
      try {
        return await run(call, task);
      } catch (error) {
        const marker = call.params.value === 1 ? "loop-ready" : "owner-ready";
        writeFileSync(
          join(markers, `${marker}-error`),
          `${error.code ?? ""} ${error.message}`,
        );
        throw error;
      }
    },
  );
  return () => {};
}

async function run(call, task) {
  const invoke = (actionId, params, leaseId) =>
    task.actions.invokeChild({
      actionId,
      target: call.target,
      params,
      ...(leaseId ? { leaseId } : {}),
    });
  const settled = async (...intent) =>
    poll(task, await invoke(...intent), () => false);
  const send = async (bytesBase64, leaseId) => {
    const receipt = await settled(
      "session.tx",
      { bytesBase64, writeWaitMs: "1000" },
      leaseId,
    );
    if (
      receipt.state !== "succeeded" ||
      receipt.result?.value?.outcome !== "accepted"
    ) {
      throw new Error(
        `Unconfirmed write ${receipt.state}: ${receipt.error?.code}`,
      );
    }
  };

  if (call.params.value === 1) {
    await send("AQ==");
    writeFileSync(join(markers, "loop-ready"), "");
    await waitFor(task, "loop-go");
    await send("Ag==");
  } else {
    const acquisition = await invoke("lease.acquire", {
      kind: "file_protocol",
      ttlMs: "15000",
    });
    const owner = await poll(
      task,
      acquisition,
      (op) => op.result?.value?.state === "active",
    );
    const lease = owner.result?.value;
    if (
      owner.state !== "running" ||
      lease?.kind !== "file_protocol" ||
      lease.state !== "active"
    ) {
      throw new Error(
        `No active file protocol lease: ${JSON.stringify(owner)}`,
      );
    }
    const leaseId = lease.leaseId;
    const renewed = await settled("lease.renew", {
      leaseId,
      ttlMs: "15000",
    });
    if (
      renewed.state !== "succeeded" ||
      renewed.result?.value?.leaseId !== leaseId
    ) {
      throw new Error("Lease renewal was not confirmed");
    }
    const transformed = await settled(
      "session.tx",
      { bytesBase64: "BQ==", writeWaitMs: "1000", transforms: [] },
      leaseId,
    );
    if (
      transformed.result?.value?.outcome !== "rejected" ||
      transformed.result.value.backendError?.code !== "INVALID_ARGUMENT"
    ) {
      throw new Error("Non-raw TX was not rejected");
    }
    await send("AAoK/w==", leaseId);
    writeFileSync(join(markers, "owner-ready"), leaseId);
    await waitFor(task, "owner-go");
    const released = await settled("lease.release", { leaseId });
    if (
      released.state !== "succeeded" ||
      released.result?.value?.state !== "released"
    ) {
      throw new Error("Lease release was not confirmed");
    }
  }
  return { value: call.params.value, calls: 1 };
}
