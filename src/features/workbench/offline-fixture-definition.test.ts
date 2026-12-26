import { expect, it } from "vitest";
import { U64_MAX } from "@/lib/u64";
import { fixtureDefinition } from "./offline-fixture-definition";

const turn = { requestBase64: "AQID", responsesBase64: ["T0sK"] };
const raw = { preambleBase64: [], turns: [turn] };
const draft = {
  startNs: "1000",
  tickNs: "5",
  seed: String(U64_MAX),
  assertions: JSON.stringify(raw),
};

it.each([
  ["seed", draft.seed + "9"],
  ["tickNs", "0"],
  ["startNs", "00"],
  ["seed", "2 3"],
])("rejects invalid %s before file selection", (field, value) => {
  expect(fixtureDefinition({ ...draft, [field]: value })).toEqual({
    field,
    issue: "invalidClock",
  });
});

it("keeps the maximum seed and checks the Host clock reserve including request bytes", () => {
  const startNs = String(U64_MAX - 4099n);
  expect(fixtureDefinition({ ...draft, startNs, tickNs: "1" })).toEqual({
    definition: JSON.stringify({
      schemaVersion: 1,
      virtualPort: "recorded",
      clock: { startNs, tickNs: "1" },
      seed: draft.seed,
      ...raw,
    }),
  });
  expect(
    fixtureDefinition({
      ...draft,
      startNs: String(BigInt(startNs) + 1n),
      tickNs: "1",
    }),
  ).toEqual({ field: "tickNs", issue: "clockOverflow" });
});

it.each([
  [{ ...raw, preambleBase64: [""] }, "preambleBase64[0]"],
  [
    { ...raw, turns: [turn, { ...turn, requestBase64: "AQ" }] },
    "turns[1].requestBase64",
  ],
  [
    { ...raw, turns: [{ ...turn, responsesBase64: ["T0sK", "???"] }] },
    "turns[0].responsesBase64[1]",
  ],
] as const)("locates a noncanonical or empty frame at %s", (value, path) => {
  expect(
    fixtureDefinition({ ...draft, assertions: JSON.stringify(value) }),
  ).toEqual({ field: "assertions", issue: "invalidFrame", path });
});

it("rejects excess frames, bytes, malformed turns and an invalid suffix past the editor limit", () => {
  const inspect = (input: unknown) =>
    fixtureDefinition({ ...draft, assertions: JSON.stringify(input) });
  expect(inspect({ ...raw, turns: [{}] })).toMatchObject({
    issue: "invalidAssertions",
  });
  expect(
    inspect({ ...raw, preambleBase64: Array(4095).fill("AQID") }),
  ).toMatchObject({ issue: "budget" });
  expect(
    inspect({ ...raw, preambleBase64: ["AQID".repeat(175000)] }),
  ).toMatchObject({ issue: "budget" });
  expect(
    fixtureDefinition({
      ...draft,
      assertions: draft.assertions.padEnd(4 * 1024 * 1024) + "?",
    }),
  ).toMatchObject({ issue: "tooLong" });
});
