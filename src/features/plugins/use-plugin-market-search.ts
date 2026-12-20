import { useEffect, useRef, useState } from "react";
import type { NodeMarketSearchResult } from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { hostSearchNodeMarket } from "@/lib/tauri";

export function usePluginMarketSearch(generation: string) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [page, setPage] = useState<NodeMarketSearchResult>();
  const [openId, setOpenId] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function updateText(value: string) {
    pending.current?.abort();
    setText(value);
    setPage(undefined);
    setOpenId(undefined);
    setError(null);
    setLoading(false);
  }

  async function search(continuation?: NodeMarketSearchResult) {
    const after = continuation?.nextAfter;
    if (continuation && !after) return;
    pending.current?.abort();
    const waiting = new AbortController();
    pending.current = waiting;
    setLoading(true);
    setError(null);
    if (!continuation) {
      setPage(undefined);
      setOpenId(undefined);
    }
    const query = text.trim();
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
      if (!waiting.signal.aborted) setLoading(false);
    }
  }

  return {
    inputRef,
    text,
    updateText,
    page,
    loading,
    error,
    openId,
    setOpenId,
    search,
  };
}
