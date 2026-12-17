import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-scpi-identity/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-scpi-identity/main.ts";

const actionId = "swb.market.scpi-identity.inspect";
const measureId = "swb.market.scpi-identity.measure";
const host = { hostId: "bench", instanceEpoch: "4" };
const session = { sessionId: "meter", sessionEpoch: "2" };
const target = {
  kind: "session",
  id: session.sessionId,
  hostId: host.hostId,
  ...session,
};
const start = 9007199254740993n;
const params = { startEventSeq: String(start), configurationRevision: "8" };
const descriptorFor = (id) =>
  manifest.contributes.actions.find((entry) => entry.actionId === id);
const ajv = new Ajv({ strict: false });
const outputs = new Map(
  manifest.contributes.actions.map(({ actionId, outputSchema }) => [
    actionId,
    ajv.compile(outputSchema),
  ]),
);
const unavailable = { outcome: "unavailable" };

function trace(parts, query = "*IDN?\r\n") {
  let offset = start;
  return [query, ...parts].map((part, index) => {
    const bytes = Buffer.from(part, "latin1");
    const byteStart = index === 0 ? 0n : offset;
    const byteEnd = byteStart + BigInt(bytes.length);
    if (index) offset = byteEnd;
    const range = { byteStart: String(byteStart), byteEnd: String(byteEnd) };
    return {
      ...host,
      ...session,
      configurationRevision: params.configurationRevision,
      eventSeq: String(start + BigInt(index)),
      kind: index ? "rx" : "tx",
      payload: {
        ...range,
        bytesBase64: bytes.toString("base64"),
        ...(index
          ? {}
          : {
              ...session,
              outcome: "accepted",
              operationId: "tx-1",
              acceptedRanges: [{ start: range.byteStart, end: range.byteEnd }],
              unknownRanges: [],
              peerAcknowledged: false,
            }),
      },
    };
  });
}

function reader(t, id = actionId) {
  const validOutput = outputs.get(id);
  const handlers = new Map();
  t.after(
    register({ actions: { register: (id, fn) => handlers.set(id, fn) } }),
  );
  const inspect = handlers.get(id);
  return async (events, pageSize = 32) => {
    let cursor = 0;
    async function read(query) {
      assert.equal(query.sessionId, session.sessionId);
      assert.equal(query.sessionEpoch, session.sessionEpoch);
      assert.equal(query.startEventSeq, String(start + BigInt(cursor)));
      assert.ok(Number(query.maxEvents) > 0 && Number(query.maxEvents) <= 32);
      assert.ok(Number(query.maxBytes) > 0 && Number(query.maxBytes) <= 65536);
      assert.ok(cursor < 32);
      const page = events.slice(
        cursor,
        cursor + Math.min(pageSize, Number(query.maxEvents)),
      );
      cursor += page.length;
      return {
        events: page,
        nextEventSeq: String(start + BigInt(cursor)),
        hasMore: cursor < events.length,
      };
    }
    const result = await inspect(
      { ...host, actionId: id, target, params },
      { streams: { read }, signal: t.signal },
    );
    assert.ok(validOutput(result), JSON.stringify(validOutput.errors));
    return result;
  };
}

test("SCPI diagnostics use only session content.read and require a configuration revision", () => {
  assert.equal(validateNodePackageManifest(manifest), true);
  assert.equal(manifest.id, "swb.market.scpi-identity");
  assert.deepEqual(manifest.permissions.hostApi, [
    { permissions: ["content.read"], targetKinds: ["session"] },
  ]);
  assert.equal(manifest.version, "0.2.0");
  for (const id of [actionId, measureId]) {
    const descriptor = descriptorFor(id);
    assert.deepEqual(descriptor.permissions, ["content.read"]);
    assert.deepEqual(descriptor.targetKinds, ["session"]);
    const validInput = ajv.compile(descriptor.inputSchema);
    assert.ok(validInput(params));
    assert.equal(validInput({ startEventSeq: params.startEventSeq }), false);
  }
});

test("reads the first four-field reply over page and CRLF boundaries with exact event IDs", async (t) => {
  const inspect = reader(t);
  const events = trace(
    ["ACME, Meter ", " ,00123,v1.4\r", "\n", "Other,model,number,fw\n"],
    "*IDN?\n",
  );
  assert.deepEqual(await inspect(events, 1), {
    outcome: "identified",
    manufacturer: "ACME",
    model: "Meter",
    serialNumber: "00123",
    firmware: "v1.4",
    firstRxSeq: String(start + 1n),
    lastRxSeq: String(start + 3n),
  });
});

test("does not attribute unsolicited data to intents, incomplete writes or compound commands", async (t) => {
  const inspect = reader(t);
  const response = ["A,B,C,D\n"];
  for (const query of ["*IDN?", "READ?;*IDN?\n", "*IDN?\nREAD?\n"])
    assert.deepEqual(await inspect(trace(response, query)), unavailable);
  for (const change of [
    { kind: "tx_intent" },
    { kind: "rx" },
    { sessionEpoch: "3" },
  ]) {
    const events = trace(response);
    Object.assign(events[0], change);
    assert.deepEqual(await inspect(events), unavailable);
  }
  for (const change of [
    { outcome: "partial" },
    { sessionId: "other" },
    { sessionEpoch: "3" },
  ]) {
    const events = trace(response);
    Object.assign(events[0].payload, change);
    assert.deepEqual(await inspect(events), unavailable);
  }
});

