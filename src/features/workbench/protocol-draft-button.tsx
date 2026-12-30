import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogCancel,
} from "@/components/ui/dialog";
import { useI18n } from "@/providers/i18n";

import { dismissWorkbenchPopup } from "./workbench-dialog-exit";
import { keepComposition } from "./use-draft-input";

export function changedDraft(label: string, current: string, next: string) {
  return current.trim() !== "" && current !== next && label;
}

// 只列出会丢失的内容。空目标直接填入，不提交外层的主站或从站表单。
export function ProtocolDraftButton({
  label,
  affected,
  onApply,
  destination,
  icon,
  size,
  composing = false,
}: {
  label: string;
  composing?: boolean;
  size?: "sm";
  icon?: ReactNode;
  affected: (string | false)[];
  onApply: () => void;
  destination?: RefObject<HTMLElement | null>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const focus = useRef<HTMLElement>(null);
  const fields = affected.filter(Boolean).join(" · ");
  // Escape may reach the trigger before focus enters the confirmation.
  useLayoutEffect(() => {
    const trigger = focus.current;
    if (!open || !trigger) return;
    function dismiss(event: Event) {
      event.preventDefault();
      setOpen(false);
    }
    trigger.addEventListener(dismissWorkbenchPopup, dismiss);
    return () => trigger.removeEventListener(dismissWorkbenchPopup, dismiss);
  }, [open]);
  function handleClose() {
    setOpen(false);
  }
  function handleAccept() {
    if (destination?.current) focus.current = destination.current;
    handleClose();
    onApply();
  }
  return (
    <>
      <Button
        type="button"
        {...(composing && keepComposition)}
        disabled={composing}
        size={icon ? "icon-sm" : size}
        className={icon ? "workbench-icon-button" : undefined}
        aria-label={icon ? label : undefined}
        title={icon ? label : undefined}
        variant="outline"
        aria-haspopup={fields ? "dialog" : undefined}
        onKeyDown={guardControlActivation}
        onClick={(event) => {
          if (!fields) {
            onApply();
            destination?.current?.focus();
            return;
          }
          focus.current = event.currentTarget;
          setOpen(true);
        }}
      >
        {icon ?? label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          initialFocusRef={cancel}
          returnFocusRef={focus}
          showCloseButton={false}
          {...confirmationKeys(false, handleClose)}
          onKeyDownCapture={guardControlActivation}
        >
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {t("workbench.framing.replaceDraft", { fields })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel ref={cancel}>{t("common.cancel")}</DialogCancel>
            <Button type="button" variant="destructive" onClick={handleAccept}>
              {t("workbench.tools.confirmReplacement")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
