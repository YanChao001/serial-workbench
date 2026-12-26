import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { fieldsetDisabled, useFieldsetDisabled } from "./use-fieldset-disabled";
import "@/styles/business-dropdowns.css";

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  disabled?: boolean;
};
type OptionsSelectProps<T extends string> = Pick<
  ComponentProps<typeof SelectTrigger>,
  "id" | "disabled" | "aria-invalid" | "aria-describedby" | "className"
> & {
  value: T;
  onValueChange(value: T): void;
  options: readonly SelectOption<T>[];
  label?: string;
  placeholder?: string;
  /** 标识末尾影响选项辨认时，允许当前值和列表项折行。 */
  multiline?: boolean;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  /** 选值后触发器失效时，将键盘焦点交给接收该值的控件。取消仍回到触发器。 */
  focusAfterSelection?: RefObject<HTMLElement | null>;
};

/** 枚举选项统一使用应用弹层，选值由给定选项收窄，不伪造原生 change 事件。 */
export function OptionsSelect<T extends string>({
  value,
  onValueChange,
  options,
  label,
  placeholder,
  multiline = false,
  disabled = false,
  className,
  triggerRef,
  focusAfterSelection,
  ...props
}: OptionsSelectProps<T>) {
  const selected = useRef(false);
  const internalTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? internalTrigger;
  const inheritedDisabled = useFieldsetDisabled(trigger);
  const [open, setOpen] = useState(false);
  const blocked = disabled || inheritedDisabled;
  useEffect(() => {
    if (blocked) setOpen(false);
  }, [blocked]);
  return (
    <Select
      value={value}
      disabled={blocked}
      open={open && !blocked}
      onOpenChange={(next) =>
        setOpen(next && !disabled && !fieldsetDisabled(trigger.current))
      }
      onValueChange={(raw) => {
        if (disabled || fieldsetDisabled(trigger.current)) return;
        const option = options.find(
          (item) => item.value === raw && !item.disabled,
        );
        if (!option) return;
        onValueChange(option.value);
        if (!focusAfterSelection) return;
        if (open) selected.current = true;
        else focusAfterSelection.current?.focus();
      }}
    >
      <SelectTrigger
        {...props}
        ref={trigger}
        aria-label={label}
        className={cn(
          "options-select",
          multiline &&
            "h-auto! py-1 text-left whitespace-normal wrap-anywhere *:data-[slot=select-value]:line-clamp-none",
          className,
        )}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent
        onCloseAutoFocus={(event) => {
          if (!selected.current) return;
          selected.current = false;
          const target = focusAfterSelection?.current;
          if (!target?.isConnected) return;
          target.focus();
          if (target.ownerDocument.activeElement === target)
            event.preventDefault();
        }}
      >
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            className={
              multiline ? "whitespace-normal wrap-anywhere" : undefined
            }
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
