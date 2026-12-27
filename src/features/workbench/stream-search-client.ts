import {
  findStreamHighlights,
  type StreamHighlightRequest,
  type StreamHighlightResult,
} from "./stream-highlight";
import type { StreamItem } from "@serial-workbench/contracts";
import { projectStreamItems } from "./stream-model";
import {
  findAnsiMatches,
  type AnsiSearchRequest,
  type AnsiSearchResult,
} from "./ansi-search";
import {
  prepareStreamSearchEncoding,
  searchStream,
  sourceInSearchDirection,
  withinSearchBudget,
  type StreamSearchOptions,
  type StreamSearchResult,
} from "./stream-search";

export function requestStreamSearch(
  items: readonly StreamItem[],
  query: string,
  mode: "text" | "hex",
  options: StreamSearchOptions,
  signal: AbortSignal,
): Promise<StreamSearchResult> {
  signal.throwIfAborted();
  const source: StreamItem[] = [];
  const indices: number[] = [];
  for (const { item, itemIndex } of projectStreamItems(items)) {
    if (!sourceInSearchDirection(item, options.direction)) continue;
    source.push(item);
    indices.push(itemIndex);
  }
  const originalPositions = (
    result: StreamSearchResult,
  ): StreamSearchResult => ({
    ...result,
    matches: result.matches.map((match) => ({
      ...match,
      itemIndex: indices[match.itemIndex]!,
      ...(match.span
        ? {
            span: {
              ...match.span,
              lastItemIndex: indices[match.span.lastItemIndex]!,
            },
          }
        : {}),
    })),
  });
  // 在结构化克隆前限制字节量；正则和解码工作留在可终止的 Worker。
  if (!withinSearchBudget(source, options.direction))
    return Promise.resolve({ matches: [], error: "limit" });
  if (import.meta.env.MODE === "test" && typeof Worker === "undefined")
    return (
      mode === "text" ? prepareStreamSearchEncoding(options) : Promise.resolve()
    ).then(() => {
      signal.throwIfAborted();
      return originalPositions(searchStream(source, query, mode, options));
    });
  return runSearchWorker<StreamSearchResult>(
    { items: source, query, mode, options },
    signal,
  ).then(originalPositions);
}

export function requestAnsiSearch(
  request: AnsiSearchRequest,
  signal: AbortSignal,
): Promise<AnsiSearchResult> {
  signal.throwIfAborted();
  if (import.meta.env.MODE === "test" && typeof Worker === "undefined")
    return Promise.resolve(findAnsiMatches(request));
  return runSearchWorker<AnsiSearchResult>(request, signal);
}

export function requestStreamHighlights(
  request: StreamHighlightRequest,
  signal: AbortSignal,
): Promise<StreamHighlightResult> {
  signal.throwIfAborted();
  if (import.meta.env.MODE === "test" && typeof Worker === "undefined")
    return Promise.resolve(findStreamHighlights(request));
  return runSearchWorker<StreamHighlightResult>(request, signal);
}

// 冷启动不占用匹配预算，脚本无法启动时仍要释放等待的请求。
const WORKER_START_MS = 2000;
const SEARCH_MS = 500;

function runSearchWorker<Result>(
  request:
    | AnsiSearchRequest
    | StreamHighlightRequest
    | {
        items: readonly StreamItem[];
        query: string;
        mode: "text" | "hex";
        options: StreamSearchOptions;
      },
  signal: AbortSignal,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./stream-search.worker.ts", import.meta.url),
      { type: "module" },
    );
    const finish = () => {
      clearTimeout(timeout);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(new DOMException("Search cancelled", "AbortError"));
    };
    const failed = () => {
      finish();
      reject(new Error("SEARCH_FAILED"));
    };
    let timeout = setTimeout(failed, WORKER_START_MS);
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = failed;
    worker.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data !== "ready") return failed();
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        finish();
        reject(new Error("SEARCH_TIMEOUT"));
      }, SEARCH_MS);
      worker.onmessage = (reply: MessageEvent<Result>) => {
        finish();
        resolve(reply.data);
      };
      try {
        worker.postMessage(request);
      } catch (error) {
        finish();
        reject(error);
      }
    };
  });
}
