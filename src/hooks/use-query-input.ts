import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
} from "react";

// 弹层可能比搜索框晚挂载，重开后也要跟随新列表。尺寸变化才定位，不干预手动滚动。
export function useQueryScroll<T extends HTMLElement>(
  query?: string,
  selector = "button:focus",
) {
  const list = useRef<T>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback(
    (node: T | null) => {
      observer.current?.disconnect();
      observer.current = null;
      list.current = node;
      if (!node || typeof ResizeObserver === "undefined") return;
      observer.current = new ResizeObserver(() => {
        const current = node.querySelector<HTMLElement>(selector);
        if (!current) return;
        const row = current.closest("li");
        const target =
          row && row.offsetHeight <= node.clientHeight ? row : current;
        target.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
      observer.current.observe(node);
    },
    [selector],
  );

  // 确认换词后从首项展示，预编辑、取消或只改大小写时保留阅读位置。
  const term = query?.trim().toLowerCase();
  useLayoutEffect(() => {
    if (term !== undefined && list.current) list.current.scrollTop = 0;
  }, [term]);
  return { ref, list };
}

// 输入法候选只更新输入框。取消、失焦或收起时保留原查询和当前命中。
export function useQueryInput(
  query: string | undefined,
  onCommit: (value: string) => void,
  onPreedit?: () => void,
) {
  const [preedit, setPreedit] = useState<string>();
  const composing = preedit !== undefined;
  if (query === undefined && composing) setPreedit(undefined);

  function commit(value: string) {
    if (value !== query) onCommit(value);
  }
  return {
    composing,
    inputProps: {
      value: preedit ?? query ?? "",
      onCompositionStart() {
        onPreedit?.();
        setPreedit(query);
      },
      onCompositionEnd(event: CompositionEvent<HTMLInputElement>) {
        if (composing) commit(event.currentTarget.value);
        setPreedit(undefined);
      },
      onBlur: () => setPreedit(undefined),
      onChange(event: ChangeEvent<HTMLInputElement>) {
        if (composing) setPreedit(event.currentTarget.value);
        else commit(event.currentTarget.value);
      },
    },
  };
}
