import type {
  Call,
  NodeRegister,
  NodeTaskContext,
  QueryValue,
} from "@serial-workbench/plugin-sdk/node";
import {
  readFileProtocolInput,
  withFileProtocolSession,
  type Session,
} from "./session.ts";
import {
  receiveXmodem,
  sendXmodem,
  XmodemError,
  type XmodemChannel,
  type XmodemReport,
} from "./xmodem.ts";
import { receiveYmodem, sendYmodem } from "./ymodem.ts";
import {
  receiveZmodem,
  sendZmodem,
  zmodemPrefixCrc,
  ZmodemTransferError,
} from "./zmodem.ts";
import { ZmodemWireError } from "./zmodem-wire.ts";
import { waitForZmodemRequest } from "./zmodem-arm.ts";
import { sendAscii } from "./ascii.ts";
import { receiveKermit, sendKermit } from "./kermit.ts";
import { KermitError } from "./kermit-wire.ts";
import { digestReadback } from "./readback-digest.ts";

export const sendAsciiAction = "swb.builtin.file-protocol.ascii-send";
export const sendKermitAction = "swb.builtin.file-protocol.kermit-send";
export const receiveKermitAction = "swb.builtin.file-protocol.kermit-receive";
export const verifyReadbackAction = "swb.builtin.file-protocol.verify-readback";
export const verifyReadbackRetryAction =
  "swb.builtin.file-protocol.verify-readback-retry";
export const sendAction = "swb.builtin.file-protocol.xmodem-send";
export const receiveAction = "swb.builtin.file-protocol.xmodem-receive";
export const sendBatchAction = "swb.builtin.file-protocol.ymodem-send";
export const receiveBatchAction = "swb.builtin.file-protocol.ymodem-receive";
export const sendZmodemAction = "swb.builtin.file-protocol.zmodem-send";
export const receiveZmodemAction = "swb.builtin.file-protocol.zmodem-receive";
export const armZmodemAction = "swb.builtin.file-protocol.zmodem-arm-receive";
const armWaitMs = 60_000;

async function batchLimits(task: NodeTaskContext) {
  const limit = await task.files.protocol({ kind: "describe" });
  if (limit.kind !== "batch") throw new Error("The task has no batch binding");
  return {
    maximumFiles: Number(limit.maximumFiles),
    maximumFileBytes: Number(limit.maximumFileBytes),
    maximumBatchBytes: Number(limit.maximumBatchBytes),
  };
}

function fileProtocolSession(call: Readonly<Call>): Session {
  const target = call.target;
  if (target.kind !== "session" || !target.sessionId || !target.sessionEpoch) {
    throw new Error(
      "File protocol requires a live stream session and event cursor",
    );
  }
  return {
    ...target,
    kind: target.kind,
    sessionId: target.sessionId,
    sessionEpoch: target.sessionEpoch,
  };
}

async function onSession<T>(
  call: Readonly<Call>,
  task: NodeTaskContext,
  run: (
    channel: XmodemChannel,
    lastAcceptedWrite: () => string | undefined,
  ) => Promise<T>,
  triggeredEventSeq?: string,
) {
  const cursor = triggeredEventSeq ?? call.params.startEventSeq;
  if (typeof cursor !== "string")
    throw new Error("File protocol requires an event cursor");
  return withFileProtocolSession(
    task,
    fileProtocolSession(call),
    cursor,
    run,
    call.expectedRevision,
  );
}

function report(result: XmodemReport) {
  return {
    outcome: "completed",
    check: result.check,
    dataBytes: String(result.dataBytes),
    paddingBytes: String(result.paddingBytes),
    blocks: String(result.blocks),
  };
}

function sourceReader(
  task: NodeTaskContext,
  size: number,
  kind: "read" | "read_prefix" = "read",
) {
  return {
    size,
    async read(offset: number, length: number, signal: AbortSignal) {
      signal.throwIfAborted();
      const chunk = await task.files.protocol({
        kind,
        offset: String(offset),
        maxBytes: String(length),
      });
      if (chunk.kind !== "read" || chunk.offset !== String(offset))
        throw new Error("The file source returned a different range");
      return Buffer.from(chunk.bytesBase64, "base64");
    },
  };
}

