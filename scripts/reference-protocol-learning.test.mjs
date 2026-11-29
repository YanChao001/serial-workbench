import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import { buildSync } from "esbuild";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import { checksumBytes } from "../packages/plugin-sdk/src/wire-checksum.ts";
import { compileProtocolFields } from "../packages/plugin-sdk/examples/reference-framing/protocol-fields.ts";
import { compileProtocolFieldDocument } from "../packages/plugin-sdk/examples/reference-framing/protocol-field-document.ts";
import { inferProtocol } from "../packages/plugin-sdk/examples/reference-protocol-learning/infer-protocol.ts";
import {
  protocolLearningAction,
  register,
} from "../packages/plugin-sdk/examples/reference-protocol-learning/main.ts";
import manifest from "../packages/plugin-sdk/examples/reference-protocol-learning/manifest.json" with { type: "json" };
import { register as registerBuiltin } from "../packages/plugin-sdk/examples/reference-protocol-learning/builtin.ts";

const signal = () => new AbortController().signal;

function wrappedFrame(length, kind, sequence, seed) {
  const data = Uint8Array.from([
    0xa5,
    0xf1,
    length >> 8,
    length & 255,
    kind,
    sequence,
    ...Array.from({ length }, (_, index) => (seed + index * 11) & 255),
  ]);
  return Uint8Array.from([
    ...data,
    ...checksumBytes(data, "modbus", "little"),
    0x7e,
  ]);
}

const frames = [
  wrappedFrame(3, 0x10, 253, 80),
  wrappedFrame(256, 0x20, 254, 96),
  wrappedFrame(513, 0x10, 255, 25),
  wrappedFrame(258, 0x20, 0, 184),
  wrappedFrame(12, 0x10, 1, 220),
  wrappedFrame(15, 0x20, 2, 152),
];

