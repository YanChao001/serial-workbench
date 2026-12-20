import { useId, useRef, useState } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Translate } from "@/i18n/translate";
import {
  FirmwareConfirmation,
  FirmwareFilePicker,
  formatFlashRange,
  type useFirmwareFile,
} from "./firmware-fields";

type Props = {
  t: Translate;
  filePicker: ReturnType<typeof useFirmwareFile>;
  address?: {
    label: string;
    value: string;
    onChange: (value: string) => void;
  };
  range?: { start: number; end: number };
  addressDigits?: number;
  invalidRange: string;
  description: string;
  tool?: string;
  includeFileLength?: boolean;
  start: () => void;
};

export function FirmwareReview({
  t,
  filePicker,
  address,
  range,
  addressDigits,
  invalidRange,
  description,
  tool,
  includeFileLength,
  start,
}: Props) {
  const addressId = useId();
  const review = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const { file, picking } = filePicker;
  const rangeLabel = range
    ? formatFlashRange(range.start, range.end, addressDigits)
    : "—";
  return (
    <>
      <FirmwareFilePicker t={t} {...filePicker} />
      <div className="workbench-form-fields">
        {address && (
          <div className="workbench-form-row">
            <label htmlFor={addressId}>{address.label}</label>
            <Input
              id={addressId}
              value={address.value}
              onChange={(event) => address.onChange(event.currentTarget.value)}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!file && !range}
            />
          </div>
        )}
        <div className="workbench-form-row">
          <span className="text-muted-foreground">
            {t("workbench.firmware.range")}
          </span>
          <p>
            <code className="wrap-anywhere">{rangeLabel}</code>
          </p>
        </div>
      </div>
      {file && !range && <p role="status">{invalidRange}</p>}
      <div className="flex justify-end">
        <Button
          type="button"
          ref={review}
          onKeyDown={guardActionEnter}
          disabled={!file || !range || picking}
          onClick={() => setConfirming(true)}
        >
          {t("workbench.firmware.review")}
        </Button>
      </div>
      {confirming && file && range && (
        <FirmwareConfirmation
          t={t}
          description={description}
          tool={tool}
          fileLabel={
            includeFileLength
              ? t("workbench.firmware.dfuFileLength", {
                  name: file.name,
                  bytes: file.length,
                })
              : file.name
          }
          range={rangeLabel}
          trigger={review}
          close={() => setConfirming(false)}
          start={() => {
            setConfirming(false);
            start();
          }}
        />
      )}
    </>
  );
}
