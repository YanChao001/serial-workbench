import {
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { StreamItem, TextEncoding } from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEncodingDetection } from "@/hooks/use-encoding-detection";
import { createTextDecoder } from "@/lib/text-encoding";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { receiveTextSample } from "./encoding-sample";
import { draftCompositionEvents, keepComposition } from "./use-draft-input";
import {
  characterRemapLimits,
  remapCharacters,
  type CharacterRemapRules,
} from "./character-remap";

type Direction = "rx" | "tx";
type RemapDraft = Omit<CharacterRemapRules, "replacements"> & {
  sample: "current" | "example";
  replacements: readonly { id: number; source: string; replacement: string }[];
};

const emptyDraft: RemapDraft = {
  newline: "keep",
  backspace: "keep",
  letterCase: "keep",
  sample: "current",
  replacements: [],
};
function draftFromRules(rules: CharacterRemapRules | undefined): RemapDraft {
  return rules
    ? {
        ...rules,
        sample: "current",
        replacements: rules.replacements.map((entry, index) => ({
          ...entry,
          id: index + 1,
        })),
      }
    : emptyDraft;
}

function rulesOf(draft: RemapDraft): CharacterRemapRules {
  return {
    newline: draft.newline,
    backspace: draft.backspace,
    letterCase: draft.letterCase,
    replacements: draft.replacements.map(({ source, replacement }) => ({
      source,
      replacement,
    })),
  };
}
const example = { rx: "temp=2\b5\r\nOK\r", tx: "status?\nnext=x\b3" };

function asEscapedText(value: string) {
  return JSON.stringify(value)
    .slice(1, -1)
    .replace(
      /[\u007f-\u009f]/gu,
      (character) =>
        "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"),
    );
}

function Field({
  label,
  id,
  children,
}: {
  label: string;
  id: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      {children}
    </div>
  );
}

