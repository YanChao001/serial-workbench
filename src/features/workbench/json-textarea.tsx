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

const maxHighlightLength = 32 * 1024;

type Props = Pick<
  ComponentProps<"textarea">,
  | "id"
  | "className"
  | "onChange"
  | "aria-describedby"
  | "aria-invalid"
  | "disabled"
  | "readOnly"
  | "rows"
> & {
  value: string;
  ref: RefObject<HTMLTextAreaElement | null>;
  onCompositionChange?: (active: boolean, text: string) => void;
};

// 原生输入框负责选区、撤销和复制。着色层只显示同一份文本，绝不重新序列化草稿。
export function JsonTextarea({
  ref,
  value,
  onCompositionChange,
  ...props
}: Props) {
  const ink = useRef<HTMLSpanElement>(null);
  const [composing, setComposing] = useState(false);
  function composition(active: boolean, field: HTMLTextAreaElement) {
    setComposing(active);
    onCompositionChange?.(active, field.value);
  }
  const tokens = useMemo(() => {
    if (!value || composing || value.length > maxHighlightLength) return;
    const parts = tokenizeJson(value.replace(/\r\n?/g, "\n"));
    // 符号密集的粘贴保留原文，避免一次挂载数万个节点。
    return parts.length <= 4096 ? parts : undefined;
  }, [value, composing]);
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
        onCompositionStart={({ currentTarget }) =>
          composition(true, currentTarget)
        }
        onCompositionEnd={({ currentTarget }) =>
          composition(false, currentTarget)
        }
        onBlur={({ currentTarget }) => {
          if (
            composing &&
            currentTarget.ownerDocument.activeElement !== currentTarget
          )
            composition(false, currentTarget);
        }}
      />
    </span>
  );
}
