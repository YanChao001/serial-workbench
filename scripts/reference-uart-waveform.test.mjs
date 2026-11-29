import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-uart-waveform/manifest.json" with { type: "json" };
import { parseDigitalCsv } from "../packages/plugin-sdk/examples/reference-uart-waveform/digital-csv.ts";
import { parseVcd } from "../packages/plugin-sdk/examples/reference-uart-waveform/vcd.ts";
import { decodeLane } from "../packages/plugin-sdk/examples/reference-uart-waveform/decode.ts";
import { register } from "../packages/plugin-sdk/examples/reference-uart-waveform/main.ts";
import { register as registerBuiltin } from "../packages/plugin-sdk/examples/reference-uart-waveform/builtin.ts";

test("the bundled package locks the compiled implementation and registers separate action IDs", () => {
  const root = new URL("../", import.meta.url);
  const path = "crates/host/resources/node-packages/uart-waveform";
  const read = (suffix) => readFileSync(new URL(path + suffix, root));
  const descriptor = JSON.parse(read(".json"));
  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
  assert.equal(descriptor.id, "swb.builtin.uart-waveform");
  assert.equal(descriptor.version, manifest.version);
  assert.equal(descriptor.sourceApproval.source, "swb.product");
  assert.equal(descriptor.archiveSha256, sha256(read(".zip")));
  const { outputFiles } = buildSync({
    absWorkingDir: fileURLToPath(root),
    entryPoints: [
      "packages/plugin-sdk/examples/reference-uart-waveform/builtin.ts",
    ],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    target: "node26",
    charset: "utf8",
    legalComments: "none",
  });
  assert.equal(outputFiles.length, 1);
  assert.equal(
    descriptor.compiledModuleSha256,
    sha256(outputFiles[0].contents),
  );
  const actions = [];
  registerBuiltin({ actions: { register: (id) => actions.push(id) } });
  assert.deepEqual(
    actions,
    manifest.contributes.actions.map(({ actionId }) =>
      actionId.replace("swb.reference.", "swb.builtin."),
    ),
  );
});

const signal = () => new AbortController().signal;
const uart = {
  baud: 115200n,
  dataBits: 8,
  parity: "none",
  stopBits: "1",
  inverted: false,
};
const frame53 = "0110010101";
const frame81 = "0100000011";
const frameA6 = "0011001011";
const expand = (bits) => [...bits].map((bit) => bit.repeat(16)).join("");
const encode = (text) => Buffer.from(text).toString("base64");
const laneEvents = (capture, channel = 0, options = uart, after) =>
  decodeLane(capture, capture.lanes[channel], options, signal(), after);

function measuredCaptureInputs(samples, channels, rate) {
  const ticksPerSample = 10_000_000 / rate;
  const vcd = [
    "$timescale 100 ns $end",
    "$scope module capture $end",
    ...channels.map((lane, index) => `$var wire 1 ${index} ${lane.name} $end`),
    "$upscope $end",
    "$enddefinitions $end",
  ];
  const csv = [`Sample Number,${channels.map((lane) => lane.name).join(",")}`];
  let previous = [];
  for (const [sample, byte] of samples.entries()) {
    const levels = channels.map(({ bit }) => (byte >> bit) & 1);
    csv.push(`${sample},${levels.join(",")}`);
    const edges = levels.flatMap((level, index) =>
      previous[index] === level ? [] : [`${level}${index}`],
    );
    if (edges.length) vcd.push(`#${sample * ticksPerSample}`, ...edges);
    previous = levels;
  }
  vcd.push(`#${samples.length * ticksPerSample}`);
  return [
    {
      format: "vcd",
      captureBase64: encode(vcd.join("\n")),
      scale: ticksPerSample,
    },
    {
      format: "csv",
      captureBase64: encode(csv.join("\n")),
      sampleRateHz: String(rate),
      scale: 1,
    },
  ];
}

