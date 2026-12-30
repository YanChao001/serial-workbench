import { useId, useState, type FormEvent, type RefObject } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";
import { draftCompositionEvents, keepComposition } from "./use-draft-input";
import { useI18n } from "@/providers/i18n";
import type { compileProtocolFieldDocument } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import {
  integerFieldInputMaxLength,
  ProtocolFieldError,
  type FieldReading,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";

type FieldCodec = ReturnType<typeof compileProtocolFieldDocument>["codec"];
type FieldEditor = {
  reading: FieldReading;
  signed: boolean;
  littleEndian: boolean;
};

function valueLimit(reading: FieldReading) {
  const bytes = reading.bytes.end - reading.bytes.start;
  switch (reading.kind) {
    case "bytes":
      return bytes * 2;
    case "utf8":
      return bytes * 6 + 2;
    case "float":
      return 64;
    default:
      return integerFieldInputMaxLength(reading.calibration?.kind);
  }
}

export type Construction = {
  beforeReset?: Pick<Construction, "values" | "invalidField" | "preview">;
  codec: FieldCodec;
  base?: Uint8Array;
  fields: FieldEditor[];
  initialValues: Record<string, string>;
  values: Record<string, string>;
  preview?: { hex: string; readings: FieldReading[] };
  invalidField?: string;
};

export type FieldPreedit = {
  source: Construction;
  field: string;
  text: string;
};

export function ProtocolFieldValues({
  construction,
  detached,
  firstInput,
  preedit,
  onPreedit,
  composing,
  onChange,
}: {
  construction: Construction;
  detached: boolean;
  firstInput: RefObject<HTMLInputElement | null>;
  preedit?: FieldPreedit;
  onPreedit: (draft?: FieldPreedit) => void;
  composing: boolean;
  onChange: (next: Construction) => void;
}) {
  const id = useId();
  const [rejected, setRejected] = useState<{
    source: Construction;
    field: string;
  }>();
  if (rejected && rejected.source !== construction) setRejected(undefined);
  const { t } = useI18n();
  const preview = detached ? undefined : construction.preview;
  const overLimit = construction.fields.some(
    ({ reading }) =>
      (construction.values[reading.id]?.length ?? 0) > valueLimit(reading),
  );

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (detached || overLimit || composing) return;
    const values = Object.fromEntries(
      construction.fields.map(({ reading }) => {
        const value = construction.values[reading.id] ?? "";
        if (reading.kind !== "utf8") return [reading.id, value];
        try {
          const text: unknown = JSON.parse(value);
          return [reading.id, text];
        } catch {
          return [reading.id, undefined];
        }
      }),
    );
    try {
      const bytes = construction.codec.encode(values, construction.base);
      onChange({
        ...construction,
        invalidField: undefined,
        preview: {
          hex: formatHex(bytes),
          readings: construction.codec.decode(bytes),
        },
      });
    } catch (error) {
      const invalidField =
        error instanceof ProtocolFieldError
          ? error.path.slice(0, 120)
          : "values";
      onChange({ ...construction, preview: undefined, invalidField });
      if (invalidField.startsWith("values.")) {
        const field = event.currentTarget.elements.namedItem(
          id + "-value-" + invalidField.slice(7),
        );
        if (field instanceof HTMLInputElement) field.focus();
      }
    }
  }

  return (
    <form
      className="min-w-0 space-y-2"
      onSubmit={generate}
      onKeyDownCapture={guardActionEnter}
    >
      <fieldset className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] items-start gap-2">
        <legend className="text-sm font-medium">
          {t("workbench.fields.values")}
        </legend>
        {construction.fields.map(({ reading, signed, littleEndian }, index) => {
          const inputId = id + "-value-" + reading.id;
          const width = reading.bits
            ? reading.bits.end - reading.bits.start
            : (reading.bytes.end - reading.bytes.start) * 8;
          const endian = t(
            littleEndian
              ? "workbench.fields.littleEndian"
              : "workbench.fields.bigEndian",
          );
          const path = "values." + reading.id;
          const limit = valueLimit(reading);
          const value = construction.values[reading.id] ?? "";
          const draft = preedit?.field === reading.id ? preedit : undefined;
          function edit(active: boolean, text: string) {
            if (detached) return;
            setRejected(undefined);
            if (active) {
              onPreedit({ source: construction, field: reading.id, text });
              return;
            }
            if (draft) onPreedit(undefined);
            if (text === value) return;
            onChange({
              ...construction,
              beforeReset: undefined,
              values: { ...construction.values, [reading.id]: text },
              preview: undefined,
              invalidField: undefined,
            });
          }
          const exceeds = value.length > limit;
          const invalid = construction.invalidField === path;
          const byteWidth = reading.bytes.end - reading.bytes.start;
          let description: string;
          switch (reading.kind) {
            case "bytes":
              description = t("workbench.fields.hexInput", {
                width: byteWidth,
              });
              break;
            case "utf8":
              description = t("workbench.fields.textInput", {
                width: byteWidth,
              });
              break;
            case "float":
              description = t("workbench.fields.floating", {
                width,
                endian,
              });
              break;
            default:
              description = t(
                signed
                  ? "workbench.fields.signed"
                  : "workbench.fields.unsigned",
                { width, endian },
              );
          }
          return (
            <div
              key={reading.id}
              className="grid min-w-0 gap-1 text-sm wrap-anywhere"
            >
              <label htmlFor={inputId}>
                {reading.id}
                {reading.unit ? " (" + reading.unit + ")" : ""}
              </label>
              <SingleLineDraftInput
                type="text"
                id={inputId}
                ref={index === 0 ? firstInput : undefined}
                readOnly={detached}
                className="font-mono"
                aria-describedby={
                  inputId +
                  "-description" +
                  (exceeds
                    ? " " + inputId + "-overflow"
                    : invalid
                      ? " " + id + "-value-error"
                      : "")
                }
                aria-invalid={invalid || exceeds}
                spellCheck={false}
                value={draft?.text ?? value}
                clearOnReject={false}
                onRejected={() =>
                  setRejected({ source: construction, field: reading.id })
                }
                onValueChange={(text) => edit(!!draft, text)}
                {...draftCompositionEvents(!!draft, edit)}
              />
              <span
                id={inputId + "-description"}
                className="text-xs text-muted-foreground"
              >
                {description}
                {rejected?.field === reading.id && (
                  <span role="status" className="block text-foreground">
                    {t("workbench.singleLineRequired")}
                  </span>
                )}
              </span>
              {exceeds && (
                <p
                  role="alert"
                  className="text-xs text-destructive"
                  id={inputId + "-overflow"}
                >
                  {t("workbench.fields.valueTooLong", {
                    count: value.length,
                    limit,
                  })}
                </p>
              )}
            </div>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          disabled={detached || overLimit || composing}
          {...(composing && keepComposition)}
        >
          {t("workbench.fields.generate")}
        </Button>
        {construction.invalidField ? (
          <p
            id={id + "-value-error"}
            role="alert"
            className="text-sm text-destructive"
          >
            {t("workbench.fields.invalidValue", {
              path: construction.invalidField,
            })}
          </p>
        ) : null}
        {preview ? (
          <div className="flex min-w-0 flex-1 basis-52 items-center gap-2 text-sm">
            <label htmlFor={id + "-generated"}>
              {t("workbench.fields.generated")}
            </label>
            <output
              id={id + "-generated"}
              tabIndex={0}
              className="min-w-0 max-h-32 flex-1 overflow-auto wrap-anywhere rounded-md border px-2 py-1 font-mono text-xs"
            >
              {preview.hex}
            </output>
          </div>
        ) : null}
      </div>
    </form>
  );
}
