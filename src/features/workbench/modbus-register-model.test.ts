import { expect, test } from "vitest";
import { bytesToBase64 } from "@/lib/base64";
import {
  decodeModbusFrame,
  encodeModbusFrame,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import {
  compareRegisterWords,
  decodeRegisterValue,
  encodeRegisterValue,
  initialRegisterDraft,
  registerRange,
  rebaseRegisterAddress,
  registerIndex,
  registerScale,
  registerRequest,
  registerResult,
  selectRegisterWrite,
  type RegisterDraft,
} from "./modbus-register-model";
import type { TimelineAttempt } from "./modbus-timeline-model";

test("rebases only a valid register address even while other settings are incomplete", () => {
  const draft = {
    ...initialRegisterDraft,
    unit: "",
    timeout: "",
    count: "",
    address: "102",
  };
  expect(rebaseRegisterAddress(draft, "1")).toBe("103");
  expect(rebaseRegisterAddress({ ...draft, address: "65535" }, "1")).toBe(
    "65536",
  );
  expect(
    rebaseRegisterAddress({ ...draft, base: "1", address: "65536" }, "0"),
  ).toBe("65535");
  for (const address of ["", "0", "-1", "1.5", "65537"])
    expect(rebaseRegisterAddress({ ...draft, base: "1", address }, "0")).toBe(
      "",
    );
});

test("compares FC06 and FC16 at the written wire offset, including one-based CDAB", () => {
  const single = { index: 1, words: [42] };
  expect(compareRegisterWords(single, [0, 42])).toEqual({
    actual: [42],
    matches: true,
  });
  expect(compareRegisterWords(single, [42, 0]).matches).toBe(false);
  const draft = {
    ...initialRegisterDraft,
    base: "1",
    address: "101",
    count: "2",
    format: "u32",
    order: "CDAB",
  } as const;
  const write = selectRegisterWrite(
    draft,
    registerRange(draft),
    "103",
    "305419896",
  )!;
  expect(write).toEqual({ index: 1, words: [0x5678, 0x1234] });
  expect(compareRegisterWords(write, [0, 0, 0x5678, 0x1234]).matches).toBe(
    true,
  );
  expect(compareRegisterWords(write, [0x5678, 0x1234, 0x5678, 0x1235])).toEqual(
    {
      actual: [0x5678, 0x1235],
      matches: false,
    },
  );
  expect(() => compareRegisterWords(write, [0, 0, 0x5678])).toThrow();
});

test("register word layouts round-trip known wire values", () => {
  const layouts = [
    ["ABCD", [0x1234, 0x5678]],
    ["BADC", [0x3412, 0x7856]],
    ["CDAB", [0x5678, 0x1234]],
    ["DCBA", [0x7856, 0x3412]],
  ] as const;
  for (const [order, words] of layouts) {
    const draft: RegisterDraft = {
      ...initialRegisterDraft,
      format: "u32",
      order,
    };
    expect(decodeRegisterValue(words, draft)).toBe(0x1234_5678);
    expect(encodeRegisterValue("305419896", draft)).toEqual(words);
  }
  const signed = {
    ...initialRegisterDraft,
    format: "i16",
    order: "BA",
  } as const;
  expect(encodeRegisterValue("-32768", signed)).toEqual([0x0080]);
  expect(decodeRegisterValue([0x0080], signed)).toBe(-32768);
  expect(encodeRegisterValue("32768", signed)).toBeUndefined();
  const float = {
    ...initialRegisterDraft,
    format: "f32",
    order: "CDAB",
  } as const;
  expect(encodeRegisterValue("1.5", float)).toEqual([0, 0x3fc0]);
  expect(decodeRegisterValue([0, 0x8000], float)).toBe(-0);
  expect(encodeRegisterValue("1e40", float)).toBeUndefined();
  expect(encodeRegisterValue("1e-50", float)).toBeUndefined();
  expect(encodeRegisterValue("-1E-999", float)).toBeUndefined();
  expect(encodeRegisterValue("-0.00e-50", float)).toEqual([0, 0x8000]);
  expect(encodeRegisterValue("1e-45", float)).toEqual([1, 0]);
});

test("range selection uses one-based input, whole variables and the correct function codes", () => {
  const draft: RegisterDraft = {
    ...initialRegisterDraft,
    transport: "tcp",
    table: "input",
    base: "1",
    address: "65533",
    count: "2",
    format: "i32",
    order: "ABCD",
  };
  const range = registerRange(draft)!;
  expect(range).toMatchObject({ address: 65532, quantity: 4, functionCode: 4 });
  expect(registerRange({ ...draft, address: "65534" })).toBeUndefined();
  expect(selectRegisterWrite(draft, range, "65533", "5")).toBeUndefined();
  const holding = { ...draft, table: "holding" } as const;
  expect(selectRegisterWrite(holding, range, "65534", "5")).toBeUndefined();
  const write = selectRegisterWrite(holding, range, "65535", "-1")!;
  const packet = decodeModbusFrame(
    "tcp",
    "request",
    registerRequest(holding, range, 7, write),
  ).packet;
  expect(packet).toMatchObject({
    transactionId: 7,
    pdu: { functionCode: 16, address: 65534, values: [65535, 65535] },
  });
  const single = registerRange(initialRegisterDraft)!;
  expect(
    decodeModbusFrame(
      "rtu",
      "request",
      registerRequest(initialRegisterDraft, single, 0, {
        index: 0,
        words: [258],
      }),
    ).packet.pdu,
  ).toEqual({ functionCode: 6, address: 0, value: 258 });
});

test("register results recheck the raw Modbus reply and keep late data out of the table", () => {
  const draft = { ...initialRegisterDraft, transport: "tcp" } as const;
  const request = registerRequest(draft, registerRange(draft)!, 9);
  const packet = (transactionId: number, pdu: object) =>
    encodeModbusFrame("tcp", "response", { unitId: 1, transactionId, pdu });
  const point = {
    event: 1n,
    ns: 10n,
    clockId: "test",
    source: "host_read",
    resolution: 1n,
  } as const;
  const result = (
    wire: Uint8Array,
    override: Partial<TimelineAttempt> = {},
  ): TimelineAttempt => ({
    operationId: "test-tx",
    outcome: "matched",
    ignoredFrames: 0,
    response: {
      first: point,
      last: point,
      late: false,
      attributionKnown: true,
      byteStart: 0n,
      byteEnd: BigInt(wire.length),
      bytesBase64: bytesToBase64(wire),
    },
    ...override,
  });
  const read = packet(9, { functionCode: 3, values: [0x1234] });
  expect(registerResult(draft, request, result(read), false).words).toEqual([
    0x1234,
  ]);
  const bad = packet(8, { functionCode: 3, values: [0x1234] });
  expect(() => registerResult(draft, request, result(bad), false)).toThrow(
    /does not match its request/,
  );
  const exception = result(packet(9, { functionCode: 3, exceptionCode: 2 }));
  exception.outcome = "device_exception";
  exception.response!.exceptionCode = 2;
  expect(
    registerResult(draft, request, exception, false).attempt.response
      ?.exceptionCode,
  ).toBe(2);
  const late = result(read, { outcome: "response_timeout" });
  late.response!.late = true;
  expect(registerResult(draft, request, late, false).words).toBeUndefined();
});

test("scales follow signed wire bounds and reject collapsed float endpoints", () => {
  const draft = {
    ...initialRegisterDraft,
    format: "i16" as const,
    order: "BA" as const,
  };
  expect(registerScale(draft, undefined)).toEqual([-32768, 32767]);
  expect(registerScale(draft, ["-50", "100"])).toEqual([-50, 100]);
  for (const pair of [
    ["", "1"],
    ["0", "0"],
    ["2", "1"],
    ["-32769", "0"],
    ["1", "32768"],
  ] as const)
    expect(registerScale(draft, pair)).toBeUndefined();
  const float = { ...draft, format: "f32" as const, order: "CDAB" as const };
  expect(registerScale(float, undefined)).toBeUndefined();
  expect(registerScale(float, ["1", "1.000000001"])).toBeUndefined();
  expect(registerScale(float, ["-12.5", "12.5"])).toEqual([-12.5, 12.5]);
});
test("meter and write selection share aligned one-based addresses", () => {
  const draft = {
    ...initialRegisterDraft,
    format: "i32" as const,
    order: "BADC" as const,
    address: "65533",
    base: "1" as const,
    count: "2",
  };
  const range = registerRange(draft)!;
  expect(registerIndex(range, "65535")).toBe(1);
  for (const address of ["65532", "65534", "65536", "65537", "1e2", ""]) {
    expect(registerIndex(range, address)).toBeUndefined();
    expect(selectRegisterWrite(draft, range, address, "1")).toBeUndefined();
  }
});
