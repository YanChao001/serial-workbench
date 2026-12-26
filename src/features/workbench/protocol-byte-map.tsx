import { useId, useMemo, useRef, useState } from "react";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { ProtocolReadingValue } from "./protocol-reading-value";
import type { FieldReading } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";

const roles = [
  "header",
  "address",
  "length",
  "payload",
  "checksum",
  "plain",
] as const;
type ByteRole = (typeof roles)[number];

function byteRuns(hex: string, fields: readonly FieldReading[]) {
  const bytes = hex.trim().split(/\s+/);
  const boundaries = Array.from(
    new Set([
      0,
      bytes.length,
      ...fields.flatMap(({ bytes }) => [bytes.start, bytes.end]),
    ]),
  ).sort((first, second) => first - second);
  const segments = boundaries.slice(0, -1).map((start, index) => {
    const end = boundaries[index + 1]!;
    return {
      start,
      end,
      hex: bytes.slice(start, end).join(" "),
      fields: fields.filter(
        ({ bytes }) => bytes.start <= start && bytes.end >= end,
      ),
    };
  });
  return { segments, length: bytes.length };
}

export function ProtocolByteMap({
  hex,
  origin,
  generated = false,
  readings,
}: {
  hex: string;
  origin: bigint;
  generated?: boolean;
  readings?: readonly FieldReading[];
}) {
  const { t } = useI18n();
  const id = useId();
  const [selectedId, setSelectedId] = useState<string>();
  const [assigned, setAssigned] = useState<ReadonlyMap<string, ByteRole>>(
    () => new Map(),
  );
  const { segments, length } = useMemo(
    () => byteRuns(hex, readings ?? []),
    [hex, readings],
  );
  const sourceLabel = t(
    generated ? "workbench.fields.generatedSource" : "workbench.fields.source",
  );
  const shared = segments.some((segment) => segment.fields.length > 1);
  const source = useRef<HTMLDivElement>(null);
  const ordered = useMemo(
    () => readings?.slice().sort((a, b) => a.bytes.start - b.bytes.start),
    [readings],
  );
  function inspect(field: FieldReading) {
    setSelectedId(field.id);
    // 只滚动字节区，保留外层工具窗位置和当前焦点。
    const viewport = source.current;
    const segment = viewport?.querySelector(
      `[data-byte-start="${field.bytes.start}"]`,
    );
    if (!viewport || !segment) return;
    const bounds = viewport.getBoundingClientRect();
    const bytes = segment.getBoundingClientRect();
    if (bytes.top < bounds.top || bytes.bottom > bounds.bottom)
      viewport.scrollTop += bytes.top - bounds.top - viewport.clientTop;
  }
  const selected = readings?.find(({ id }) => id === selectedId);
  const range = (start: number, end: number) =>
    t("workbench.fields.byteRange", {
      start: (origin + BigInt(start)).toString(),
      end: (origin + BigInt(end)).toString(),
    });

  function role(field: FieldReading): ByteRole {
    const explicit = assigned.get(field.id);
    if (explicit) return explicit;
    if (field.kind === "checksum") return "checksum";
    return roles.find((value) => value === field.id) ?? "plain";
  }

  return (
    <section
      aria-labelledby={id + "-title"}
      className="protocol-byte-map grid min-w-0 gap-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h4 id={id + "-title"} className="text-sm font-medium">
          {t("workbench.fields.byteMap")}
        </h4>
        <span className="text-xs tabular-nums wrap-anywhere">
          {`${sourceLabel} [${origin}, ${origin + BigInt(length)})`}
        </span>
      </div>
      {ordered?.length ? (
        <p id={id + "-keys"} className="text-xs text-muted-foreground">
          {t("workbench.fields.byteKeys")}
          {shared ? " " + t("workbench.fields.sharedBytes") : null}
        </p>
      ) : null}
      <div
        ref={source}
        aria-describedby={ordered?.length ? id + "-keys" : undefined}
        onKeyDown={(event) => {
          if (
            !ordered?.length ||
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey
          )
            return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const direction = event.key === "ArrowRight" ? 1 : -1;
          const index = selected
            ? ordered.indexOf(selected)
            : direction === 1
              ? -1
              : ordered.length;
          const next = ordered[index + direction];
          if (next) {
            if (event.target !== event.currentTarget)
              event.currentTarget.focus({ preventScroll: true });
            inspect(next);
          }
        }}
        role="region"
        aria-label={sourceLabel}
        tabIndex={0}
        data-surface="reading"
        className="max-h-48 min-w-0 overflow-auto rounded-md border p-2 font-mono text-xs leading-6 wrap-anywhere"
      >
        {segments.map(({ start, end, hex, fields }, index) => {
          const activeIndex = fields.findIndex(({ id }) => id === selected?.id);
          const matching = fields[Math.max(0, activeIndex)];
          return (
            <span key={start}>
              {index > 0 ? " " : null}
              {matching ? (
                <button
                  type="button"
                  data-byte-start={start}
                  data-surface="transparent"
                  data-field-role={role(matching)}
                  aria-label={t("workbench.fields.inspectBytes", {
                    field: matching.id,
                    hex,
                  })}
                  aria-pressed={matching.id === selected?.id}
                  aria-describedby={
                    matching.id === selected?.id
                      ? id + "-field-details"
                      : undefined
                  }
                  title={range(start, end)}
                  tabIndex={-1}
                  className="max-w-full rounded-sm px-0.5 text-start font-mono text-xs wrap-anywhere whitespace-normal"
                  onClick={() =>
                    setSelectedId((fields[activeIndex + 1] ?? fields[0]!).id)
                  }
                >
                  {hex}
                </button>
              ) : (
                <span data-unclassified-bytes="" title={range(start, end)}>
                  {hex}
                </span>
              )}
            </span>
          );
        })}
      </div>

      {readings?.length ? (
        <div
          role="group"
          aria-label={t("workbench.fields.name")}
          className="flex flex-wrap gap-1.5"
        >
          {readings.map((field) => (
            <Button
              key={field.id}
              type="button"
              variant="ghost"
              size="sm"
              data-field-role={role(field)}
              aria-pressed={field.id === selected?.id}
              aria-describedby={
                field.id === selected?.id ? id + "-field-details" : undefined
              }
              className="h-auto min-h-7 max-w-full wrap-anywhere whitespace-normal"
              onClick={() => inspect(field)}
            >
              {field.id}
            </Button>
          ))}
        </div>
      ) : null}

      <div aria-live="polite">
        {selected ? (
          <div className="flex min-w-0 flex-wrap items-start gap-2 border-t pt-2 text-sm">
            <div
              id={id + "-field-details"}
              className="min-w-0 flex-1 basis-52 wrap-anywhere"
            >
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{selected.id}</span>
                <ProtocolReadingValue reading={selected} />
              </div>
              <p className="text-muted-foreground tabular-nums">
                {range(selected.bytes.start, selected.bytes.end)}
                {selected.bits
                  ? " · " + t("workbench.fields.bitRange", selected.bits)
                  : null}
              </p>
              {selected.kind !== "bytes" && selected.kind !== "checksum" ? (
                <p className="font-mono text-xs">{selected.rawHex}</p>
              ) : null}
            </div>
            <label className="grid min-w-0 w-44 max-w-full gap-1 text-xs">
              <span>{t("workbench.fields.byteRole")}</span>
              <OptionsSelect
                label={t("workbench.fields.byteRole")}
                value={role(selected)}
                options={roles.map((value) => ({
                  value,
                  label: t(`workbench.fields.role.${value}`),
                }))}
                onValueChange={(value) =>
                  setAssigned((current) =>
                    new Map(current).set(selected.id, value),
                  )
                }
              />
            </label>
          </div>
        ) : null}
      </div>
    </section>
  );
}
