import { useId, useRef, useState } from "react";
import type { DeviceBinding } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { SingleTokenInput } from "./single-token-input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { parseU64 } from "@/lib/u64";
import { validDuration } from "./serial-configuration";

export type WorkspaceReconnectLabels = Record<
  | "title"
  | "enable"
  | "initialDelay"
  | "maxDelay"
  | "maxAttempts"
  | "invalidDelay"
  | "invalidAttempts"
  | "delayOrder"
  | "savedHint",
  string
>;

export function reconnectErrors(
  { configuration, reconnect }: DeviceBinding,
  labels: WorkspaceReconnectLabels,
) {
  const initial = configuration.reconnectBackoffMs;
  const maximum = reconnect.maxDelayMs;
  const validInitial = validDuration(initial);
  return {
    delay: validInitial ? undefined : labels.invalidDelay,
    maximum: !validDuration(maximum)
      ? labels.invalidDelay
      : reconnect.enabled && validInitial && BigInt(maximum) < BigInt(initial)
        ? labels.delayOrder
        : undefined,
    attempts:
      (parseU64(reconnect.maxAttempts) ?? 0n) < 1n
        ? labels.invalidAttempts
        : undefined,
  };
}

export function WorkspaceReconnectSettings({
  binding,
  disabled,
  labels,
  onChange,
}: {
  binding: DeviceBinding;
  disabled: boolean;
  labels: WorkspaceReconnectLabels;
  onChange: (patch: Partial<DeviceBinding>) => void;
}) {
  const id = useId();
  const { configuration, reconnect } = binding;
  const initial = configuration.reconnectBackoffMs;
  const maximum = reconnect.maxDelayMs;
  const errors = reconnectErrors(binding, labels);
  const invalid = Object.values(errors).some(Boolean);
  const firstInvalid = useRef<HTMLInputElement>(null);
  // 关闭重连仍需保存合法的数值。修正时即使首位已合法，也不能中途禁用输入框。
  const [repairing, setRepairing] = useState<string>();
  const fields = [
    {
      key: "delay",
      label: labels.initialDelay,
      value: initial,
      error: errors.delay,
      change: (reconnectBackoffMs: string) =>
        onChange({ configuration: { ...configuration, reconnectBackoffMs } }),
    },
    {
      key: "maximum",
      label: labels.maxDelay,
      value: maximum,
      error: errors.maximum,
      change: (maxDelayMs: string) =>
        onChange({ reconnect: { ...reconnect, maxDelayMs } }),
    },
    {
      key: "attempts",
      label: labels.maxAttempts,
      value: reconnect.maxAttempts,
      error: errors.attempts,
      change: (maxAttempts: string) =>
        onChange({ reconnect: { ...reconnect, maxAttempts } }),
    },
  ];
  const firstError = fields.find((field) => field.error);
  const { title } = labels;
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) setRepairing(undefined);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant={reconnect.enabled ? "secondary" : "ghost"}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? id + "-summary" : undefined}
          disabled={disabled}
        >
          {title}
          {invalid && (
            <span aria-hidden="true" className="font-bold text-destructive">
              !
            </span>
          )}
        </Button>
      </PopoverTrigger>
      {firstError && (
        <span className="sr-only" id={id + "-summary"}>
          {firstError.label} · {firstError.error}
        </span>
      )}
      <PopoverContent
        onOpenAutoFocus={(event) => {
          if (!firstInvalid.current) return;
          event.preventDefault();
          firstInvalid.current.focus();
        }}
        aria-label={title}
        align="end"
        className="grid w-80 max-w-[calc(100vw-1rem)] max-h-[var(--radix-popover-content-available-height)] gap-3 overflow-y-auto"
      >
        <PopoverTitle className="sr-only">{title}</PopoverTitle>
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={id}>{labels.enable}</label>
          <Switch
            id={id}
            checked={reconnect.enabled}
            disabled={disabled}
            onCheckedChange={(enabled) =>
              onChange({ reconnect: { ...reconnect, enabled } })
            }
          />
        </div>
        {fields.map(({ key, label, value, error, change }) => (
          <div
            key={key}
            className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-2"
          >
            <label htmlFor={`${id}-${key}`}>{label}</label>
            <SingleTokenInput
              ref={key === firstError?.key ? firstInvalid : undefined}
              id={`${id}-${key}`}
              inputMode="numeric"
              className={
                value.length > 12
                  ? "col-span-full tabular-nums"
                  : "tabular-nums"
              }
              value={value}
              disabled={
                disabled || (!reconnect.enabled && !error && repairing !== key)
              }
              aria-invalid={!!error}
              aria-describedby={error ? `${id}-${key}-error` : undefined}
              onFocus={() => {
                if (!reconnect.enabled) setRepairing(key);
              }}
              onValueChange={change}
            />
            {error && (
              <p
                id={`${id}-${key}-error`}
                className="col-span-full text-xs text-destructive"
              >
                {error}
              </p>
            )}
          </div>
        ))}
        {!invalid && (
          <p className="text-xs text-muted-foreground">{labels.savedHint}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
