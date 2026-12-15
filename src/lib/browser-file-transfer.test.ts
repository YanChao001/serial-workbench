import { expect, it, vi } from "vitest";
import type { Call, RpcRequest, Target } from "@serial-workbench/contracts";
import { operation } from "@/features/workbench/test-fixtures";
import {
  hasPendingBrowserFile,
  hasPendingBrowserSequence,
  recoverBrowserFile,
  sendBrowserFile,
  sendBrowserSequence,
} from "./browser-file-transfer";

const target: Target = {
  hostId: "host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "3",
};
const draft = {
  offset: "1",
  length: "2",
  chunkBytes: "4096",
  bytesPerSecond: "1024",
  interChunkMs: "0",
  writeWaitMs: "1000",
};
function connection(
  request: (value: RpcRequest) => unknown,
  clientId = "browser",
) {
  const attachment = {
    hostId: target.hostId,
    instanceEpoch: "7",
    actorId: "actor",
    clientId,
  };
  return {
    attachment,
    transport: {
      request: async (requestValue: RpcRequest) => request(requestValue),
    },
    buildCall(
      actionId: string,
      target: Target,
      params: Call["params"] = {},
      options: Partial<Call> = {},
    ): Call {
      return {
        protocolVersion: "1.0",
        hostId: attachment.hostId,
        actorId: attachment.actorId,
        instanceEpoch: attachment.instanceEpoch,
        requestId: "12345678-1234-4abc-8000-0123456789ab",
        requestContext: "context",
        actionId,
        params,
        target,
        revealTarget: { pageId: "workbench" },
        ...options,
      };
    },
  };
}
const success = (result: unknown) => ({ ok: true, result });
function receipt(call: Call) {
  return success({
    operation: {
      ...operation("browser-file-operation"),
      requestId: call.requestId,
      actorId: call.actorId,
      target: call.target,
      actionId: call.actionId,
      executionMode: "independent",
      state: "queued",
    },
  });
}
function fileReply(total: number, received: number, sealed = false) {
  return success({
    uploadId: "upload",
    totalBytes: String(total),
    receivedBytes: String(received),
    ...(sealed ? { sealedFingerprint: "a".repeat(64) } : {}),
  });
}

it("seals one upload for two file slots and checks a lost sequence reply with the same envelope", async () => {
  const readCursor = vi.fn(async () => "41");
  let submitted = false;
  const request = vi.fn((value: RpcRequest) => {
    if (value.method !== "browser.fileHandoff") throw Error(value.method);
    const params = value.params;
    if (params.kind === "begin") return fileReply(5, 0);
    if (params.kind === "append") return fileReply(5, 5);
    if (params.kind === "seal") return fileReply(5, 5, true);
    if (params.kind === "discard") return success({ closed: true });
    if (params.kind !== "submitSequence") throw Error(params.kind);
    if (!submitted) {
      submitted = true;
      throw Error("Disconnected during reply");
    }
    return receipt(params.call);
  });
  const sender = connection(request, "sequence-browser");
  const draft = {
    definition: '{"version":2,"steps":[]}',
    files: [
      { input: "one", file: new File([Uint8Array.of(0, 1)], "one.bin") },
      { input: "two", file: new File([Uint8Array.of(2, 3, 255)], "two.bin") },
    ],
    readCursor,
  };
  const conflict = { code: "FILE_PROTOCOL_CONFLICT" };
  await expect(
    sendBrowserSequence(
      sender,
      target,
      {
        ...draft,
        readCursor: async () => {
          throw conflict;
        },
      },
      vi.fn(),
      new AbortController().signal,
    ),
  ).rejects.toEqual(conflict);
  expect(hasPendingBrowserSequence(sender, target)).toBe(false);
  expect(
    request.mock.calls.flatMap(([call]) =>
      call.method === "browser.fileHandoff" ? [call.params.kind] : [],
    ),
  ).toEqual(["begin", "append", "seal", "discard"]);
  request.mockClear();
  await expect(
    sendBrowserSequence(
      sender,
      target,
      draft,
      vi.fn(),
      new AbortController().signal,
    ),
  ).rejects.toThrow("Disconnected during reply");
  expect(hasPendingBrowserSequence(sender, target)).toBe(true);
  expect(
    hasPendingBrowserSequence(sender, { ...target, sessionEpoch: "4" }),
  ).toBe(false);
  expect(hasPendingBrowserFile(sender, target)).toBe(false);
  const reopened = { ...target, sessionEpoch: "4" };
  await expect(
    sendBrowserSequence(
      sender,
      reopened,
      draft,
      vi.fn(),
      new AbortController().signal,
    ),
  ).resolves.toMatchObject({ target: reopened });
  expect(hasPendingBrowserSequence(sender, target)).toBe(true);
  expect(
    await recoverBrowserFile(sender, target, "submitSequence"),
  ).toMatchObject({
    actionId: "swb.builtin.automation.sequence",
    target,
  });
  expect(hasPendingBrowserSequence(sender, target)).toBe(false);
  expect(readCursor).toHaveBeenCalledTimes(2);
  const frames = request.mock.calls.flatMap(([call]) =>
    call.method === "browser.fileHandoff" ? [call.params] : [],
  );
  expect(frames.map(({ kind }) => kind)).toEqual([
    "begin",
    "append",
    "seal",
    "submitSequence",
    "discard",
    "begin",
    "append",
    "seal",
    "submitSequence",
    "discard",
    "submitSequence",
  ]);
  expect(frames[1]).toMatchObject({ offset: "0", bytesBase64: "AAECA/8=" });
  expect(frames[3]).toEqual(frames[10]);
  expect(frames[3]).toMatchObject({
    call: {
      params: {
        definition: draft.definition,
        startEventSeq: "41",
        fileBindings: [
          { input: "one", sourceRef: { id: "upload:0:2", revision: "1" } },
          { input: "two", sourceRef: { id: "upload:2:3", revision: "1" } },
        ],
      },
    },
  });
});

