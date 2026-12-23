import type { ClientStateSnapshot, ClientWindowState } from "@/lib/tauri";
import { sameDrafts } from "./draft-store";

export type ClientDraftPort = {
  read(): Promise<ClientStateSnapshot>;
  save(
    state: ClientWindowState,
    expectedRevision: string,
  ): Promise<ClientStateSnapshot>;
};
export type ClientDraftStore = ReturnType<typeof createClientDraftStore>;
function wait<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
    if (signal.aborted) abort();
  });
}
export function createClientDraftStore(port: ClientDraftPort) {
  let current: { revision: string; drafts: Record<string, string> } | undefined;
  let initialRead: Promise<Record<string, string>> | undefined;
  function remember(snapshot: ClientStateSnapshot) {
    if (!current || BigInt(snapshot.revision) >= BigInt(current.revision))
      current = {
        revision: snapshot.revision,
        drafts: { ...snapshot.state.drafts },
      };
    return { ...current.drafts };
  }
  async function readState(signal?: AbortSignal) {
    signal?.throwIfAborted();
    const snapshot = await wait(port.read(), signal);
    if (snapshot.formatVersion !== "0.1") throw new Error("FUTURE_FORMAT");
    return snapshot;
  }
  let writes = Promise.resolve();
  async function persist(drafts: Record<string, string>, signal?: AbortSignal) {
    let expected = current?.drafts;
    for (let attempt = 0; ; attempt++) {
      const base = await readState(signal);
      signal?.throwIfAborted();
      // 偏好、图库与草稿共用 revision。只能合并未改动本窗口草稿的更新。
      expected ??= base.state.drafts;
      if (!sameDrafts(base.state.drafts, expected)) {
        if (!sameDrafts(base.state.drafts, drafts)) throw { code: "CONFLICT" };
        remember(base);
        return;
      }
      try {
        const saved = await port.save({ ...base.state, drafts }, base.revision);
        if (saved.formatVersion !== "0.1") throw new Error("FUTURE_FORMAT");
        remember(saved);
        return;
      } catch (error) {
        if (
          attempt >= 2 ||
          typeof error !== "object" ||
          error === null ||
          !("code" in error) ||
          error.code !== "CONFLICT"
        )
          throw error;
      }
    }
  }
  return {
    getSnapshot(): Record<string, string> | undefined {
      return current && { ...current.drafts };
    },
    async read(signal?: AbortSignal): Promise<Record<string, string>> {
      signal?.throwIfAborted();
      if (current) return { ...current.drafts };
      if (!initialRead)
        initialRead = readState()
          .then(remember)
          .finally(() => {
            initialRead = undefined;
          });
      return { ...(await wait(initialRead, signal)) };
    },
    async save(
      drafts: Readonly<Record<string, string>>,
      signal?: AbortSignal,
      track?: (
        submitted: Readonly<Record<string, string>>,
        receipt: Promise<void>,
      ) => Promise<void>,
    ): Promise<void> {
      signal?.throwIfAborted();
      const submitted = { ...drafts };
      // 停止等待不会撤销在途写入。下一笔必须等真实回执，单次失败不阻塞后续保存。
      const saved = writes.then(() => persist(submitted, signal));
      writes = saved.catch(() => {});
      return wait(track ? track(submitted, saved) : saved, signal);
    },
  };
}
