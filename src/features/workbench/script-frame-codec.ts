export function frameCodecSource(language: "js" | "ts") {
  const typed = language === "ts";
  return `${typed ? 'import type { TrustedScriptApi } from "@serial-workbench/plugin-sdk/node";\n\n' : ""}// A5 | channel (u8) | reading (i16 LE) | XOR
function checksum(bytes${typed ? ": Uint8Array" : ""}) {
  return bytes[0] ^ bytes[1] ^ bytes[2] ^ bytes[3];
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
  return { channel: bytes[1], reading: view.getInt16(2, true) };
}

export default function run({ log }${typed ? ": TrustedScriptApi" : ""}) {
  const bytes = encode(2, -300);
  log(Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(" "));
  return decode(bytes);
}
`;
}
