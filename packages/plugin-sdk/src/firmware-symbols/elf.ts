// ELF gABI 的 Elf32_Ehdr、Elf32_Shdr 和 Elf32_Sym。只读取已链接的虚拟地址。
export type StringSections = {
  debugLineStr?: Uint8Array;
  debugStr?: Uint8Array;
};
type Match = { name: string; offset: number };

function check(valid: boolean) {
  if (!valid) throw new Error("Invalid or unsupported ELF32 image");
}

export function readElf(
  image: Uint8Array,
  addresses: readonly number[],
): StringSections & {
  symbols: Map<number, Match>;
  // undefined 表示没有行表，null 表示存在但不能可靠读取。
  debugLine?: Uint8Array | null;
} {
  const data = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const u16 = (at: number) => data.getUint16(at, true);
  const u32 = (at: number) => data.getUint32(at, true);
  check(
    image.length >= 52 &&
      u32(0) === 0x464c457f &&
      image[4] === 1 &&
      image[5] === 1 &&
      image[6] === 1 &&
      u16(16) === 2 &&
      u32(20) === 1 &&
      u16(40) === 52 &&
      u16(46) === 40,
  );
  const arm = u16(18) === 40;
  const table = u32(32);
  const count = u16(48);
  check(
    table >= 52 &&
      count > 0 &&
      count <= 4096 &&
      table + count * 40 <= image.length,
  );
  const sections = Array.from({ length: count }, (_, index) => {
    const at = table + index * 40;
    const kind = u32(at + 4);
    const offset = u32(at + 16);
    const size = u32(at + 20);
    // SHT_NOBITS（如 .bss）不占文件字节。
    if (kind !== 8) check(offset + size <= image.length);
    return {
      name: u32(at),
      kind,
      flags: u32(at + 8),
      address: u32(at + 12),
      offset,
      size,
      link: u32(at + 24),
      stride: u32(at + 36),
    };
  });

  const decoder = new TextDecoder("utf-8", { fatal: true });
  function strings(index: number) {
    const section = sections[index];
    if (!section || section.kind !== 3 || section.flags & 0x800)
      throw new Error("Invalid ELF string table");
    const bytes = image.subarray(section.offset, section.offset + section.size);
    check(bytes[0] === 0 && bytes[bytes.length - 1] === 0);
    return (start: number) => {
      const text = bytes.subarray(start, start + 4096);
      const end = text.indexOf(0);
      check(end >= 0);
      return decoder.decode(text.subarray(0, end));
    };
  }

  check(addresses.length <= 1024);
  const pcs = [...new Set(addresses)].sort((a, b) => a - b);
  check(pcs.every((pc) => Number.isInteger(pc) && pc >= 0 && pc <= 0xffffffff));
  const symbols = new Map<number, Match>();
  const sectionName = strings(u16(50));
  let debugLine: Uint8Array | null | undefined;
  const stringsByName: StringSections = {};
  let remaining = 500_000;
  let hits = 65_536;
  for (const section of sections) {
    const name = sectionName(section.name);
    if (name === ".debug_line" || name === ".zdebug_line") {
      debugLine =
        debugLine === undefined &&
        name === ".debug_line" &&
        section.kind === 1 &&
        section.size > 0 &&
        !(section.flags & 0x800)
          ? image.subarray(section.offset, section.offset + section.size)
          : null;
    }
    if (
      (name === ".debug_line_str" || name === ".debug_str") &&
      section.kind === 1 &&
      !(section.flags & 0x800)
    ) {
      const field = name === ".debug_line_str" ? "debugLineStr" : "debugStr";
      // 同名节无法确定偏移归属，引用它时只放弃行号。
      stringsByName[field] = stringsByName[field]
        ? new Uint8Array()
        : image.subarray(section.offset, section.offset + section.size);
    }
    if (section.kind !== 2 && section.kind !== 11) continue;
    check(
      section.stride === 16 &&
        section.size % 16 === 0 &&
        !(section.flags & 0x800),
    );
    remaining -= section.size / 16;
    check(remaining >= 0);
    const symbolName = strings(section.link);
    for (
      let at = section.offset;
      at < section.offset + section.size;
      at += 16
    ) {
      if ((data.getUint8(at + 12) & 15) !== 2) continue;
      const index = u16(at + 14);
      const size = u32(at + 8);
      if (!index || index >= 0xff00 || !size || !u32(at)) continue;
      const code = sections[index];
      if (!code) throw new Error("Invalid function section");
      if (code.kind !== 1 || !(code.flags & 4)) continue;
      const value = u32(at + 4);
      // AAELF32 §5.5.3 中 Thumb 函数最低位是指令集标志，非地址偏移。
      const start = arm ? value - (value & 1) : value;
      const end = start + size;
      check(
        start >= code.address &&
          end <= code.address + code.size &&
          end <= 0x100000000,
      );
      // 在查询地址上二分，避免为整张符号表分配名称与索引。
      let lo = 0;
      let hi = pcs.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (pcs[mid]! < start) lo = mid + 1;
        else hi = mid;
      }
      let label: string | undefined;
      for (let i = lo; i < pcs.length && pcs[i]! < end; i++) {
        check(--hits >= 0);
        const pc = pcs[i]!;
        const previous = symbols.get(pc);
        if (previous && previous.offset <= pc - start) continue;
        label ??= symbolName(u32(at));
        if (label) symbols.set(pc, { name: label, offset: pc - start });
      }
    }
  }
  return { symbols, debugLine, ...stringsByName };
}