test("the embedded archive locks the rebuilt product entry and uses its own identity", () => {
  const root = new URL("../", import.meta.url);
  const base = "crates/host/resources/node-packages/protocol-learning";
  const read = (suffix) => readFileSync(new URL(base + suffix, root));
  const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const descriptor = JSON.parse(read(".json"));
  assert.equal(descriptor.id, "swb.builtin.protocol-learning");
  assert.equal(descriptor.version, manifest.version);
  assert.equal(descriptor.sourceApproval.source, "swb.product");
  assert.equal(descriptor.archiveSha256, hash(read(".zip")));
  const { outputFiles } = buildSync({
    absWorkingDir: fileURLToPath(root),
    entryPoints: [
      "packages/plugin-sdk/examples/reference-protocol-learning/builtin.ts",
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
  assert.equal(descriptor.compiledModuleSha256, hash(outputFiles[0].contents));
  const handlers = new Map();
  registerBuiltin({
    actions: { register: (id, handler) => handlers.set(id, handler) },
  });
  assert.deepEqual(
    [...handlers.keys()],
    ["swb.builtin.protocol-learning.infer"],
  );
  assert.deepEqual(
    handlers
      .values()
      .next()
      .value(
        {
          params: {
            samples: frames.map((bytes) =>
              Buffer.from(bytes).toString("base64"),
            ),
          },
        },
        { signal: signal() },
      ),
    inferProtocol(frames, signal()),
  );
});

test("links variable frame lengths, repeated enum values and CRC positions to the original bytes", () => {
  const report = inferProtocol(frames, signal());
  assert.equal(report.status, "analyzed");
  const length = report.candidates.find(
    ({ kind, width, offset }) =>
      kind === "length" && width === 2 && offset === 2,
  );
  assert.ok(length);
  assert.deepEqual(
    { order: length.order, adjustment: length.adjustment },
    { order: "big", adjustment: 9 },
  );
  assert.deepEqual(length.evidence.slice(0, 3), [
    { sample: 1, start: 2, end: 4, hex: "0003" },
    { sample: 2, start: 2, end: 4, hex: "0100" },
    { sample: 3, start: 2, end: 4, hex: "0201" },
  ]);
  const kind = report.candidates.find(
    ({ kind, offset }) => kind === "enum" && offset === 4,
  );
  assert.deepEqual(kind?.values, [0x10, 0x20]);
  assert.ok(
    report.candidates.some(
      ({ kind, offset }) => kind === "counter" && offset === 5,
    ),
  );
  const check = report.candidates.find(
    ({ kind, algorithm, coverageStart }) =>
      kind === "checksum" && algorithm === "modbus" && coverageStart === 0,
  );
  assert.ok(check);
  assert.equal(check.anchor, "end");
  assert.equal(check.offset, 1);
  assert.equal(check.order, "little");
  assert.deepEqual(
    check.evidence.map(({ start, end }) => [start, end]),
    frames.map(({ length }) => [length - 3, length - 1]),
  );

  for (const { definition, samples } of report.drafts) {
    const codec = compileProtocolFields(definition);
    for (const index of samples) {
      const readings = codec.decode(frames[index - 1]);
      assert.equal(
        readings.find(({ kind }) => kind === "checksum")?.checksum?.valid,
        true,
      );
      assert.equal(
        readings.find(({ id }) => id === "enum_4")?.label,
        index % 2 ? "0x10" : "0x20",
      );
    }
  }
});

test("returns conservative byte drafts when checksum families have the same evidence", () => {
  const samples = [
    [0, 0x92, 0x92],
    [0, 0x17, 0x17],
    [0, 0x3c, 0x3c],
  ].map((bytes) => Uint8Array.from(bytes));
  const report = inferProtocol(samples, signal());
  const models = report.candidates
    .filter(({ kind }) => kind === "checksum")
    .map(({ algorithm }) => algorithm);
  assert.ok(models.includes("xor") && models.includes("sum"));
  assert.ok(report.drafts[0]);
  const { definition } = report.drafts[0];
  assert.ok(!definition.fields.some(({ kind }) => kind === "checksum"));
  assert.equal(
    compileProtocolFields(definition)
      .decode(samples[0])
      .map(({ rawHex }) => rawHex)
      .join("")
      .toLowerCase(),
    "009292",
  );
});

test("separates a constant header, repeated opcode and fixed-width text in an editable draft", () => {
  const samples = ["RED", "SUN", "BAY", "DOG"].map((text, index) =>
    Buffer.concat([Buffer.from([0xfe, index % 2]), Buffer.from(text)]),
  );
  const report = inferProtocol(samples, signal());
  const [draft] = report.drafts;
  assert.equal(report.candidates.find(({ kind }) => kind === "text")?.width, 3);
  const document = JSON.stringify(draft.definition);
  const edited = document.replace('"text_2"', '"payload"');
  const decoded = compileProtocolFieldDocument(edited, "json").codec.decode(
    samples[2],
  );
  assert.equal(decoded.find(({ id }) => id === "payload")?.value, "BAY");
});

test("keeps original indices after deduplication, and rejects candidates contradicted by a later frame", () => {
  const report = inferProtocol(
    [frames[0], frames[0], ...frames.slice(1)],
    signal(),
  );
  assert.equal(report.distinctSamples, 6);
  assert.equal(report.duplicateSamples, 1);
  assert.deepEqual(
    report.samples.map(({ index }) => index),
    [1, 3, 4, 5, 6, 7],
  );
  const bad = Uint8Array.from(frames.at(-1));
  bad[bad.length - 2] ^= 1;
  const mixed = inferProtocol([...frames, bad], signal());
  assert.ok(
    !mixed.candidates.some(
      ({ kind, algorithm, offset }) =>
        kind === "checksum" && algorithm === "modbus" && offset === 1,
    ),
  );
  assert.equal(
    inferProtocol([frames[0], frames[0], frames[1]], signal()).status,
    "insufficient",
  );
});

test("bounds analysis and respects a pre-aborted worker task", () => {
  const disposed = new AbortController();
  disposed.abort();
  assert.throws(() => inferProtocol(frames, disposed.signal), {
    name: "AbortError",
  });
  assert.throws(() => inferProtocol(Array(17).fill(frames[0]), signal()), {
    path: "samples",
  });
  assert.throws(() => inferProtocol([new Uint8Array(4097)], signal()), {
    path: "samples[0]",
  });
});

test("registers the explicit-input action and validates the result against the package schema", () => {
  assert.ok(
    validateNodePackageManifest(manifest),
    JSON.stringify(validateNodePackageManifest.errors),
  );
  assert.deepEqual(manifest.permissions.hostApi, [
    { permissions: ["content.read"], targetKinds: ["host", "session"] },
  ]);
  assert.deepEqual(manifest.permissions.externalTools, []);
  const [spec] = manifest.contributes.actions;
  const ajv = new Ajv();
  const input = ajv.compile(spec.inputSchema);
  const output = ajv.compile(spec.outputSchema);
  const handlers = new Map();
  register({
    actions: { register: (id, handler) => handlers.set(id, handler) },
  });
  assert.deepEqual([...handlers.keys()], [protocolLearningAction]);
  const analyze = handlers.get(spec.actionId);
  const params = {
    samples: frames.map((bytes) => Buffer.from(bytes).toString("base64")),
  };
  assert.ok(input(params));
  const report = analyze({ params }, { signal: signal() });
  assert.ok(output(report), JSON.stringify(output.errors));
  assert.deepEqual(
    analyze({ params: { samples: ["AQ==", "AQ"] } }, { signal: signal() }),
    {
      status: "invalid",
      path: "samples[1]",
    },
  );
  assert.ok(!input({ ...params, actionId: "session.tx" }));
});
