import { afterEach, expect, it, vi } from "vitest";
import { base64ToBytes, bytesToBase64 } from "./base64";

const original = Object.getOwnPropertyDescriptor(Uint8Array, "fromBase64");
function setDecoder(value: unknown) {
  Object.defineProperty(Uint8Array, "fromBase64", {
    configurable: true,
    value,
  });
}
afterEach(() => {
  if (original) Object.defineProperty(Uint8Array, "fromBase64", original);
  else Reflect.deleteProperty(Uint8Array, "fromBase64");
});

it("returns the native byte array directly when the runtime supports it", () => {
  const bytes = new Uint8Array([0, 255, 128, 1]);
  const decode = vi.fn(() => bytes);
  setDecoder(decode);
  expect(base64ToBytes("AP+AAQ==")).toBe(bytes);
  expect(decode).toHaveBeenCalledWith("AP+AAQ==");
});

it("decodes a full receive segment without native Base64 support", () => {
  setDecoder(undefined);
  const bytes = Uint8Array.from({ length: 65536 }, (_, index) => index % 256);
  expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
});

it.each(["runtime", "fallback", "strict native"] as const)(
  "preserves atob padding, whitespace and invalid input semantics (%s)",
  (path) => {
    if (path === "fallback") setDecoder(undefined);
    if (path === "strict native")
      setDecoder(() => {
        throw new SyntaxError("Invalid Base64");
      });
    expect(base64ToBytes("")).toHaveLength(0);
    expect(base64ToBytes(" \tAP+A\nAQ")).toEqual(
      new Uint8Array([0, 255, 128, 1]),
    );
    for (const encoded of ["A", "A===", "AA==!", "-_8=", "AA\u00a0=="])
      expect(() => base64ToBytes(encoded)).toThrow(
        expect.objectContaining({ name: "InvalidCharacterError" }),
      );
  },
);
