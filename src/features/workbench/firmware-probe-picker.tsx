import { useId, useRef } from "react";
import { WorkbenchWait } from "./workbench-wait";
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
      {progress === "stopped" ? (
        <p id={statusId} className="col-span-full" role="status">
          {t("workbench.firmware.probeWaitStopped")}
        </p>
      ) : progress ? (
        <WorkbenchWait
          key={progress}
          stopLabel={t("workbench.stopWaiting")}
          id={statusId}
          trigger={scanButton}
          message={t(`workbench.firmware.${progress}`)}
          onStop={onStopWaiting}
        />
      ) : null}
    </div>
  );
}