async function decodeMeasuredCapture(samples, channels, rate, parity) {
  const handlers = new Map();
  registerBuiltin({
    actions: { register: (id, handler) => handlers.set(id, handler) },
  });
  const call = (action, params) =>
    handlers.get(`swb.builtin.uart-waveform.${action}`)(
      { params },
      { signal: signal() },
    );
  const outputs = [];
  for (const { scale, ...input } of measuredCaptureInputs(
    samples,
    channels,
    rate,
  )) {
    const clock = await call("inspect", input);
    assert.equal(clock.channels.length, channels.length);
    assert.equal(clock.startTick, "0");
    assert.equal(Number(clock.endTick) / scale, samples.length);
    assert.equal(
      BigInt(clock.tickFs) * BigInt(scale) * BigInt(rate),
      1000000000000000n * BigInt(clock.tickDivisor),
    );
    const directions = channels.map(({ name }) => name.toLowerCase());
    let remaining = Object.fromEntries(
      directions.map((dir, index) => [dir, clock.channels[index]]),
    );
    let offsets = {};
    const output = Object.fromEntries(directions.map((dir) => [dir, []]));
    while (Object.keys(remaining).length) {
      const result = await call("decode", {
        ...input,
        ...remaining,
        ...offsets,
        uart: { ...uart, baud: String(uart.baud), parity },
      });
      const next = {};
      const nextOffsets = {};
      for (const [direction, name] of Object.entries(remaining)) {
        const lane = channels.find(
          (channel) => channel.name.toLowerCase() === direction,
        );
        const page = result[direction];
        for (const event of page.events) {
          assert.equal(event.kind, "frame");
          const indices = event.bits.map(({ tick, level }) => {
            const sample = Math.floor(Number(tick) / scale);
            const expected =
              sample < samples.length
                ? String((samples[sample] >> lane.bit) & 1)
                : "x";
            assert.equal(level, expected);
            return sample;
          });
          const start = Number(event.startTick) / scale;
          assert.ok(Number.isInteger(start));
          output[direction].push({
            start,
            end: Math.ceil(Number(event.endTick) / scale),
            value: event.value,
            errors: event.errors,
            indices,
          });
        }
        if (page.nextTick !== undefined) {
          const key = `${direction}After`;
          assert.ok(BigInt(page.nextTick) > BigInt(offsets[key] ?? "0"));
          next[direction] = name;
          nextOffsets[key] = page.nextTick;
        }
      }
      remaining = next;
      offsets = nextOffsets;
    }
    outputs.push(output);
  }
  assert.deepEqual(outputs[0], outputs[1]);
  return outputs[0];
}

for (const [mode, parity, count, text, first, last] of [
  ["8e1", "even", 56, "Hello World!\r\n".repeat(4), [127, 223], [6863, 6959]],
  [
    "8n1",
    "none",
    42,
    "Hello World!\r\n".repeat(3).slice(0, -1),
    [5, 92],
    [3564, 3650],
  ],
]) {
  test(`ChronoVu LA8 ${mode} capture keeps the same bytes and source positions in VCD and CSV`, async () => {
    const samples = readFileSync(
      new URL(`./test-fixtures/uart/hello-world-${mode}.bin`, import.meta.url),
    );
    const { tx } = await decodeMeasuredCapture(
      samples,
      [{ name: "TX", bit: 0 }],
      1_000_000,
      parity,
    );
    assert.equal(tx.length, count);
    assert.equal(
      Buffer.from(
        tx.filter(({ value }) => value !== undefined).map(({ value }) => value),
      ).toString(),
      text,
    );
    assert.deepEqual([tx[0].start, tx[0].end], first);
    assert.deepEqual([tx.at(-1).start, tx.at(-1).end], last);
    assert.deepEqual(
      tx.flatMap(({ errors }) => errors),
      mode === "8n1" ? ["truncated"] : [],
    );
    if (mode === "8n1") assert.equal(tx.at(-1).value, undefined);
  });
}