function destinationWriter(
  task: NodeTaskContext,
  onPublished: (id: string, length: string) => void,
  initialLength = 0,
) {
  let length = initialLength;
  return {
    async append(bytes: Uint8Array, signal: AbortSignal) {
      signal.throwIfAborted();
      const result = await task.files.protocol({
        kind: "append",
        offset: String(length),
        bytesBase64: Buffer.from(bytes).toString("base64"),
      });
      if (
        result.kind !== "appended" ||
        result.length !== String(length + bytes.length)
      )
        throw new Error("The Host did not confirm the received file bytes");
      length += bytes.length;
    },
    async finish(signal: AbortSignal) {
      signal.throwIfAborted();
      const result = await task.files.protocol({
        kind: "publish",
        length: String(length),
      });
      if (result.kind !== "published" || result.length !== String(length))
        throw new Error(
          "The Host did not confirm the received file publication",
        );
      onPublished(result.fileRef.id, result.length);
    },
  };
}

async function send(call: Readonly<Call>, task: NodeTaskContext) {
  const size = Number(call.params.blockBytes);
  if (size !== 128 && size !== 1024)
    throw new Error("Invalid XMODEM block size");
  try {
    const result = await onSession(call, task, async (channel) => {
      const file = await task.files.protocol({ kind: "describe" });
      if (file.kind !== "source")
        throw new Error("The task has no file source");
      return sendXmodem(channel, sourceReader(task, Number(file.length)), {
        blockSize: size,
        signal: task.signal,
        onProgress(confirmed) {
          task.progress.report({
            completed: String(confirmed),
            total: file.length,
            unit: "bytes",
          });
        },
      });
    });
    return report(result);
  } catch (cause) {
    task.signal.throwIfAborted();
    if (!(cause instanceof XmodemError)) throw cause;
    return { outcome: "failed", errorCode: cause.code };
  }
}

async function receive(call: Readonly<Call>, task: NodeTaskContext) {
  try {
    return await onSession(call, task, async (channel) => {
      const file = await task.files.protocol({ kind: "describe" });
      if (file.kind !== "destination")
        throw new Error("The task has no destination");
      const expected = call.params.expectedBytes;
      let published: string | undefined;
      const result = await receiveXmodem(
        channel,
        {
          maximumBytes: Number(file.maximumBytes),
          ...(typeof expected === "string"
            ? { expectedBytes: Number(expected) }
            : {}),
          ...destinationWriter(task, (id) => {
            published = id;
          }),
        },
        {
          signal: task.signal,
          onProgress(confirmed) {
            task.progress.report({
              completed: String(confirmed),
              ...(typeof expected === "string" ? { total: expected } : {}),
              unit: "bytes",
            });
          },
        },
      );
      if (published === undefined)
        throw new Error("The received file has no publication receipt");
      return { ...report(result), fileId: published };
    });
  } catch (cause) {
    task.signal.throwIfAborted();
    if (!(cause instanceof XmodemError)) throw cause;
    return { outcome: "failed", errorCode: cause.code };
  }
}

async function sendBatch(
  call: Readonly<Call>,
  task: NodeTaskContext,
): Promise<QueryValue> {
  const blockSize = Number(call.params.blockBytes);
  const input = call.params.sources;
  if ((blockSize !== 128 && blockSize !== 1024) || !Array.isArray(input))
    throw new Error("Invalid YMODEM batch");
  const sources = input.map((entry: unknown, ordinal) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("name" in entry) ||
      typeof entry.name !== "string"
    )
      throw new Error("Invalid YMODEM file name");
    return {
      name: entry.name,
      async open(signal: AbortSignal) {
        signal.throwIfAborted();
        const file = await task.files.protocol({
          kind: "select_source",
          ordinal: String(ordinal),
        });
        if (file.kind !== "source")
          throw new Error("The task has no batch source");
        return sourceReader(task, Number(file.length));
      },
    };
  });
  try {
    const result = await onSession(call, task, async (channel) =>
      sendYmodem(channel, sources, {
        ...(await batchLimits(task)),
        blockSize,
        signal: task.signal,
        onProgress(bytes) {
          task.progress.report({ completed: String(bytes), unit: "bytes" });
        },
      }),
    );
    return {
      outcome: "completed",
      dataBytes: String(result.dataBytes),
      files: result.files.map(({ name, dataBytes }) => ({
        name,
        dataBytes: String(dataBytes),
      })),
    };
  } catch (cause) {
    task.signal.throwIfAborted();
    if (!(cause instanceof XmodemError)) throw cause;
    return { outcome: "failed", errorCode: cause.code };
  }
}

