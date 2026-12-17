import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-at-state/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-at-state/main.ts";

const actionId = "swb.market.at-state.inspect";
const host = { hostId: "bench", instanceEpoch: "4" };
const session = { sessionId: "modem", sessionEpoch: "2" };
const target = {
  kind: "session",
  hostId: host.hostId,
  id: session.sessionId,
  ...session,
};
const seq = (index) => String(9007199254740993n + BigInt(index));
const params = { startEventSeq: seq(0), configurationRevision: "8" };
const action = manifest.contributes.actions.find(
  (entry) => entry.actionId === actionId,
);
const ajv = new Ajv({ strict: false });
const validOutput = ajv.compile(action.outputSchema);
const unavailable = { outcome: "unavailable" };

function events(parts, tx = "AT+CREG?\r") {
  let offset = 0;
  return [tx, ...parts].map((part, index) => {
    const bytes = Buffer.from(part, "latin1");
    const byteStart = String(offset),
      byteEnd = String(offset + bytes.length);
    if (index) offset += bytes.length;
    return {
      ...host,
      ...session,
      configurationRevision: params.configurationRevision,
      eventSeq: seq(index),
      kind: index ? "rx" : "tx",
      payload: {
        byteStart,
        byteEnd,
        bytesBase64: bytes.toString("base64"),
        ...(index
          ? {}
          : {
              ...session,
              outcome: "accepted",
              operationId: "tx-1",
              unknownRanges: [],
              peerAcknowledged: false,
              acceptedRanges: [{ start: byteStart, end: byteEnd }],
            }),
      },
    };
  });
}

function reader(t) {
  const handlers = new Map();
  t.after(
    register({
      actions: { register: (id, handler) => handlers.set(id, handler) },
    }),
  );
  return async (source, pageSize = 32) => {
    let cursor = 0;
    async function read(query) {
      assert.equal(query.sessionId, session.sessionId);
      assert.equal(query.sessionEpoch, session.sessionEpoch);
      assert.equal(query.startEventSeq, seq(cursor));
      assert.ok(
        Number(query.maxEvents) > 0 && Number(query.maxEvents) <= 32 - cursor,
      );
      assert.ok(Number(query.maxBytes) > 0 && Number(query.maxBytes) <= 8192);
      const page = source.slice(
        cursor,
        cursor + Math.min(pageSize, Number(query.maxEvents)),
      );
      cursor += page.length;
      return {
        events: page,
        nextEventSeq: seq(cursor),
        hasMore: cursor < source.length,
      };
    }
    const result = await handlers.get(actionId)(
      { ...host, target, params },
      { streams: { read }, signal: t.signal },
    );
    assert.ok(validOutput(result), JSON.stringify(validOutput.errors));
    return result;
  };
}

test("AT state replay only requests session read access", () => {
  assert.ok(validateNodePackageManifest(manifest));
  assert.equal(manifest.id, "swb.market.at-state");
  assert.deepEqual(manifest.permissions.hostApi, [
    { permissions: ["content.read"], targetKinds: ["session"] },
  ]);
  assert.deepEqual(action.permissions, ["content.read"]);
  assert.deepEqual(action.targetKinds, ["session"]);
  const valid = ajv.compile(action.inputSchema);
  assert.ok(valid(params));
  assert.equal(valid({ startEventSeq: params.startEventSeq }), false);
});

test("preserve source ranges across CRLF splits, URCs and replay page sizes", async (t) => {
  const inspect = reader(t);
  const source = events([
    "AT+CREG?\r",
    '\n\r\n+CMTI: "SM",42\n+CRE',
    'G: 2,5,"C123","FF05"\r\nO',
    "K\r",
    "\nERROR\r\n",
  ]);
  const trace = await inspect(source, 1);
  assert.deepEqual(await inspect(source), trace);
  assert.deepEqual(trace, {
    outcome: "trace",
    steps: [
      {
        line: 1,
        kind: "echo",
        state: "waiting",
        firstRxSeq: seq(1),
        lastRxSeq: seq(1),
      },
      {
        line: 3,
        kind: "urc",
        state: "waiting",
        code: "+CMTI",
        firstRxSeq: seq(2),
        lastRxSeq: seq(2),
      },
      {
        line: 4,
        kind: "response",
        state: "waiting",
        code: "+CREG",
        firstRxSeq: seq(2),
        lastRxSeq: seq(3),
      },
      {
        line: 5,
        kind: "result",
        state: "complete",
        code: "OK",
        firstRxSeq: seq(3),
        lastRxSeq: seq(4),
      },
    ],
  });
});

