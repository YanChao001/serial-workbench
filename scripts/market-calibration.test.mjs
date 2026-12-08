import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import { register } from "../packages/plugin-sdk/examples/reference-calibration/main.ts";
import { compileProtocolFields } from "../packages/plugin-sdk/examples/reference-framing/protocol-fields.ts";

const manifest = JSON.parse(
  readFileSync(
    new URL(
      "../packages/plugin-sdk/examples/reference-calibration/manifest.json",
      import.meta.url,
    ),
  ),
);
const actions = new Map();
register({ actions: { register: (id, handler) => actions.set(id, handler) } });
const action = actions.get("swb.market.calibration.interpolate");

function interpolate(
  points,
  overrides = {},
  signal = new AbortController().signal,
) {
  return action(
    { params: { revision: "probe-4", points, ...overrides } },
    { signal },
  );
}

function fieldCodec(calibration, unit) {
  return compileProtocolFields({
    version: "1",
    byteLength: 8,
    fields: [
      {
        kind: "integer",
        id: "sensor",
        byteOffset: 0,
        width: 8,
        order: "little",
        calibration,
        unit,
      },
    ],
  });
}

test("market calibration registers a read-only Host action and produces a usable field definition", () => {
  assert.ok(validateNodePackageManifest(manifest));
  assert.deepEqual(
    [...actions.keys()],
    manifest.contributes.actions.map(({ actionId }) => actionId),
  );
  assert.deepEqual(manifest.permissions.hostApi, [
    { permissions: ["metadata.read"], targetKinds: ["host"] },
  ]);
  assert.deepEqual(manifest.permissions.externalTools, []);
  const result = interpolate(
    [
      { raw: "4", value: "5" },
      { raw: "0", value: "1" },
      { raw: "2", value: "2" },
    ],
    { unit: "V" },
  );
  assert.equal(result.status, "generated");
  assert.equal(result.exact, true);
  assert.equal(result.unit, "V");
  assert.deepEqual(result.calibration, {
    kind: "polynomial",
    revision: "probe-4",
    coefficients: ["1", "0", "0.25"],
    rawRange: { min: "0", max: "4" },
  });
  assert.deepEqual(
    result.points.map(({ raw, residual }) => [raw, residual]),
    [
      ["4", "0"],
      ["0", "0"],
      ["2", "0"],
    ],
  );
  const codec = fieldCodec(result.calibration, result.unit);
  const raw = Uint8Array.of(3, 0, 0, 0, 0, 0, 0, 0);
  const [sample] = codec.decode(raw);
  assert.equal(sample.rawValue, "3");
  assert.equal(sample.value, "3.25");
  assert.equal(sample.unit, "V");
  assert.deepEqual(sample.calibration, {
    kind: "polynomial",
    revision: "probe-4",
    status: "applied",
  });
  assert.deepEqual(codec.encode({ sensor: "3.25" }), raw);
  assert.equal(
    codec.decode(Uint8Array.of(5, 0, 0, 0, 0, 0, 0, 0))[0].calibration.status,
    "unmapped",
  );
});

test("calibration validates unit length in Unicode code points", () => {
  const points = [
    { raw: "0", value: "0" },
    { raw: "1", value: "1" },
  ];
  const character = "\u{1f9ea}";
  const unit = character.repeat(24);
  const result = interpolate(points, { unit });
  assert.equal(result.status, "generated");
  assert.equal(result.unit, unit);
  assert.deepEqual(interpolate(points, { unit: unit + character }), {
    status: "invalid",
    path: "unit",
    reason: "invalid-unit",
  });
});

test("interpolation supports all six points and preserves unsigned 64-bit calibration codes", () => {
  const points = [-2n, -1n, 0n, 1n, 2n, 3n].map((raw) => ({
    raw: raw.toString(),
    value: (raw ** 5n + 3n * raw ** 2n - raw + 2n).toString(),
  }));
  const fifthOrder = interpolate(points);
  assert.equal(fifthOrder.exact, true);
  assert.deepEqual(fifthOrder.calibration.coefficients, [
    "2",
    "-1",
    "3",
    "0",
    "0",
    "1",
  ]);
  const maximum = "18446744073709551615";
  const nearMaximum = "18446744073709551614";
  const wide = interpolate([
    { raw: maximum, value: maximum },
    { raw: nearMaximum, value: nearMaximum },
  ]);
  assert.equal(wide.exact, true);
  assert.deepEqual(wide.calibration.coefficients, ["0", "1"]);
  const [sample] = fieldCodec(wide.calibration).decode(
    new Uint8Array(8).fill(255),
  );
  assert.equal(sample.rawValue, maximum);
  assert.equal(sample.value, maximum);
});

test("rounded coefficient errors are explicit and computed with the field evaluator", () => {
  const rounded = interpolate([
    { raw: "0", value: "0" },
    { raw: "3", value: "1" },
  ]);
  assert.equal(rounded.exact, false);
  assert.deepEqual(rounded.calibration.coefficients, [
    "0",
    "0.333333333333333333",
  ]);
  assert.deepEqual(rounded.points[1], {
    raw: "3",
    reference: "1",
    predicted: "0.999999999999999999",
    residual: "-0.000000000000000001",
  });
  const midpoint = interpolate([
    { raw: "0", value: "0" },
    { raw: "2", value: "-0.000000000000000001" },
  ]);
  assert.deepEqual(midpoint.calibration.coefficients, [
    "0",
    "-0.000000000000000001",
  ]);
  assert.equal(midpoint.points[1].predicted, "-0.000000000000000002");
});

test("invalid reference sets and cancellation cannot produce a calibration", () => {
  const origin = { raw: "0", value: "0" };
  assert.deepEqual(interpolate([origin, { raw: "-0", value: "5" }]), {
    status: "invalid",
    path: "points",
    reason: "duplicate-raw-code",
  });
  assert.equal(
    interpolate([origin, { raw: "18446744073709551616", value: "1" }]).reason,
    "invalid-raw-code",
  );
  assert.equal(
    interpolate([
      { raw: "-1", value: "0" },
      { raw: "18446744073709551615", value: "1" },
    ]).reason,
    "incompatible-raw-range",
  );
  assert.equal(
    interpolate([origin, { raw: "1", value: 1 }]).reason,
    "invalid-reference-value",
  );
  assert.equal(
    interpolate([
      { raw: "18446744073709551614", value: "0" },
      { raw: "18446744073709551615", value: "9".repeat(40) },
    ]).reason,
    "coefficient-out-of-range",
  );
  assert.throws(
    () =>
      interpolate([origin, { raw: "1", value: "1" }], {}, AbortSignal.abort()),
    { name: "AbortError" },
  );
});