async function receiveBatch(
  call: Readonly<Call>,
  task: NodeTaskContext,
): Promise<QueryValue> {
  const files: { name: string; fileId: string; dataBytes: string }[] = [];
  let publishedBytes = 0;
  try {
    await onSession(call, task, async (channel) => {
      const limits = await batchLimits(task);
      return receiveYmodem(
        channel,
        async ({ name, size }, signal) => {
          signal.throwIfAborted();
          const opened = await task.files.protocol({
            kind: "open_destination",
            name,
            ...(size === undefined ? {} : { expectedBytes: String(size) }),
          });
          if (opened.kind !== "destination")
            throw new Error("The Host did not open the batch file");
          return destinationWriter(task, (fileId, dataBytes) => {
            files.push({ name, fileId, dataBytes });
            publishedBytes += Number(dataBytes);
          });
        },
        {
          ...limits,
          signal: task.signal,
          onProgress(bytes) {
            task.progress.report({ completed: String(bytes), unit: "bytes" });
          },
        },
      );
    });
    return { outcome: "completed", dataBytes: String(publishedBytes), files };
  } catch (cause) {
    task.signal.throwIfAborted();
    if (!(cause instanceof XmodemError)) throw cause;
    return {
      outcome: "failed",
      errorCode: cause.code,
      dataBytes: String(publishedBytes),
      files,
    };
  }
}

function zmodemFailure(cause: unknown, task: NodeTaskContext) {
  task.signal.throwIfAborted();
  if (
    !(cause instanceof ZmodemTransferError) &&
    !(cause instanceof ZmodemWireError)
  )
    throw cause;
  return { outcome: "failed", errorCode: cause.code };
}

async function sendResumable(
  call: Readonly<Call>,
  task: NodeTaskContext,
): Promise<QueryValue> {
  const name = call.params.name;
  if (typeof name !== "string") throw new Error("Invalid ZMODEM file name");
  try {
    const result = await onSession(call, task, async (channel) => {
      const file = await task.files.protocol({ kind: "describe" });
      if (file.kind !== "source")
        throw new Error("The task has no ZMODEM source");
      return sendZmodem(
        channel,
        { ...sourceReader(task, Number(file.length)), name },
        {
          signal: task.signal,
          onProgress(completed) {
            task.progress.report({
              completed: String(completed),
              total: file.length,
              unit: "bytes",
            });
          },
        },
      );
    });
    return {
      outcome: "completed",
      name: result.name,
      dataBytes: String(result.dataBytes),
      resumedFrom: String(result.resumedFrom),
    };
  } catch (cause) {
    return zmodemFailure(cause, task);
  }
}

async function receiveResumable(
  call: Readonly<Call>,
  task: NodeTaskContext,
  triggeredEventSeq?: string,
): Promise<QueryValue> {
  let fileId: string | undefined;
  try {
    const result = await onSession(
      call,
      task,
      async (channel) => {
        const target = await task.files.protocol({ kind: "describe" });
        if (target.kind !== "destination")
          throw new Error("The task has no ZMODEM destination");
        return receiveZmodem(
          channel,
          {
            maximumBytes: Number(target.maximumBytes),
            async prepare(file, signal) {
              signal.throwIfAborted();
              let prefix: { length: number; crc: number } | undefined;
              if (call.params.prefixRef !== undefined) {
                const bound = await task.files.protocol({
                  kind: "describe_prefix",
                });
                if (bound.kind !== "source")
                  throw new Error("The task has no ZMODEM prefix");
                const length = Number(bound.length);
                if (
                  length > 0 &&
                  length <= (file.size ?? Number(target.maximumBytes))
                ) {
                  const crc = await zmodemPrefixCrc(
                    sourceReader(task, length, "read_prefix"),
                    length,
                    signal,
                  );
                  prefix = { length, crc };
                }
              }
              return {
                prefix,
                async open(resumedFrom, signal) {
                  signal.throwIfAborted();
                  const opened = await task.files.protocol({
                    kind: "open_resumable_destination",
                    resumedFrom: String(resumedFrom),
                    ...(file.size === undefined
                      ? {}
                      : { expectedBytes: String(file.size) }),
                  });
                  if (
                    opened.kind !== "appended" ||
                    opened.length !== String(resumedFrom)
                  )
                    throw new Error(
                      "The Host did not open the ZMODEM destination",
                    );
                  return destinationWriter(
                    task,
                    (id) => {
                      fileId = id;
                    },
                    resumedFrom,
                  );
                },
              };
            },
          },
          {
            signal: task.signal,
            onProgress(completed) {
              task.progress.report({
                completed: String(completed),
                unit: "bytes",
              });
            },
          },
        );
      },
      triggeredEventSeq,
    );
    if (fileId === undefined)
      throw new Error("The ZMODEM destination has no publication receipt");
    return {
      outcome: "completed",
      name: result.name,
      fileId,
      dataBytes: String(result.dataBytes),
      resumedFrom: String(result.resumedFrom),
    };
  } catch (cause) {
    const result = zmodemFailure(cause, task);
    return fileId === undefined ? result : { ...result, fileId };
  }
}

