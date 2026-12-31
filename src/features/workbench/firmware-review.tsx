import { useId, useRef, useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";
import { GuardedActionButton } from "./guarded-action-button";
import { keepComposition, useSingleLinePreedit } from "./use-draft-input";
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
  destination?: string;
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
  destination,
  start,
}: Props) {
  const addressId = useId();
  const review = useRef<HTMLButtonElement>(null);
  const [reviewed, setReviewed] = useState<string>();
  const draft = useSingleLinePreedit(address?.value ?? "", (value) =>
    address?.onChange(value),
  );
  const composing = !!address && draft.composing;
  const { file, picking } = filePicker;
  const invalid = composing
    ? undefined
    : address && (!address.value || /\s/.test(address.value))
      ? t("workbench.firmware.addressFormat")
      : file && !range
        ? invalidRange
        : undefined;
  const rangeLabel = range
    ? formatFlashRange(range.start, range.end, addressDigits)
    : "—";
  // 对话框只确认打开时的文件、目标和擦除范围，变更后必须重新核对。
  const scope =
    file && range && !picking && !composing
      ? JSON.stringify([
          file.reference,
          file.name,
          file.length,
          file.fingerprint,
          description,
          destination,
          tool,
          range.start,
          range.end,
        ])
      : undefined;
  if (reviewed !== undefined && reviewed !== scope) setReviewed(undefined);
  return (
    <>
      <FirmwareFilePicker t={t} {...filePicker} />
      <div className="workbench-form-fields">
        {address && (
          <div className="workbench-form-row">
            <label htmlFor={addressId}>{address.label}</label>
            <SingleLineDraftInput
              id={addressId}
              type="text"
              {...draft.input}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!invalid}
              aria-describedby={
                composing
                  ? addressId + "-pending"
                  : invalid
                    ? addressId + "-error"
                    : undefined
              }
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
      {invalid && (
        <p id={addressId + "-error"} role="status">
          {invalid}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        {composing && (
          <span
            id={addressId + "-pending"}
            className="me-auto text-xs text-muted-foreground"
          >
            {t("workbench.firmware.pendingRange")}
          </span>
        )}
        <GuardedActionButton
          scope={scope ?? ""}
          ref={review}
          onKeyDownCapture={guardControlActivation}
          disabled={!scope}
          {...(composing && keepComposition)}
          onClick={() => setReviewed(scope)}
        >
          {t("workbench.firmware.review")}
        </GuardedActionButton>
      </div>
      {reviewed && reviewed === scope && file && range && (
        <FirmwareConfirmation
          t={t}
          description={description}
          tool={tool}
          destination={destination}
          fileName={file.name}
          fileBytes={file.length}
          fingerprint={file.fingerprint}
          eraseBytes={range.end - range.start}
          range={rangeLabel}
          trigger={review}
          close={() => setReviewed(undefined)}
          start={() => {
            setReviewed(undefined);
            start();
          }}
        />
      )}
    </>
  );
}
