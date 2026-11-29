import type {
  Call,
  NodeRegister,
  NodeTaskContext,
} from "@serial-workbench/plugin-sdk/node";
import { withFileProtocolSession } from "./session.ts";
import {
  receiveXmodem,
  sendXmodem,
  XmodemError,
  type XmodemChannel,
  type XmodemReport,
} from "./xmodem.ts";

export const sendAction = "swb.builtin.file-protocol.xmodem-send";
export const receiveAction = "swb.builtin.file-protocol.xmodem-receive";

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
    throw new Error("XMODEM requires a live stream session and event cursor");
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

async function send(call: Readonly<Call>, task: NodeTaskContext) {
  const size = Number(call.params.blockBytes);
  if (size !== 128 && size !== 1024)
    throw new Error("Invalid XMODEM block size");
  try {
    const result = await onSession(call, task, async (channel) => {
      const file = await task.files.protocol({ kind: "describe" });
      if (file.kind !== "source")
        throw new Error("The task has no file source");
      return sendXmodem(
        channel,
        {
          size: Number(file.length),
          async read(offset, length, signal) {
            signal.throwIfAborted();
            const chunk = await task.files.protocol({
              kind: "read",
              offset: String(offset),
              maxBytes: String(length),
            });
            if (chunk.kind !== "read" || chunk.offset !== String(offset)) {
              throw new Error("The file source returned a different range");
            }
            return Buffer.from(chunk.bytesBase64, "base64");
          },
        },
        {
          blockSize: size,
          signal: task.signal,
          onProgress(confirmed) {
            task.progress.report({
              completed: String(confirmed),
              total: file.length,
              unit: "bytes",
            });
          },
        },
      );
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
      let length = 0;
      let published: string | undefined;
      const result = await receiveXmodem(
        channel,
        {
          maximumBytes: Number(file.maximumBytes),
          ...(typeof expected === "string"
            ? { expectedBytes: Number(expected) }
            : {}),
          async append(bytes, signal) {
            signal.throwIfAborted();
            const result = await task.files.protocol({
              kind: "append",
              offset: String(length),
              bytesBase64: Buffer.from(bytes).toString("base64"),
            });
            if (
              result.kind !== "appended" ||
              result.length !== String(length + bytes.length)
            ) {
              throw new Error(
                "The Host did not confirm the received file bytes",
              );
            }
            length += bytes.length;
          },
          async finish(signal) {
            signal.throwIfAborted();
            const result = await task.files.protocol({
              kind: "publish",
              length: String(length),
            });
            if (
              result.kind !== "published" ||
              result.length !== String(length)
            ) {
              throw new Error(
                "The Host did not confirm the received file publication",
              );
            }
            published = result.fileRef.id;
          },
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

export const register: NodeRegister = (context) => {
  context.actions.register(sendAction, send);
  context.actions.register(receiveAction, receive);
  return () => {};
};
