import { useId, useMemo, useState } from "react";
import type { CommandDraft } from "@serial-workbench/contracts";
import { preventEditorEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { GuardedActionButton } from "./guarded-action-button";
import { keepComposition, useDraftInput } from "./use-draft-input";
import { CLIENT_DRAFT_MAX_BYTES } from "@/lib/client-settings";
import {
  expandCommandTemplate,
  parseCommandTemplate,
} from "./command-template";

function TemplateVariableInput({
  id,
  name,
  value,
  disabled,
  composing,
  setComposing,
  limitId,
  onChange,
}: {
  id: string;
  name: string;
  value?: string;
  disabled: boolean;
  composing: boolean;
  setComposing: (active: boolean) => void;
  limitId?: string;
  onChange: (value: string | undefined) => void;
}) {
  const { t } = useI18n();
  const input = useDraftInput();
  const [inputVersion, setInputVersion] = useState(0);
  const [candidate, setCandidate] = useState<string>();
  function finish(valueAfter: string) {
    setCandidate(undefined);
    setComposing(false);
    // 取消选词要保留用户明确选择的空值。
    if (valueAfter !== (value ?? "")) onChange(valueAfter || undefined);
  }
  const empty = value === "";
  const status =
    value === undefined
      ? t("commandLibrary.variableMissing")
      : empty
        ? t("commandLibrary.variableEmpty")
        : !value.trim()
          ? t("commandLibrary.variableWhitespace")
          : undefined;
  return (
    <>
      <div className="col-span-full flex min-w-0 flex-wrap items-baseline gap-x-2">
        <label htmlFor={id} className="wrap-anywhere">
          {t("commandLibrary.variable", { name })}
        </label>
        {status && (
          <span id={id + "-state"} className="text-xs text-muted-foreground">
            {status}
          </span>
        )}
      </div>
      <Textarea
        id={id}
        ref={input}
        rows={1}
        className="min-h-0 min-w-0 font-mono"
        spellCheck={false}
        disabled={disabled}
        value={candidate ?? value ?? ""}
        onCompositionStart={({ currentTarget }) => {
          setCandidate(currentTarget.value);
          setComposing(true);
        }}
        onCompositionEnd={({ currentTarget }) => finish(currentTarget.value)}
        onBlur={({ currentTarget }) => {
          if (
            candidate !== undefined &&
            currentTarget.ownerDocument.activeElement !== currentTarget
          )
            finish(currentTarget.value);
        }}
        aria-invalid={!!limitId}
        aria-describedby={limitId ?? (status ? id + "-state" : undefined)}
        onKeyDown={preventEditorEnter}
        onChange={(event) => {
          setInputVersion((version) => version + 1);
          if (candidate !== undefined) setCandidate(event.currentTarget.value);
          else onChange(event.currentTarget.value || undefined);
        }}
      />
      <GuardedActionButton
        scope={`${inputVersion}:${empty}:${disabled}:${composing}`}
        className="w-full"
        variant="outline"
        aria-label={t(
          empty
            ? "commandLibrary.unsetVariable"
            : "commandLibrary.emptyVariable",
          { name },
        )}
        {...(composing && keepComposition)}
        disabled={disabled || composing}
        onClick={() => onChange(empty ? undefined : "")}
      >
        {t(empty ? "commandLibrary.unsetValue" : "commandLibrary.emptyValue")}
      </GuardedActionButton>
    </>
  );
}

export function CommandTemplateApplication({
  command,
  hidden,
  composing,
  setComposing,
  hasDraft,
  disabled,
  onUse,
}: {
  command: CommandDraft;
  hidden: boolean;
  composing: boolean;
  setComposing: (active: boolean) => void;
  hasDraft: boolean;
  disabled: boolean;
  onUse: (command: CommandDraft) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const limitId = id + "-limit";
  const template = useMemo(
    () => parseCommandTemplate(command.body),
    [command.body],
  );
  // 同一变量可出现在多处。任何修改都让按下时的整份预览失效。
  const [{ values, revision }, setVariables] = useState(() => ({
    values: new Map<string, string>(),
    revision: 0,
  }));
  const expanded = useMemo(
    () => expandCommandTemplate(template.parts, values),
    [template, values],
  );
  const body = expanded.kind === "ready" ? expanded.body : undefined;
  const missing =
    expanded.kind === "missing"
      ? template.variables.findIndex((name) => !values.has(name))
      : -1;
  function changeValue(name: string, value: string | undefined) {
    // 只有“使用空值”能确认空参数。删光内容时恢复待填，不裁掉实际输入的空格。
    setVariables((current) => {
      const next = new Map(current.values);
      if (value === undefined) next.delete(name);
      else next.set(name, value);
      return { values: next, revision: current.revision + 1 };
    });
  }

  return (
    <div hidden={hidden} className="grid min-w-0 gap-2 border-t pt-3 pb-1">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 text-sm empty:hidden">
        {template.variables.map((name, index) => (
          <TemplateVariableInput
            key={name}
            id={id + "-" + index}
            name={name}
            value={values.get(name)}
            disabled={disabled}
            composing={composing}
            setComposing={setComposing}
            limitId={expanded.kind === "limit" ? limitId : undefined}
            onChange={(value) => changeValue(name, value)}
          />
        ))}
      </div>
      {expanded.kind === "limit" && (
        <p role="status" id={limitId} className="text-sm text-destructive">
          {t("commandLibrary.expandedLimit", { max: CLIENT_DRAFT_MAX_BYTES })}
        </p>
      )}
      {body === "" && (
        <p
          role="status"
          id={id + "-empty"}
          className="text-sm text-muted-foreground"
        >
          {t("commandLibrary.emptyResult")}
        </p>
      )}
      {body && (template.variables.length > 0 || body !== command.body) && (
        <div className="grid min-w-0 gap-1 text-sm">
          <span>{t("commandLibrary.draftPreview")}</span>
          <pre className="max-h-24 overflow-auto rounded-md bg-muted px-2 py-1 font-mono whitespace-pre-wrap wrap-anywhere">
            {body}
          </pre>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {missing >= 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            {...(composing && keepComposition)}
            disabled={disabled || composing}
            onClick={() => document.getElementById(id + "-" + missing)?.focus()}
          >
            {t("commandLibrary.locateVariable")}
          </Button>
        )}
        <GuardedActionButton
          scope={`${revision}:${hasDraft}:${disabled}:${composing}`}
          size="sm"
          aria-describedby={body === "" ? id + "-empty" : undefined}
          {...(composing && keepComposition)}
          disabled={disabled || composing || !body}
          onClick={() => {
            if (body) onUse({ ...command, body });
          }}
        >
          {t(
            hasDraft
              ? "commandLibrary.replaceDraft"
              : "commandLibrary.applyDraft",
          )}
        </GuardedActionButton>
      </div>
    </div>
  );
}