test("overlapping sigrok RX and TX match the independent expected bytes on one clock", async () => {
  const samples = readFileSync(
    new URL("./test-fixtures/uart/rx-tx-overlapped.bin", import.meta.url),
  );
  const { rx, tx } = await decodeMeasuredCapture(
    samples,
    [
      { name: "RX", bit: 3 },
      { name: "TX", bit: 4 },
    ],
    2_000_000,
    "none",
  );
  assert.deepEqual(
    rx.flatMap(({ errors }) => errors),
    ["truncated"],
  );
  assert.deepEqual(
    tx.flatMap(({ errors }) => errors),
    [],
  );
  assert.equal(
    Buffer.from(rx.slice(0, -1).map(({ value }) => value)).toString("hex"),
    "7e00102001c0a8b01f",
  );
  const tail = rx.at(-1);
  assert.equal(tail.value, undefined);
  assert.deepEqual(
    [tail.start, tail.end, tail.indices.at(-1)],
    [1617, 1786, 1781],
  );
  assert.equal(
    Buffer.from(tx.map(({ value }) => value)).toString("hex"),
    "7e000389010075",
  );
  assert.ok(
    rx.some(({ start, end }) =>
      tx.some((frame) => start < frame.end && frame.start < end),
    ),
  );
});

function indexedCsv(rx, tx, origin = 9007199254740997n) {
  return [
    'Sample Number,"Serial, RX",TX',
    ...[...rx].map((level, index) =>
      [origin + BigInt(index), level, tx[index]].join(","),
    ),
  ].join("\r\n");
}

function vcd(rx, tx) {
  const lines = [
    "$date synthetic $end",
    "$timescale 100 ns $end",
    "$scope module instrument $end",
    "$var wire 1 ! RX $end",
    "$var wire 1 ? TX $end",
    "$var wire 8 % data $end",
    "$upscope $end",
    "$enddefinitions $end",
    "#0",
    "$dumpvars",
    "1!",
    "1?",
    "b0 %",
    "$end",
  ];
  for (let index = 0; index < rx.length; index++) {
    const changes = [];
    if (rx[index] !== rx[index - 1]) changes.push(rx[index] + "!");
    if (tx[index] !== tx[index - 1]) changes.push(tx[index] + "?");
    if (changes.length) lines.push("#" + index, ...changes);
  }
  lines.push("#" + rx.length);
  return lines.join("\n");
}

test("sample CSV preserves both signed-waveform gold channels beyond JavaScript integer precision", () => {
  const rx = "111" + expand(frame53) + "11111" + expand(frame81) + "1111";
  const tx = "1111111" + expand(frameA6) + "1".repeat(165);
  const capture = parseDigitalCsv(indexedCsv(rx, tx), 1843200n, signal());
  assert.equal(capture.lanes[0].name, "Serial, RX");
  assert.deepEqual(
    laneEvents(capture).events.map(({ value, startTick, endTick, errors }) => [
      value,
      startTick,
      endTick,
      errors,
    ]),
    [
      [83, "9007199254741000", "9007199254741160", []],
      [129, "9007199254741165", "9007199254741325", []],
    ],
  );
  assert.deepEqual(
    laneEvents(capture, 1).events.map(({ value, startTick, endTick }) => [
      value,
      startTick,
      endTick,
    ]),
    [[166, "9007199254741004", "9007199254741164"]],
  );
});

test("VCD reports UART start and stop samples, correct parity, mismatch and BREAK", () => {
  const bits = (value) => [...value].map((bit) => bit.repeat(10)).join("");
  const correct = bits("01100101001");
  const wrong = bits("01100101011");
  const rx = "111" + correct + "11" + "0".repeat(132) + "11" + wrong + "111";
  const capture = parseVcd(vcd(rx, "1".repeat(rx.length)), signal());
  const { events } = laneEvents(capture, 0, {
    ...uart,
    baud: 1000000n,
    parity: "even",
  });
  assert.equal(capture.tickFs, 100000000n);
  assert.deepEqual(
    events.map(({ kind, value, errors }) => [kind, value, errors]),
    [
      ["frame", 83, []],
      ["break", undefined, undefined],
      ["frame", 83, ["parity"]],
    ],
  );
  assert.deepEqual(events[0].bits[0], { tick: "8", level: "0" });
  assert.deepEqual(events[0].bits.at(-1), { tick: "108", level: "1" });
  assert.deepEqual(events[1], {
    kind: "break",
    startTick: "115",
    endTick: "247",
    startObserved: true,
    endObserved: true,
  });
});

