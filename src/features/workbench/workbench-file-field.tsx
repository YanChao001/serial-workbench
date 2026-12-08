import { useEffect, useId, useRef, type MouseEvent, type Ref } from "react";
import { FolderOpen } from "lucide-react";
import { Input } from "@/components/ui/input";
import { WorkbenchIconButton } from "./workbench-icon-button";

export function WorkbenchFileField({
  label,
  actionLabel,
  filename,
  placeholder = actionLabel,
  disabled = false,
  ariaDisabled = false,
  onChoose,
  buttonRef,
  selectionRef,
  dragging = false,
}: {
  label: string;
  actionLabel: string;
  filename?: string;
  placeholder?: string;
  disabled?: boolean;
  ariaDisabled?: boolean;
  onChoose?: (event: MouseEvent<HTMLButtonElement>) => void;
  buttonRef?: Ref<HTMLButtonElement>;
  selectionRef?: Ref<HTMLDivElement>;
  dragging?: boolean;
}) {
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (disabled) return;
    const button = opener.current;
    opener.current = null;
    if (
      button?.isConnected &&
      !button.matches(":disabled") &&
      document.activeElement === document.body
    )
      button.focus({ preventScroll: true });
  }, [disabled]);

  return (
    <div className="workbench-form-row">
      <label htmlFor={id}>{label}</label>
      <div
        className="workbench-file-selection"
        ref={selectionRef}
        data-dragging={dragging || undefined}
      >
        <Input
          id={id}
          readOnly
          tabIndex={filename ? undefined : -1}
          title={filename}
          value={filename ?? ""}
          placeholder={placeholder}
        />
        <WorkbenchIconButton
          ref={buttonRef}
          label={actionLabel}
          disabled={disabled || !onChoose}
          aria-disabled={ariaDisabled || undefined}
          className="aria-disabled:opacity-50"
          onClick={(event) => {
            if (ariaDisabled) return;
            // 异步选择期间按钮可能失去焦点，结束后只恢复失去的焦点。
            if (document.activeElement === event.currentTarget)
              opener.current = event.currentTarget;
            onChoose?.(event);
          }}
        >
          <FolderOpen aria-hidden="true" />
        </WorkbenchIconButton>
      </div>
    </div>
  );
}
