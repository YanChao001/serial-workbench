import { useState, type ChangeEvent, type CompositionEvent } from "react";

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
