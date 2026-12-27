import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { NodeMarketSearchResult } from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { hostSearchNodeMarket } from "@/lib/tauri";

export const MARKET_QUERY_LIMIT = 256;

export function usePluginMarketSearch(generation: string) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  // 提交前去掉首尾空白。Host 按 Unicode 码点计数，浏览器的 maxlength 按 UTF-16 计数。
  const query = text.trim();
  const tooLong =
    query.length > MARKET_QUERY_LIMIT * 2 ||
    (query.length > MARKET_QUERY_LIMIT &&
      Array.from(query).length > MARKET_QUERY_LIMIT);
  const [page, setPage] = useState<NodeMarketSearchResult>();
  const [openId, setOpenId] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const pending = useRef<AbortController | null>(null);
  // 页面隐藏后仍保留已读目录。放弃本次等待，返回时只允许用户手动续读。
  const stopWaiting = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setLoading(false);
  }, []);
  useLayoutEffect(() => stopWaiting, [stopWaiting]);

  function updateText(value: string) {
    stopWaiting();
    setText(value);
    setPage(undefined);
    setOpenId(undefined);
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
    if (!continuation) {
      setPage(undefined);
      setOpenId(undefined);
    }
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
          setPage(undefined);
          setOpenId(undefined);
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
    text,
    query,
    tooLong,
    updateText,
    page,
    loading,
    error,
    openId,
    setOpenId,
    search,
  };
}
