import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";
import { CodeTokens } from "@/components/code-tokens";
import { Textarea } from "@/components/ui/textarea";
import { tokenizeJson } from "@/lib/json-highlight";
import { draftCompositionEvents } from "./use-draft-input";

const maxHighlightLength = 32 * 1024;

type Props = Pick<
  ComponentProps<"textarea">,
  | "id"
  | "className"
  | "onChange"
  | "aria-describedby"
  | "aria-label"
  | "aria-invalid"
  | "disabled"
  | "readOnly"
  | "rows"
> & {
  value: string;
  highlight?: boolean;
  ref: RefObject<HTMLTextAreaElement | null>;
  onCompositionChange?: (active: boolean, text: string) => void;
};

// 原生输入框负责选区、撤销和复制。着色层只显示同一份文本，绝不重新序列化草稿。
export function JsonTextarea({
  ref,
  value,
  highlight = true,
  onCompositionChange,
  ...props
}: Props) {
  const ink = useRef<HTMLSpanElement>(null);
  const [composing, setComposing] = useState(false);
  function composition(active: boolean, text: string) {
    setComposing(active);
    onCompositionChange?.(active, text);
  }
  const tokens = useMemo(() => {
    if (!highlight || !value || composing || value.length > maxHighlightLength)
      return;
    const parts = tokenizeJson(value.replace(/\r\n?/g, "\n"));
    // 符号密集的粘贴保留原文，避免一次挂载数万个节点。
    return parts.length <= 4096 ? parts : undefined;
  }, [value, composing, highlight]);
  function syncScroll() {
    const layer = ink.current;
    const field = ref.current;
    if (layer && field) {
      layer.scrollTop = field.scrollTop;
      layer.scrollLeft = field.scrollLeft;
    }
  }
  useLayoutEffect(syncScroll, [tokens, ref]);
  return (
    <span className="workbench-json-source font-mono text-xs">
      {tokens && (
        <span className="workbench-json-ink" ref={ink} aria-hidden="true">
          <CodeTokens tokens={tokens} />
        </span>
      )}
      <Textarea
        {...props}
        ref={ref}
        spellCheck={false}
        autoComplete="off"
        value={value}
        onScroll={syncScroll}
        {...draftCompositionEvents(composing, composition)}
      />
    </span>
  );
}