test("framing errors, glitches, incomplete frames and initial BREAK remain distinct", () => {
  const opts = { ...uart, baud: 1000000n };
  const framing =
    "11" + [..."0110010100"].map((bit) => bit.repeat(10)).join("") + "11";
  const wave = (rx) => parseVcd(vcd(rx, "1".repeat(rx.length)), signal());
  const frame = laneEvents(wave(framing), 0, opts).events[0];
  assert.deepEqual(frame.errors, ["framing"]);
  assert.equal(frame.value, 83);
  assert.equal(
    laneEvents(wave("11001111111"), 0, opts).events[0].kind,
    "glitch",
  );
  const short = laneEvents(wave("1100000000001111111111"), 0, opts).events[0];
  assert.deepEqual(short.errors, ["truncated"]);
  assert.equal("value" in short, false);
  const tail = laneEvents(wave("0".repeat(120)), 0, opts).events;
  assert.deepEqual(tail, [
    {
      kind: "break",
      startTick: "0",
      endTick: "120",
      startObserved: false,
      endObserved: false,
    },
  ]);
});

test("dump-off and missing CSV samples produce uncertain frames instead of filled-in data", () => {
  const csv = [
    "sample,RX",
    "0,1",
    "1,0",
    "2,0",
    "3,0",
    ...Array.from({ length: 61 }, (_, index) => [14 + index, 1].join(",")),
  ].join("\n");
  const capture = parseDigitalCsv(csv, 16n, signal());
  const { events } = laneEvents(capture, 0, { ...uart, baud: 1n });
  assert.deepEqual(capture.lanes[0].changes, [
    { tick: 0n, level: "1" },
    { tick: 1n, level: "0" },
    { tick: 4n, level: "x" },
    { tick: 14n, level: "1" },
  ]);
  assert.equal(events[0].errors.includes("unknown"), true);
  assert.equal("value" in events[0], false);
  const captureVcd = parseVcd(
    vcd("11100000000000011111111111", "1".repeat(26)).replace(
      "#15",
      "#5\n$dumpoff\nx!\n$end\n#15\n$dumpon\n1!\n$end",
    ),
    signal(),
  );
  assert.deepEqual(
    captureVcd.lanes[0].changes.map(({ level }) => level),
    ["1", "0", "x", "1"],
  );
});

test("time CSV retains decimal seconds exactly and checks non-integer sampling per bit", () => {
  const capture = parseDigitalCsv(
    'Time [s],"RX, line"\n-0.000000003,1\n0.000000000,0\n0.000008680,1\n0.000090000,1\n',
    1000000n,
    signal(),
  );
  assert.equal(capture.start, -3000000n);
  const frame = laneEvents(capture).events[0];
  assert.equal(frame.kind, "frame");
  assert.equal(frame.bits[0].tick, "4340277777");
  assert.equal(frame.value, 255);
});

test("bounded pages retain every frame without duplicating the boundary", () => {
  const rx = "11" + ("111" + expand(frame53)).repeat(56);
  const capture = parseDigitalCsv(
    indexedCsv(rx, "1".repeat(rx.length), 1n),
    1843200n,
    signal(),
  );
  const first = laneEvents(capture);
  assert.equal(first.events.length, 48);
  const next = laneEvents(capture, 0, uart, BigInt(first.nextTick));
  assert.equal(next.events.length, 8);
  assert.equal(next.events[0].startTick, first.nextTick);
  assert.equal(next.nextTick, undefined);
});

