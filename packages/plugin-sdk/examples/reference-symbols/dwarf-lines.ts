type SourceLine = { file: string; line: number };

function invalid(): never {
  throw new Error("Invalid or unsupported DWARF line table");
}

class LineReader {
  offset = 0;
  end: number;
  private readonly data: DataView;
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.end = bytes.length;
    this.data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  }

  take(size: number) {
    const start = this.offset;
    this.offset += size;
    if (this.offset > this.end) invalid();
    return start;
  }

  u8() {
    return this.data.getUint8(this.take(1));
  }

  u16() {
    return this.data.getUint16(this.take(2), true);
  }

  u32() {
    return this.data.getUint32(this.take(4), true);
  }

  leb(signed = false) {
    let value = 0;
    for (let scale = 1; scale <= 2 ** 28; scale *= 128) {
      const byte = this.u8();
      value += (byte & 127) * scale;
      if (byte < 128) {
        if (signed && byte & 64) value -= 128 * scale;
        if (
          signed
            ? value < -0x80000000 || value > 0x7fffffff
            : value > 0xffffffff
        )
          invalid();
        return value;
      }
    }
    return invalid();
  }

  name() {
    const start = this.offset;
    while (this.u8() !== 0) {
      if (this.offset - start > 4096) invalid();
    }
    return this.decoder.decode(this.bytes.subarray(start, this.offset - 1));
  }
}

// DWARF v2–v4 §6.2。只查询传入的固件地址，不为全部指令展开行表。
export function sourceLines(
  section: Uint8Array,
  addresses: readonly number[],
): Map<number, SourceLine> {
  if (section.length > 16 * 1024 * 1024 || addresses.length > 4096) invalid();
  const targets = [...new Set(addresses)].sort((a, b) => a - b);
  if (targets.some((pc) => !Number.isInteger(pc) || pc < 0 || pc > 0xffffffff))
    invalid();
  const result = new Map<number, SourceLine>();
  const reader = new LineReader(section);
  let budget = 2_000_000;
  while (reader.offset < section.length) {
    reader.end = section.length;
    const length = reader.u32();
    const end = reader.offset + length;
    if (end > reader.end) invalid();
    reader.end = end;
    const version = reader.u16();
    if (version < 2 || version > 4) invalid();
    const headerLength = reader.u32();
    reader.end = reader.offset + headerLength;
    if (reader.end > end) invalid();
    const minimum = reader.u8();
    const maxOps = version === 4 ? reader.u8() : 1;
    reader.u8(); // default_is_stmt
    const base = (reader.u8() << 24) >> 24;
    const range = reader.u8();
    const opcodeBase = reader.u8();
    if (!minimum || !maxOps || !range || !opcodeBase) invalid();
    const operands = reader.take(opcodeBase - 1);

    const directories = [""];
    for (let dir = reader.name(); dir; dir = reader.name()) {
      if (directories.length > 65535) invalid();
      directories.push(dir);
    }
    const files = [""];
    function defineFile(name: string) {
      if (!name || files.length > 65535) invalid();
      const directory = directories[reader.leb()];
      reader.leb(); // 修改时间
      reader.leb(); // 文件大小
      if (/^(?:[\\/]|[A-Za-z]:[\\/])/.test(name)) files.push(name);
      else if (directory === undefined) invalid();
      else files.push(directory ? directory + "/" + name : name);
    }
    for (let name = reader.name(); name; name = reader.name()) defineFile(name);
    if (reader.offset !== reader.end) invalid();
    reader.end = end;

    let address = 0;
    let opIndex = 0;
    let line = 1;
    let file = 1;
    let previous: { address: number; file: string; line: number } | undefined;

    function advance(operations: number) {
      const total = opIndex + operations;
      address += minimum * Math.floor(total / maxOps);
      opIndex = total % maxOps;
    }

    function emit(terminal: boolean) {
      // 下一行或 end_sequence 的地址是上一行的开区间终点。
      if (previous) {
        if (address < previous.address) invalid();
        let low = 0;
        let high = targets.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          if (targets[mid]! < previous.address) low = mid + 1;
          else high = mid;
        }
        for (let i = low; i < targets.length && targets[i]! < address; i++) {
          if (--budget < 0) invalid();
          if (previous.line > 0)
            result.set(targets[i]!, {
              file: previous.file,
              line: previous.line,
            });
        }
      }
      if (terminal) {
        previous = undefined;
        address = opIndex = 0;
        line = file = 1;
      } else {
        const path = files[file];
        if (!path || line < 0 || line > 0xffffffff) invalid();
        previous = { address, file: path, line };
      }
    }

    let ended = false;
    while (reader.offset < end) {
      if (--budget < 0) invalid();
      const opcode = reader.u8();
      ended = false;
      if (opcode >= opcodeBase) {
        const adjusted = opcode - opcodeBase;
        advance(Math.floor(adjusted / range));
        line += base + (adjusted % range);
        emit(false);
      } else if (!opcode) {
        const size = reader.leb();
        reader.end = reader.offset + size;
        if (reader.end > end) invalid();
        const extended = reader.u8();
        if (extended === 1) {
          emit(true);
          ended = true;
        } else if (extended === 2) {
          address = reader.u32();
          opIndex = 0;
        } else if (extended === 3) defineFile(reader.name());
        else reader.offset = reader.end;
        if (reader.offset !== reader.end) invalid();
        reader.end = end;
      } else if (opcode === 1) emit(false);
      else if (opcode === 2) advance(reader.leb());
      else if (opcode === 3) line += reader.leb(true);
      else if (opcode === 4) file = reader.leb();
      else if (opcode === 8) advance(Math.floor((255 - opcodeBase) / range));
      else if (opcode === 9) {
        address += reader.u16();
        opIndex = 0;
      } else {
        const count = section[operands + opcode - 1]!;
        for (let i = 0; i < count; i++) reader.leb();
      }
      if (address > 0xffffffff) invalid();
    }
    if (!ended) invalid();
  }
  return result;
}
