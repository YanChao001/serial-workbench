export const frameCodecSample = "encode(2, -300)";

export function frameCodecSource(language: "js" | "ts") {
  const typed = language === "ts";
  return scriptSource(
    typed,
    frameCodecSample,
    `// A5 | channel (u8) | reading (i16 LE) | XOR
function checksum(bytes${typed ? ": Uint8Array" : ""}) {
  return bytes.subarray(0, 4).reduce((sum, byte) => sum ^ byte, 0);
}

export function encode(channel${typed ? ": number" : ""}, reading${typed ? ": number" : ""}) {
  if (!Number.isInteger(channel) || channel < 0 || channel > 255)
    throw new RangeError("Invalid channel");
  if (!Number.isInteger(reading) || reading < -32768 || reading > 32767)
    throw new RangeError("Invalid reading");
  const bytes = Uint8Array.of(0xa5, channel, reading & 255, (reading >> 8) & 255, 0);
  bytes[4] = checksum(bytes);
  return bytes;
}

export function decode(bytes${typed ? ": Uint8Array" : ""}) {
  if (bytes.length !== 5 || bytes[0] !== 0xa5)
    throw new Error("Invalid frame");
  if (bytes[4] !== checksum(bytes))
    throw new Error("Checksum mismatch");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { channel: view.getUint8(1), reading: view.getInt16(2, true) };
}`,
  );
}

function scriptSource(typed: boolean, input: string, codec: string) {
  return `${typed ? 'import type { TrustedScriptApi } from "@serial-workbench/plugin-sdk/node";\n\n' : ""}${codec}

export default function run({ log }${typed ? ": TrustedScriptApi" : ""}) {
  const bytes = ${input};
  log(Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(" "));
  return decode(bytes);
}
`;
}

export function sessionFrameSource(
  language: "js" | "ts",
  hex: string,
  wholeFile: boolean,
) {
  if (!/^[\da-f]{2}(?: [\da-f]{2}){0,4095}$/i.test(hex))
    throw new Error("Invalid frame bytes");
  const literal =
    "Uint8Array.of(0x" + hex.toLowerCase().replaceAll(" ", ", 0x") + ")";
  if (!wholeFile) return literal;
  const typed = language === "ts";
  return scriptSource(
    typed,
    literal,
    `export function decode(bytes${typed ? ": Uint8Array" : ""}) {
  return { length: bytes.length, bytes: Array.from(bytes) };
}`,
  );
}
