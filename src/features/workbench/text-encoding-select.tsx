import { formatHex } from "@serial-workbench/host-client";
import type { TextEncoding } from "@serial-workbench/contracts";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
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
import type { EncodingDetection } from "@/lib/encoding-detection";

type EncodingEvidenceLabels = Record<
  | "encodingCandidates"
  | "encodingSampleBytes"
  | "encodingEvidencePending"
  | "encodingEvidenceBom"
  | "encodingEvidenceUtf8"
  | "encodingEvidenceGuess",
  string
>;

// The sample stores one byte per character. A cut through a multibyte
// character should not turn a valid candidate into an apparent decode error.
function samplePreview(bytes: Uint8Array, encoding: TextEncoding) {
  const decoded = createTextDecoder(encoding).decode(bytes, { stream: true });
  return JSON.stringify(decoded).slice(1, -1);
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
    detection: EncodingDetection;
    labels: EncodingEvidenceLabels;
    sample: string;
  };
  disabled?: boolean;
}) {
  const candidates = evidence?.detection.candidates ?? [];
  const prefix = evidence?.sample
    ? Uint8Array.from(evidence.sample.slice(0, 12), (char) =>
        char.charCodeAt(0),
      )
    : undefined;
  const current = value ?? evidence?.detection.encoding;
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
        title={hint}
      >
        <SelectValue>
          {value === null
            ? (automaticValue ?? automatic)
            : ENCODING_NAMES[value]}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {automatic && <SelectItem value="auto">{automatic}</SelectItem>}
        {evidence && (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel className="max-w-64">
                {evidence.labels.encodingCandidates}
                <span className="text-muted-foreground block">
                  {evidence.labels.encodingSampleBytes}{" "}
                  {evidence.detection.sampleBytes}
                  {evidence.detection.reason === "pending" &&
                    ` · ${evidence.labels.encodingEvidencePending}`}
                </span>
                {prefix && current && (
                  <>
                    <code className="block text-xs break-words">
                      HEX {formatHex(prefix)}
                      {evidence.sample.length > prefix.length ? " …" : ""}
                    </code>
                    <span className="block break-all">
                      {ENCODING_NAMES[current]} ·{" "}
                      <bdi>{samplePreview(prefix, current)}</bdi>
                    </span>
                  </>
                )}
              </SelectLabel>
              {candidates.map(({ encoding, reason, confidence }) => {
                const name = ENCODING_NAMES[encoding];
                const detail = {
                  bom: evidence.labels.encodingEvidenceBom,
                  utf8: evidence.labels.encodingEvidenceUtf8,
                  guess: `${evidence.labels.encodingEvidenceGuess} ${confidence}/100`,
                }[reason];
                return (
                  <SelectItem
                    key={encoding}
                    value={encoding}
                    textValue={name}
                    aria-label={name}
                    aria-description={detail}
                  >
                    <span className="grid min-w-0">
                      <span>
                        {name}{" "}
                        <span
                          aria-hidden="true"
                          className="text-muted-foreground text-xs"
                        >
                          {detail}
                        </span>
                      </span>
                      {prefix && (
                        <bdi
                          aria-hidden="true"
                          className="max-w-60 truncate font-mono text-xs"
                        >
                          {samplePreview(prefix, encoding)}
                        </bdi>
                      )}
                    </span>
                  </SelectItem>
                );
              })}
            </SelectGroup>
            <SelectSeparator />
          </>
        )}
        {TEXT_ENCODINGS.filter(
          (encoding) =>
            !candidates.some((candidate) => candidate.encoding === encoding),
        ).map((encoding) => (
          <SelectItem key={encoding} value={encoding}>
            {ENCODING_NAMES[encoding]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
