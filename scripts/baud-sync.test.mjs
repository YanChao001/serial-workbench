import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-baud-sync/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-baud-sync/main.ts";

const action = "swb.market.baud-sync.measure";
const [spec, observation] = manifest.contributes.actions;
const ajv = new Ajv();
const handlers = new Map();
register({ actions: { register: (id, handler) => handlers.set(id, handler) } });

async function measure(
  text,
  options = {},
  signal = new AbortController().signal,
) {
  const params = {
    sourceRef: { hostId: "h", kind: "file", id: "f", revision: "1" },
    channel: "RX",
    inverted: false,
    format: "csv",
    sampleRateHz: "1843200",
    captureBase64: Buffer.from(text).toString("base64"),
    ...options,
  };
  if (params.format === "vcd") delete params.sampleRateHz;
  assert.ok(ajv.validate(spec.inputSchema, params), ajv.errorsText());
  const result = await handlers.get(action)({ params }, { signal });
  assert.ok(ajv.validate(spec.outputSchema, result), ajv.errorsText());
  return result;
}

const sync = (width, frames = 2) =>
  ("0".repeat(width) + "1".repeat(width)).repeat(5 * frames);
const idle = "1".repeat(32);
function csv(bits, gap = -1) {
  const rows = ["Sample,RX,TX"];
  for (let i = 0; i < bits.length; i++)
    if (i !== gap) rows.push([i, bits[i], 1].join(","));
  return rows.join("\n");
}

test("baud sync separates file measurement and read-only session observation", () => {
  assert.ok(validateNodePackageManifest(manifest));
  assert.equal(spec.actionId, action);
  assert.deepEqual(spec.targetKinds, ["file"]);
  assert.deepEqual(spec.permissions, ["content.read"]);
  assert.equal(handlers.size, 2);
  assert.equal(observation.actionId, "swb.market.baud-sync.observe");
  assert.deepEqual(observation.targetKinds, ["session"]);
  assert.deepEqual(observation.permissions, ["content.read"]);
});

const source = {
  hostId: "host",
  instanceEpoch: "2",
  sessionId: "session",
  sessionEpoch: "3",
  configurationRevision: "7",
};
const boundary = {
  ...source,
  eventSeq: "42",
  kind: "configuration_boundary",
  payload: { revision: "7", certainty: "confirmed" },
};
function rx(seq, offset, data) {
  return {
    ...source,
    eventSeq: String(seq),
    kind: "rx",
    payload: {
      byteStart: String(offset),
      byteEnd: String(offset + data.length),
      bytesBase64: Buffer.from(data).toString("base64"),
    },
  };
}

async function observe(read, signal = new AbortController().signal) {
  const params = { boundaryEventSeq: "42", configurationRevision: "7" };
  assert.ok(ajv.validate(observation.inputSchema, params));
  const result = await handlers.get(observation.actionId)(
    {
      instanceEpoch: source.instanceEpoch,
      target: { ...source, kind: "session", id: source.sessionId },
      params,
    },
    { signal, streams: { read } },
  );
  assert.ok(ajv.validate(observation.outputSchema, result), ajv.errorsText());
  return result.status;
}

function pages(...groups) {
  let cursor = 42;
  return ({ startEventSeq, sessionId, sessionEpoch }) => {
    assert.equal(sessionId, source.sessionId);
    assert.equal(sessionEpoch, source.sessionEpoch);
    assert.equal(startEventSeq, String(cursor));
    const events = groups.shift() ?? [];
    cursor += events.length;
    return { events, nextEventSeq: String(cursor), hasMore: groups.length > 0 };
  };
}

test("observe requires four contiguous sync bytes after the boundary", async () => {
  const first = [boundary, rx(43, 50, "AUU")];
  const matched = observe(pages(first, [rx(44, 53, "UU")]));
  const noise = observe(pages(first, [rx(44, 53, "XUUU")]));
  assert.deepEqual(await Promise.all([matched, noise]), [
    "matched",
    "insufficient",
  ]);
});

test("observe discards evidence when the source or its continuity changes", async () => {
  const start = [boundary, rx(43, 0, "UUUU")];
  for (const event of [
    { ...source, eventSeq: "44", kind: "gap" },
    { ...boundary, eventSeq: "44" },
    { ...rx(44, 4, "U"), sessionEpoch: "4" },
    { ...rx(44, 4, "U"), hostId: "other" },
    { ...rx(44, 4, "U"), instanceEpoch: "9" },
    { ...rx(44, 4, "U"), configurationRevision: "8" },
    rx(44, 5, "U"),
    rx(45, 4, "U"),
  ])
    assert.equal(await observe(pages(start, [event])), "interrupted");
  for (const payload of [
    { revision: "7", certainty: "uncertain" },
    { revision: "6", certainty: "confirmed" },
  ])
    assert.equal(
      await observe(pages([{ ...boundary, payload }, rx(43, 0, "UUUU")])),
      "interrupted",
    );
  assert.equal(
    await observe(() => {
      throw Object.assign(new Error("expired"), { code: "CURSOR_EXPIRED" });
    }),
    "interrupted",
  );
});