export function CharacterRemapTool({
  items,
  receiveEncoding,
  sendText,
  appliedReceive,
  onApplyReceive,
  appliedSend,
  onApplySend,
}: {
  items: readonly StreamItem[];
  receiveEncoding: TextEncoding | null;
  sendText?: string;
  appliedReceive?: CharacterRemapRules;
  onApplyReceive?: (rules: CharacterRemapRules) => void;
  appliedSend?: CharacterRemapRules;
  onApplySend?: (rules: CharacterRemapRules) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const nextRow = useRef(
    Math.max(
      appliedReceive?.replacements.length ?? 0,
      appliedSend?.replacements.length ?? 0,
    ),
  );
  const addReplacement = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<number | "add" | null>(null);
  const [direction, setDirection] = useState<Direction>("rx");
  const [preedit, setPreedit] = useState<{ id: string; text: string }>();
  const [rejected, setRejected] = useState<string>();
  const composing = !!preedit;
  const guard = composing ? keepComposition : undefined;
  const [drafts, setDrafts] = useState(() => ({
    rx: draftFromRules(appliedReceive),
    tx: draftFromRules(appliedSend),
  }));
  const draft = drafts[direction];
  useLayoutEffect(() => {
    const row = focusRow.current;
    if (row === null) return;
    focusRow.current = null;
    const control =
      row === "add"
        ? addReplacement.current
        : document.getElementById(id + "-" + row + "-source");
    control?.focus();
  }, [draft.replacements, id]);
  const change = (patch: Partial<RemapDraft>) => {
    setRejected(undefined);
    setDrafts((current) => ({
      ...current,
      [direction]: { ...current[direction], ...patch },
    }));
  };
  const rules = rulesOf(draft);
  const applied = direction === "rx" ? appliedReceive : appliedSend;
  const apply = direction === "rx" ? onApplyReceive : onApplySend;
  const matches = (
    edited: RemapDraft,
    saved: CharacterRemapRules | undefined,
  ) =>
    JSON.stringify(rulesOf(edited)) ===
    JSON.stringify(saved ?? rulesOf(emptyDraft));
  const rxDirty = !matches(drafts.rx, appliedReceive);
  const txDirty = !matches(drafts.tx, appliedSend);
  const changed = direction === "rx" ? rxDirty : txDirty;
  useUnsavedWork({
    id,
    label: t("characterRemap.title"),
    dirty: rxDirty || txDirty,
    discard: () =>
      setDrafts({
        rx: draftFromRules(appliedReceive),
        tx: draftFromRules(appliedSend),
      }),
    retainAfterUnmount: false,
  });

  const sample = useMemo(
    () =>
      direction === "rx" && draft.sample === "current"
        ? receiveTextSample(items)
        : undefined,
    [direction, draft.sample, items],
  );
  const { detection, loading, failed } = useEncodingDetection(
    receiveEncoding === null ? sample?.bytes : undefined,
  );
  const encoding = receiveEncoding ?? detection?.encoding;
  const original = useMemo(() => {
    if (draft.sample === "example") return example[direction];
    if (direction === "tx") return sendText;
    if (!sample?.bytes || !encoding) return;
    return createTextDecoder(encoding).decode(
      Uint8Array.from(sample.bytes, (byte) => byte.charCodeAt(0)),
      { stream: !sample.completeMessage },
    );
  }, [direction, draft.sample, sample, encoding, sendText]);
  const limit = characterRemapLimits.previewInput;
  const splitPoint = original?.codePointAt(limit - 1) ?? 0;
  const shown = original?.slice(0, splitPoint > 0xffff ? limit - 1 : limit);
  const mapped = useMemo(
    () =>
      remapCharacters(shown ?? "", draft, characterRemapLimits.previewOutput),
    [shown, draft],
  );
  const rowIssues = !mapped.ok && mapped.code === "rows" ? mapped.issues : [];
  const previewIssue =
    !mapped.ok && mapped.code !== "rows" ? mapped : undefined;
  const updateRow = (
    row: number,
    field: "source" | "replacement",
    value: string,
  ) =>
    change({
      replacements: draft.replacements.map((item) =>
        item.id === row ? { ...item, [field]: value } : item,
      ),
    });
  const newlineOptions = (["keep", "cr", "lf", "crlf"] as const).map(
    (value) => ({
      value,
      label: t(`characterRemap.newline.${value}`),
    }),
  );
  const backspaceOptions = (["keep", "remove", "apply"] as const).map(
    (value) => ({
      value,
      label: t(`characterRemap.backspace.${value}`),
    }),
  );
  const caseOptions = (["keep", "lower", "upper"] as const).map((value) => ({
    value,
    label: t(`characterRemap.case.${value}`),
  }));

  function applyStatus() {
    if (!apply)
      return t(
        direction === "rx"
          ? "characterRemap.receiveConnect"
          : "characterRemap.sendConnect",
      );
    if (changed)
      return t(
        applied ? "characterRemap.previousActive" : "characterRemap.pending",
      );
    if (applied)
      return t(
        direction === "rx"
          ? "characterRemap.receiveApplied"
          : "characterRemap.sendApplied",
      );
    return null;
  }

  return (
    <div
      className="workbench-tool-form workbench-tool-form-fixed workbench-remap min-w-0"
      onKeyDownCapture={guardControlActivation}
    >
      <ToggleGroup
        type="single"
        disabled={composing}
        {...guard}
        value={direction}
        aria-label={t("characterRemap.direction")}
        onValueChange={(value) => {
          if (value === "rx" || value === "tx") {
            setRejected(undefined);
            setDirection(value);
          }
        }}
      >
        <ToggleGroupItem value="rx">
          {t("characterRemap.receive")}
        </ToggleGroupItem>
        <ToggleGroupItem value="tx">{t("characterRemap.send")}</ToggleGroupItem>
      </ToggleGroup>

      <div className="workbench-tool-page flex-1 space-y-2" key={direction}>
        <div className="workbench-form-grid">
          <Field label={t("characterRemap.newline")} id={id + "-newline"}>
            <OptionsSelect
              disabled={composing}
              id={id + "-newline"}
              value={draft.newline}
              options={newlineOptions}
              onValueChange={(newline) => change({ newline })}
            />
          </Field>
          <Field label={t("characterRemap.backspace")} id={id + "-backspace"}>
            <OptionsSelect
              disabled={composing}
              id={id + "-backspace"}
              value={draft.backspace}
              options={backspaceOptions}
              onValueChange={(backspace) => change({ backspace })}
            />
          </Field>
          <Field label={t("characterRemap.case")} id={id + "-case"}>
            <OptionsSelect
              disabled={composing}
              id={id + "-case"}
              value={draft.letterCase}
              options={caseOptions}
              onValueChange={(letterCase) => change({ letterCase })}
            />
          </Field>
        </div>

        <section
          aria-labelledby={id + "-replacements"}
          className="space-y-2 border-t pt-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id={id + "-replacements"} className="text-sm font-medium">
              {t("characterRemap.replacements")}
            </h3>
            <Button
              ref={addReplacement}
              {...guard}
              type="button"
              size="sm"
              variant="outline"
              disabled={
                composing ||
                draft.replacements.length >= characterRemapLimits.replacements
              }
              onClick={() => {
                const row = ++nextRow.current;
                focusRow.current = row;
                change({
                  replacements: [
                    ...draft.replacements,
                    { id: row, source: "", replacement: "" },
                  ],
                });
              }}
            >
              {t("characterRemap.add")}
            </Button>
          </div>
          {draft.replacements.map((value, index) => {
            const row = id + "-" + value.id;
            const issue = rowIssues.find((entry) => entry.row === index)?.code;
            const rejectedRow =
              rejected === row + "-source" || rejected === row + "-replacement";
            return (
              <div key={value.id} className="space-y-1.5">
                <div className="workbench-remap-row">
                  {(["source", "replacement"] as const).map((field) => {
                    const fieldId = row + "-" + field;
                    const invalid =
                      field === "source"
                        ? issue === "source" || issue === "duplicate"
                        : issue === "replacement";
                    const candidate =
                      preedit?.id === fieldId ? preedit : undefined;
                    function edit(active: boolean, text: string) {
                      setRejected(undefined);
                      setPreedit(active ? { id: fieldId, text } : undefined);
                      if (!active && text !== value[field])
                        updateRow(value.id, field, text);
                    }
                    return (
                      <Field
                        key={field}
                        label={t(`characterRemap.${field}`)}
                        id={fieldId}
                      >
                        <SingleLineDraftInput
                          id={fieldId}
                          type="text"
                          className="font-mono"
                          spellCheck={false}
                          value={candidate?.text ?? value[field]}
                          aria-invalid={invalid}
                          aria-describedby={
                            rejected === fieldId
                              ? row + "-rejected"
                              : invalid
                                ? row + "-issue"
                                : undefined
                          }
                          allowInlineControls
                          clearOnReject={false}
                          onRejected={() => setRejected(fieldId)}
                          onValueChange={(text) => edit(!!candidate, text)}
                          {...draftCompositionEvents(!!candidate, edit)}
                        />
                      </Field>
                    );
                  })}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="justify-self-start"
                    disabled={composing}
                    {...guard}
                    onClick={() => {
                      const neighbor =
                        draft.replacements[index + 1] ??
                        draft.replacements[index - 1];
                      focusRow.current = neighbor?.id ?? "add";
                      change({
                        replacements: draft.replacements.filter(
                          (item) => item.id !== value.id,
                        ),
                      });
                    }}
                  >
                    {t("characterRemap.remove")}
                  </Button>
                </div>
                {rejectedRow && (
                  <p
                    id={row + "-rejected"}
                    role="status"
                    className="text-xs text-destructive"
                  >
                    {t("characterRemap.singleLine")}
                  </p>
                )}
                {issue && (
                  <p
                    className="text-sm text-destructive"
                    id={row + "-issue"}
                    role="status"
                  >
                    {t(`characterRemap.error.${issue}`, {
                      limit: characterRemapLimits.replacementLength,
                    })}
                  </p>
                )}
              </div>
            );
          })}
        </section>

        <section
          className="space-y-2 border-t pt-2"
          aria-label={t("characterRemap.preview")}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <ToggleGroup
              type="single"
              disabled={composing}
              {...guard}
              value={draft.sample}
              aria-label={t("characterRemap.sample")}
              onValueChange={(value) => {
                if (value === "current" || value === "example")
                  change({ sample: value });
              }}
            >
              <ToggleGroupItem value="current">
                {t("characterRemap.current")}
              </ToggleGroupItem>
              <ToggleGroupItem value="example">
                {t("characterRemap.example")}
              </ToggleGroupItem>
            </ToggleGroup>
            <p
              className="text-xs text-muted-foreground"
              role={failed ? "alert" : loading ? "status" : undefined}
            >
              {failed
                ? t("workbench.encodingLoadFailed")
                : loading
                  ? t("workbench.encodingLoading")
                  : shown === undefined || shown.length === 0
                    ? t(
                        direction === "tx"
                          ? "characterRemap.emptySend"
                          : "characterRemap.emptyReceive",
                      )
                    : t("characterRemap.escaped")}
            </p>
          </div>
          <div className="workbench-form-grid workbench-form-grid-pair">
            <Field label={t("characterRemap.before")} id={id + "-before"}>
              <Textarea
                id={id + "-before"}
                className="min-h-20 resize-y font-mono"
                readOnly
                value={shown === undefined ? "" : asEscapedText(shown)}
              />
            </Field>
            <Field label={t("characterRemap.after")} id={id + "-after"}>
              <Textarea
                id={id + "-after"}
                className="min-h-20 resize-y font-mono"
                readOnly
                value={mapped.ok ? asEscapedText(mapped.text) : ""}
              />
            </Field>
          </div>
          {original && original.length > limit && (
            <p className="text-xs text-muted-foreground">
              {t("characterRemap.sampleLimit", { limit })}
            </p>
          )}
          {previewIssue && (
            <p className="text-sm text-destructive" role="status">
              {t(`characterRemap.error.${previewIssue.code}`)}
            </p>
          )}
        </section>
      </div>
      <div className="workbench-tool-footer">
        <p
          className="me-auto text-xs text-muted-foreground empty:hidden"
          role="status"
        >
          {applyStatus()}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={composing}
          {...guard}
          aria-disabled={composing || !changed}
          className="aria-disabled:opacity-50"
          onClick={() => {
            if (changed)
              change({ ...draftFromRules(applied), sample: draft.sample });
          }}
        >
          {t("characterRemap.revert")}
        </Button>
        <Button
          type="button"
          size="sm"
          {...guard}
          disabled={
            composing || !apply || (!mapped.ok && mapped.code !== "output")
          }
          onClick={() => apply?.(rules)}
        >
          {t(
            direction === "rx"
              ? "characterRemap.receiveApply"
              : "characterRemap.sendApply",
          )}
        </Button>
      </div>
    </div>
  );
}
