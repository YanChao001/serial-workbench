import {
  type ComponentProps,
  type RefObject,
  useLayoutEffect,
  useRef,
} from "react";
import { Input } from "@/components/ui/input";

// number 在触发 input 前会把 "1\n2" 和 "1A2" 都过滤成 "12"。
// 拒绝被过滤的整段内容。可执行操作默认清空草稿，离线预览可保留原值并解释拒绝原因。
const decimal = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function accepts(
  type: "number" | "text",
  text: string,
  allowInlineControls: boolean,
) {
  if (type === "number") return decimal.test(text.trim());
  return allowInlineControls ? !/[\r\n]/u.test(text) : !/\p{Cc}/u.test(text);
}

export function SingleLineDraftInput({
  type,
  onValueChange,
  ref,
  onRejected,
  clearOnReject = true,
  allowInlineControls = false,
  ...props
}: Omit<
  ComponentProps<typeof Input>,
  "type" | "value" | "onChange" | "onPaste" | "onDrop" | "ref"
> & {
  type: "number" | "text";
  value: string;
  onValueChange: (value: string) => void;
  ref?: RefObject<HTMLInputElement | null>;
  onRejected?: () => void;
  clearOnReject?: boolean;
  /** 字符映射允许制表符等原始字符。单行框会丢掉 CR/LF，仍需整段拒绝。 */
  allowInlineControls?: boolean;
}) {
  const local = useRef<HTMLInputElement>(null);
  const input = ref ?? local;
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    // 在浏览器过滤前取原文，也覆盖输入法以外的直接文本插入。
    function inspect(event: InputEvent) {
      const text = event.data;
      if (
        input.current?.matches(":disabled, [readonly]") ||
        event.isComposing ||
        !event.cancelable ||
        !text ||
        (type === "number" && text.length < 2) ||
        accepts(type, text, allowInlineControls)
      )
        return;
      event.preventDefault();
      if (clearOnReject) onValueChange("");
      onRejected?.();
    }
    field.addEventListener("beforeinput", inspect);
    return () => field.removeEventListener("beforeinput", inspect);
  }, [
    allowInlineControls,
    clearOnReject,
    input,
    onRejected,
    onValueChange,
    type,
  ]);

  function inspectTransfer(
    event: { preventDefault(): void },
    data: DataTransfer,
  ) {
    if (
      input.current?.matches(":disabled, [readonly]") ||
      accepts(type, data.getData("text/plain"), allowInlineControls)
    )
      return;
    event.preventDefault();
    if (clearOnReject) onValueChange("");
    onRejected?.();
  }
  return (
    <Input
      {...props}
      type={type}
      ref={input}
      onPaste={(event) => inspectTransfer(event, event.clipboardData)}
      onDrop={(event) => inspectTransfer(event, event.dataTransfer)}
      onChange={(event) => onValueChange(event.currentTarget.value)}
    />
  );
}