it("returns the accepted sequence when Host admission wins a local upload cancellation", async () => {
  let finish: ((result: unknown) => void) | undefined;
  let accepted: unknown;
  const request = vi.fn((value: RpcRequest) => {
    if (value.method !== "browser.fileHandoff") throw Error(value.method);
    const params = value.params;
    if (params.kind === "begin") return fileReply(3, 0);
    if (params.kind === "append") return fileReply(3, 3);
    if (params.kind === "seal") return fileReply(3, 3, true);
    if (params.kind === "discard") return success({ closed: true });
    if (params.kind !== "submitSequence") throw Error(params.kind);
    accepted = receipt(params.call);
    return new Promise<unknown>((resolve) => {
      finish = resolve;
    });
  });
  const sender = connection(request, "sequence-cancellation");
  const cancel = new AbortController();
  const pending = sendBrowserSequence(
    sender,
    target,
    {
      definition: '{"version":2,"steps":[]}',
      files: [
        { input: "one", file: new File([Uint8Array.of(0, 1, 2)], "one.bin") },
      ],
      readCursor: async () => "1",
    },
    vi.fn(),
    cancel.signal,
  );
  await vi.waitFor(() => expect(finish).toBeDefined());
  cancel.abort();
  finish?.(accepted);
  await expect(pending).resolves.toMatchObject({
    actionId: "swb.builtin.automation.sequence",
    state: "queued",
  });
  expect(hasPendingBrowserSequence(sender, target)).toBe(false);
  expect(request.mock.calls.at(-1)?.[0]).toMatchObject({
    params: { kind: "discard" },
  });
});

it("uploads bounded blocks and submits the exact selected range using the normal action envelope", async () => {
  const size = 65539;
  const bytes = new Uint8Array(size);
  bytes.set([0, 255, 36, 123]);
  bytes.set([17, 22, 33], 65536);
  const request = vi.fn((value: RpcRequest) => {
    if (value.method !== "browser.fileHandoff") throw Error(value.method);
    const params = value.params;
    if (params.kind === "begin") return fileReply(size, 0);
    if (params.kind === "append")
      return fileReply(
        size,
        Number(params.offset) + atob(params.bytesBase64).length,
      );
    if (params.kind === "seal") return fileReply(size, size, true);
    if (params.kind === "submit") return receipt(params.call);
    throw Error(params.kind);
  });
  const report = vi.fn();
  const browser = connection(request, "browser-first");
  const result = await sendBrowserFile(
    browser,
    target,
    new File([bytes], "source.bin"),
    draft,
    report,
    new AbortController().signal,
    "19",
  );
  expect(result?.requestId).toBe("12345678-1234-4abc-8000-0123456789ab");
  const params = request.mock.calls.map(([request]) =>
    request.method === "browser.fileHandoff" ? request.params : undefined,
  );
  expect(params).toMatchObject([
    { kind: "begin", length: String(size), target },
    {
      kind: "append",
      offset: "0",
      bytesBase64: expect.stringMatching(/^AP8kew/),
    },
    { kind: "append", offset: "65536", bytesBase64: "ERYh" },
    { kind: "seal", uploadId: "upload" },
    {
      kind: "submit",
      uploadId: "upload",
      call: {
        target,
        actionId: "transfer.file",
        executionMode: "independent",
        expectedRevision: "19",
        params: {
          ...draft,
          sourceRef: {
            hostId: "host",
            id: "upload",
            revision: "1",
            kind: "file",
          },
        },
      },
    },
  ]);
  expect(report.mock.calls).toEqual([
    [{ kind: "upload", received: 0, total: size }],
    [{ kind: "upload", received: 65536, total: size }],
    [{ kind: "upload", received: size, total: size }],
    [{ kind: "submitting" }],
  ]);
  expect(hasPendingBrowserFile(browser, target)).toBe(false);
});

