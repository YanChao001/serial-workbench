import type { Call } from "@serial-workbench/contracts";
import type {
  NodeRegister,
  NodeActionHandler,
  TaskStreams,
} from "../../packages/plugin-sdk/src/node";

// Run the shipped handler in the test process. Only the specified stream is available.
export async function runReadOnlyHandler(
  register: NodeRegister,
  kind: "actions" | "parsers",
  call: Pick<
    Call,
    "actionId" | "target" | "params" | "revealTarget" | "instanceEpoch"
  >,
  read?: TaskStreams["read"],
) {
  const unexpected = (): never => {
    throw new Error("Unexpected plugin capability for " + call.actionId);
  };
  const handlers = new Map<string, NodeActionHandler>();
  const collect = (id: string, handler: NodeActionHandler) => {
    handlers.set(id, handler);
  };
  const dispose = await register({
    onDispose: unexpected,
    actions: { register: kind === "actions" ? collect : unexpected },
    parsers: { register: kind === "parsers" ? collect : unexpected },
    queries: { register: unexpected },
    contributions: { register: unexpected },
    configuration: { registerAction: unexpected, registerQuery: unexpected },
    transports: { register: unexpected },
    workers: { runConfirmedScript: unexpected, start: unexpected },
  });
  try {
    const handler = handlers.get(call.actionId);
    if (!handler) throw new Error("Missing handler for " + call.actionId);
    return await handler(
      {
        protocolVersion: "1.0",
        hostId: call.target.hostId,
        actorId: "test",
        requestId: "1",
        requestContext: "test",
        ...call,
      },
      {
        taskContext: "test",
        signal: new AbortController().signal,
        actions: { invokeChild: unexpected },
        operations: { get: unexpected },
        progress: { report: unexpected },
        files: { protocol: unexpected, captureExport: unexpected },
        streams: {
          read: read ?? unexpected,
          followSession: unexpected,
          publishDerived: unexpected,
        },
      },
    );
  } finally {
    await dispose?.();
  }
}
