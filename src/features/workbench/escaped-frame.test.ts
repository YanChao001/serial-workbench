import { expect, test } from "vitest";
import {
  decodeEscaped,
  encodeEscaped,
  EscapeError,
  frameLimit,
  payloadLimit,
  wireLimit,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/escaped-frame";

function issue(run: () => unknown, code: EscapeError["code"], offset: number) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(EscapeError);
    expect(error).toMatchObject({ code, offset });
    return;
  }
  throw new Error("Expected codec failure");
}

test("SLIP escapes END and ESC and distinguishes shared and redundant delimiters", () => {
  const payload = Uint8Array.of(0xc0, 0xdb);
  const encoded = Uint8Array.of(0xc0, 0xdb, 0xdc, 0xdb, 0xdd, 0xc0);
  expect(encodeEscaped("slip", payload)).toEqual(encoded);
  const wire = Uint8Array.of(1, 0xc0, 2, 0xc0, 0xc0, ...encoded, 0xc0);
  expect(decodeEscaped("slip", wire)).toEqual([
    { start: 0, end: 2, payload: Uint8Array.of(1) },
    { start: 2, end: 4, payload: Uint8Array.of(2) },
    { start: 5, end: 11, payload },
  ]);
  issue(() => decodeEscaped("slip", Uint8Array.of(0xc0, 0xc0)), "empty", 0);
  issue(
    () => decodeEscaped("slip", Uint8Array.of(...encoded, 0xdb, 0xc0)),
    "escape",
    7,
  );
  issue(() => decodeEscaped("slip", Uint8Array.of(0xdb)), "truncated", 1);
});

test("DLE preserves payload STX and ETX and rejects garbage between frames", () => {
  const payload = Uint8Array.of(2, 16, 3);
  const encoded = Uint8Array.of(16, 2, 2, 16, 16, 3, 16, 3);
  expect(encodeEscaped("dle", payload)).toEqual(encoded);
  expect(decodeEscaped("dle", Uint8Array.of(...encoded, ...encoded))).toEqual([
    { start: 0, end: 8, payload },
    { start: 8, end: 16, payload },
  ]);
  issue(
    () => decodeEscaped("dle", Uint8Array.of(...encoded, 0, ...encoded)),
    "header",
    8,
  );
  issue(() => decodeEscaped("dle", Uint8Array.of(16, 3)), "header", 1);
  issue(() => decodeEscaped("dle", Uint8Array.of(16, 2, 16, 3)), "empty", 2);
  issue(() => decodeEscaped("dle", Uint8Array.of(16, 2, 16, 2)), "escape", 3);
  issue(() => decodeEscaped("dle", Uint8Array.of(16)), "truncated", 1);
});

for (const protocol of ["slip", "dle"] as const) {
  test(`${protocol} round trips every octet and rejects truncated tails`, () => {
    const payload = Uint8Array.from({ length: 256 }, (_, i) => i);
    const encoded = encodeEscaped(protocol, payload);
    expect(decodeEscaped(protocol, encoded)).toEqual([
      { start: 0, end: encoded.length, payload },
    ]);
    issue(
      () => decodeEscaped(protocol, encoded.slice(0, -1)),
      "truncated",
      encoded.length - 1,
    );
    issue(() => encodeEscaped(protocol, new Uint8Array()), "empty", 0);
    issue(() => decodeEscaped(protocol, new Uint8Array()), "empty", 0);
  });

  test(`${protocol} enforces independent payload, frame count and wire limits`, () => {
    const payload = new Uint8Array(payloadLimit).fill(
      protocol === "slip" ? 0xc0 : 16,
    );
    const encoded = encodeEscaped(protocol, payload);
    expect(decodeEscaped(protocol, encoded)[0]?.payload).toEqual(payload);
    issue(
      () => encodeEscaped(protocol, new Uint8Array(payloadLimit + 1)),
      "payloadLimit",
      payloadLimit,
    );
    const overflow =
      protocol === "slip"
        ? Uint8Array.of(...encoded.slice(0, -1), 1, 0xc0)
        : Uint8Array.of(...encoded.slice(0, -2), 1, 16, 3);
    issue(
      () => decodeEscaped(protocol, overflow),
      "payloadLimit",
      protocol === "slip" ? encoded.length - 1 : encoded.length - 2,
    );
    const single = encodeEscaped(protocol, Uint8Array.of(0));
    const batch = Uint8Array.from(
      { length: frameLimit * single.length },
      (_, i) => single[i % single.length]!,
    );
    expect(decodeEscaped(protocol, batch)).toHaveLength(frameLimit);
    issue(
      () => decodeEscaped(protocol, Uint8Array.of(...batch, ...single)),
      "frameLimit",
      batch.length,
    );
    issue(
      () => decodeEscaped(protocol, new Uint8Array(wireLimit + 1)),
      "wireLimit",
      wireLimit,
    );
  });
}
