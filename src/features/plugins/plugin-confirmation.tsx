import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import { useI18n } from "@/providers/i18n";
import type { Confirmation } from "./node-management";
import { PluginId } from "./plugin-card";
import { PermissionReview } from "./permission-details";

export type PluginConfirmationRequest = Confirmation & {
  menuTrigger?: HTMLButtonElement | null;
};

type Props = {
  returnFocusRef: React.RefObject<HTMLParagraphElement | null>;
  afterSubmitRef?: React.RefObject<HTMLElement | null>;
  confirmation: PluginConfirmationRequest;
  drafts?: string;
  disambiguator?: string;
  blocked: boolean;
  onConfirm: () => void;
};
export function PluginConfirmation({
  returnFocusRef,
  afterSubmitRef,
  confirmation,
  drafts,
  disambiguator,
  blocked,
  onConfirm,
}: Props) {
  const { t } = useI18n();
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const submitted = useRef(false);
  const [showKey, setShowKey] = useState(false);
  const [checking, setChecking] = useState(false);
  const [expected, setExpected] = useState("");
  const { intent } = confirmation;
  const archive =
    intent.kind === "confirmExecutionTrust"
      ? intent.params.archiveSha256
      : undefined;
  const digest = expected.trim().toLowerCase();
  const problem =
    !archive || !expected
      ? undefined
      : !/^[a-f0-9]{64}$/.test(digest)
        ? "plugins.digestFormat"
        : digest !== archive.toLowerCase()
          ? "plugins.digestMismatch"
          : undefined;
  return (
    <DialogContent
      returnFocusRef={returnFocusRef}
      onCloseAutoFocus={(event) => {
        // 菜单项随菜单卸载。取消时回到原触发按钮，清单失效时优先读恢复提示。
        if (returnFocusRef.current) return;
        const target = submitted.current
          ? afterSubmitRef?.current
          : confirmation.menuTrigger;
        if (!target?.isConnected) return;
        target.focus();
        if (document.activeElement === target) event.preventDefault();
      }}
      initialFocusRef={cancel}
      aria-describedby={id + "-target " + id + "-effects"}
      className="grid-rows-[auto_minmax(0,1fr)_auto] gap-2 overflow-hidden sm:max-w-md"
    >
      <DialogHeader
        className="max-h-[32dvh] overflow-y-auto"
        ref={trackOverflowTabStop}
      >
        <DialogTitle>{t(confirmation.label)}</DialogTitle>
        <div id={id + "-target"} className="space-y-1">
          <p className="wrap-anywhere text-sm font-medium">
            {confirmation.identity}
          </p>
          {disambiguator && <PluginId id={disambiguator} />}
        </div>
      </DialogHeader>
      <div
        ref={trackOverflowTabStop}
        className="app-scroll-dialog-body px-0.5 py-0.5"
      >
        <div className="space-y-3">
          <div id={id + "-effects"}>
            <DialogDescription asChild>
              <div className="space-y-1">
                {intent.kind === "approveSource" ||
                intent.kind === "revokeSource" ? (
                  <p className="text-xs text-muted-foreground">
                    {t("plugins.keyFingerprint")}
                    <code
                      dir="ltr"
                      className="mt-1 block select-all break-all text-foreground"
                    >
                      {intent.params.publicKeySha256}
                    </code>
                  </p>
                ) : null}
                {confirmation.versions && (
                  <bdi
                    dir="ltr"
                    className="block wrap-anywhere font-mono text-sm tabular-nums"
                  >
                    {confirmation.versions}
                  </bdi>
                )}
                {confirmation.source ? (
                  <p className="wrap-anywhere text-xs text-muted-foreground">
                    {confirmation.source}
                  </p>
                ) : null}
                <p>{t(confirmation.description)}</p>
                {drafts && (
                  <p className="font-medium text-destructive wrap-anywhere">
                    {t(
                      intent.kind === "uninstall"
                        ? "plugins.uninstallDraftLoss"
                        : "plugins.unsavedAnalysis",
                      { drafts },
                    )}
                  </p>
                )}
              </div>
            </DialogDescription>
          </div>
          {confirmation.signer && (
            <details
              className="min-w-0 text-xs"
              onToggle={(event) => setShowKey(event.currentTarget.open)}
            >
              <summary className="cursor-pointer rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                {t("plugins.keyFingerprint")}
              </summary>
              {showKey && (
                <code dir="ltr" className="mt-1 block select-all break-all">
                  {confirmation.signer.publicKeySha256}
                </code>
              )}
            </details>
          )}
          {archive && (
            <div className="grid min-w-0 gap-2">
              <details
                onToggle={(event) => setChecking(event.currentTarget.open)}
              >
                <summary className="cursor-pointer rounded-sm text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
                  {t("plugins.compareDigest")}
                </summary>
                {checking && (
                  <div className="mt-2 grid min-w-0 gap-2">
                    <div className="text-xs text-muted-foreground">
                      {t("plugins.archiveDigest")}
                      <code
                        dir="ltr"
                        className="mt-1 block select-all break-all text-foreground"
                      >
                        {archive}
                      </code>
                    </div>
                    <Label htmlFor={id}>{t("plugins.expectedDigest")}</Label>
                    <Input
                      id={id}
                      dir="ltr"
                      className="font-mono text-xs"
                      autoComplete="off"
                      spellCheck={false}
                      value={expected}
                      onChange={(event) =>
                        setExpected(event.currentTarget.value)
                      }
                      aria-invalid={Boolean(problem)}
                      aria-describedby={id + "-feedback"}
                    />
                  </div>
                )}
              </details>
              {(checking || expected) && (
                <div id={id + "-feedback"} className="text-xs">
                  {problem ? (
                    <p role="alert" className="text-destructive">
                      {t(problem)}
                    </p>
                  ) : (
                    <p role="status" className="text-muted-foreground">
                      {t(
                        expected
                          ? "plugins.digestMatches"
                          : "plugins.digestHint",
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          {confirmation.permissions ? (
            <PermissionReview permissions={confirmation.permissions} />
          ) : null}
        </div>
      </div>
      <DialogFooter className="flex-row flex-wrap justify-end">
        <DialogCancel ref={cancel}>{t("common.cancel")}</DialogCancel>
        <Button
          variant={
            intent.kind === "uninstall" ||
            intent.kind === "revokeExecutionTrust" ||
            intent.kind === "revokeSource" ||
            drafts
              ? "destructive"
              : "default"
          }
          disabled={blocked || Boolean(problem)}
          onClick={() => {
            submitted.current = true;
            onConfirm();
          }}
        >
          {t(confirmation.label)}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
