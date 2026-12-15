import { closeSync, fstatSync, openSync, readSync } from "node:fs";

export function readBoundedText(path, limit) {
  const fd = openSync(path, "r");
  try {
    if (!fstatSync(fd).isFile()) throw new Error("Expected a regular file");
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = readSync(fd, bytes, size, bytes.length - size);
      if (!count) break;
      size += count;
    }
    if (size > limit) throw new Error("File too large");
    return new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, size),
    );
  } finally {
    closeSync(fd);
  }
}
