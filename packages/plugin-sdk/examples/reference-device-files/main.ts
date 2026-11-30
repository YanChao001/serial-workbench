import { setTimeout as delay } from "node:timers/promises";
import type {
  Call,
  NodeRegister,
  NodeTaskContext,
  QueryValue,
} from "@serial-workbench/plugin-sdk/node";
import {
  type Session,
  withFileProtocolSession,
} from "../reference-file-protocol/session.ts";
import {
  createMicroPythonFile,
  deleteMicroPythonFile,
  listMicroPythonDirectory,
  readMicroPythonFile,
} from "./micropython.ts";

export const listDeviceDirectory =
  "swb.reference.device-files.micropython.list";
export const readDeviceFile = "swb.reference.device-files.micropython.read";
export const createDeviceFile = "swb.reference.device-files.micropython.create";
export const deleteDeviceFile = "swb.reference.device-files.micropython.delete";

export function withHostCapacity(task: NodeTaskContext): NodeTaskContext {
  const budgetMs = 2000;
  async function request<T>(invoke: () => Promise<T>): Promise<T> {
    const deadline = performance.now() + budgetMs;
    for (;;) {
      task.signal.throwIfAborted();
      try {
        return await invoke();
      } catch (error: unknown) {
        const remaining = deadline - performance.now();
        if (
          typeof error !== "object" ||
          error === null ||
          !("code" in error) ||
          error.code !== "HOST_BUSY" ||
          remaining <= 0
        )
          throw error;
        await delay(Math.min(25, remaining), undefined, {
          signal: task.signal,
        });
        if (performance.now() >= deadline) throw error;
      }
    }
  }
  return {
    ...task,
    actions: {
      // 接纳未确认时，SDK 保留原先的子键并要求传入同一意图。
      invokeChild: (intent) => request(() => task.actions.invokeChild(intent)),
    },
    operations: {
      get: (selector) => request(() => task.operations.get(selector)),
    },
    streams: {
      ...task.streams,
      read: (params) => request(() => task.streams.read(params)),
    },
  };
}

async function currentInput(
  task: NodeTaskContext,
  session: Session,
  after: string,
) {
  let startEventSeq = after;
  for (let count = 0; count < 8; count++) {
    task.signal.throwIfAborted();
    const page = await task.streams.read({
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
      startEventSeq,
      maxEvents: "32",
      maxBytes: "65536",
    });
    if (
      page.events.some(
        ({ kind }) =>
          kind === "gap" ||
          kind === "configuration_boundary" ||
          kind === "tx_intent" ||
          kind === "tx" ||
          kind === "control",
      )
    ) {
      throw new Error("MicroPython console changed before the file request");
    }
    if (!page.hasMore) return page.nextEventSeq;
    if (page.nextEventSeq === startEventSeq) break;
    startEventSeq = page.nextEventSeq;
  }
  throw new Error("MicroPython console is still producing output");
}

async function run(
  call: Readonly<Call>,
  task: NodeTaskContext,
): Promise<QueryValue> {
  const { target } = call;
  const {
    idleConfirmed,
    path,
    startEventSeq,
    ordinal,
    limit,
    offset,
    length,
    bytesBase64,
    confirmedPath,
    soleWriterConfirmed,
  } = call.params;
  if (
    target.kind !== "session" ||
    !target.sessionId ||
    !target.sessionEpoch ||
    idleConfirmed !== true ||
    typeof path !== "string" ||
    typeof startEventSeq !== "string" ||
    !/^[1-9][0-9]{0,19}$/u.test(startEventSeq)
  )
    throw new Error(
      "MicroPython file access requires a confirmed idle console and a stream cursor",
    );
  if (
    call.actionId === deleteDeviceFile &&
    (path === "/" || confirmedPath !== path || soleWriterConfirmed !== true)
  )
    throw new Error(
      "Confirm the named file and stop other device file writers before deleting",
    );
  const session: Session = {
    ...target,
    kind: target.kind,
    sessionId: target.sessionId,
    sessionEpoch: target.sessionEpoch,
  };
  const fileTask = withHostCapacity(task);
  return withFileProtocolSession(
    fileTask,
    session,
    () => currentInput(fileTask, session, startEventSeq),
    async (channel): Promise<QueryValue> => {
      if (
        call.actionId === listDeviceDirectory &&
        typeof ordinal === "number" &&
        typeof limit === "number"
      )
        return listMicroPythonDirectory(
          channel,
          task.signal,
          path,
          ordinal,
          limit,
        );
      if (
        call.actionId === readDeviceFile &&
        typeof offset === "number" &&
        typeof length === "number"
      )
        return readMicroPythonFile(channel, task.signal, path, offset, length);
      if (call.actionId === createDeviceFile && typeof bytesBase64 === "string")
        return createMicroPythonFile(channel, task.signal, path, bytesBase64);
      if (call.actionId === deleteDeviceFile)
        return deleteMicroPythonFile(channel, task.signal, path);
      throw new Error("Invalid MicroPython file request");
    },
    call.expectedRevision,
  );
}

export const register: NodeRegister = (context) => {
  context.actions.register(listDeviceDirectory, run);
  context.actions.register(readDeviceFile, run);
  context.actions.register(createDeviceFile, run);
  context.actions.register(deleteDeviceFile, run);
  return () => undefined;
};
