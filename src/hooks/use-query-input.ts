import {
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type RefObject,
} from "react";

// 缩窗和字号变化会让已选项移出滚动区。只在结果区尺寸变化时定位，不干预用户滚动。
export function useResultVisibility(
  results: RefObject<HTMLElement | null>,
  selector: string,
) {
  useLayoutEffect(() => {
    const list = results.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const current = list.querySelector<HTMLElement>(selector);
      if (!current) return;
      const row = current.closest("li");
      const target =
        row && row.offsetHeight <= list.clientHeight ? row : current;
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [results, selector]);
}

// 确认换词后从首项展示，预编辑、取消或只改大小写时保留阅读位置。
export function useQueryScroll<T extends HTMLElement>(query: string) {
  const list = useRef<T>(null);
  const term = query.trim().toLowerCase();
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [term]);
  return list;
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
