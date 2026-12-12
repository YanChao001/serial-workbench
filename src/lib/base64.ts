/** 直接解码为字节，避免为整段接收正文再分配一次二进制字符串。 */
export function base64ToBytes(encoded: string): Uint8Array<ArrayBuffer> {
  const native = (
    Uint8Array as typeof Uint8Array & {
      fromBase64?: (value: string) => Uint8Array<ArrayBuffer>;
    }
  ).fromBase64;
  if (typeof native === "function") {
    try {
      return native(encoded);
    } catch (error) {
      // 非法输入沿用 atob 的 InvalidCharacterError 及已有的宽松补位规则。
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** 运行时缺少原生编码时，分段生成 btoa 所需的字节字符串。 */
export function bytesToBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === "function") return native.call(bytes);

  let binary = "";
  const chunkSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + chunkSize),
    );
  }
  return btoa(binary);
}
