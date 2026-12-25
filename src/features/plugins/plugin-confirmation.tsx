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
import { useI18n } from "@/providers/i18n";
import type { Confirmation } from "./node-management";
import { PluginId } from "./plugin-card";
import { PermissionReview } from "./permission-details";

type Props = {
  returnFocusRef: React.RefObject<HTMLParagraphElement | null>;
  afterSubmitRef?: React.RefObject<HTMLElement | null>;
  confirmation: Confirmation;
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
        if (!submitted.current || !afterSubmitRef?.current?.isConnected) return;
        event.preventDefault();
        afterSubmitRef.current.focus();
      }}
      initialFocusRef={
        intent.kind === "confirmExecutionTrust" ||
        intent.kind === "revokeExecutionTrust"
          ? cancel
          : undefined
      }
      className="sm:max-w-md"
    >
      <DialogHeader>
        <DialogTitle>{t(confirmation.label)}</DialogTitle>
        <DialogDescription asChild>
          <div className="space-y-1">
            <p className="wrap-anywhere text-sm font-medium">
              {confirmation.identity}
            </p>
            {disambiguator && <PluginId id={disambiguator} />}
            {confirmation.intent.kind === "approveSource" ||
            confirmation.intent.kind === "revokeSource" ? (
              <p className="text-xs text-muted-foreground">
                {t("plugins.keyFingerprint")}
                <code
                  dir="ltr"
                  className="mt-1 block select-all break-all text-foreground"
                >
                  {confirmation.intent.params.publicKeySha256}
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
                  confirmation.intent.kind === "uninstall"
                    ? "plugins.uninstallDraftLoss"
                    : "plugins.unsavedAnalysis",
                  { drafts },
                )}
              </p>
            )}
          </div>
        </DialogDescription>
      </DialogHeader>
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
          <details onToggle={(event) => setChecking(event.currentTarget.open)}>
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
                  onChange={(event) => setExpected(event.currentTarget.value)}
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
                  {t(expected ? "plugins.digestMatches" : "plugins.digestHint")}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {confirmation.permissions ? (
        <PermissionReview permissions={confirmation.permissions} />
      ) : null}
      <DialogFooter>
        <DialogCancel ref={cancel}>{t("common.cancel")}</DialogCancel>
        <Button
          variant={
            confirmation.intent.kind === "uninstall" || drafts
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
