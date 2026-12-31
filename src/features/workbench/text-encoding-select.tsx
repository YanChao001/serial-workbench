import { useId, useLayoutEffect, useMemo, useRef } from "react";
import { formatHex } from "@serial-workbench/host-client";
import type { TextEncoding } from "@serial-workbench/contracts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createTextDecoder,
  ENCODING_NAMES,
  isTextEncoding,
  TEXT_ENCODINGS,
} from "@/lib/text-encoding";
import type {
  EncodingCandidate,
  EncodingDetection,
} from "@/lib/encoding-detection";

type EncodingEvidenceLabels = Record<
  | "encodingLoading"
  | "encodingLoadFailed"
  | "encodingCandidates"
  | "encodingSampleBytes"
  | "encodingEvidencePending"
  | "encodingEvidenceBom"
  | "encodingEvidenceUtf8"
  | "encodingEvidenceGuess",
  string
>;

// 样本每个字符对应一个字节。末尾可能截在多字节字符中间，预览不补替代符。
function samplePreview(bytes: Uint8Array, encoding: TextEncoding) {
  const decoded = createTextDecoder(encoding).decode(bytes, { stream: true });
  return JSON.stringify(decoded).slice(1, -1);
}

function previewCodecs(sample: string | undefined) {
  if (!sample) return;
  const bytes = Uint8Array.from(sample, (char) => char.charCodeAt(0));
  return {
    hex: formatHex(bytes),
    text: new Map(
      TEXT_ENCODINGS.map((encoding) => [
        encoding,
        samplePreview(bytes, encoding),
      ]),
    ),
  };
}

function describeCandidate(
  candidate: EncodingCandidate,
  labels: EncodingEvidenceLabels,
) {
  if (candidate.reason === "bom") return labels.encodingEvidenceBom;
  if (candidate.reason === "utf8") return labels.encodingEvidenceUtf8;
  return labels.encodingEvidenceGuess + " " + candidate.confidence + "/100";
}

export function TextEncodingSelect({
  value,
  onChange,
  onOpenChange,
  label,
  automatic,
  automaticValue,
  hint,
  evidence,
  disabled,
}: {
  value: TextEncoding | null;
  onChange: (encoding: TextEncoding | null) => void;
  onOpenChange?: (open: boolean) => void;
  label: string;
  automatic?: string;
  automaticValue?: string;
  hint?: string;
  evidence?: {
    detection?: EncodingDetection;
    failed: boolean;
    labels: EncodingEvidenceLabels;
    sample: string;
  };
  disabled?: boolean;
}) {
  const showEvidence =
    evidence && (evidence.sample.length > 0 || evidence.failed);
  const menu = useRef<HTMLDivElement>(null);
  // 首包到达时，样本说明插入到已聚焦的选项之前。保留当前选项，不重新选中。
  useLayoutEffect(() => {
    const list = menu.current;
    const active = list?.ownerDocument.activeElement;
    if (active && list?.contains(active) && active.matches('[role="option"]'))
      active.scrollIntoView({ block: "nearest" });
  }, [showEvidence]);
  const detection = evidence?.detection;
  const preferred = detection?.candidates[0];
  const sampleId = useId();
  const prefix = evidence?.sample.slice(0, 12);
  const preview = useMemo(() => previewCodecs(prefix), [prefix]);
  return (
    <Select
      disabled={disabled}
      value={value ?? "auto"}
      onOpenChange={onOpenChange}
      onValueChange={(next) => {
        if (next === "auto" && automatic) onChange(null);
        else if (isTextEncoding(next)) onChange(next);
      }}
    >
      <SelectTrigger
        size="sm"
        className="workbench-encoding-select"
        aria-label={label}
        data-automatic={value === null || undefined}
        title={
          value === null
            ? [automaticValue ?? automatic, hint].filter(Boolean).join("\n")
            : ENCODING_NAMES[value]
        }
        aria-description={hint}
      >
        <SelectValue>
          {value === null
            ? (automaticValue ?? automatic)
            : ENCODING_NAMES[value]}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        ref={menu}
        aria-describedby={showEvidence ? sampleId : undefined}
        className={
          showEvidence
            ? "workbench-encoding-menu"
            : evidence
              ? "workbench-encoding-list"
              : undefined
        }
      >
        {automatic && <SelectItem value="auto">{automatic}</SelectItem>}
        {showEvidence && (
          <>
            <SelectSeparator />
            <div id={sampleId} className="grid gap-0.5 px-1.5 py-1 text-xs">
              <div className="flex flex-wrap justify-between gap-x-2 text-muted-foreground">
                <span>
                  {evidence.labels.encodingSampleBytes} {evidence.sample.length}
                </span>
                {preferred && <span>{evidence.labels.encodingCandidates}</span>}
              </div>
              <code className="block break-words text-xs">
                HEX {preview?.hex ?? "—"}
                {evidence.sample.length > 12 ? " …" : ""}
              </code>
              <span role="status">
                {evidence.failed ? (
                  evidence.labels.encodingLoadFailed
                ) : !detection ? (
                  evidence.labels.encodingLoading
                ) : preferred ? (
                  <>
                    {ENCODING_NAMES[preferred.encoding]} ·{" "}
                    {describeCandidate(preferred, evidence.labels)}
                  </>
                ) : (
                  evidence.labels.encodingEvidencePending
                )}
              </span>
            </div>
            <SelectSeparator />
          </>
        )}
        {/* 识别结果只更新原位提示。重新分组会移除用户已经聚焦的编码。 */}
        {TEXT_ENCODINGS.map((encoding) => {
          const name = ENCODING_NAMES[encoding];
          const candidate = detection?.candidates.find(
            (item) => item.encoding === encoding,
          );
          const detail =
            candidate &&
            evidence &&
            describeCandidate(candidate, evidence.labels);
          const text = preview?.text.get(encoding);
          return (
            <SelectItem
              key={encoding}
              value={encoding}
              textValue={name}
              aria-label={name}
              aria-description={detail}
              title={detail}
            >
              {preview ? (
                <span className="workbench-codec-row">
                  <span>{name}</span>
                  <bdi
                    aria-hidden="true"
                    className="truncate font-mono text-xs"
                    title={text}
                  >
                    {text}
                  </bdi>
                  {candidate && (
                    <span
                      aria-hidden="true"
                      className="text-xs font-medium tabular-nums"
                    >
                      {candidate.reason === "guess"
                        ? candidate.confidence + "/100"
                        : candidate.reason === "bom"
                          ? "BOM"
                          : "UTF-8"}
                    </span>
                  )}
                </span>
              ) : (
                name
              )}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
