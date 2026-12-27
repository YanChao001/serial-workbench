import { useState, type RefObject } from "react";
import { isImeKey } from "@/commands/shortcuts";
import { Input } from "@/components/ui/input";
import { dismissWorkbenchPopup } from "./workbench-dialog-exit";

export function plainNavigation(event: React.KeyboardEvent) {
  return (
    !isImeKey(event.nativeEvent) &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  );
}

// 对话框在捕获阶段先处理 Esc。组字和清空筛选时保留弹窗。
function keepFilterOpen(input: HTMLInputElement | null) {
  if (!input) return;
  function dismiss(event: Event) {
    event.preventDefault();
  }
  input.addEventListener(dismissWorkbenchPopup, dismiss);
  return () => input.removeEventListener(dismissWorkbenchPopup, dismiss);
}

export function WorkbenchListFilter({
  label,
  className,
  placeholder = label,
  query,
  onQueryChange,
  onPage,
  result,
  disabled,
}: {
  label: string;
  className?: string;
  placeholder?: string;
  query: string;
  onQueryChange: (query: string) => void;
  onPage?: (direction: "previous" | "next") => void;
  result: RefObject<HTMLButtonElement | HTMLInputElement | null>;
  disabled?: boolean;
}) {
  // 组字期间只更新输入框，列表继续沿用已确认的条件。
  const [preedit, setPreedit] = useState<string>();
  const composing = preedit !== undefined;
  return (
    <Input
      ref={composing || query ? keepFilterOpen : undefined}
      type="search"
      className={className}
      disabled={disabled}
      aria-label={label}
      aria-keyshortcuts={onPage ? "PageUp PageDown" : undefined}
      placeholder={placeholder}
      value={preedit ?? query}
      onCompositionStart={() => setPreedit(query)}
      onCompositionEnd={(event) => {
        if (composing) onQueryChange(event.currentTarget.value);
        setPreedit(undefined);
      }}
      onBlur={() => setPreedit(undefined)}
      onChange={(event) => {
        if (composing) setPreedit(event.target.value);
        else onQueryChange(event.target.value);
      }}
      onKeyDown={(event) => {
        if (composing) return;
        if (
          onPage &&
          (event.key === "PageUp" || event.key === "PageDown") &&
          plainNavigation(event)
        ) {
          event.preventDefault();
          if (!event.repeat)
            onPage(event.key === "PageUp" ? "previous" : "next");
          return;
        }
        if (
          event.key === "ArrowDown" &&
          plainNavigation(event) &&
          result.current &&
          !result.current.disabled
        ) {
          event.preventDefault();
          result.current.focus();
        }
        if (
          event.key === "Escape" &&
          query &&
          !event.repeat &&
          !isImeKey(event.nativeEvent)
        ) {
          event.preventDefault();
          event.stopPropagation();
          onQueryChange("");
        }
      }}
    />
  );
}
