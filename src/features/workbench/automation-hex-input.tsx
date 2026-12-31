import { useId, type ComponentProps, type ReactNode } from "react";
import { pasteSeparatedLines } from "./single-line-paste";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/providers/i18n";
import { repeatSendFrameBytes } from "../../../packages/plugin-sdk/examples/reference-automation/repeat-send-settings";
import {
  automationHexCharacters,
  type AutomationHexError,
} from "./automation-hex";

export function AutomationHexInput({
  label,
  value,
  onChange,
  disabled,
  masked,
  error,
  sourceError,
  children,
  ...composition
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  masked?: boolean;
  error?: AutomationHexError;
  sourceError?: string;
  children?: ReactNode;
} & Pick<
  ComponentProps<"input">,
  "onCompositionStart" | "onCompositionEnd" | "onBlur"
>) {
  const id = useId();
  const { t } = useI18n();
  const hexError =
    !value || !error
      ? undefined
      : error === "characters"
        ? t("repeatSend.hexCharacters", { max: automationHexCharacters })
        : error === "bytes"
          ? t("repeatSend.hexBytes", { max: repeatSendFrameBytes })
          : t("repeatSend.invalidHex");
  const message = sourceError ?? hexError;
  return (
    <div className="grid min-w-0 content-start gap-1 text-sm">
      <label
        htmlFor={id}
        className={masked ? "font-mono wrap-anywhere" : undefined}
      >
        {label}
      </label>
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <Input
          {...composition}
          id={id}
          type={masked ? "password" : "text"}
          className="min-w-24 flex-1 font-mono"
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? id + "-error" : undefined}
          spellCheck={false}
          autoComplete="off"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.value)}
          onPaste={(event) => pasteSeparatedLines(event, onChange)}
        />
        {children}
      </div>
      {message && (
        <p
          id={id + "-error"}
          role="status"
          className="text-destructive wrap-anywhere"
        >
          {message}
        </p>
      )}
    </div>
  );
}
