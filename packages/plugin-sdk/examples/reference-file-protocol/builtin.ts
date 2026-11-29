import type {
  Call,
  NodeRegister,
  NodeTaskContext,
  QueryValue,
} from "@serial-workbench/plugin-sdk/node";
import { withFileProtocolSession } from "./session.ts";
import {
  receiveXmodem,
  sendXmodem,
  XmodemError,
  type XmodemChannel,
  type XmodemReport,
} from "./xmodem.ts";
import { receiveYmodem, sendYmodem } from "./ymodem.ts";

export const sendAction = "swb.builtin.file-protocol.xmodem-send";
export const receiveAction = "swb.builtin.file-protocol.xmodem-receive";
export const sendBatchAction = "swb.builtin.file-protocol.ymodem-send";
export const receiveBatchAction = "swb.builtin.file-protocol.ymodem-receive";

async function batchLimits(task: NodeTaskContext) {
  const limit = await task.files.protocol({ kind: "describe" });
  if (limit.kind !== "batch") throw new Error("The task has no batch binding");
  return {
    maximumFiles: Number(limit.maximumFiles),
    maximumFileBytes: Number(limit.maximumFileBytes),
    maximumBatchBytes: Number(limit.maximumBatchBytes),
  };
}

async function onSession<T>(
  call: Readonly<Call>,
  task: NodeTaskContext,
  run: (channel: XmodemChannel) => Promise<T>,
) {
  const target = call.target;
  const cursor = call.params.startEventSeq;
  if (
    target.kind !== "session" ||
    !target.sessionId ||
    !target.sessionEpoch ||
    typeof cursor !== "string"
  ) {
    throw new Error(
      "File protocol requires a live stream session and event cursor",
    );
  }
  return withFileProtocolSession(
    task,
    {
      ...target,
      kind: target.kind,
      sessionId: target.sessionId,
      sessionEpoch: target.sessionEpoch,
    },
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

function sourceReader(task: NodeTaskContext, size: number) {
  return {
    size,
    async read(offset: number, length: number, signal: AbortSignal) {
      signal.throwIfAborted();
      const chunk = await task.files.protocol({
        kind: "read",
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
) {
  let length = 0;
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

export const register: NodeRegister = (context) => {
  context.actions.register(sendAction, send);
  context.actions.register(receiveAction, receive);
  context.actions.register(sendBatchAction, sendBatch);
  context.actions.register(receiveBatchAction, receiveBatch);
  return () => {};
};
