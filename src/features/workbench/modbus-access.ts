import type { HostContextValue } from "@/providers/host-context";
import type { WorkbenchToolContext } from "./workspace-layout";
import type { Operation } from "@serial-workbench/contracts";
import { isRecord } from "@/lib/settings-model";
import type { useWorkbenchToolAccess } from "./use-workbench-tool-access";
import { supportsModbusSlave } from "./framing-action";
import {
  modbusStartEventSeq,
  modbusTimelineAction,
} from "./modbus-timeline-model";

export type ProtocolContext = Pick<
  WorkbenchToolContext,
  | "target"
  | "session"
  | "items"
  | "sourceItems"
  | "rawSourceKey"
  | "slaveSummary"
  | "isReplay"
>;

/** 分帧、会话模板和独立调试页共用实时目标、跟随模式和权限规则。 */
export function protocolAccess(
  host: HostContextValue,
  context: ProtocolContext,
  {
    invoke,
    requireAllowed,
  }: Pick<
    ReturnType<typeof useWorkbenchToolAccess>,
    "invoke" | "requireAllowed"
  >,
  sourceName: string | undefined,
  onCancelOperation:
    ((operation: Operation, signal?: AbortSignal) => Promise<void>) | undefined,
) {
  const ready = host.state.status === "ready";
  const catalog = host.state.catalog;
  const connection = host.connection;
  const hasMaster = catalog.some(
    (spec) =>
      spec.actionId === modbusTimelineAction &&
      spec.targetKinds.includes("session") &&
      isRecord(spec.inputSchema.properties) &&
      "includeTrace" in spec.inputSchema.properties,
  );
  const hasModbusSlave = supportsModbusSlave(catalog);
  function protocolSessionAccess(allowReadOnly = false) {
    const target = context.target;
    if (
      !ready ||
      !target?.sessionId ||
      !target.sessionEpoch ||
      context.isReplay ||
      context.session?.state !== "open" ||
      (!allowReadOnly && context.session.readOnly)
    )
      return undefined;
    return {
      target,
      configurationRevision: context.session.configurationRevision,
      startEventSeq: modbusStartEventSeq(context.items, target),
      invoke,
      waitForOperation: host.waitForOperation,
      readFile: host.readFile,
    };
  }
  function slaveAccess(session: ReturnType<typeof protocolSessionAccess>) {
    if (!session || context.session?.readOnly) return;
    return {
      ...session,
      sourceName: sourceName ?? context.session?.deviceId,
      invoke: host.invoke,
      requireAllowed,
      available: hasModbusSlave,
      onReport: context.slaveSummary?.publish,
      cancel: onCancelOperation,
    };
  }

  function timelineAccess(
    sessionAccess: ReturnType<typeof protocolSessionAccess>,
  ) {
    const followOnly = context.session?.readOnly === true;
    return (
      sessionAccess && {
        deviceId: context.session?.deviceId,
        sourceName: sourceName ?? context.session?.deviceId,
        followOnly,
        feed: connection
          ? {
              sourceKey: context.sourceItems ? context.rawSourceKey : undefined,
              items: context.sourceItems ?? context.items,
              operations: host.state.operations,
              instanceEpoch: connection.attachment.instanceEpoch,
            }
          : undefined,
        ...sessionAccess,
        invoke: host.invoke,
        requireAllowed,
        available: !followOnly && hasMaster,
      }
    );
  }
  return {
    hasMaster,
    hasModbusSlave,
    protocolSessionAccess,
    slaveAccess,
    timelineAccess,
  };
}
