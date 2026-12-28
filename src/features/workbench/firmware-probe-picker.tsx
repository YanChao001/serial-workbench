import { useCallback, useId, useRef } from "react";
import type { Translate } from "@/i18n/translate";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function FirmwareProbePicker({
  label,
  placeholder,
  options,
  value,
  onChange,
  scanLabel,
  t,
  progress,
  onStopWaiting,
  scanDisabled,
  onScan,
}: {
  label: string;
  placeholder: string;
  options: readonly { value: string; label: string; title?: string }[];
  value: string;
  onChange: (value: string) => void;
  scanLabel: string;
  t: Translate;
  progress?:
    "dfuScanning" | "openOcdScanning" | "openOcdInspecting" | "stopped";
  onStopWaiting: () => void;
  scanDisabled: boolean;
  onScan: () => void;
}) {
  const id = useId();
  const scanButton = useRef<HTMLButtonElement>(null);
  // 查询也可能自行结束。只在停止按钮仍持有焦点时接回，避免打断其他控件。
  const bindStop = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (button.ownerDocument.activeElement === button)
        scanButton.current?.focus();
    };
  }, []);
  const scanning = progress === "dfuScanning" || progress === "openOcdScanning";
  const blocked = scanning || scanDisabled;
  const statusId = id + "-status";
  return (
    <div className="grid min-w-0 items-end gap-2 @sm:grid-cols-[minmax(0,1fr)_8.5rem]">
      <div className="grid min-w-0 gap-1">
        <label htmlFor={id}>{label}</label>
        <Select
          value={value}
          onValueChange={onChange}
          disabled={!options.length}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent className="max-w-(--radix-select-content-available-width)">
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                <span className="truncate" title={option.title ?? option.label}>
                  {option.label}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button
        type="button"
        variant="outline"
        className="justify-self-start @sm:justify-self-stretch"
        ref={scanButton}
        aria-busy={scanning}
        aria-describedby={progress ? statusId : undefined}
        aria-disabled={blocked}
        onClick={() => {
          if (!blocked) onScan();
        }}
      >
        {scanLabel}
      </Button>
      {progress && (
        <div className="col-span-full flex min-w-0 flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1" role="status" id={statusId}>
            {t(
              `workbench.firmware.${progress === "stopped" ? "probeWaitStopped" : progress}`,
            )}
          </p>
          {progress !== "stopped" && (
            <Button
              key={progress}
              ref={bindStop}
              type="button"
              size="sm"
              variant="outline"
              aria-describedby={statusId}
              onClick={onStopWaiting}
            >
              {t("workbench.firmware.stopWaiting")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
