import { useId, useMemo, useRef, useState, type RefObject } from "react";
import type { WorkspaceChartBinding } from "@serial-workbench/contracts";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { matchesShortcut } from "@/commands/shortcuts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogCancel,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";

type Common = {
  title: string;
  description: string;
  action: string;
  disabled: boolean;
  close: () => void;
  afterApply?: RefObject<HTMLButtonElement | null>;
};

function useChartChanged(chart: WorkspaceChartBinding | undefined) {
  const current = useMemo(() => JSON.stringify(chart), [chart]);
  const [original] = useState(current);
  return current !== original;
}

export function ChartConfirmation({
  chart,
  title,
  description,
  action,
  disabled,
  close,
  apply,
  afterApply,
}: Common & { apply: () => void; chart?: WorkspaceChartBinding }) {
  const { t } = useI18n();
  const stale = useChartChanged(chart);
  const cancel = useRef<HTMLButtonElement>(null);
  const applied = useRef(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocusRef={cancel}
        onCloseAutoFocus={(event) => {
          if (applied.current && afterApply?.current) {
            event.preventDefault();
            afterApply.current.focus();
          }
        }}
        onKeyDownCapture={guardControlActivation}
        {...confirmationKeys(false, close)}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {description}
        </DialogDescription>
        {stale && <p role="alert">{t("workbench.chartEditor.changed")}</p>}
        <DialogFooter>
          <DialogCancel ref={cancel} size="sm">
            {t("common.cancel")}
          </DialogCancel>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={disabled || stale}
            onClick={() => {
              if (disabled || stale || applied.current) return;
              applied.current = true;
              apply();
              close();
            }}
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChartEditDialog({
  title,
  description,
  action,
  disabled,
  close,
  initial,
  label,
  chart,
  multiline = false,
  prepare,
  afterApply,
}: Common & {
  initial: string;
  label: string;
  chart: WorkspaceChartBinding | undefined;
  multiline?: boolean;
  // 一次解析同时产生校验提示或可执行的草稿修改。
  prepare: (value: string) => string | (() => void);
}) {
  const { t } = useI18n();
  const id = useId();
  const [original] = useState(initial);
  const [value, setValue] = useState(initial);
  const [review, setReview] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const applied = useRef(false);
  const dirty = value !== original;
  // 外部工作区快照可能在编辑时替换同名页或通道。保留输入供复制，禁止覆盖新目标。
  const stale = useChartChanged(chart);
  const result = stale ? t("workbench.chartEditor.changed") : prepare(value);
  const problem =
    typeof result === "string" && (stale || dirty || !!value)
      ? result
      : undefined;
  useUnsavedWork({
    id,
    label: title,
    dirty,
    discard: close,
    retainAfterUnmount: false,
  });
  function cancel() {
    if (dirty) setReview(true);
    else close();
  }
  function submit() {
    if (disabled || typeof result === "string" || applied.current) return;
    applied.current = true;
    result();
    close();
  }
  const keys = confirmationKeys(false, cancel);
  const control = {
    id,
    value,
    spellCheck: false,
    "aria-invalid": !!problem,
    "aria-describedby": problem ? id + "-problem" : undefined,
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={multiline ? "sm:max-w-xl" : undefined}
        onOpenAutoFocus={(event) => {
          const target = area.current ?? input.current;
          if (target) {
            event.preventDefault();
            target.focus();
            target.select();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (applied.current && afterApply?.current) {
            event.preventDefault();
            afterApply.current.focus();
          }
        }}
        onKeyDownCapture={guardControlActivation}
        onEscapeKeyDown={keys.onEscapeKeyDown}
        onKeyDown={(event) => {
          if (event.key === "Escape") keys.onKeyDown(event);
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {description}
        </DialogDescription>
        <div className="grid min-w-0 gap-1">
          <label htmlFor={id} className="font-medium">
            {label}
          </label>
          {multiline ? (
            <Textarea
              {...control}
              className="h-[36vh] min-h-28 font-mono text-xs"
              ref={area}
              onChange={(e) => setValue(e.currentTarget.value)}
            />
          ) : (
            <Input
              {...control}
              ref={input}
              onChange={(e) => setValue(e.currentTarget.value)}
              onKeyDown={(event) => {
                if (
                  matchesShortcut(event.nativeEvent, {
                    key: "Enter",
                    allowInEditable: true,
                  })
                ) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
          )}
          {problem && (
            <p
              id={id + "-problem"}
              role="alert"
              className="text-xs text-destructive wrap-anywhere"
            >
              {problem}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={cancel}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={disabled || typeof result === "string"}
            onClick={submit}
          >
            {action}
          </Button>
        </DialogFooter>
        {review && (
          <ChartConfirmation
            title={t("workbench.chartEditor.discardTitle")}
            description={t("workbench.chartEditor.discardBody", {
              name: label,
            })}
            action={t("workbench.tools.confirmRevert")}
            disabled={false}
            close={() => setReview(false)}
            apply={close}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