test("never joins fragments across gaps, new commands, transport messages or changes of source", async (t) => {
  const inspect = reader(t);
  for (const change of [
    { kind: "gap" },
    { kind: "tx_intent" },
    { kind: "tx" },
    { instanceEpoch: "5" },
    { sessionEpoch: "3" },
    { hostId: "other" },
    { sessionId: "other" },
    { configurationRevision: "9" },
    { eventSeq: String(start + 4n) },
  ]) {
    const events = trace(["A,B,", "C,D\n"]);
    Object.assign(events[2], change);
    assert.deepEqual(await inspect(events, 1), unavailable);
  }
  for (const change of [
    { byteStart: "0", byteEnd: "4" },
    {
      message: {
        messageId: "m",
        fragmentOffset: "0",
        messageLength: "4",
        messageType: "text",
      },
    },
  ]) {
    const events = trace(["A,B,", "C,D\n"]);
    Object.assign(events[2].payload, change);
    assert.deepEqual(await inspect(events), unavailable);
  }
});

test("limits device text to one complete printable line, 128 bytes per field and 512 bytes overall", async (t) => {
  const inspect = reader(t);
  const full = Array(4).fill("A".repeat(127)).join(",");
  assert.equal((await inspect(trace([full + "\n"]))).outcome, "identified");
  for (const line of [
    full + "\r\n",
    "A".repeat(129) + ",B,C,D\n",
    "A,B,C,D",
    "A,B,C\nA,B,C,D\n",
    "A,B, ,D\n",
    "A,B,C,D,E\n",
    "A,B,C,\xff\n",
    "A,B,C,\0D\n",
  ])
    assert.deepEqual(await inspect(trace([line])), unavailable);
  assert.deepEqual(
    await inspect(trace([...Array(31).fill("A"), ",B,C,D\n"]), 1),
    unavailable,
  );
});

test("DC measurements keep the instrument's precision and exact source range", async (t) => {
  const measure = reader(t, measureId);
  for (const [query, quantity, reading] of [
    ["MEAS:VOLT:DC?\n", "voltage", "+005.02000E+00"],
    [":measure:current:dc?\r\n", "current", "-1.500e-03"],
    ["MeAs:VoLtAgE:Dc?\n", "voltage", "-0"],
    [":MEASURE:CURR:DC?\n", "current", "0." + "1".repeat(46)],
  ]) {
    const events = trace(
      ["  " + reading.slice(0, 1), reading.slice(1) + "  \r", "\n9.2\n"],
      query,
    );
    assert.deepEqual(await measure(events, 1), {
      outcome: "measured",
      quantity,
      reading,
      firstRxSeq: String(start + 1n),
      lastRxSeq: String(start + 3n),
    });
  }
});

test("require a single explicit DC measurement query and one finite scalar reply", async (t) => {
  const measure = reader(t, measureId);
  for (const query of [
    "*IDN?\n",
    "VOLT?\n",
    "MEAS:VOLT?\n",
    "MEAS:CURR:AC?\n",
    "MEAS:VOLT:DC? 10\n",
    "MEAS:VOLT:DC?;READ?\n",
    "MEAS:VOLT:DC?\nMEAS:CURR:DC?\n",
    "MEAS:VOLT:DC?",
    "MEASU:VOLT:DC?\n",
  ]) {
    assert.deepEqual(
      await measure(trace(["1.0\n"], query)),
      unavailable,
      query,
    );
  }
  const query = "MEAS:CURR:DC?\r\n";
  for (const line of [
    "1.0",
    "1.0A\n",
    "1.0,2.0\n",
    "NaN\n",
    "Infinity\n",
    "1e999\n",
    "1e-999\n",
    "9.9e37\n",
    "-9.91E+37\n",
    "0." + "1".repeat(47) + "\n",
    "0x10\n",
    "1.0\0\n",
    "  \r\n",
    "1e\n",
    "bad\n3.2\n",
  ]) {
    assert.deepEqual(await measure(trace([line], query)), unavailable, line);
  }
  assert.deepEqual(await reader(t)(trace(["A,B,C,D\n"], query)), unavailable);
});

test("never associate DC readings with partial writes or a changed exchange", async (t) => {
  const measure = reader(t, measureId);
  const sample = () => trace(["5.", "01\n"], "MEAS:VOLT:DC?\n");
  const partial = sample();
  partial[0].payload.outcome = "partial";
  assert.deepEqual(await measure(partial), unavailable);
  for (const change of [
    { kind: "gap" },
    { kind: "tx" },
    { sessionEpoch: "3" },
    { configurationRevision: "9" },
  ]) {
    const events = sample();
    Object.assign(events[2], change);
    assert.deepEqual(await measure(events, 1), unavailable);
  }
});
