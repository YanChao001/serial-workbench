import { expect, it } from "vitest";
import { parseAutomationHex } from "./automation-hex";
import { initialRepeatSendDraft, prepareRepeatSend } from "./repeat-send-model";
import { prepareCalendar } from "./calendar-tool-model";

it("accepts the exact character and byte limits together", () => {
  const text = "41".repeat(256).padEnd(1024);
  expect(parseAutomationHex(text).bytes).toEqual(new Uint8Array(256).fill(65));
  expect(parseAutomationHex(text + " ")).toEqual({ error: "characters" });
  expect(parseAutomationHex("41".repeat(257))).toEqual({ error: "bytes" });
});

it("allows empty optional conditions but never joins half bytes", () => {
  expect(parseAutomationHex(" \t", true).bytes).toHaveLength(0);
  expect(parseAutomationHex(" \t").error).toBe("invalid");
  expect(parseAutomationHex("A B", true).error).toBe("invalid");
  expect(parseAutomationHex("41\t42").bytes).toEqual(Uint8Array.of(65, 66));
});

it("rejects an oversized calendar frame before deriving a preview", () => {
  expect(
    prepareCalendar({
      mode: "once",
      at: "2026-12-31T08:00:00Z",
      count: "1",
      hex: "41".padEnd(1024) + "42",
      expression: "",
      timeZone: "UTC",
      endAt: "",
    }),
  ).toEqual({ problem: "hex", error: "characters" });
});

it("reports all invalid receive conditions and drops the previous preview", () => {
  const draft = { ...initialRepeatSendDraft, send: "41" };
  expect(prepareRepeatSend(draft, "1").params?.sendBase64).toBe("QQ==");
  const invalid = prepareRepeatSend(
    {
      ...draft,
      startOn: "4",
      stopOn: "00".repeat(257),
      expect: "42".padEnd(1025),
    },
    "1",
  );
  expect(invalid.errors).toMatchObject({
    startOn: "invalid",
    stopOn: "bytes",
    expect: "characters",
  });
  expect(invalid.params).toBeUndefined();
  expect(invalid.send).toBeUndefined();
});
