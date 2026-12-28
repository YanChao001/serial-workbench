import { useLayoutEffect, useRef, useState } from "react";
import {
  ContractValidationError,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import type { RegisterFeed } from "./shared-register-read";
import { matchesSessionOperation } from "@/lib/host-target";
import { readVerifiedFile } from "@/lib/host-reader";
import { nativeErrorText } from "@/lib/native-error";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useToolAction } from "./transfer-capture-actions";
import type { ModbusUnitRouting } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-exchange";
import type { ModbusTransport } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import {
  modbusTimelineAction,
  parseModbusTimeline,
} from "./modbus-timeline-model";

export type ModbusTransactionAccess = Pick<
  HostContextValue,
  "invoke" | "waitForOperation" | "readFile"
> & {
  target: Target;
  sourceName?: string;
  deviceId?: string;
  configurationRevision: string;
  feed?: RegisterFeed;
  followOnly?: boolean;
  startEventSeq: string;
  available: boolean;
  requireAllowed: (input: HostInvocation, signal: AbortSignal) => Promise<void>;
};

/** 切换线路配置时终止旧计划和预检。已接纳的操作继续按原身份结算。 */
export function useModbusAction(access?: ModbusTransactionAccess) {
  const { t } = useI18n();
  const action = useToolAction((reason) => nativeErrorText(reason, t));
  const identity = JSON.stringify([
    access?.target.hostId,
    access?.target.sessionId,
    access?.target.sessionEpoch,
    access?.feed?.instanceEpoch,
    access?.deviceId,
  ]);
  const scope = JSON.stringify([
    identity,
    access?.followOnly,
    access?.configurationRevision,
    access?.available,
  ]);
  const [started, setStarted] = useState<string>();
  const pending = useRef<AbortController>(undefined);
  useLayoutEffect(() => {
    setStarted(undefined);
    return () => pending.current?.abort();
  }, [scope]);
  return {
    scope,
    identity,
    busy: action.busy,
    error: started === scope ? action.error : undefined,
    clearError: () => setStarted(undefined),
    invalidate: () => pending.current?.abort(),
    run(task: (signal: AbortSignal, current: AbortSignal) => Promise<void>) {
      return action.run(async (signal) => {
        const plan = new AbortController();
        pending.current = plan;
        setStarted(scope);
        const current = AbortSignal.any([signal, plan.signal]);
        try {
          await task(signal, current);
        } catch (error) {
          if (!current.aborted) throw error;
        } finally {
          pending.current = undefined;
        }
      });
    },
  };
}

type Request = {
  transport: ModbusTransport;
  requestBase64: string;
  unitRouting?: ModbusUnitRouting;
  responseTimeoutMs: number;
  lateResponseWaitMs: number;
  retryLimit: number;
};

export async function runModbusTransaction(
  access: ModbusTransactionAccess,
  request: Request,
  {
    signal,
    current,
    beforeSubmit = current,
  }: {
    signal: AbortSignal;
    current: AbortSignal;
    beforeSubmit?: AbortSignal;
  },
) {
  const { target } = access;
  const input: HostInvocation = {
    actionId: modbusTimelineAction,
    target,
    params: {
      ...request,
      includeTrace: true,
      startEventSeq: access.startEventSeq,
    },
    executionMode: "independent",
  };
  // 停止监视只阻止尚未派发的读取，已派发的最后一次读取仍可更新同配置下的结果。
  await access.requireAllowed(input, beforeSubmit).catch((error: unknown) => {
    if (!beforeSubmit.aborted) throw error;
  });
  if (beforeSubmit.aborted) return;
  const accepted = await access.invoke(input, signal);
  const completed = await access.waitForOperation(accepted, signal);
  current.throwIfAborted();
  if (completed.operationId !== accepted.operationId)
    throw new ContractValidationError("Modbus operation changed");
  return readModbusResult(completed, target, access.readFile, current);
}

export async function readModbusResult(
  completed: Operation,
  target: Target,
  readFile: ModbusTransactionAccess["readFile"],
  current: AbortSignal,
) {
  const ref =
    completed.result?.kind === "reference"
      ? completed.result.value.resultRef
      : undefined;
  if (
    completed.actionId !== modbusTimelineAction ||
    completed.state !== "succeeded" ||
    !matchesSessionOperation(completed, target) ||
    ref?.hostId !== target.hostId ||
    ref.kind !== "plugin_result" ||
    ref.id !== completed.operationId
  )
    throw new ContractValidationError(
      "Modbus result belongs to another operation",
    );
  const bytes = await readVerifiedFile(ref, readFile, current);
  const content: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  current.throwIfAborted();
  return parseModbusTimeline(content, target);
}