async function armReceive(
  call: Readonly<Call>,
  task: NodeTaskContext,
): Promise<QueryValue> {
  const armed = await task.files.protocol({ kind: "armed_cursor" });
  if (armed.kind !== "armed_cursor")
    throw new Error("The task has no armed file protocol cursor");
  const readInput = readFileProtocolInput(
    task,
    fileProtocolSession(call),
    armed.startEventSeq,
    (signal) => signal.throwIfAborted(),
  );
  let eventSeq: string | undefined;
  try {
    eventSeq = await waitForZmodemRequest(readInput, armWaitMs, task.signal);
  } catch (cause) {
    return zmodemFailure(cause, task);
  }
  task.signal.throwIfAborted();
  if (!eventSeq) return { outcome: "failed", errorCode: "ZMODEM_ARM_EXPIRED" };
  task.progress.report({ completed: "0", unit: "bytes" });
  return receiveResumable(call, task, eventSeq);
}

async function sendText(call: Readonly<Call>, task: NodeTaskContext) {
  const { lineEnding, bytesPerSecond, interLineMs } = call.params;
  if (
    lineEnding !== "preserve" &&
    lineEnding !== "lf" &&
    lineEnding !== "cr" &&
    lineEnding !== "crlf"
  ) {
    throw new Error("Invalid ASCII line ending");
  }
  return withFileProtocolSession(
    task,
    fileProtocolSession(call),
    undefined,
    async (channel) => {
      const file = await task.files.protocol({ kind: "describe" });
      if (file.kind !== "source")
        throw new Error("The task has no file source");
      return sendAscii(channel, sourceReader(task, Number(file.length)), {
        lineEnding,
        bytesPerSecond: Number(bytesPerSecond),
        interLineMs: Number(interLineMs),
        signal: task.signal,
        onProgress(completed) {
          task.progress.report({ completed: String(completed), unit: "bytes" });
        },
      });
    },
    call.expectedRevision,
  );
}

async function sendKermitFile(
  call: Readonly<Call>,
  task: NodeTaskContext,
): Promise<QueryValue> {
  const name = call.params.name;
  if (typeof name !== "string") throw new Error("Invalid Kermit file name");
  try {
    const sent = await onSession(call, task, async (channel) => {
      const file = await task.files.protocol({ kind: "describe" });
      if (file.kind !== "source")
        throw new Error("The task has no file source");
      return sendKermit(
        channel,
        sourceReader(task, Number(file.length)),
        name,
        {
          signal: task.signal,
          onProgress(completed) {
            task.progress.report({
              completed: String(completed),
              total: file.length,
              unit: "bytes",
            });
          },
        },
      );
    });
    return {
      outcome: "completed",
      name,
      dataBytes: String(sent.dataBytes),
      peerAcknowledged: true,
    };
  } catch (error) {
    task.signal.throwIfAborted();
    if (!(error instanceof KermitError)) throw error;
    return { outcome: "failed", errorCode: error.code };
  }
}

async function receiveKermitFile(
  call: Readonly<Call>,
  task: NodeTaskContext,
): Promise<QueryValue> {
  let published: { fileId: string; dataBytes: string } | undefined;
  try {
    const received = await onSession(call, task, async (channel, lastWrite) => {
      const file = await task.files.protocol({ kind: "describe" });
      if (file.kind !== "destination")
        throw new Error("The task has no destination");
      const received = await receiveKermit(
        channel,
        {
          maximumBytes: Number(file.maximumBytes),
          ...destinationWriter(task, (fileId, dataBytes) => {
            published = { fileId, dataBytes };
          }),
        },
        {
          signal: task.signal,
          onProgress(completed) {
            task.progress.report({
              completed: String(completed),
              unit: "bytes",
            });
          },
        },
      );
      const finalAckOperationId = lastWrite();
      if (finalAckOperationId === undefined)
        throw new Error("Kermit did not confirm the final acknowledgement");
      return { name: received.name, finalAckOperationId };
    });
    if (!published)
      throw new Error("The Kermit destination has no publication receipt");
    return { outcome: "completed", ...received, ...published };
  } catch (error) {
    task.signal.throwIfAborted();
    if (!(error instanceof KermitError)) throw error;
    return { outcome: "failed", errorCode: error.code, ...published };
  }
}

