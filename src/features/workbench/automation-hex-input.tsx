import { useId, type ReactNode } from "react";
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
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  masked?: boolean;
  error?: AutomationHexError;
  children?: ReactNode;
}) {
  const id = useId();
  const { t } = useI18n();
  const message =
    !value || !error
      ? undefined
      : error === "characters"
        ? t("repeatSend.hexCharacters", { max: automationHexCharacters })
        : error === "bytes"
          ? t("repeatSend.hexBytes", { max: repeatSendFrameBytes })
          : t("repeatSend.invalidHex");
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
          onPaste={(event) => {
            // Single-line inputs strip newlines, joining two incomplete bytes into a valid one.
            const text = event.clipboardData.getData("text/plain");
            if (!/[\r\n]/.test(text)) return;
            event.preventDefault();
            const input = event.currentTarget;
            input.setRangeText(
              text.replace(/\r\n?|\n/g, " "),
              input.selectionStart ?? 0,
              input.selectionEnd ?? 0,
              "end",
            );
            onChange(input.value);
          }}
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