test("stop at the first final result without returning phone numbers, error details or data", async (t) => {
  const inspect = reader(t);
  for (const [response, code, state] of [
    ["CONNECT 115200", "CONNECT", "data-mode"],
    ["BUSY", "BUSY", "error"],
    ["ERROR", "ERROR", "error"],
    ["NO CARRIER", "NO CARRIER", "error"],
    ["+CME ERROR: secret", "+CME ERROR", "error"],
  ]) {
    const result = await inspect(
      events([response + "\nsecret\nOK\n"], "ATD123456;\r\n"),
    );
    assert.deepEqual(result, {
      outcome: "trace",
      steps: [
        {
          line: 1,
          kind: "result",
          state,
          code,
          firstRxSeq: seq(1),
          lastRxSeq: seq(1),
        },
      ],
    });
  }
});

test("distinguish waiting, ambiguous and invalid lines from completion", async (t) => {
  const inspect = reader(t);
  for (const [text, kind, state] of [
    ["0", "response", "waiting"],
    [">", "prompt", "waiting"],
    ["NO CARRIER", "ambiguous", "uncertain"],
    ["x\0", "invalid", "uncertain"],
  ]) {
    const result = await inspect(events([text + "\n"], "ATI\n"));
    assert.equal(result.steps[0].kind, kind);
    assert.equal(result.steps[0].state, state);
  }
});

test("only attribute complete lines to a single accepted AT command", async (t) => {
  const inspect = reader(t);
  for (const tx of ["AT", "*IDN?\n", "AT\rATI\r"])
    assert.deepEqual(await inspect(events(["OK\n"], tx)), unavailable);
  for (const part of ["", "OK", " \r\n"])
    assert.deepEqual(await inspect(events([part])), unavailable);
  const pending = events(["OK\n"]);
  pending[0].payload.outcome = "partial";
  assert.deepEqual(await inspect(pending), unavailable);
});

test("a gap, another command or a different source breaks a fragmented reply", async (t) => {
  const inspect = reader(t);
  for (const change of [
    { kind: "gap" },
    { kind: "tx" },
    { kind: "tx_intent" },
    { hostId: "other" },
    { instanceEpoch: "7" },
    { sessionId: "other" },
    { sessionEpoch: "3" },
    { configurationRevision: "9" },
    { eventSeq: seq(3) },
  ]) {
    const source = events(["O", "K\r"]);
    Object.assign(source[2], change);
    assert.deepEqual(await inspect(source, 1), unavailable);
  }
  const skipped = events(["O", "K\r"]);
  Object.assign(skipped[2].payload, { byteStart: "2", byteEnd: "4" });
  assert.deepEqual(await inspect(skipped), unavailable);
});

test("enforce bounded events, lines and byte volume", async (t) => {
  const inspect = reader(t);
  assert.deepEqual(
    await inspect(events([...Array(31).fill("x"), "OK\r"]), 1),
    unavailable,
  );
  assert.equal(
    (await inspect(events(["RING\n".repeat(63) + "OK\n"]))).steps.length,
    64,
  );
  assert.deepEqual(
    await inspect(events(["RING\n".repeat(64) + "OK\n"])),
    unavailable,
  );
  assert.deepEqual(
    await inspect(events([("a".repeat(2047) + "\n").repeat(4) + "OK\n"])),
    unavailable,
  );
});

test("an invalid SMS PDU does not turn its apparent OK payload into success", async (t) => {
  const inspect = reader(t);
  const result = await inspect(events(["+CMT: ,3\r\n00AB", "CD\r\nOK\r\n"]), 1);
  assert.deepEqual(
    result.steps.map(({ kind, state }) => [kind, state]),
    [
      ["urc", "uncertain"],
      ["payload", "uncertain"],
      ["payload", "uncertain"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(result), /00ABCD/);
});
test("accept a final result on the last allowed event or byte", async (t) => {
  const inspect = reader(t);
  const edge = await inspect(events([...Array(30).fill("RING\n"), "OK\n"]), 1);
  assert.equal(edge.steps.at(-1).lastRxSeq, seq(31));
  const block = ("x".repeat(2045) + "\n").repeat(3);
  const final = "x".repeat(8192 - block.length - "AT\r\nOK\n".length);
  const full = await inspect(events([block, final + "\nOK\n"], "AT\r"), 1);
  assert.equal(full.steps.at(-1).state, "complete");
  assert.deepEqual(
    await inspect(events([block, final + "x\nOK\n"], "AT\r"), 1),
    unavailable,
  );
});
