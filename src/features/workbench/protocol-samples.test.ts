import { formatHex, parseHex } from "@serial-workbench/host-client";
import { expect, test } from "vitest";
import { parseAtResponse } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/at-response";
import { decodeEscaped } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/escaped-frame";
import { decodeModbusFrame } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import { parseNmeaText } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/nmea";
import { protocolSamples } from "./protocol-samples";

for (const transport of ["rtu", "ascii", "tcp"] as const) {
  test(`catalog ${transport} sample reads the same two holding registers`, () => {
    const bytes = parseHex(protocolSamples[transport]);
    expect(formatHex(bytes)).toBe(protocolSamples[transport]);
    expect(decodeModbusFrame(transport, "request", bytes)).toMatchObject({
      broadcast: false,
      packet: {
        ...(transport === "tcp" && { transactionId: 1 }),
        unitId: 1,
        pdu: { functionCode: 3, address: 0, quantity: 2 },
      },
    });
  });
}

test("catalog AT sample separates registration replies from notifications", () => {
  const result = parseAtResponse(protocolSamples.at, "AT+CREG?", "verbose");
  expect(result.state).toBe("complete");
  expect(result.lines.map((line) => line.kind)).toEqual([
    "echo",
    "urc",
    "urc",
    "response",
    "result",
  ]);
});

test("catalog NMEA sample decodes both checked sentences", () => {
  expect(parseNmeaText(protocolSamples.nmea).lines).toMatchObject([
    { status: "decoded", talker: "GP", type: "GGA" },
    { status: "decoded", talker: "GP", type: "RMC" },
  ]);
});

for (const [protocol, payload] of [
  ["slip", "00 C0 DB FF"],
  ["dle", "41 10"],
] as const) {
  test(`catalog ${protocol} sample unescapes one complete frame`, () => {
    const wire = parseHex(protocolSamples[protocol]);
    expect(decodeEscaped(protocol, wire)).toEqual([
      { start: 0, end: wire.length, payload: parseHex(payload) },
    ]);
  });
}
