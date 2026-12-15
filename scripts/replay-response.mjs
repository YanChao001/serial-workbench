import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import {
  parseResponseFaultFile,
  responseFaultFileMaxBytes,
} from "../packages/plugin-sdk/examples/reference-automation/response-fault-file.ts";
import { readExpectedResponse } from "../packages/plugin-sdk/examples/reference-automation/session-response.ts";
import { parseHex } from "../packages/plugin-sdk/src/hex.ts";

const expectedResults = {
  matched: "matched",
  mismatch: "unexpected_response",
  duplicate: "matched",
  timeout: "response_timeout",
  late: "response_timeout",
};

function replaySession(sessionEpoch) {
  const session = { hostId: "offline", sessionId: "replay", sessionEpoch };
  const events = [];
  let offset = 0;
  let cursor = "1";
  let startMs = 0;
  return async (expected, frames, timeoutMs) => {
    const payload = { operationId: "write-" + (events.length + 1) };
    const time = (ms) => ({
      clockId: "fixture",
      sourceMonoNs: String((startMs + ms) * 1_000_000),
    });
    events.push(
      {
        ...session,
        eventSeq: String(events.length + 1),
        kind: "tx_intent",
        payload,
      },
      {
        ...session,
        eventSeq: String(events.length + 2),
        kind: "tx",
        payload,
        time: time(0),
      },
    );
    for (const { hex, atMs } of frames) {
      const bytes = Buffer.from(parseHex(hex));
      events.push({
        ...session,
        eventSeq: String(events.length + 1),
        kind: "rx",
        time: time(atMs),
        payload: {
          byteStart: String(offset),
          byteEnd: String(offset + bytes.length),
          bytesBase64: bytes.toString("base64"),
        },
      });
      offset += bytes.length;
    }
    const task = {
      signal: new AbortController().signal,
      streams: {
        read: async ({ startEventSeq }) => ({
          events: events.slice(Number(startEventSeq) - 1),
          nextEventSeq: String(events.length + 1),
          hasMore: false,
        }),
      },
    };
    // Observe through the last recorded frame, without sleeping for its virtual delay.
    const lastMs = frames.at(-1)?.atMs ?? 0;
    const { result, nextEventSeq } = await readExpectedResponse(
      task,
      session,
      payload.operationId,
      expected,
      cursor,
      timeoutMs,
      Math.max(0, lastMs - timeoutMs),
    );
    // Resume at the matcher's cursor so a leftover duplicate is visible before the next intent.
    cursor = nextEventSeq;
    startMs += Math.max(lastMs, timeoutMs) + 1;
    return {
      source: result.source,
      end: offset,
      outcome: result.outcome,
      lateResponse: Boolean(result.lateResponse),
      remainingFrames: events.length + 1 - Number(nextEventSeq),
    };
  };
}

export async function replayResponse(sample) {
  const { expectedHex, frames, timeoutMs, outcome, suite, round, step } =
    sample;
  const expected = Buffer.from(parseHex(expectedHex));
  const original = replaySession("1");
  const first = await original(expected, frames, timeoutMs);
  const normal = [{ hex: expectedHex, atMs: 0 }];
  const resumed = await original(expected, normal, timeoutMs);
  const recovery = await replaySession("2")(expected, normal, timeoutMs);
  return {
    mode: "offline",
    suite,
    case: sample.case,
    round,
    step,
    simulated: outcome,
    observed: first.outcome,
    remainingFrames: first.remainingFrames,
    lateResponse: first.lateResponse,
    sameSessionRecovery: resumed.outcome,
    sameSessionSource: resumed.source,
    recovery: recovery.outcome,
    ok:
      first.outcome === expectedResults[outcome] &&
      first.remainingFrames === (outcome === "duplicate" ? 1 : 0) &&
      first.lateResponse === (outcome === "late") &&
      resumed.outcome === "matched" &&
      resumed.remainingFrames === 0 &&
      resumed.source?.sessionEpoch === "1" &&
      resumed.source.byteStart === String(first.end) &&
      resumed.source.byteEnd === String(first.end + expected.length) &&
      recovery.source?.sessionEpoch === "2" &&
      recovery.source.byteStart === "0" &&
      recovery.source.byteEnd === String(expected.length) &&
      recovery.outcome === "matched" &&
      recovery.remainingFrames === 0,
  };
}

function loadSample(path) {
  const fd = openSync(path, "r");
  try {
    if (!fstatSync(fd).isFile())
      throw new Error("Expected a regular sample file");
    const bytes = Buffer.alloc(responseFaultFileMaxBytes + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = readSync(fd, bytes, size, bytes.length - size);
      if (!count) break;
      size += count;
    }
    if (size > responseFaultFileMaxBytes)
      throw new Error("Sample file too large");
    return parseResponseFaultFile(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)),
    );
  } finally {
    closeSync(fd);
  }
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3)
      throw new Error("Usage: node scripts/replay-response.mjs <sample.json>");
    const report = await replayResponse(loadSample(process.argv[2]));
    console.log(JSON.stringify(report));
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
