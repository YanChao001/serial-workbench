import { useEffect, useState } from "react";
import type {
  Operation,
  StreamItem,
  Target,
} from "@serial-workbench/contracts";
import { bytesToBase64, base64ToBytes } from "@/lib/base64";
import {
  matchesSessionOperation,
  sameSessionIdentity,
} from "@/lib/host-target";
import {
  registerRange,
  registerRequest,
  registerResult,
  type RegisterDraft,
} from "./modbus-register-model";
import { modbusTimelineAction } from "./modbus-timeline-model";
import {
  readModbusResult,
  type ModbusTransactionAccess,
} from "./modbus-transaction";

export type RegisterFeed = {
  sourceKey?: string;
  instanceEpoch: string;
  items: readonly StreamItem[];
  operations: readonly Operation[];
};

// FC03/04 的应答不携带地址。只考虑同代次、同配置下与选区完全相符的已接纳请求。
function selectedRequest(
  feed: RegisterFeed,
  draft: RegisterDraft,
  target: Target,
  revision: string,
) {
  const range = registerRange(draft);
  if (!range) return;
  const { items, operations } = feed;
  const template = registerRequest(draft, range, 0);
  const encoded = bytesToBase64(template);
  for (let i = items.length - 1; i >= Math.max(0, items.length - 256); i--) {
    const item = items[i];
    if (!item) continue;
    if (item.kind === "reader_gap") {
      if (
        sameSessionIdentity(item.gap, target) &&
        item.gap.instanceEpoch === feed.instanceEpoch
      )
        return;
      continue;
    }
    const event = item.event;
    if (
      !sameSessionIdentity(event, target) ||
      event.instanceEpoch !== feed.instanceEpoch
    )
      continue;
    if (
      event.configurationRevision !== revision ||
      event.kind === "configuration_boundary" ||
      event.kind === "gap" ||
      event.kind === "lifecycle"
    )
      return;
    if (event.kind !== "tx") continue;
    const tx = event.payload;
    if (tx.bytesBase64.length !== encoded.length) continue;
    let transactionId = 0;
    if (draft.transport === "tcp") {
      const bytes = base64ToBytes(tx.bytesBase64);
      if (bytes.length !== template.length) continue;
      transactionId = bytes[0]! * 256 + bytes[1]!;
      if (
        bytesToBase64(registerRequest(draft, range, transactionId)) !==
        tx.bytesBase64
      )
        continue;
    } else if (tx.bytesBase64 !== encoded) continue;
    if (
      tx.outcome !== "accepted" ||
      tx.sessionEpoch !== target.sessionEpoch ||
      tx.sessionId !== target.sessionId
    )
      return;
    const child = operations.find((op) => op.operationId === tx.operationId);
    if (
      !child ||
      child.admission.kind !== "child" ||
      child.actionId !== "session.tx" ||
      child.state !== "succeeded" ||
      !matchesSessionOperation(child, target)
    )
      return;
    const { parentOperationId } = child.admission;
    const parent = operations.find(
      (op) => op.operationId === parentOperationId,
    );
    if (
      !parent ||
      parent.actionId !== modbusTimelineAction ||
      parent.state !== "succeeded" ||
      !matchesSessionOperation(parent, target)
    )
      return;
    return {
      parent,
      childId: tx.operationId,
      sequence: event.eventSeq,
      transactionId,
      bytes: tx.bytesBase64,
    };
  }
}

export function useSharedRegisterRead(
  access: ModbusTransactionAccess,
  draft: RegisterDraft,
  follow: boolean,
) {
  const { feed, readFile, configurationRevision, target } = access;
  const request =
    follow && feed
      ? selectedRequest(feed, draft, target, configurationRevision)
      : undefined;
  const { parent, childId, sequence, transactionId, bytes } = request ?? {};
  const instance = feed?.instanceEpoch;
  const sourceKey = feed?.sourceKey;
  const [read, setRead] = useState<{
    parent: Operation;
    draft: RegisterDraft;
    revision: string;
    instance?: string;
    sourceKey?: string;
    childId: string;
    sequence: string;
    result?: ReturnType<typeof registerResult>;
  }>();
  useEffect(() => {
    if (!parent || !childId || !sequence || !bytes) {
      setRead(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    async function load(operation: Operation, wire: string) {
      const timeline = await readModbusResult(
        operation,
        operation.target,
        readFile,
        signal,
      );
      const attempt = timeline.attempts.find(
        (entry) => entry.operationId === childId,
      );
      if (
        !attempt ||
        attempt.tx?.event.toString() !== sequence ||
        (draft.transport === "tcp" &&
          attempt.transactionId !== transactionId) ||
        attempt.outcome !== "matched"
      )
        return;
      return registerResult(draft, base64ToBytes(wire), attempt, false);
    }
    void load(parent, bytes)
      .catch(() => undefined)
      .then((result) => {
        if (!signal.aborted)
          setRead({
            parent,
            draft,
            revision: configurationRevision,
            instance,
            sourceKey,
            childId,
            sequence,
            result,
          });
      });
    return () => controller.abort();
  }, [
    parent,
    instance,
    sourceKey,
    childId,
    sequence,
    transactionId,
    bytes,
    readFile,
    draft,
    configurationRevision,
  ]);
  if (
    !read ||
    read.parent !== parent ||
    read.instance !== instance ||
    read.sourceKey !== sourceKey ||
    read.childId !== childId ||
    read.draft !== draft ||
    read.revision !== configurationRevision ||
    read.sequence !== sequence
  )
    return;
  return { result: read.result };
}
