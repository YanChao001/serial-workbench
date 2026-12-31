import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type {
  NodeMarketPackage,
  NodeMarketSearchResult,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { hostSearchNodeMarket } from "@/lib/tauri";

export const MARKET_QUERY_LIMIT = 256;

export function usePluginMarketSearch(generation: string) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [text, setText] = useState("");
  // 提交前去掉首尾空白。Host 按 Unicode 码点计数，浏览器的 maxlength 按 UTF-16 计数。
  const query = text.trim();
  const tooLong =
    query.length > MARKET_QUERY_LIMIT * 2 ||
    (query.length > MARKET_QUERY_LIMIT &&
      Array.from(query).length > MARKET_QUERY_LIMIT);
  const [page, setPage] = useState<NodeMarketSearchResult>();
  const [openId, setOpenId] = useState<string>();
  // 续页复用原包对象。版本只属于当前查询中的这份包，不跨目录或重新搜索。
  const [versions, setVersions] = useState<
    ReadonlyMap<NodeMarketPackage, string>
  >(() => new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const pending = useRef<AbortController | null>(null);

  function chooseVersion(item: NodeMarketPackage, version: string) {
    setVersions((previous) =>
      previous.get(item) === version
        ? previous
        : new Map(previous).set(item, version),
    );
  }
  function clearResults() {
    setPage(undefined);
    setOpenId(undefined);
    setVersions(new Map());
  }
  // 页面隐藏后仍保留已读目录。放弃本次等待，返回时只允许用户手动续读。
  const stopWaiting = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setLoading(false);
  }, []);
  useLayoutEffect(() => stopWaiting, [stopWaiting]);

  function updateText(value: string) {
    setText(value);
    // Host 只接收去除首尾空白后的查询。等价输入保留已选版本和在途分页。
    if (value.trim() === query) return;
    stopWaiting();
    clearResults();
    setError(null);
  }

  async function search(continuation?: NodeMarketSearchResult) {
    const after = continuation?.nextAfter;
    // 改词时 updateText 会放弃旧查询。同一查询在等待时不重复请求。
    if (tooLong || pending.current || (continuation && !after)) return;
    const waiting = new AbortController();
    pending.current = waiting;
    setLoading(true);
    setError(null);
    if (!continuation) clearResults();
    try {
      const read = await hostSearchNodeMarket(
        generation,
        continuation && after
          ? { text: query, after, catalogDigest: continuation.catalogDigest }
          : { text: query },
      );
      if (waiting.signal.aborted) return;
      if (continuation && read.catalogDigest !== continuation.catalogDigest) {
        throw new HostRequestError({
          code: "REVISION_CONFLICT",
          message: "Market catalog changed",
          retryable: true,
        });
      }
      setPage(
        continuation
          ? { ...read, packages: [...continuation.packages, ...read.packages] }
          : read,
      );
    } catch (reason) {
      if (!waiting.signal.aborted) {
        if (
          reason instanceof HostRequestError &&
          (reason.code === "REVISION_CONFLICT" ||
            reason.code === "INTEGRITY_FAILED" ||
            reason.code === "INVALID_ARGUMENT")
        ) {
          clearResults();
        }
        setError(reason);
      }
    } finally {
      if (pending.current === waiting) {
        pending.current = null;
        setLoading(false);
      }
    }
  }

  return {
    inputRef,
    listRef,
    text,
    query,
    tooLong,
    updateText,
    page,
    loading,
    error,
    openId,
    setOpenId,
    versionFor: (item: NodeMarketPackage) =>
      versions.get(item) ?? item.releases[0]?.version,
    chooseVersion,
    search,
  };
}
