import { expect, it } from "vitest";
import {
  compileFrameTemplate,
  defaultFrameTemplate,
  frameChecksumCoverage,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/frame-template";
import { locateFrameMismatch } from "./frame-template-location";

it("locates mismatches by actual frame length, even with a damaged length field", () => {
  const codec = compileFrameTemplate(defaultFrameTemplate);
  const { bytes } = codec.assemble({ serial: "258", data: "10 20 30" });
  for (const [path, start, end] of [
    ["headerHex", 0, 2],
    ["length", 2, 3],
    ["checksum", 8, 9],
    ["tailHex", 9, 10],
  ] as const) {
    const damaged = bytes.slice();
    damaged[start] = damaged[start] === 0 ? 1 : 0;
    expect(() => codec.decode(damaged)).toThrowError(
      expect.objectContaining({ path }),
    );
    expect(locateFrameMismatch(codec, damaged, path)?.range).toEqual({
      start,
      end,
    });
  }
  expect(
    locateFrameMismatch(codec, bytes.slice(0, 2), "frame"),
  ).toBeUndefined();
});

it.each(frameChecksumCoverage)(
  "uses the template's %s coverage for UTF-8 and empty payloads",
  (coverage) => {
    const codec = compileFrameTemplate({
      ...defaultFrameTemplate,
      tailHex: "",
      length: { width: 2, order: "little", coverage: "frame" },
      sequence: { width: 8, order: "big", variable: "counter" },
      payload: { variable: "message", format: "utf8" },
      checksum: { algorithm: "crc32", order: "little", coverage },
    });
    for (const message of ["", "字𐍈", "A".repeat(4080)]) {
      const { bytes, parts } = codec.assemble({
        counter: "18446744073709551615",
        message,
      });
      const checksum = parts.find((part) => part.id === "checksum");
      const payload = parts.find((part) => part.id === "payload");
      if (!checksum || !payload) throw new Error("Missing frame fields");
      const offset = checksum.range.start;
      bytes[offset] = bytes[offset] === 0 ? 1 : 0;
      expect(locateFrameMismatch(codec, bytes, "checksum")).toEqual({
        range: checksum.range,
        calculatedHex: checksum.hex,
      });
      if (!message) continue;
      bytes[payload.range.start] = 0xff;
      expect(() => codec.decode(bytes)).toThrowError(
        expect.objectContaining({ path: "values.payload" }),
      );
      expect(
        locateFrameMismatch(codec, bytes, "values.payload")?.range,
      ).toEqual(payload.range);
    }
  },
);
