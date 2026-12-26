import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { pasteSeparatedLines } from "./single-line-paste";

// 仅用于不允许空白的字段。保留超长值和换行分隔，交给调用方校验完整输入。
export function SingleTokenInput({
  onValueChange,
  ...props
}: Omit<ComponentProps<typeof Input>, "maxLength" | "onChange" | "onPaste"> & {
  onValueChange: (value: string) => void;
}) {
  return (
    <Input
      {...props}
      autoComplete="off"
      spellCheck={false}
      onChange={(event) => onValueChange(event.currentTarget.value)}
      onPaste={(event) => pasteSeparatedLines(event, onValueChange)}
    />
  );
}
