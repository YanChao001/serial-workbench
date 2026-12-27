import { useEffect, useRef, useState } from "react";
import {
  HIGHLIGHT_BATCH_ROWS,
  HIGHLIGHT_BATCH_UNITS,
  type HighlightRow,
  type StreamHighlightRule,
} from "./stream-highlight";
import { requestStreamHighlights } from "./stream-search-client";

type HighlightState = {
  rules: readonly StreamHighlightRule[];
  rows: ReadonlyMap<string, HighlightRow>;
  invalid: readonly string[];
  failed?: "timeout" | "worker";
};

type Work = {
  controller: AbortController;
  pending: boolean;
  timer?: ReturnType<typeof setTimeout>;
  texts: readonly string[];
  result?: HighlightState;
};

function retainRows(
  cached: HighlightState["rows"] | undefined,
  retained: ReadonlySet<string>,
) {
  const rows = new Map<string, HighlightRow>();
  for (const [text, row] of cached ?? []) {
    if (retained.has(text)) rows.set(text, row);
  }
  return rows;
}

export function useStreamHighlights(
  rules: readonly StreamHighlightRule[],
  texts: readonly string[],
  enabled: boolean,
): HighlightState | undefined {
  const work = useRef<Work | undefined>(undefined);
  const [result, setResult] = useState<HighlightState>();
  useEffect(() => {
    if (!enabled) return;
    const current: Work = {
      controller: new AbortController(),
      pending: false,
      texts: [],
    };
    work.current = current;
    return () => {
      current.controller.abort();
      clearTimeout(current.timer);
      work.current = undefined;
    };
  }, [enabled, rules]);

  useEffect(() => {
    const current = work.current;
    if (!current) return;
    current.texts = texts;
    function schedule(active: Work) {
      if (active.pending || active.result?.failed) return;
      active.pending = true;
      active.timer = setTimeout(() => void run(active), 80);
    }

    async function run(active: Work) {
      const { signal } = active.controller;
      let units = 0;
      const batch = new Set<string>();
      const oversized = new Set<string>();
      // New data has priority. Exact strings can reuse ranges as rows move after eviction.
      const requestedTexts = active.texts;
      for (const text of requestedTexts) {
        if (!text || active.result?.rows.has(text) || batch.has(text)) continue;
        if (text.length > HIGHLIGHT_BATCH_UNITS) {
          oversized.add(text);
          continue;
        }
        if (
          batch.size === HIGHLIGHT_BATCH_ROWS ||
          units + text.length > HIGHLIGHT_BATCH_UNITS
        )
          break;
        batch.add(text);
        units += text.length;
      }
      if (!batch.size && !oversized.size && active.result) {
        const { rows } = active.result;
        const retained = new Set(active.texts);
        retained.delete("");
        if (rows.size > retained.size) {
          active.result = {
            ...active.result,
            rows: retainRows(rows, retained),
          };
          setResult(active.result);
        }
        active.pending = false;
        return;
      }

      const input = [...batch];
      try {
        const next = await requestStreamHighlights(
          { mode: "highlight", texts: input, rules },
          signal,
        );
        if (signal.aborted) return;
        const retained = new Set(active.texts);
        const rows = retainRows(active.result?.rows, retained);
        const limited: HighlightRow = { ranges: [], limited: true };
        for (const text of oversized)
          if (retained.has(text)) rows.set(text, limited);
        for (const [index, text] of input.entries()) {
          if (retained.has(text))
            rows.set(text, next.rejected ? limited : next.rows[index]!);
        }
        active.result = { rules, rows, invalid: next.invalid };
      } catch (error) {
        if (signal.aborted) return;
        active.result = {
          rules,
          rows: active.result?.rows ?? new Map(),
          invalid: active.result?.invalid ?? [],
          failed:
            error instanceof Error && error.message === "SEARCH_TIMEOUT"
              ? "timeout"
              : "worker",
        };
      }
      active.pending = false;
      setResult(active.result);
      // 无正文时也会异步校验规则，等待期间收到的首行不能等下一次收数才着色。
      if (batch.size || active.texts !== requestedTexts) schedule(active);
    }
    schedule(current);
  }, [enabled, rules, texts]);

  return enabled && result?.rules === rules ? result : undefined;
}
