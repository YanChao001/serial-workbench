import {
  ContractValidationError,
  parseReply,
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
    target.kind !== "session" ||
    !sameTarget(reply.result.value.target, target) ||
    connection.attachment.hostId !== target.hostId ||
    reply.result.value.cursor.hostId !== target.hostId ||
    reply.result.value.cursor.instanceEpoch !==
      connection.attachment.instanceEpoch ||
    reply.result.value.cursor.scopeId !==
      ["raw", target.sessionId, target.sessionEpoch].join(":")
  )
    throw new ContractValidationError(
      "Stream cursor belongs to another session",
    );
  const next = BigInt(reply.result.value.cursor.position) + 1n;
  if (next > U64_MAX)
    throw new ContractValidationError("Stream cursor is exhausted");
  return String(next);
}
