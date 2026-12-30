import { formatHex, parseHex } from "@serial-workbench/host-client";
import type { TextEncoding } from "@serial-workbench/contracts";
import { createTextDecoder, encodeText } from "@/lib/text-encoding";

export type DraftConversion =
  | { ok: true; draft: string }
  | {
      ok: false;
      code:
        "INVALID_HEX" | "INVALID_UTF8" | "INVALID_ENCODING" | "UNREPRESENTABLE";
    };

/** 只转换正文；行尾仍由发送编码器追加一次。 */
export function convertSendDraft(
  draft: string,
  from: "text" | "hex",
  to: "text" | "hex",
  encoding: TextEncoding = "utf-8",
): DraftConversion {
  if (from === to) return { ok: true, draft };
  if (from === "text") {
    try {
      return { ok: true, draft: formatHex(encodeText(draft, encoding)) };
    } catch {
      return { ok: false, code: "UNREPRESENTABLE" };
    }
  }
  let bytes: Uint8Array;
  try {
    bytes = parseHex(draft);
  } catch {
    return { ok: false, code: "INVALID_HEX" };
  }
  try {
    // ignoreBOM 保留开头的 U+FEFF，避免再编码时丢失原始 EF BB BF。
    const decoded = createTextDecoder(encoding, {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    // 传统编码可能把多组字节解成同一字符，切换模式不能默默替换发送正文。
    if (encoding !== "utf-8" && bytes.length > 0) {
      const encoded = encodeText(decoded, encoding);
      if (
        encoded.length !== bytes.length ||
        encoded.some((byte, index) => byte !== bytes[index])
      )
        return { ok: false, code: "INVALID_ENCODING" };
    }
    return { ok: true, draft: decoded };
  } catch {
    return {
      ok: false,
      code: encoding === "utf-8" ? "INVALID_UTF8" : "INVALID_ENCODING",
    };
  }
}
