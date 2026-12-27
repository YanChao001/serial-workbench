import { type ComponentProps, useLayoutEffect, useRef } from "react";
import { Input } from "@/components/ui/input";

// number 在触发 input 前会把 "1\n2" 和 "1A2" 都过滤成 "12"。
// 仅用于空值会阻止执行的受控草稿。保留原生步进和单键输入，拒绝被过滤的整段内容。
const decimal = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

export function NumericDraftInput({
  onValueChange,
  ...props
}: Omit<
  ComponentProps<typeof Input>,
  "type" | "value" | "onChange" | "onPaste" | "onDrop" | "ref"
> & {
  value: string;
  onValueChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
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
        text.length < 2 ||
        decimal.test(text.trim())
      )
        return;
      event.preventDefault();
      onValueChange("");
    }
    field.addEventListener("beforeinput", inspect);
    return () => field.removeEventListener("beforeinput", inspect);
  }, [onValueChange]);

  function inspectTransfer(
    event: { preventDefault(): void },
    data: DataTransfer,
  ) {
    if (
      input.current?.matches(":disabled, [readonly]") ||
      decimal.test(data.getData("text/plain").trim())
    )
      return;
    event.preventDefault();
    onValueChange("");
  }
  return (
    <Input
      {...props}
      type="number"
      ref={input}
      onPaste={(event) => inspectTransfer(event, event.clipboardData)}
      onDrop={(event) => inspectTransfer(event, event.dataTransfer)}
      onChange={(event) => onValueChange(event.currentTarget.value)}
    />
  );
}
