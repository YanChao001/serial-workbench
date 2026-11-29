import {
  ACK,
  CRC,
  EOT,
  NAK,
  XmodemError,
  encodeFrame,
  exchange,
  headers,
  longBlock,
  readBlock,
  receiveBlocks,
  sendBlocks,
  shortBlock,
  waitForStart,
  writeUntilAcknowledged,
  type Check,
  type Options,
  type Wire,
  type XmodemChannel,
  type XmodemDestination,
  type XmodemReport,
  type XmodemSource,
} from "./xmodem.ts";

type BatchOptions = Options & {
  maximumFiles: number;
  maximumFileBytes: number;
  maximumBatchBytes: number;
};

type FileHeader = {
  name: string;
  size?: number;
};

export type YmodemSource = {
  name: string;
  open(signal: AbortSignal): Promise<XmodemSource>;
};

export type YmodemDestination = (
  header: FileHeader,
  signal: AbortSignal,
) => Promise<Pick<XmodemDestination, "append" | "finish">>;

export type YmodemReport = {
  files: (XmodemReport & { name: string })[];
  dataBytes: number;
};

const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function isYmodemFileName(name: string) {
  return (
    name.length <= 255 &&
    /^[!-~]+$/.test(name) &&
    !/[<>:"/\\|?*]/.test(name) &&
    !name.endsWith(".") &&
    !reserved.test(name)
  );
}

function claimName(name: string, seen: Set<string>) {
  const key = name.toLowerCase();
  if (!isYmodemFileName(name) || seen.has(key))
    throw new XmodemError("YMODEM_FILE_NAME");
  seen.add(key);
}

function fileHeader(name: string, size: number | undefined, check: Check) {
  const text = name === "" ? "" : name + "\0" + String(size) + "\0";
  const bytes = new TextEncoder().encode(text);
  return encodeFrame(
    0,
    bytes.length > shortBlock ? longBlock : shortBlock,
    bytes,
    check,
    0,
  );
}

function parseFileHeader(payload: Uint8Array): FileHeader {
  const nameEnd = payload.indexOf(0);
  if (nameEnd < 0) throw new XmodemError("YMODEM_HEADER");
  if (nameEnd === 0) {
    if (payload.some((byte) => byte !== 0))
      throw new XmodemError("YMODEM_HEADER");
    return { name: "" };
  }
  const name = String.fromCharCode(...payload.subarray(0, nameEnd));
  const lengthStart = nameEnd + 1;
  if (!payload[lengthStart]) return { name };
  const space = payload.indexOf(0x20, lengthStart);
  const nul = payload.indexOf(0, lengthStart);
  const end = space < 0 || (nul >= 0 && nul < space) ? nul : space;
  if (end < 0) throw new XmodemError("YMODEM_HEADER");
  const length = String.fromCharCode(...payload.subarray(lengthStart, end));
  if (!/^\d+$/.test(length)) throw new XmodemError("YMODEM_HEADER");
  const size = Number(length);
  if (!Number.isSafeInteger(size)) throw new XmodemError("YMODEM_BATCH_LIMIT");
  return { name, size };
}

function assertWindow(
  options: BatchOptions,
  files: number,
  dataBytes: number,
  size?: number,
) {
  if (
    files >= options.maximumFiles ||
    (size !== undefined &&
      (!Number.isSafeInteger(size) ||
        size < 0 ||
        size > options.maximumFileBytes ||
        size > options.maximumBatchBytes - dataBytes))
  ) {
    throw new XmodemError("YMODEM_BATCH_LIMIT");
  }
}

export async function sendYmodem(
  channel: XmodemChannel,
  sources: readonly YmodemSource[],
  options: BatchOptions & { blockSize: 128 | 1024 },
): Promise<YmodemReport> {
  const names = new Set<string>();
  for (const [index, source] of sources.entries()) {
    claimName(source.name, names);
    assertWindow(options, index, 0);
  }
  return exchange(
    channel,
    options,
    async (wire) => {
      const report: YmodemReport = { files: [], dataBytes: 0 };
      for (const source of sources) {
        const metadataCheck = await waitForStart(wire);
        const file = await source.open(options.signal);
        assertWindow(options, report.files.length, report.dataBytes, file.size);
        const metadata = fileHeader(source.name, file.size, metadataCheck);
        await writeUntilAcknowledged(wire, metadata, metadataCheck === "crc16");
        const dataCheck = await waitForStart(wire);
        const stats = await sendBlocks(
          wire,
          file,
          {
            ...options,
            onProgress: (bytes) =>
              options.onProgress?.(report.dataBytes + bytes),
          },
          dataCheck,
        );
        await writeUntilAcknowledged(wire, Uint8Array.of(EOT), false);
        report.files.push({ ...stats, name: source.name });
        report.dataBytes += stats.dataBytes;
      }
      const check = await waitForStart(wire);
      await writeUntilAcknowledged(
        wire,
        fileHeader("", undefined, check),
        check === "crc16",
      );
      return report;
    },
    true,
  );
}

async function receiveHeader(wire: Wire, afterFile: boolean) {
  let request: number | undefined = afterFile ? undefined : CRC;
  let check: Check = "crc16";
  let started = false;
  for (let attempt = 0; attempt < wire.timing.attempts; attempt++) {
    if (request !== undefined) await wire.control(request);
    const prefix = await wire.scan(headers, wire.timing.handshakeMs);
    if (prefix === undefined) {
      if (!afterFile && !started && attempt >= 2) check = "checksum";
      request = check === "crc16" ? CRC : NAK;
      continue;
    }
    if (prefix === EOT && afterFile) {
      await wire.write(Uint8Array.of(ACK, CRC));
      request = undefined;
      continue;
    }
    if (prefix === EOT) throw new XmodemError("YMODEM_HEADER");
    started = true;
    const block = await readBlock(wire, prefix, check);
    if (block?.sequence === 0)
      return { metadata: parseFileHeader(block.payload), body: block.body };
    request = NAK;
  }
  throw new XmodemError("XMODEM_RETRY_LIMIT");
}

async function finishFile(
  wire: Wire,
  destination: Pick<XmodemDestination, "finish">,
  signal: AbortSignal,
) {
  for (let attempt = 0; attempt < wire.timing.attempts; attempt++) {
    await wire.control(NAK);
    if ((await wire.scan([EOT], wire.timing.replyMs)) === EOT) {
      await destination.finish(signal);
      await wire.write(Uint8Array.of(ACK, CRC));
      return;
    }
  }
  throw new XmodemError("XMODEM_RETRY_LIMIT");
}

export async function receiveYmodem(
  channel: XmodemChannel,
  begin: YmodemDestination,
  options: BatchOptions,
): Promise<YmodemReport> {
  return exchange(
    channel,
    options,
    async (wire) => {
      const report: YmodemReport = { files: [], dataBytes: 0 };
      const names = new Set<string>();
      while (true) {
        const { metadata, body } = await receiveHeader(wire, names.size !== 0);
        if (metadata.name === "") {
          await wire.control(ACK);
          return report;
        }
        assertWindow(
          options,
          report.files.length,
          report.dataBytes,
          metadata.size,
        );
        claimName(metadata.name, names);
        const opened = await begin(metadata, options.signal);
        await wire.write(Uint8Array.of(ACK, CRC));
        const header = await wire.scan(headers, wire.timing.handshakeMs);
        const stats = await receiveBlocks(
          wire,
          {
            ...opened,
            maximumBytes: Math.min(
              options.maximumFileBytes,
              options.maximumBatchBytes - report.dataBytes,
            ),
            expectedBytes: metadata.size,
          },
          {
            ...options,
            onProgress: (bytes) =>
              options.onProgress?.(report.dataBytes + bytes),
          },
          { header, check: "crc16", batchHeader: body },
        );
        await finishFile(wire, opened, options.signal);
        report.files.push({ ...stats, name: metadata.name });
        report.dataBytes += stats.dataBytes;
      }
    },
    true,
  );
}
