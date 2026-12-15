import {
  ContractValidationError,
  parseReply,
  type BrowserFileHandoffParams,
  type Call,
  type FileTransferParams,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { sameTarget } from "./host-target";
import { bytesToBase64 } from "./base64";
import type { HostConnection } from "./host-client";

export const BROWSER_FILE_LIMIT = 1024 ** 3;
const chunkSize = 64 * 1024;
type Draft = Omit<FileTransferParams, "sourceRef">;
type Submission = Extract<
  BrowserFileHandoffParams,
  { kind: "submit" | "submitSequence" }
>;
export type BrowserFileProgress =
  { kind: "upload"; received: number; total: number } | { kind: "submitting" };

type BrowserFileConnection = Pick<HostConnection, "buildCall"> & {
  attachment: Pick<
    HostConnection["attachment"],
    "hostId" | "instanceEpoch" | "actorId" | "clientId"
  >;
  transport: Pick<HostConnection["transport"], "request">;
};
type Pending = { key: string; submission: Submission };
const pending = new Map<string, Pending>();
const uploading = new Set<string>();

function handoffKey(
  connection: BrowserFileConnection,
  target: Target,
  kind: Submission["kind"],
) {
  const { clientId, hostId, instanceEpoch, actorId } = connection.attachment;
  return JSON.stringify([
    clientId,
    hostId,
    instanceEpoch,
    actorId,
    kind,
    [
      target.hostId,
      target.kind,
      target.id,
      target.sessionId,
      target.sessionEpoch,
    ],
  ]);
}

export function hasPendingBrowserFile(
  connection: BrowserFileConnection,
  target: Target,
) {
  return pending.has(handoffKey(connection, target, "submit"));
}

export function hasPendingBrowserSequence(
  connection: BrowserFileConnection,
  target: Target,
) {
  return pending.has(handoffKey(connection, target, "submitSequence"));
}

async function request(
  connection: BrowserFileConnection,
  params: BrowserFileHandoffParams,
) {
  return parseReply(
    await connection.transport.request({
      method: "browser.fileHandoff",
      params,
    }),
  );
}

async function progress(
  connection: BrowserFileConnection,
  params: BrowserFileHandoffParams,
  total: number,
  received: number,
) {
  const reply = await request(connection, params);
  if (!reply.ok) throw new HostRequestError(reply.error);
  const result = reply.result;
  if (
    !("uploadId" in result) ||
    result.totalBytes !== String(total) ||
    result.receivedBytes !== String(received) ||
    ("uploadId" in params && result.uploadId !== params.uploadId)
  ) {
    throw new ContractValidationError("Invalid browser file progress");
  }
  return result;
}

async function discard(connection: BrowserFileConnection, uploadId: string) {
  const reply = await request(connection, { kind: "discard", uploadId });
  if (!reply.ok) throw new HostRequestError(reply.error);
  if (!("closed" in reply.result) || !reply.result.closed)
    throw new ContractValidationError("Invalid browser file discard receipt");
}

async function submit(
  connection: BrowserFileConnection,
  owner: Pending,
  recovering = false,
) {
  const reply = await request(connection, owner.submission);
  if (!reply.ok) {
    if (
      pending.get(owner.key) === owner &&
      (!recovering || reply.error.code === "NOT_FOUND")
    )
      pending.delete(owner.key);
    throw new HostRequestError(reply.error);
  }
  const { call } = owner.submission;
  if (
    !("operation" in reply.result) ||
    reply.result.operation.requestId !== call.requestId ||
    reply.result.operation.actionId !== call.actionId ||
    reply.result.operation.executionHostId !== call.target.hostId ||
    !sameTarget(reply.result.operation.target, call.target)
  ) {
    throw new ContractValidationError("Invalid browser file operation receipt");
  }
  if (pending.get(owner.key) === owner) pending.delete(owner.key);
  return reply.result.operation;
}

export async function recoverBrowserFile(
  connection: BrowserFileConnection,
  target: Target,
  kind: Submission["kind"],
) {
  const owner = pending.get(handoffKey(connection, target, kind));
  if (!owner) return null;
  // 先移除连接上可能尚未交接的源，复用请求号只会取回已接纳的操作。
  await discard(connection, owner.submission.uploadId);
  try {
    return await submit(connection, owner, true);
  } catch (error) {
    if (error instanceof HostRequestError && error.code === "NOT_FOUND")
      return null;
    throw error;
  }
}

async function sendBrowserUpload(
  connection: BrowserFileConnection,
  target: Target,
  file: Blob,
  report: (progress: BrowserFileProgress) => void,
  signal: AbortSignal,
  ownerKey: string,
  prepare: (uploadId: string) => Submission | Promise<Submission>,
): Promise<Operation | null> {
  if (uploading.has(ownerKey) || pending.has(ownerKey))
    throw new HostRequestError({
      code: "REQUEST_CONFLICT",
      message: "Check the previous browser file submission first",
      retryable: false,
    });
  if (file.size < 1 || file.size > BROWSER_FILE_LIMIT)
    throw new HostRequestError({
      code: "LIMIT_EXCEEDED",
      message: "Browser file size is outside the transfer limit",
      retryable: false,
    });
  let uploadId: string | undefined;
  let cleanup: Promise<void> | undefined;
  function retire() {
    if (uploadId && !cleanup) {
      cleanup = discard(connection, uploadId);
      void cleanup.catch(() => {});
    }
  }
  let accepted = false;
  let submitted = false;
  signal.throwIfAborted();
  signal.addEventListener("abort", retire, { once: true });
  uploading.add(ownerKey);
  try {
    report({ kind: "upload", received: 0, total: file.size });
    // 即使等待者关闭，也要拿到迟到的上传标识来释放 Host 暂存。
    const opened = await progress(
      connection,
      { kind: "begin", target, length: String(file.size) },
      file.size,
      0,
    );
    uploadId = opened.uploadId;
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      signal.throwIfAborted();
      const end = Math.min(offset + chunkSize, file.size);
      const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      signal.throwIfAborted();
      await progress(
        connection,
        {
          kind: "append",
          uploadId,
          offset: String(offset),
          bytesBase64: bytesToBase64(bytes),
        },
        file.size,
        end,
      );
      if (!signal.aborted)
        report({ kind: "upload", received: end, total: file.size });
    }
    signal.throwIfAborted();
    const sealed = await progress(
      connection,
      { kind: "seal", uploadId },
      file.size,
      file.size,
    );
    if (!sealed.sealedFingerprint)
      throw new ContractValidationError(
        "Missing sealed browser file fingerprint",
      );
    signal.throwIfAborted();
    const submission = await prepare(uploadId);
    signal.throwIfAborted();
    const owner: Pending = {
      key: ownerKey,
      submission,
    };
    pending.set(ownerKey, owner);
    submitted = true;
    report({ kind: "submitting" });
    const operation = await submit(connection, owner);
    accepted = true;
    return operation;
  } catch (error) {
    if (signal.aborted && !submitted) {
      retire();
      await cleanup;
      return null;
    }
    if (
      signal.aborted &&
      error instanceof HostRequestError &&
      error.code === "NOT_FOUND"
    ) {
      await cleanup;
      return null;
    }
    throw error;
  } finally {
    uploading.delete(ownerKey);
    signal.removeEventListener("abort", retire);
    if (!accepted) {
      retire();
      await cleanup?.catch(() => {});
    }
  }
}