test("invalid source, insufficient rate and cancellation are explicit", () => {
  assert.throws(
    () => parseDigitalCsv("Sample,RX\n2,1\n2,0", 16n, signal()),
    /increase/,
  );
  assert.throws(
    () => parseDigitalCsv("Sample,RX\n1,2", 16n, signal()),
    /digital level/,
  );
  assert.throws(
    () => parseVcd(vcd("111", "111").replace("100 ns", "2ns"), signal()),
    /timescale/,
  );
  assert.throws(
    () => parseVcd(vcd("111", "111").replace("#3", "#-1"), signal()),
    /tick/,
  );
  const capture = parseDigitalCsv("sample,RX\n0,1\n1,0", 3n, signal());
  assert.throws(
    () => laneEvents(capture, 0, { ...uart, baud: 1n }),
    /four source ticks/,
  );
  const canceled = AbortSignal.abort();
  assert.throws(() => parseVcd(vcd("111", "111"), canceled), {
    name: "AbortError",
  });
});

test("signed manifest declares only explicit-input actions and bounds capture and output", async () => {
  assert.equal(validateNodePackageManifest(manifest), true);
  const handlers = new Map();
  const cleanup = await register({
    actions: { register: (name, handler) => handlers.set(name, handler) },
  });
  assert.deepEqual(
    [...handlers.keys()],
    manifest.contributes.actions.map(({ actionId }) => actionId),
  );
  assert.deepEqual(manifest.permissions.hostApi, []);
  assert.equal(typeof cleanup, "function");
  const text = "11" + [...frame53].map((bit) => bit.repeat(10)).join("") + "11";
  const params = {
    format: "vcd",
    captureBase64: encode(vcd(text, "1".repeat(text.length))),
  };
  const task = { signal: signal() };
  const metadata = handlers.get(manifest.id + ".inspect")({ params }, task);
  assert.deepEqual(metadata.channels, ["instrument.RX", "instrument.TX"]);
  const decode = handlers.get(manifest.id + ".decode");
  const result = decode(
    {
      params: {
        ...params,
        rx: metadata.channels[0],
        uart: { ...uart, baud: "1000000" },
      },
    },
    task,
  );
  assert.equal(result.rx.events[0].value, 83);
  assert.throws(
    () =>
      handlers.get(manifest.id + ".inspect")(
        {
          params: {
            ...params,
            captureBase64: Buffer.alloc(384 * 1024 + 1).toString("base64"),
          },
        },
        task,
      ),
    /budget/,
  );
});

test("a gap between bit centers leaves the frame uncertain", () => {
  const rx = "11" + expand(frame53) + "111";
  const sparse = indexedCsv(rx, "1".repeat(rx.length), 0n)
    .split("\r\n")
    .filter((line) => !line.startsWith("3,"))
    .join("\r\n");
  const capture = parseDigitalCsv(sparse, 1843200n, signal());
  const observed = laneEvents(capture).events[0];
  assert.equal(
    observed.bits.every(({ level }) => level !== "x"),
    true,
  );
  assert.deepEqual(observed.errors, ["unknown"]);
  assert.equal("value" in observed, false);
});

test("inverted 5-bit mark parity checks both parts of a 1.5-bit stop", () => {
  const logical = "11" + expand("01010111") + "1".repeat(8) + "11";
  const options = {
    ...uart,
    dataBits: 5,
    parity: "mark",
    stopBits: "1.5",
    inverted: true,
  };
  const invert = (bits) =>
    [...bits].map((bit) => (bit === "1" ? "0" : "1")).join("");
  const capture = (levels) =>
    parseDigitalCsv(
      indexedCsv(invert(levels), "0".repeat(levels.length), 0n),
      1843200n,
      signal(),
    );
  const frame = laneEvents(capture(logical), 0, options).events[0];
  assert.equal(frame.value, 21);
  assert.deepEqual(frame.errors, []);
  const invalid = logical.slice(0, 2 + 128) + "0".repeat(8) + "11";
  const bad = laneEvents(capture(invalid), 0, options).events[0];
  assert.deepEqual(bad.errors, ["framing"]);
});