it("prevents overlapping uploads from replacing a receipt and releases the slot after failure", async () => {
  let fail!: (reason: Error) => void;
  const request = vi.fn(
    () =>
      new Promise<never>((_, reject) => {
        fail = reject;
      }),
  );
  const sender = connection(request, "overlap");
  const send = () =>
    sendBrowserFile(
      sender,
      target,
      new File(["abc"], "source.bin"),
      draft,
      vi.fn(),
      new AbortController().signal,
    );
  const first = send();
  await expect(send()).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
  expect(request).toHaveBeenCalledTimes(1);
  expect(hasPendingBrowserFile(sender, target)).toBe(false);
  fail(Error("begin failed"));
  await expect(first).rejects.toThrow("begin failed");
  const retry = send();
  expect(request).toHaveBeenCalledTimes(2);
  fail(Error("retry failed"));
  await expect(retry).rejects.toThrow("retry failed");
});

it("retires a late Begin response when the upload has been cancelled", async () => {
  const stop = new AbortController();
  const request = vi.fn((value: RpcRequest) => {
    if (value.method !== "browser.fileHandoff") throw Error(value.method);
    if (value.params.kind === "begin") {
      stop.abort();
      return fileReply(3, 0);
    }
    if (value.params.kind === "discard") return success({ closed: true });
    throw Error(value.params.kind);
  });
  const result = await sendBrowserFile(
    connection(request, "browser-cancelled"),
    target,
    new File(["abc"], "source.bin"),
    draft,
    vi.fn(),
    stop.signal,
  );
  expect(result).toBeNull();
  expect(request.mock.calls.map(([value]) => value.params)).toMatchObject([
    { kind: "begin" },
    { kind: "discard", uploadId: "upload" },
  ]);
});

it("checks the original receipt under the same identity after a response is lost", async () => {
  const disconnected = vi.fn((value: RpcRequest) => {
    if (value.method !== "browser.fileHandoff") throw Error(value.method);
    switch (value.params.kind) {
      case "begin":
        return fileReply(3, 0);
      case "append":
        return fileReply(3, 3);
      case "seal":
        return fileReply(3, 3, true);
      case "submit":
        throw Error("response lost");
      case "discard":
        throw Error("connection closed");
    }
  });
  const original = connection(disconnected);
  await expect(
    sendBrowserFile(
      original,
      target,
      new File(["abc"], "source.bin"),
      draft,
      vi.fn(),
      new AbortController().signal,
    ),
  ).rejects.toThrow("response lost");
  expect(hasPendingBrowserFile(original, target)).toBe(true);
  const foreign = vi.fn();
  await expect(
    recoverBrowserFile(connection(foreign, "other-browser"), target, "submit"),
  ).resolves.toBeNull();
  const next = { ...target, sessionEpoch: "4" };
  expect(hasPendingBrowserFile(original, next)).toBe(false);
  expect(hasPendingBrowserSequence(original, target)).toBe(false);
  expect(
    await recoverBrowserFile(connection(foreign), next, "submit"),
  ).toBeNull();
  expect(
    await recoverBrowserFile(connection(foreign), target, "submitSequence"),
  ).toBeNull();
  expect(foreign).not.toHaveBeenCalled();
  const mismatch = connection((value: RpcRequest) => {
    if (value.method !== "browser.fileHandoff") throw Error(value.method);
    if (value.params.kind === "discard") return success({ closed: true });
    if (value.params.kind === "submit")
      return receipt({ ...value.params.call, target: next });
    throw Error(value.params.kind);
  });
  await expect(recoverBrowserFile(mismatch, target, "submit")).rejects.toThrow(
    "Invalid browser file operation receipt",
  );
  expect(hasPendingBrowserFile(original, target)).toBe(true);

  const reconnected = vi.fn((value: RpcRequest) => {
    if (value.method !== "browser.fileHandoff") throw Error(value.method);
    if (value.params.kind === "discard") return success({ closed: true });
    if (value.params.kind === "submit") return receipt(value.params.call);
    throw Error(value.params.kind);
  });
  await expect(
    recoverBrowserFile(connection(reconnected), target, "submit"),
  ).resolves.toMatchObject({
    requestId: "12345678-1234-4abc-8000-0123456789ab",
  });
  expect(reconnected.mock.calls).toEqual([
    [
      {
        method: "browser.fileHandoff",
        params: { kind: "discard", uploadId: "upload" },
      },
    ],
    disconnected.mock.calls[3],
  ]);
  expect(hasPendingBrowserFile(original, target)).toBe(false);
});
