import { base64ToBytes, bytesToBase64 } from "@/lib/base64";
import { isRecord } from "@/lib/settings-model";
import { parseU64, U64_MAX } from "@/lib/u64";

export const clocks = ["startNs", "tickNs", "seed"] as const;
type Field = (typeof clocks)[number] | "assertions";
type Draft = Record<Field, string>;
type Issue =
  | "invalidClock"
  | "invalidAssertions"
  | "invalidFrame"
  | "clockOverflow"
  | "budget"
  | "tooLong";
export type FixtureIssue = { field: Field; issue: Issue; path?: string };

// 与 Host capture/fixture.rs 和 recorded_peer.rs 的原始帧预算一致。协议语义仍由 Host 校验。
const maxRecords = 4096;
const maxBytes = 512 * 1024;
const limit = 4 * 1024 * 1024;
const assertKeys = new Set(["preambleBase64", "turns", "protocol"]);

function frameSize(value: unknown) {
  if (typeof value !== "string" || !value) return;
  try {
    const decoded = base64ToBytes(value);
    if (bytesToBase64(decoded) === value) return decoded.length;
  } catch {
    return;
  }
}

export function fixtureDefinition(
  draft: Draft,
): { definition: string } | FixtureIssue {
  for (const field of clocks) {
    const value = parseU64(draft[field]);
    if (value === undefined || (field === "tickNs" && value === 0n))
      return { field, issue: "invalidClock" };
  }
  const field = "assertions";
  if (draft.assertions.length > limit) return { field, issue: "tooLong" };
  const invalid = { field, issue: "invalidAssertions" } as const;
  let assertions: unknown;
  try {
    assertions = JSON.parse(draft.assertions);
  } catch {
    return invalid;
  }
  if (
    !isRecord(assertions) ||
    Object.keys(assertions).some((key) => !assertKeys.has(key)) ||
    !Array.isArray(assertions.preambleBase64) ||
    !Array.isArray(assertions.turns) ||
    !assertions.turns.length
  )
    return invalid;
  let count = 0;
  let total = 0;
  let requestBytes = 0;
  function checkFrame(
    value: unknown,
    path: string,
    request = false,
  ): FixtureIssue | undefined {
    const size = frameSize(value);
    if (!size) return { field: "assertions", issue: "invalidFrame", path };
    count++;
    total += size;
    if (request) requestBytes += size;
    if (count > maxRecords || total > maxBytes)
      return { field: "assertions", issue: "budget" };
  }
  for (const [i, frame] of assertions.preambleBase64.entries()) {
    const error = checkFrame(frame, `preambleBase64[${i}]`);
    if (error) return error;
  }
  for (const [i, turn] of assertions.turns.entries()) {
    if (
      !isRecord(turn) ||
      Object.keys(turn).length !== 2 ||
      !Array.isArray(turn.responsesBase64)
    )
      return invalid;
    const prefix = `turns[${i}]`;
    const error = checkFrame(
      turn.requestBase64,
      prefix + ".requestBase64",
      true,
    );
    if (error) return error;
    for (const [j, response] of turn.responsesBase64.entries()) {
      const error = checkFrame(response, `${prefix}.responsesBase64[${j}]`);
      if (error) return error;
    }
  }
  if (
    BigInt(draft.startNs) +
      BigInt(draft.tickNs) * BigInt(requestBytes + maxRecords) >
    U64_MAX
  )
    return { field: "tickNs", issue: "clockOverflow" };
  try {
    const definition = JSON.stringify({
      schemaVersion: 1,
      virtualPort: "recorded",
      clock: { startNs: draft.startNs, tickNs: draft.tickNs },
      seed: draft.seed,
      ...assertions,
    });
    return new TextEncoder().encode(definition).length <= limit
      ? { definition }
      : { field, issue: "tooLong" };
  } catch {
    return invalid;
  }
}
