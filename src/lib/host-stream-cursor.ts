import {
  ContractValidationError,
  parseReply,
  type Cursor,
  type Target,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { sameTarget } from "./host-target";
import type { HostConnection } from "./host-client";
import { U64_MAX } from "./u64";

// stream.cursor returns the last event, while read ranges use an exclusive end.
export async function readNextEventSeq(
  connection: HostConnection,
  target: Target,
  signal: AbortSignal,
) {
  const reply = parseReply(
    await connection.transport.rawRequest(
      {
        method: "action.query",
        params: connection.buildQuery("stream.cursor", target),
      },
      signal,
    ),
  );
  signal.throwIfAborted();
  if (!reply.ok) throw new HostRequestError(reply.error);
  if (
    !("kind" in reply.result) ||
    reply.result.kind !== "stream_cursor" ||
    !sameTarget(reply.result.value.target, target)
  )
    throw new ContractValidationError("Stream cursor target changed");
  return nextEventSeq(connection, target, reply.result.value.cursor);
}

export function nextEventSeq(
  connection: HostConnection,
  target: Target,
  cursor: Cursor,
) {
  if (
    target.kind !== "session" ||
    connection.attachment.hostId !== target.hostId ||
    cursor.hostId !== target.hostId ||
    cursor.instanceEpoch !== connection.attachment.instanceEpoch ||
    cursor.scopeId !== ["raw", target.sessionId, target.sessionEpoch].join(":")
  )
    throw new ContractValidationError(
      "Stream cursor belongs to another session",
    );
  const next = BigInt(cursor.position) + 1n;
  if (next > U64_MAX)
    throw new ContractValidationError("Stream cursor is exhausted");
  return String(next);
}
