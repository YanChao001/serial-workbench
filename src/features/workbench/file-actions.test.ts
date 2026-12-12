import { expect, it, vi } from "vitest";
import {
  createWorkbenchFileActions,
  type FileActionHost,
} from "./file-actions";
import { operation, session } from "./test-fixtures";
function port(): FileActionHost {
  return {
    state: {
      status: "ready",
      error: null,
      catalog: [],
      devicesStale: false,
      devices: [
        {
          deviceId: "device",
          hostId: "host",
          systemName: "Virtual",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          capabilities: session().capabilities,
        },
      ],
      sessions: [session()],
      operations: [],
      operationSummaries: [],
      operationSummariesReady: true,
      streams: new Map(),
    },
    pickFile: vi.fn().mockResolvedValue({
      reference: {
        hostId: "host",
        kind: "file",
        id: "source",
        revision: "3",
      },
      name: "payload.bin",
      length: "9007199254740999",
      mime: "application/octet-stream",
    }),
    invoke: vi.fn().mockResolvedValue(operation()),
  };
}
it("sends the explicitly selected fixed file revision with exact length and session epoch", async () => {
  const host = port(),
    actions = createWorkbenchFileActions(() => host),
    signal = new AbortController().signal;
  await actions.send("session", signal);
  expect(host.pickFile).toHaveBeenCalledWith("source", signal);
  expect(host.invoke).toHaveBeenCalledWith(
    {
      actionId: "transfer.file",
      target: {
        hostId: "host",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      },
      executionMode: "independent",
      params: {
        sourceRef: {
          hostId: "host",
          kind: "file",
          id: "source",
          revision: "3",
        },
        offset: "0",
        length: "9007199254740999",
        chunkBytes: "4096",
        bytesPerSecond: "1048576",
        interChunkMs: "0",
        writeWaitMs: "1356",
      },
    },
    signal,
  );
});
it("uses the native LAN handoff and the current serial pacing without local file registration", async () => {
  const host = port();
  host.connection = {
    generation: "6",
    lanRoute: { hostId: "host", address: "127.0.0.1:20000" },
  } as FileActionHost["connection"];
  const choose = vi
    .fn()
    .mockResolvedValue({ ticket: "4", name: "payload.bin", length: "4097" });
  const send = vi.fn().mockResolvedValue(operation());
  const release = vi.fn().mockResolvedValue(undefined);
  host.lanFileTransfer = { choose, send, release, readSample: vi.fn() };
  const actions = createWorkbenchFileActions(() => host);
  const signal = new AbortController().signal;

  await actions.send("session", signal);

  expect(choose).toHaveBeenCalledExactlyOnceWith(
    {
      hostId: "host",
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
    signal,
  );
  expect(send).toHaveBeenCalledExactlyOnceWith(
    "4",
    {
      offset: "0",
      length: "4097",
      chunkBytes: "4096",
      bytesPerSecond: "1048576",
      interChunkMs: "0",
      writeWaitMs: "1356",
    },
    signal,
  );
  expect(release).toHaveBeenCalledExactlyOnceWith("4");
  expect(host.pickFile).not.toHaveBeenCalled();
  expect(host.invoke).not.toHaveBeenCalled();
});

it("leaves a LAN source unsubmitted after cancellation or session replacement", async () => {
  const host = port();
  host.connection = {
    generation: "6",
    lanRoute: { hostId: "host", address: "127.0.0.1:20000" },
  } as FileActionHost["connection"];
  const controller = new AbortController();
  const source = { ticket: "4", name: "payload.bin", length: "5" };
  const choose = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockImplementationOnce(async () => {
      controller.abort();
      return source;
    })
    .mockImplementationOnce(async () => {
      host.state = {
        ...host.state,
        sessions: [{ ...session(), readOnly: true }],
      };
      return source;
    })
    .mockImplementationOnce(async () => {
      host.state = {
        ...host.state,
        sessions: [{ ...session(), sessionEpoch: "2" }],
      };
      return source;
    });
  const send = vi.fn();
  const release = vi.fn().mockResolvedValue(undefined);
  host.lanFileTransfer = { choose, send, release, readSample: vi.fn() };
  const actions = createWorkbenchFileActions(() => host);

  await actions.send("session");
  await expect(
    actions.send("session", controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  await expect(actions.send("session")).rejects.toMatchObject({
    code: "READ_ONLY",
  });
  host.state = { ...host.state, sessions: [session()] };
  await expect(actions.send("session")).rejects.toThrow("EPOCH_MISMATCH");
  expect(send).not.toHaveBeenCalled();
  expect(release.mock.calls).toEqual([["4"], ["4"], ["4"]]);
});

it.each([
  [{ readOnly: true }, "READ_ONLY"],
  [{ txGate: "control_unknown" }, "CONTROL_UNKNOWN"],
  [{ txGate: "configuration_pending" }, "CONFIGURATION_PENDING"],
] as const)(
  "rechecks %s before and after picking a file for immediate TX",
  async (change, code) => {
    const host = port();
    const actions = createWorkbenchFileActions(() => host);
    const selected = await host.pickFile("source");
    const pick = vi
      .mocked(host.pickFile)
      .mockClear()
      .mockImplementation(async () => {
        host.state = { ...host.state, sessions: [{ ...session(), ...change }] };
        return selected;
      });
    await expect(actions.send("session")).rejects.toMatchObject({ code });
    await expect(actions.send("session")).rejects.toMatchObject({ code });
    expect(pick).toHaveBeenCalledOnce();
    expect(host.invoke).not.toHaveBeenCalled();
  },
);

it("captures to the chosen target with a real session reference and never starts after chooser cancellation", async () => {
  const host = port(),
    actions = createWorkbenchFileActions(() => host);
  await actions.capture("session");
  expect(host.pickFile).toHaveBeenCalledWith(
    "captureTarget",
    undefined,
    "session",
  );
  expect(host.invoke).toHaveBeenCalledWith(
    expect.objectContaining({
      actionId: "capture.start",
      target: { hostId: "host", kind: "file", id: "source" },
      executionMode: "independent",
      params: {
        targetRef: {
          hostId: "host",
          kind: "file",
          id: "source",
          revision: "3",
        },
        sessionRefs: [
          {
            hostId: "host",
            kind: "session",
            id: "session",
            sessionId: "session",
            sessionEpoch: "1",
          },
        ],
        mode: "raw",
        overflowPolicy: "stop",
        writeMode: "create_new",
      },
    }),
    undefined,
  );
  vi.mocked(host.invoke).mockClear();
  vi.mocked(host.pickFile).mockResolvedValue(null);
  await actions.send("session");
  expect(host.invoke).not.toHaveBeenCalled();
});
it("does not send after an abort or a new session epoch while the picker was open", async () => {
  const host = port(),
    actions = createWorkbenchFileActions(() => host),
    controller = new AbortController();
  const selected = await host.pickFile("source");
  vi.mocked(host.pickFile).mockImplementation(async () => {
    controller.abort();
    return selected;
  });
  await expect(
    actions.send("session", controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  vi.mocked(host.pickFile).mockImplementation(async () => {
    host.state = {
      ...host.state,
      sessions: [{ ...session(), sessionEpoch: "2" }],
    };
    return selected;
  });
  await expect(actions.send("session")).rejects.toThrow("EPOCH_MISMATCH");
  expect(host.invoke).not.toHaveBeenCalled();
});
it("opens replay only from the captureSource directory picker", async () => {
  const host = port();
  const actions = createWorkbenchFileActions(() => host);
  await actions.replay();
  expect(host.pickFile).toHaveBeenCalledWith("captureSource", undefined);
  expect(host.invoke).toHaveBeenCalledWith(
    {
      actionId: "replay.open",
      target: { hostId: "host", kind: "file", id: "source" },
      params: {
        captureRef: {
          hostId: "host",
          kind: "file",
          id: "source",
          revision: "3",
        },
        mode: "original_timing",
      },
      executionMode: "independent",
    },
    undefined,
  );
});