async function verifyReadback(call: Readonly<Call>, task: NodeTaskContext) {
  return compareReadback(call.params, task);
}

async function compareReadback(
  params: Readonly<Call["params"]>,
  task: NodeTaskContext,
) {
  const { algorithm, sendOperationId, readbackOperationId } = params;
  if (
    (algorithm !== "md5" && algorithm !== "sha256" && algorithm !== "crc32") ||
    typeof sendOperationId !== "string" ||
    typeof readbackOperationId !== "string"
  ) {
    throw new Error("Invalid transfer readback parameters");
  }
  const selected = await task.files.protocol({
    kind: "select_source",
    ordinal: "0",
  });
  if (selected.kind !== "source")
    throw new Error("The task has no confirmed original");
  const originalLength = Number(selected.length);
  const original = await digestReadback(
    sourceReader(task, originalLength),
    algorithm,
    task.signal,
    (bytes) =>
      task.progress.report({ completed: String(bytes), unit: "bytes" }),
  );
  const received = await task.files.protocol({
    kind: "select_source",
    ordinal: "1",
  });
  if (received.kind !== "source")
    throw new Error("The task has no published readback");
  const readback = await digestReadback(
    sourceReader(task, Number(received.length)),
    algorithm,
    task.signal,
    (bytes) =>
      task.progress.report({
        completed: String(originalLength + bytes),
        unit: "bytes",
      }),
  );
  return {
    outcome:
      original.bytes === readback.bytes && original.digest === readback.digest
        ? "matched"
        : "mismatch",
    algorithm,
    sendOperationId,
    readbackOperationId,
    offset: "0",
    original,
    readback,
  };
}

async function verifyReadbackWithRetry(
  call: Readonly<Call>,
  task: NodeTaskContext,
): Promise<QueryValue> {
  const params = call.params.comparison;
  if (params === null || typeof params !== "object" || Array.isArray(params))
    throw new Error("Invalid transfer readback parameters");
  const comparison = await compareReadback(params, task);
  if (comparison.outcome === "matched") {
    return { comparison, retry: { kind: "not_needed" } };
  }
  let source: { name: string; length: string } | undefined;
  const prepare = async () => {
    const value = await task.files.protocol({ kind: "prepare_readback_retry" });
    if (value.kind !== "readback_retry_source")
      throw new Error("The task has no permitted retry source");
    source = value;
    return value.startEventSeq;
  };
  const comparedBytes =
    Number(comparison.original.bytes) + Number(comparison.readback.bytes);
  try {
    const sent = await withFileProtocolSession(
      task,
      fileProtocolSession(call),
      prepare,
      (channel) => {
        if (source === undefined)
          throw new Error("Missing Kermit retry source");
        return sendKermit(
          channel,
          sourceReader(task, Number(source.length)),
          source.name,
          {
            signal: task.signal,
            onProgress(bytes) {
              task.progress.report({
                completed: String(comparedBytes + bytes),
                unit: "bytes",
              });
            },
          },
        );
      },
      call.expectedRevision,
    );
    return {
      comparison,
      retry: { kind: "acknowledged", bytes: String(sent.dataBytes) },
    };
  } catch (error) {
    task.signal.throwIfAborted();
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "READBACK_RETRY_UNAVAILABLE"
    ) {
      return { comparison, retry: { kind: "blocked" } };
    }
    if (!(error instanceof KermitError)) throw error;
    return { comparison, retry: { kind: "failed", errorCode: error.code } };
  }
}

export const register: NodeRegister = (context) => {
  context.actions.register(sendAsciiAction, sendText);
  context.actions.register(sendKermitAction, sendKermitFile);
  context.actions.register(receiveKermitAction, receiveKermitFile);
  context.actions.register(verifyReadbackAction, verifyReadback);
  context.actions.register(verifyReadbackRetryAction, verifyReadbackWithRetry);
  context.actions.register(sendAction, send);
  context.actions.register(receiveAction, receive);
  context.actions.register(sendBatchAction, sendBatch);
  context.actions.register(receiveBatchAction, receiveBatch);
  context.actions.register(sendZmodemAction, sendResumable);
  context.actions.register(receiveZmodemAction, receiveResumable);
  context.actions.register(armZmodemAction, armReceive);
  return () => {};
};
