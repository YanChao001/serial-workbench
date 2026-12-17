import { readElf } from "./elf.ts";
import { sourceLines } from "./dwarf-lines.ts";

export const imageLimit = 64 * 1024 * 1024;
export const reportLimit = 16 * 1024;
export const decoderVersion = "ELF32 / DWARF 2–5 · v3";

export type DecodedAddress = {
  address: string;
  symbol?: { name: string; offset: number };
  source?: { file: string; line: number };
};
export type DecodeResult =
  | { error: "report" | "size" | "image" | "read" }
  | { error: "mismatch"; actual: string; expected: string }
  | {
      actual: string;
      version: string;
      rows: DecodedAddress[];
      lines: "ok" | "missing" | "unsupported";
    };

function parseReport(text: string) {
  if (text.length > reportLimit) return;
  const [digest, ...addresses] = text.trim().split(/\s+/);
  if (
    !digest ||
    !/^[0-9a-f]{64}$/i.test(digest) ||
    !addresses.length ||
    addresses.length > 256 ||
    !addresses.every((address) => /^0x[0-9a-f]{1,8}$/i.test(address))
  )
    return;
  return { expected: digest.toLowerCase(), addresses };
}

export async function decodeFirmware(
  image: ArrayBuffer | Uint8Array | Blob,
  report: string,
): Promise<DecodeResult> {
  if ((image instanceof Blob ? image.size : image.byteLength) > imageLimit)
    return { error: "size" };
  const input = parseReport(report);
  if (!input) return { error: "report" };
  // 调用方在摘要计算期间可能复用 Buffer。取本次视图的快照，文件则直接读入独占缓冲区。
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes =
      image instanceof Blob
        ? new Uint8Array(await image.arrayBuffer())
        : ArrayBuffer.isView(image)
          ? new Uint8Array(image)
          : new Uint8Array(image.slice(0));
  } catch {
    return { error: "read" };
  }
  const actual = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  if (input.expected !== actual)
    return { error: "mismatch", actual, expected: input.expected };
  const addresses = input.addresses.map(Number);
  let elf;
  try {
    elf = readElf(bytes, addresses);
  } catch {
    return { error: "image" };
  }
  let locations: ReturnType<typeof sourceLines> | undefined;
  if (elf.debugLine) {
    try {
      locations = sourceLines(elf.debugLine, addresses, elf);
    } catch {
      // 行表独立于函数符号，无法解析时保留已核实的函数信息。
    }
  }
  return {
    actual,
    version: decoderVersion,
    lines: locations
      ? "ok"
      : elf.debugLine === undefined
        ? "missing"
        : "unsupported",
    rows: input.addresses.map((address, index) => {
      const pc = addresses[index]!;
      return {
        address,
        symbol: elf.symbols.get(pc),
        source: locations?.get(pc),
      };
    }),
  };
}
