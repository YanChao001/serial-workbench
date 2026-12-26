import { useId } from "react";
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
  scanning,
  scanDisabled,
  onScan,
}: {
  label: string;
  placeholder: string;
  options: readonly { value: string; label: string; title?: string }[];
  value: string;
  onChange: (value: string) => void;
  scanLabel: string;
  scanning: boolean;
  scanDisabled: boolean;
  onScan: () => void;
}) {
  const id = useId();
  const blocked = scanning || scanDisabled;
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
        aria-busy={scanning}
        aria-disabled={blocked}
        onClick={() => {
          if (!blocked) onScan();
        }}
      >
        {scanLabel}
      </Button>
    </div>
  );
}
