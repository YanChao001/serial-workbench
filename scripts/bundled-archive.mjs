import { inflateRawSync } from "node:zlib";

// 仅限已按交付描述符校验过摘要的仓库 ZIP。读取当前打包器的存储和
// Deflate 条目，不解压到磁盘。签名真实性仍由 Host 在安装时校验。
export function archiveReader(bytes) {
  const files = new Map();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    const flags = bytes.readUInt16LE(offset + 6);
    const method = bytes.readUInt16LE(offset + 8);
    const size = bytes.readUInt32LE(offset + 18);
    const nameEnd = offset + 30 + bytes.readUInt16LE(offset + 26);
    const name = bytes.toString("utf8", offset + 30, nameEnd);
    const start = nameEnd + bytes.readUInt16LE(offset + 28);
    offset = start + size;
    if (
      flags & ~0x800 ||
      ![0, 8].includes(method) ||
      files.has(name) ||
      offset > bytes.length
    )
      throw new Error("Unsupported bundled archive entry: " + name);
    files.set(name, () => {
      const data = bytes.subarray(start, start + size);
      return method === 0
        ? data
        : inflateRawSync(data, { maxOutputLength: 4 * 1024 * 1024 });
    });
  }
  if (bytes.readUInt32LE(offset) !== 0x02014b50)
    throw new Error("Expected bundled ZIP directory");
  return (name) => files.get(name)?.();
}
