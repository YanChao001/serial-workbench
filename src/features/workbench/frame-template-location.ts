import { formatHex } from "@serial-workbench/host-client";
import type { compileFrameTemplate } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/frame-template";
import { checksumBytes } from "../../../packages/plugin-sdk/src/wire-checksum";

// 只在解码器确认字段不匹配时定位。用同一模板的空负载结果取得固定字段和
// 覆盖范围，负载后的字段按实际帧长平移，不采信报文中可能损坏的长度值。
export function locateFrameMismatch(
  codec: ReturnType<typeof compileFrameTemplate>,
  input: Uint8Array,
  path: string,
) {
  const field = {
    headerHex: "header",
    tailHex: "tail",
    length: "length",
    "values.payload": "payload",
    checksum: "checksum",
  }[path];
  if (!field) return;
  const { sequence, payload, checksum } = codec.definition;
  const base = codec.assemble({
    [sequence.variable]: "0",
    [payload.variable]: "",
  });
  const width = input.length - base.bytes.length;
  const part = base.parts.find(({ id }) => id === field);
  if (!part || width < 0) return;
  const { start, end } = part.range;
  if (field === "header" || field === "length") return { range: part.range };
  if (field === "payload") return { range: { start, end: end + width } };
  const range = { start: start + width, end: end + width };
  if (field === "checksum" && part.coverage) {
    const covered = input.subarray(part.coverage.start, range.start);
    return {
      range,
      calculatedHex: formatHex(
        checksumBytes(covered, checksum.algorithm, checksum.order),
      ),
    };
  }
  return { range };
}
