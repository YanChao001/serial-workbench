import { useId } from "react";
import type { DeviceBinding } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  | "delayOrder"
  | "savedHint",
  string
>;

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
  const outOfOrder =
    validDuration(initial) &&
    validDuration(maximum) &&
    BigInt(maximum) < BigInt(initial);
  const fields = [
    {
      key: "delay",
      label: labels.initialDelay,
      value: initial,
      invalid: !validDuration(initial),
      change: (reconnectBackoffMs: string) =>
        onChange({ configuration: { ...configuration, reconnectBackoffMs } }),
    },
    {
      key: "maximum",
      label: labels.maxDelay,
      value: maximum,
      invalid: !validDuration(maximum) || outOfOrder,
      change: (maxDelayMs: string) =>
        onChange({ reconnect: { ...reconnect, maxDelayMs } }),
    },
    {
      key: "attempts",
      label: labels.maxAttempts,
      value: reconnect.maxAttempts,
      invalid: (parseU64(reconnect.maxAttempts) ?? 0n) < 1n,
      change: (maxAttempts: string) =>
        onChange({ reconnect: { ...reconnect, maxAttempts } }),
    },
  ];
  const { title } = labels;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant={reconnect.enabled ? "secondary" : "ghost"}
          disabled={disabled}
        >
          {title}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={title}
        align="end"
        className="grid w-72 max-w-[calc(100vw-1rem)] gap-3"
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
        {fields.map(({ key, label, value, invalid, change }) => (
          <div
            key={key}
            className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-center gap-2"
          >
            <label htmlFor={`${id}-${key}`}>{label}</label>
            <Input
              id={`${id}-${key}`}
              inputMode="numeric"
              className="tabular-nums"
              value={value}
              disabled={disabled || !reconnect.enabled}
              aria-invalid={reconnect.enabled && invalid}
              onChange={(event) => change(event.target.value)}
            />
          </div>
        ))}
        <p
          className={
            outOfOrder && reconnect.enabled
              ? "text-xs text-destructive"
              : "text-xs text-muted-foreground"
          }
        >
          {outOfOrder && reconnect.enabled
            ? labels.delayOrder
            : labels.savedHint}
        </p>
      </PopoverContent>
    </Popover>
  );
}
