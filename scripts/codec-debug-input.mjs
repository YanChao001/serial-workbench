import { readFile } from "node:fs/promises";
export async function codecInput(file, direction, hex) {
  if (
    !file ||
    !["encode", "decode"].includes(direction) ||
    typeof hex !== "string" ||
    hex.length > 32768 ||
    !/^(?:[0-9a-f]{2})*$/i.test(hex)
  )
    throw new Error("Expected <file> encode|decode <hex> (up to 16384 bytes)");
  const data = await readFile(file);
  if (!data.length || data.length > 65536)
    throw new Error("Expected 1–65536 bytes of source");
  const source = new TextDecoder("utf-8", { fatal: true }).decode(data);
  return { source, direction, bytes: Buffer.from(hex, "hex") };
}