export function sendBrowserFile(
  connection: BrowserFileConnection,
  target: Target,
  file: File,
  draft: Draft,
  report: (progress: BrowserFileProgress) => void,
  signal: AbortSignal,
  expectedRevision?: string,
) {
  return sendBrowserUpload(
    connection,
    target,
    file,
    report,
    signal,
    handoffKey(connection, target, "submit"),
    (uploadId) => {
      const call: Call = connection.buildCall(
        "transfer.file",
        target,
        {
          ...draft,
          sourceRef: {
            hostId: target.hostId,
            kind: "file",
            id: uploadId,
            revision: "1",
          },
        },
        { executionMode: "independent", expectedRevision },
      );
      return { kind: "submit", uploadId, call };
    },
  );
}

export type BrowserSequenceDraft = {
  definition: string;
  files: readonly { input: string; file: File }[];
  readCursor: (signal: AbortSignal) => Promise<string>;
};

export function sendBrowserSequence(
  connection: BrowserFileConnection,
  target: Target,
  draft: BrowserSequenceDraft,
  report: (progress: BrowserFileProgress) => void,
  signal: AbortSignal,
) {
  const combined = new Blob(draft.files.map(({ file }) => file));
  return sendBrowserUpload(
    connection,
    target,
    combined,
    report,
    signal,
    handoffKey(connection, target, "submitSequence"),
    async (uploadId) => {
      let offset = 0;
      const fileBindings = draft.files.map(({ input, file }) => {
        const id = `${uploadId}:${offset}:${file.size}`;
        offset += file.size;
        return {
          input,
          sourceRef: { hostId: target.hostId, kind: "file", id, revision: "1" },
        };
      });
      const startEventSeq = await draft.readCursor(signal);
      const call = connection.buildCall(
        "swb.builtin.automation.sequence",
        target,
        {
          definition: draft.definition,
          startEventSeq,
          fileBindings,
        },
        { executionMode: "independent" },
      );
      return { kind: "submitSequence", uploadId, call };
    },
  );
}
