import { useCallback, useEffect, useRef, useState } from "react";
import type { Operation, Target } from "@serial-workbench/contracts";
import { matchesOperationUpdate, sameTarget } from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
import { nativeErrorCode } from "@/lib/native-error";
import {
  hostFirmwareOperation,
  hostStartFirmware,
  hostStartOpenOcd,
  hostStartUsbDfu,
} from "@/lib/tauri";
import {
  captureFirmwareSelection,
  type FirmwareInput,
} from "./firmware-selection";

type FirmwareJob = {
  kind: "serial" | "dfu" | "openocd";
  scope: string;
  generation: string;
  requestId: string;
  target: Target;
  deviceName: string;
  fileName: string;
  selection?: ReturnType<typeof captureFirmwareSelection>;
  operation?: Operation;
  error?: string;
  observationError?: string;
  cancelPending?: boolean;
  cancelUnconfirmed?: boolean;
};

const firmwareActions = {
  serial: "session.toolHandoff",
  dfu: "usb.dfuFlash",
  openocd: "debug.openOcdFlash",
} as const;

function matchesJob(job: FirmwareJob, operation: Operation) {
  return (
    operation.requestId === job.requestId &&
    operation.actionId === firmwareActions[job.kind] &&
    operation.executionHostId === job.target.hostId &&
    sameTarget(operation.target, job.target) &&
    (!job.operation || matchesOperationUpdate(operation, job.operation))
  );
}

const refused = new Set([
  "INVALID_ARGUMENT",
  "REVISION_CONFLICT",
  "PERMISSION_DENIED",
  "UNSUPPORTED_CAPABILITY",
  "HOST_ID_MISMATCH",
  "HOST_BUSY",
  "DEVICE_BUSY",
  "UNAUTHENTICATED",
]);
function running(job: FirmwareJob | undefined) {
  return (
    !!job &&
    !job.error &&
    (!job.operation || isOperationActive(job.operation.state))
  );
}

export function useFirmwareTask(
  generation: string | undefined,
  hostScope: string,
  refresh: () => Promise<void>,
) {
  const [job, setJob] = useState<FirmwareJob>();
  const current = job?.scope === hostScope ? job : undefined;
  const admission = useRef<string | null>(null);
  const canceling = useRef<string | null>(null);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const requestId = current?.requestId;
  const target = current?.target;
  const observing =
    running(current) && !!(current?.operation || current?.observationError);

  const settledRequest =
    current?.operation && !isOperationActive(current.operation.state)
      ? requestId
      : undefined;

  const change = useCallback((request: string, patch: Partial<FirmwareJob>) => {
    setJob((value) => {
      if (value?.requestId !== request || !running(value)) return value;
      if (patch.operation && !matchesJob(value, patch.operation))
        return { ...value, observationError: "INVALID_RESPONSE" };
      const updated = { ...value, ...patch };
      if (patch.operation?.state === "cancel_requested")
        updated.cancelUnconfirmed = false;
      if (patch.operation && !isOperationActive(patch.operation.state)) {
        updated.cancelPending = false;
        updated.cancelUnconfirmed = false;
        updated.observationError = undefined;
      }
      return updated;
    });
  }, []);

  useEffect(() => {
    if (settledRequest) void refreshRef.current().catch(() => undefined);
  }, [settledRequest]);

  useEffect(() => {
    if (!generation || !requestId || !target || !observing) return;
    const observation = { generation, requestId, target };
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const operation = await hostFirmwareOperation(
          observation.generation,
          observation.target,
          observation.requestId,
        );
        if (stopped) return;
        // 只有经校验的终态才能停止观察。更新生效后由 effect 清理下一轮计时。
        change(
          observation.requestId,
          operation
            ? { operation, observationError: undefined }
            : { observationError: "NOT_FOUND" },
        );
      } catch (error: unknown) {
        if (stopped) return;
        change(observation.requestId, {
          observationError: nativeErrorCode(error) ?? "INTERNAL",
        });
      }
      if (!stopped) timer = setTimeout(poll, 450);
    }
    timer = setTimeout(poll, 250);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [change, generation, observing, requestId, target]);

  async function start(
    input: {
      target: Target;
      deviceName: string;
      fileName: string;
    } & FirmwareInput,
  ) {
    if (!generation || admission.current || running(current)) return;
    const id = crypto.randomUUID();
    const submission: FirmwareJob = {
      kind: input.kind,
      scope: hostScope,
      generation,
      requestId: id,
      target: input.target,
      deviceName: input.deviceName,
      fileName: input.fileName,
      selection: captureFirmwareSelection(input),
    };
    admission.current = id;
    setJob(submission);
    try {
      const operation = await (input.kind === "openocd"
        ? hostStartOpenOcd(generation, input.target, id, input.params)
        : input.kind === "dfu"
          ? hostStartUsbDfu(generation, input.target, id, input.params)
          : hostStartFirmware(generation, input.target, id, input.params));
      change(id, { operation });
    } catch (error: unknown) {
      const code = nativeErrorCode(error) ?? "INTERNAL";
      try {
        const operation = await hostFirmwareOperation(
          generation,
          input.target,
          id,
        );
        if (operation) {
          change(id, { operation });
          return;
        }
        change(
          id,
          refused.has(code) ? { error: code } : { observationError: code },
        );
      } catch (readError: unknown) {
        change(
          id,
          refused.has(code)
            ? { error: code }
            : {
                observationError: nativeErrorCode(readError) ?? code,
              },
        );
      }
    } finally {
      if (admission.current === id) admission.current = null;
    }
  }

  async function cancel() {
    if (
      !current ||
      !running(current) ||
      !current.operation ||
      current.operation.state === "cancel_requested" ||
      current.cancelPending ||
      canceling.current
    )
      return;
    const { requestId, generation, target } = current;
    canceling.current = requestId;
    change(requestId, { cancelPending: true, cancelUnconfirmed: false });
    try {
      const operation = await hostFirmwareOperation(
        generation,
        target,
        requestId,
        true,
      );
      // 取消接口可能返回发出取消请求前的快照，活动状态继续由轮询更新。
      if (!operation || !matchesJob(current, operation)) {
        change(requestId, {
          cancelPending: false,
          cancelUnconfirmed: true,
          observationError: operation ? "INVALID_RESPONSE" : "NOT_FOUND",
        });
      } else if (!isOperationActive(operation.state)) {
        change(requestId, { operation });
      }
    } catch {
      change(requestId, { cancelPending: false, cancelUnconfirmed: true });
    } finally {
      if (canceling.current === requestId) canceling.current = null;
    }
  }

  return { job: current, running: running(current), start, cancel };
}

export type FirmwareTask = ReturnType<typeof useFirmwareTask>;