test("observe bounds backlog and honors cancellation during a read", async () => {
  let reads = 0;
  const status = await observe(({ startEventSeq }) => {
    const seq = Number(startEventSeq);
    const event = reads++ === 0 ? boundary : rx(seq, seq - 43, "U");
    return { events: [event], nextEventSeq: String(seq + 1), hasMore: true };
  });
  assert.equal(status, "interrupted");
  assert.equal(reads, 32);
  const controller = new AbortController();
  await assert.rejects(
    observe(() => {
      controller.abort();
      return { events: [], nextEventSeq: "42", hasMore: false };
    }, controller.signal),
    { name: "AbortError" },
  );
});

test("two adjacent 8N1 sync bytes identify the sample rate ratio on the selected lane", async () => {
  for (const baud of [9600, 115200]) {
    const width = 1843200 / baud;
    const text = csv(idle + sync(width));
    const result = await measure(text);
    assert.equal(result.status, "detected");
    assert.equal(result.baud, String(baud));
    assert.equal(result.frames, 2);
    assert.equal(result.startTick, String(idle.length));
    assert.equal(
      (await measure(text, { channel: "TX" })).status,
      "insufficient",
    );
  }
});

test("inverted VCD preserves the exact source tick above Number precision", async () => {
  const base = 9007199254740993n;
  const rows = [
    "$timescale 100 ns $end",
    "$scope module probe $end",
    "$var wire 1 ! RX $end",
    "$upscope $end",
    "$enddefinitions $end",
    "#0",
    "0!",
  ];
  for (let i = 0; i < 20; i++)
    rows.push("#" + (base + BigInt(i * 100)), i % 2 ? "0!" : "1!");
  rows.push("#" + (base + 2000n));
  const result = await measure(rows.join("\n"), {
    format: "vcd",
    channel: "probe.RX",
    inverted: true,
  });
  assert.equal(result.status, "detected");
  assert.equal(result.baud, "100000");
  assert.equal(result.startTick, String(base));
  assert.equal(result.frames, 2);
});

test("a lone byte, a gap, undersampling or an incomplete stop bit cannot establish sync", async () => {
  for (const text of [
    csv(idle + sync(16, 1)),
    csv(idle + sync(16), 140),
    csv(idle + sync(4)),
    csv(idle + sync(16).slice(0, -10)),
    csv(idle + sync(16).slice(0, -1)),
  ]) {
    assert.equal((await measure(text)).status, "insufficient");
  }
});

test("nonintegral samples per bit preserve the measured rate without rounding to a preset", async () => {
  const samples = Array.from({ length: 210 }, (_, i) =>
    String(Math.floor((i * 2) / 21) % 2),
  ).join("");
  const result = await measure(csv(idle + samples + idle), {
    sampleRateHz: "1000000",
  });
  assert.equal(result.status, "detected");
  assert.equal(result.baud, "95000");
});
function sampledTrain(baud, frames) {
  return Array.from(
    { length: Math.ceil((frames * 10 * 1_000_000) / baud) },
    (_, i) => Math.floor((i * baud) / 1_000_000) % 2,
  ).join("");
}

test("long fractional sync trains retain all edges without extrapolating early rounding", async () => {
  for (const [baud, frames] of [
    [115200, 100],
    [117600, 100],
    [38400, 20],
    [9600, 20],
  ]) {
    const samples = sampledTrain(baud, frames);
    const result = await measure(csv(idle + samples), {
      sampleRateHz: "1000000",
    });
    assert.equal(result.status, "detected");
    assert.equal(result.frames, frames);
    assert.equal(result.startTick, String(idle.length));
    const periods = frames * 10 - 1;
    const ticks = Math.ceil((periods * 1_000_000) / baud);
    assert.equal(result.endTick, String(idle.length + ticks));
    assert.equal(
      Number(result.baud),
      Math.round((periods * 1_000_000) / ticks),
    );
  }
});

test("conflicting sync trains do not silently select one rate", async () => {
  const result = await measure(csv(idle + sync(16) + idle + sync(32) + idle));
  assert.equal(result.status, "ambiguous");
  const mixed = await measure(
    csv(idle + sampledTrain(115200, 40) + idle + sampledTrain(57600, 40)),
    { sampleRateHz: "1000000" },
  );
  assert.equal(mixed.status, "ambiguous");
});

test("cancelled measurement does not return a baud candidate", async () => {
  await assert.rejects(measure(csv(idle + sync(16)), {}, AbortSignal.abort()), {
    name: "AbortError",
  });
});
