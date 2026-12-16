import type { StringSections } from "./elf.ts";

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

function filePath(name: string, directory: string | undefined) {
  if (!name) invalid();
  if (/^(?:[\\/]|[A-Za-z]:[\\/])/.test(name)) return name;
  if (directory === undefined) invalid();
  return directory ? directory + "/" + name : name;
}

// DWARF 5 §6.2.4，目录和文件表各自声明列及编码，索引从零开始。
function readEntries(
  reader: LineReader,
  directories: string[] | undefined,
  lookup: (form: number, offset: number) => string,
) {
  const formats = Array.from({ length: reader.u8() }, () => ({
    field: reader.leb(),
    form: reader.leb(),
  }));
  const count = reader.leb();
  if (
    count > 65535 ||
    formats.length > 32 ||
    (count && formats.filter(({ field }) => field === 1).length !== 1)
  )
    invalid();
  const entries: string[] = [];
  for (let index = 0; index < count; index++) {
    let name = "";
    let directory = 0;
    for (const { field, form } of formats) {
      if (field === 1) {
        // DW_LNCT_path
        if (form === 0x08) name = reader.name();
        else if (form === 0x1f || form === 0x0e)
          name = lookup(form, reader.u32());
        else invalid();
      } else if (field === 2) {
        // DW_LNCT_directory_index
        if (form === 0x0f) directory = reader.leb();
        else if (form === 0x0b) directory = reader.u8();
        else if (form === 0x05) directory = reader.u16();
        else if (form === 0x06) directory = reader.u32();
        else invalid();
      } else {
        // 时间、长度、MD5 等不参与位置解析，只按已知的表单宽度跳过。
        const size = fixedSizes.get(form);
        if (size) reader.take(size);
        else if (form === 0x0f) reader.leb();
        else if (form === 0x09) reader.take(reader.leb());
        else invalid();
      }
    }
    if (!name) invalid();
    entries.push(directories ? filePath(name, directories[directory]) : name);
  }
  return entries;
}

const fixedSizes = new Map([
  [0x0b, 1],
  [0x05, 2],
  [0x06, 4],
  [0x07, 8],
  [0x1e, 16],
]);

// DWARF v2–v5 §6.2。只查询传入的固件地址，不为全部指令展开行表。
export function sourceLines(
  section: Uint8Array,
  addresses: readonly number[],
  strings: StringSections = {},
): Map<number, SourceLine> {
  if (section.length > 16 * 1024 * 1024 || addresses.length > 4096) invalid();
  const targets = [...new Set(addresses)].sort((a, b) => a - b);
  if (targets.some((pc) => !Number.isInteger(pc) || pc < 0 || pc > 0xffffffff))
    invalid();
  const result = new Map<number, SourceLine>();
  const reader = new LineReader(section);
  const lineStrings =
    strings.debugLineStr && new LineReader(strings.debugLineStr);
  const debugStrings = strings.debugStr && new LineReader(strings.debugStr);
  let remainingText = 16 * 1024 * 1024;
  function lookup(form: number, offset: number) {
    const pool = form === 0x1f ? lineStrings : debugStrings;
    if (!pool) invalid();
    pool.offset = offset;
    const value = pool.name();
    remainingText -= pool.offset - offset;
    if (remainingText < 0) invalid();
    return value;
  }
  let budget = 2_000_000;
  while (reader.offset < section.length) {
    reader.end = section.length;
    const length = reader.u32();
    const end = reader.offset + length;
    if (end > reader.end) invalid();
    reader.end = end;
    const version = reader.u16();
    if (version < 2 || version > 5) invalid();
    if (version === 5 && (reader.u8() !== 4 || reader.u8() !== 0)) invalid();
    const headerLength = reader.u32();
    reader.end = reader.offset + headerLength;
    if (reader.end > end) invalid();
    const minimum = reader.u8();
    const maxOps = version >= 4 ? reader.u8() : 1;
    reader.u8(); // default_is_stmt
    const base = (reader.u8() << 24) >> 24;
    const range = reader.u8();
    const opcodeBase = reader.u8();
    if (!minimum || !maxOps || !range || !opcodeBase) invalid();
    const operands = reader.take(opcodeBase - 1);

    const directories =
      version === 5 ? readEntries(reader, undefined, lookup) : [""];
    const files =
      version === 5 ? readEntries(reader, directories, lookup) : [""];
    function defineFile(name: string) {
      if (files.length > 65535) invalid();
      const directory = directories[reader.leb()];
      reader.leb(); // 修改时间
      reader.leb(); // 文件大小
      files.push(filePath(name, directory));
    }
    if (version < 5) {
      for (let dir = reader.name(); dir; dir = reader.name()) {
        if (directories.length > 65535) invalid();
        directories.push(dir);
      }
      for (let name = reader.name(); name; name = reader.name())
        defineFile(name);
    }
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
        } else if (extended === 3) {
          if (version === 5) invalid();
          defineFile(reader.name());
        } else reader.offset = reader.end;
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
