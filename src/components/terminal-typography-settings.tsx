import { useId, useRef, useState, type FocusEvent } from "react";
import { defaults, type TerminalTypography } from "@serial-workbench/contracts";
import {
  guardControlActivation,
  preventEditorEnter,
} from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { terminalTypographyStyle } from "@/features/workbench/stream-presentation";
import { Button } from "@/components/ui/button";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";
import { Switch } from "@/components/ui/switch";
import { SettingRow } from "@/components/setting-row";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import { useUnsavedWork } from "@/providers/unsaved-work";

type TextField = "fontFamily" | "fontSize" | "lineHeightPercent";
type TypographyDraft = Partial<Record<TextField, string>>;

export function TerminalTypographySettings() {
  const { t } = useI18n();
  const { settings, update, sharedBlock } = useSettings();
  const id = useId();
  const group = useRef<HTMLFieldSetElement>(null);
  const [draft, setDraft] = useState<TypographyDraft>({});
  const typography =
    settings.terminal.typography ?? defaults.terminalTypography;
  const values = {
    fontFamily: draft.fontFamily ?? typography.fontFamily,
    fontSize: draft.fontSize ?? String(typography.fontSize),
    lineHeightPercent:
      draft.lineHeightPercent ?? String(typography.lineHeightPercent),
  };
  const errors = {
    fontFamily:
      !values.fontFamily.trim() ||
      /\p{Cc}|[\uD800-\uDFFF]/u.test(values.fontFamily) ||
      [...values.fontFamily].length > 128 ||
      (draft.fontFamily !== undefined &&
        typeof globalThis.CSS?.supports === "function" &&
        !CSS.supports("font-family", values.fontFamily)),
    fontSize:
      !values.fontSize.trim() ||
      !Number.isInteger(Number(values.fontSize)) ||
      Number(values.fontSize) < 8 ||
      Number(values.fontSize) > 48,
    lineHeightPercent:
      !values.lineHeightPercent.trim() ||
      !Number.isInteger(Number(values.lineHeightPercent)) ||
      Number(values.lineHeightPercent) < 100 ||
      Number(values.lineHeightPercent) > 300,
  };
  const dirty = Object.keys(draft).length > 0;
  const invalid = Object.values(errors).some(Boolean);

  const preview: TerminalTypography = invalid
    ? typography
    : {
        ...typography,
        fontFamily: values.fontFamily,
        fontSize: Number(values.fontSize),
        lineHeightPercent: Number(values.lineHeightPercent),
      };

  function change(field: TextField, value: string) {
    const next = { ...draft, [field]: value };
    if (value === String(typography[field])) delete next[field];
    setDraft(next);
  }

  function apply() {
    if (sharedBlock) throw { code: "PERMISSION_DENIED" };
    if (invalid) throw { code: "VALIDATION" };
    if (!dirty) return;
    update({ terminal: { ...settings.terminal, typography: preview } });
    setDraft({});
  }

  function applyOnBlur(event: FocusEvent<HTMLInputElement>) {
    if (
      event.relatedTarget instanceof Element &&
      event.relatedTarget.closest("[data-typography-action]")
    )
      return;
    if (!invalid && !sharedBlock) apply();
  }

  useUnsavedWork({
    id,
    label: t("settings.terminalTypography"),
    dirty,
    save: async (signal) => {
      signal?.throwIfAborted();
      apply();
    },
    discard: (signal) => {
      signal?.throwIfAborted();
      setDraft({});
    },
  });

  const fields = [
    {
      key: "fontFamily",
      label: "settings.terminalFontFamily",
      hint: "settings.terminalFontFamilyHint",
      error: "settings.terminalFontFamilyError",
      type: "text",
    },
    {
      key: "fontSize",
      label: "settings.terminalFontSize",
      hint: "settings.terminalFontSizeHint",
      error: "settings.terminalFontSizeError",
      type: "number",
      min: 8,
      max: 48,
    },
    {
      key: "lineHeightPercent",
      label: "settings.terminalLineHeight",
      hint: "settings.terminalLineHeightHint",
      error: "settings.terminalLineHeightError",
      type: "number",
      min: 100,
      max: 300,
    },
  ] as const;

  return (
    <fieldset
      ref={group}
      data-surface="panel"
      id="settings-terminalTypography"
      tabIndex={-1}
      className="settings-fieldset"
    >
      <legend className="text-sm font-medium">
        {t("settings.terminalTypography")}
      </legend>
      <p className="text-xs text-muted-foreground">
        {t(
          sharedBlock === "settings.sharedReadOnly"
            ? "settings.terminalReadOnly"
            : (sharedBlock ?? "settings.terminalTypographyHint"),
        )}
      </p>
      <form
        className="terminal-typography-form mt-2"
        noValidate
        onKeyDownCapture={guardControlActivation}
        onSubmit={(event) => {
          event.preventDefault();
          if (invalid || sharedBlock) return;
          apply();
          if (
            event.currentTarget.ownerDocument.activeElement?.matches(
              "[data-typography-action]",
            )
          )
            group.current?.focus();
        }}
      >
        <div className="settings-list">
          {fields.map((field) => {
            const inputId = `${id}-${field.key}`;
            const invalidField =
              draft[field.key] !== undefined && errors[field.key];
            return (
              <SettingRow
                key={field.key}
                label={<label htmlFor={inputId}>{t(field.label)}</label>}
              >
                <div className="w-full space-y-1">
                  <SingleLineDraftInput
                    readOnly={!!sharedBlock}
                    id={inputId}
                    type={field.type}
                    min={"min" in field ? field.min : undefined}
                    max={"max" in field ? field.max : undefined}
                    step={field.type === "number" ? 1 : undefined}
                    value={values[field.key]}
                    onValueChange={(value) => change(field.key, value)}
                    onKeyDown={(event) => {
                      if (!isInitialShortcutPress(event.nativeEvent))
                        preventEditorEnter(event);
                    }}
                    onBlur={applyOnBlur}
                    aria-invalid={invalidField}
                    aria-describedby={`${inputId}-hint`}
                  />
                  <p
                    key={invalidField ? "error" : "hint"}
                    id={`${inputId}-hint`}
                    role={invalidField ? "alert" : undefined}
                    className={
                      invalidField
                        ? "text-xs text-destructive"
                        : "text-xs text-muted-foreground"
                    }
                  >
                    {t(invalidField ? field.error : field.hint)}
                  </p>
                </div>
              </SettingRow>
            );
          })}
          <SettingRow
            label={
              <label htmlFor={`${id}-ligatures`}>
                {t("settings.terminalLigatures")}
              </label>
            }
          >
            <div className="w-full space-y-1">
              <Switch
                id={`${id}-ligatures`}
                disabled={!!sharedBlock}
                checked={typography.ligatures}
                onCheckedChange={(ligatures) =>
                  update({
                    terminal: {
                      ...settings.terminal,
                      typography: { ...typography, ligatures },
                    },
                  })
                }
                aria-describedby={`${id}-ligatures-hint`}
              />
              <p
                id={`${id}-ligatures-hint`}
                className="text-xs text-muted-foreground"
              >
                {t("settings.terminalLigaturesHint")}
              </p>
            </div>
          </SettingRow>
        </div>
        {dirty ? (
          <div
            className="mt-3 flex flex-wrap justify-end gap-2"
            onMouseDown={(event) => {
              // 部分平台点击按钮不会移交焦点，避免失焦先于复原提交。
              if (event.button === 0 && event.target instanceof Element)
                event.target
                  .closest<HTMLButtonElement>("[data-typography-action]")
                  ?.focus();
            }}
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-typography-action
              onClick={() => {
                setDraft({});
                group.current?.focus();
              }}
            >
              {t("settings.terminalTypographyRevert")}
            </Button>
            <Button
              type="submit"
              size="sm"
              data-typography-action
              disabled={invalid || !!sharedBlock}
            >
              {t("settings.terminalTypographyApply")}
            </Button>
          </div>
        ) : null}
      </form>
      <p id={`${id}-preview`} className="mt-3 text-xs text-muted-foreground">
        {t(
          invalid
            ? "settings.terminalPreviewApplied"
            : "settings.terminalPreview",
        )}
      </p>
      <pre
        role="region"
        aria-labelledby={`${id}-preview`}
        tabIndex={0}
        dir="ltr"
        className="mt-1 max-h-32 max-w-full select-text overflow-auto p-2"
        style={terminalTypographyStyle(preview)}
      >
        {"TX  AT+INFO\\r\\n\nRX  0O 1Il => OK"}
      </pre>
    </fieldset>
  );
}
