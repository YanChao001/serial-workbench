import type {
  NodeActionHandler,
  NodeRegister,
} from "@serial-workbench/plugin-sdk/node";
import { readRecordedExchange } from "../recorded-exchange.ts";
import {
  parseAtResponse,
  atLimits,
} from "../reference-protocol-fields/at-response.ts";
import { ProtocolFieldError } from "../reference-framing/protocol-fields.ts";

type Reader = ReturnType<typeof parseAtResponse>;
type Line = Reader["lines"][number];
type Step = {
  line: number;
  firstRxSeq: string;
  lastRxSeq: string;
  kind: Exclude<Line["kind"], "data">;
  state: "waiting" | "complete" | "data-mode" | "uncertain" | "error";
  code?: string;
};
const unavailable = { outcome: "unavailable" } as const;

function stepState(
  kind: Step["kind"],
  code: string | undefined,
  parsed: Reader["state"],
): Step["state"] {
  if (kind === "result") {
    if (code === "OK") return "complete";
    if (code === "CONNECT") return "data-mode";
    return "error";
  }
  return kind === "invalid" || kind === "ambiguous" || parsed === "uncertain"
    ? "uncertain"
    : "waiting";
}

const inspect: NodeActionHandler = async (call, task) => {
  let request = "";
  let prefix = "";
  const steps: Step[] = [];
  let previousCR = false;
  let firstRxSeq = "";
  let raw = "";
  let lineNumber = 0;
  function command(text: string) {
    const at = /^(AT[^\r\n]*)(?:\r\n?|\n)$/i.exec(text);
    if (!at) return false;
    request = at[1]!;
    return true;
  }

  function consume(bytes: Buffer, seq: string) {
    if (!request) return "reject";
    for (const byte of bytes) {
      const skip = previousCR && byte === 10;
      previousCR = byte === 13;
      if (skip) continue;
      if (!firstRxSeq) firstRxSeq = seq;
      if (byte !== 10 && byte !== 13) {
        raw += String.fromCharCode(byte);
        continue;
      }
      lineNumber++;
      prefix += raw + "\n";
      if (raw.length <= atLimits.line && /^[ \t]*$/.test(raw)) {
        raw = "";
        firstRxSeq = "";
        continue;
      }
      // The installed parser is fixed. Reuse it for each complete prefix (at most 64 lines, 8 KiB).
      const reader = parseAtResponse(prefix, request);
      raw = "";
      const start = firstRxSeq;
      firstRxSeq = "";
      const line = reader.lines.at(-1);
      if (!line || line.line !== lineNumber) continue;
      const { kind } = line;
      if (kind === "data") return "reject";
      const code =
        "code" in line &&
        line.code.length <= 32 &&
        ["result", "urc", "response"].includes(kind)
          ? line.code
          : undefined;
      const state = stepState(kind, code, reader.state);
      steps.push({
        line: lineNumber,
        firstRxSeq: start,
        lastRxSeq: seq,
        kind,
        state,
        ...(code ? { code } : {}),
      });
      if (kind === "result") return "stop";
    }
    return "next";
  }
  try {
    const valid = await readRecordedExchange(
      call,
      task,
      atLimits.text,
      command,
      consume,
    );
    if (!valid || raw || steps.length === 0) return unavailable;
    return { outcome: "trace", steps };
  } catch (error) {
    if (error instanceof ProtocolFieldError) return unavailable;
    throw error;
  }
};
export const register: NodeRegister = (context) => {
  context.actions.register("swb.market.at-state.inspect", inspect);
  return () => {};
};
