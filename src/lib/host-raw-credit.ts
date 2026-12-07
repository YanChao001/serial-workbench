import { ContractValidationError } from "@serial-workbench/contracts";
import type {
  AttachResult,
  Cursor,
  StreamCreditParams,
  StreamCreditResult,
} from "@serial-workbench/contracts";

export function createRawCredit(
  limits: AttachResult["limits"],
  send: (params: StreamCreditParams) => Promise<StreamCreditResult>,
  current: () => boolean,
) {
  const queue = BigInt(limits.maxReaderQueueBytes);
  const windowBytes = queue < 1048576n ? queue : 1048576n;
  const maxBatch = BigInt(limits.maxBatchBytes);
  const headroom = maxBatch < windowBytes ? maxBatch : windowBytes;
  let grant = windowBytes;
  let acknowledgedBytes = 0n;
  let pending: Cursor | undefined;
  let sending = false;

  async function flush(subscriptionId?: string) {
    if (sending || !subscriptionId) return;
    sending = true;
    try {
      while (pending && current()) {
        const ackCursor = pending;
        pending = undefined;
        grant = acknowledgedBytes + windowBytes;
        const receipt = await send({
          subscriptionId,
          ackCursor,
          grantedBytesTotal: grant.toString(),
        });
        const nextAcknowledged = BigInt(receipt.acknowledgedBytesTotal);
        const sent = BigInt(receipt.sentBytesTotal);
        if (
          receipt.ackCursor.hostId !== ackCursor.hostId ||
          receipt.ackCursor.instanceEpoch !== ackCursor.instanceEpoch ||
          receipt.ackCursor.scopeId !== ackCursor.scopeId ||
          receipt.ackCursor.position !== ackCursor.position ||
          BigInt(receipt.grantedBytesTotal) !== grant ||
          nextAcknowledged < acknowledgedBytes ||
          nextAcknowledged > sent ||
          sent > grant
        )
          throw new ContractValidationError(
            "Raw credit acknowledgement changed",
          );
        acknowledgedBytes = nextAcknowledged;
        // 只在剩余额度不足一个最大批次时单独补额度，避免小读块逐个双往返。
        if (
          !pending &&
          acknowledgedBytes + windowBytes > grant &&
          grant - sent < headroom
        )
          pending = ackCursor;
      }
    } finally {
      sending = false;
    }
  }

  return {
    queueBytes: queue.toString(),
    initialCreditBytes: windowBytes.toString(),
    consumed(cursor: Cursor) {
      pending = cursor;
    },
    flush,
  };
}
