import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { KeyRoundIcon } from "lucide-react";
import { HostRequestError } from "@serial-workbench/host-client";
import type { Target } from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { LocalCredentialIntent } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { commandSequenceMaxWriteWaitMs } from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { credentialName } from "./credential-name";

type Destination = {
  target: Target;
  port: string;
  revision: string;
  configurationRevision: string;
};
type Phase = "saving" | "submitting" | "running";

function errorLabel(error: unknown) {
  const code = error instanceof HostRequestError ? error.code : undefined;
  switch (code) {
    case "NOT_FOUND":
      return "credential.missing";
    case "REQUEST_CONFLICT":
      return "credential.conflict";
    case "INVALID_ARGUMENT":
      return "credential.invalidInput";
    case "PERMISSION_DENIED":
      return "credential.denied";
    case "EPOCH_MISMATCH":
    case "HOST_MISMATCH":
    case "REVISION_CONFLICT":
      return "credential.scopeChanged";
    case "UNSUPPORTED_CAPABILITY":
      return "credential.unavailable";
    default:
      return "credential.failed";
  }
}

export function CredentialSendControl({
  destination,
  credential,
  wait,
}: {
  destination: Destination | undefined;
  credential: NonNullable<HostContextValue["credential"]>;
  wait: HostContextValue["waitForOperation"];
}) {
  const { t } = useI18n();
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [writeWait, setWriteWait] = useState("1000");
  const [create, setCreate] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    intent: LocalCredentialIntent;
    port: string;
  }>();
  const [phase, setPhase] = useState<Phase>();
  const [retry, setRetry] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [secretReady, setSecretReady] = useState(false);
  const secretInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => pending.current?.abort(), []);
  useLayoutEffect(() => {
    if (!open) return;
    if (confirmation) back.current?.focus();
    else if (create) secretInput.current?.focus();
    else nameInput.current?.focus();
  }, [open, confirmation, create]);

  const nameValid = credentialName.test(name);
  const waitValid =
    /^[1-9][0-9]{0,3}$/.test(writeWait) &&
    Number(writeWait) <= commandSequenceMaxWriteWaitMs;
  const currentConfirmation =
    confirmation &&
    destination &&
    confirmation.intent.target.hostId === destination.target.hostId &&
    confirmation.intent.target.id === destination.target.id &&
    confirmation.intent.target.sessionEpoch ===
      destination.target.sessionEpoch &&
    confirmation.intent.sessionRevision === destination.revision &&
    confirmation.intent.params.configurationRevision ===
      destination.configurationRevision;

  function start(next: Phase) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setPhase(next);
    setNotice("");
    setFailure("");
    return controller;
  }

  function finish(controller: AbortController) {
    if (pending.current === controller) pending.current = undefined;
    if (!controller.signal.aborted) setPhase(undefined);
  }

  async function save() {
    const field = secretInput.current;
    if (!destination || !nameValid || !field?.value) return;
    const controller = start("saving");
    if (!controller) return;
    const hex = field.value;
    field.value = "";
    setSecretReady(false);
    try {
      await credential.save(
        { hostId: destination.target.hostId, name, hex },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setCreate(false);
      setNotice(t("credential.saved"));
    } catch (error) {
      if (!controller.signal.aborted) setFailure(t(errorLabel(error)));
    } finally {
      finish(controller);
    }
  }

  function review() {
    if (!destination || !nameValid || !waitValid || pending.current) return;
    setNotice("");
    setFailure("");
    setRetry(false);
    setConfirmation({
      port: destination.port,
      intent: {
        requestId: crypto.randomUUID(),
        target: destination.target,
        sessionRevision: destination.revision,
        params: {
          configurationRevision: destination.configurationRevision,
          credentialRef: {
            hostId: destination.target.hostId,
            slot: name,
            referenceId: name,
          },
          writeWaitMs: writeWait,
        },
      },
    });
  }

  async function send() {
    if (!confirmation || !currentConfirmation) return;
    const controller = start("submitting");
    if (!controller) return;
    let admitted = false;
    try {
      const operation = await credential.send(
        confirmation.intent,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      admitted = true;
      setPhase("running");
      const settled = await wait(operation, controller.signal, "terminal");
      if (controller.signal.aborted) return;
      setConfirmation(undefined);
      if (
        settled.operationId !== operation.operationId ||
        settled.result?.kind !== "credential_tx"
      ) {
        setFailure(t("credential.noReceipt"));
        return;
      }
      const receipt = settled.result.value;
      const count = (ranges: typeof receipt.acceptedRanges) =>
        ranges
          .reduce(
            (total, { start, end }) => total + BigInt(end) - BigInt(start),
            0n,
          )
          .toString();
      const accepted = count(receipt.acceptedRanges);
      if (settled.state === "succeeded" && receipt.outcome === "accepted") {
        setNotice(t("credential.written", { count: accepted }));
      } else {
        setNotice(
          t("credential.incomplete", {
            accepted,
            unknown: count(receipt.unknownRanges),
          }),
        );
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailure(
        t(
          admitted
            ? "credential.noReceipt"
            : error instanceof HostRequestError && error.retryable
              ? "credential.admissionUnconfirmed"
              : errorLabel(error),
        ),
      );
      setRetry(true);
    } finally {
      finish(controller);
    }
  }

  function openChange(next: boolean) {
    if (!next && secretInput.current) {
      secretInput.current.value = "";
      setSecretReady(false);
    }
    setOpen(next);
  }

  const status = phase ? t(`credential.${phase}`) : notice;

  return (
    <Dialog open={open} onOpenChange={openChange}>
      <DialogTrigger asChild>
        <WorkbenchIconButton
          label={t("credential.title")}
          disabled={!destination && !phase && !notice && !failure}
        >
          <KeyRoundIcon aria-hidden="true" />
        </WorkbenchIconButton>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t(confirmation ? "credential.confirm" : "credential.title")}
          </DialogTitle>
          <DialogDescription>
            {confirmation
              ? t("credential.confirmTarget", {
                  port: confirmation.port,
                  epoch: confirmation.intent.target.sessionEpoch ?? "",
                })
              : t("credential.nameHint")}
          </DialogDescription>
        </DialogHeader>
        {confirmation ? (
          <div className="grid gap-2 text-sm">
            <div>
              {t("credential.name")}{" "}
              <b className="wrap-anywhere">
                {confirmation.intent.params.credentialRef.referenceId}
              </b>
            </div>
            <div>
              {t("credential.wait")}{" "}
              <b className="font-mono">
                {confirmation.intent.params.writeWaitMs}
              </b>
            </div>
            {!currentConfirmation && (
              <p role="alert" className="text-destructive">
                {t("credential.scopeChanged")}
              </p>
            )}
          </div>
        ) : (
          <div className="grid gap-3 text-sm">
            <div className="grid items-end gap-3 sm:grid-cols-2">
              <div className="grid gap-1">
                <span>{t("credential.target")}</span>
                <span className="wrap-anywhere font-mono">
                  {destination?.port ?? t("credential.unavailable")}
                </span>
              </div>
              <label className="grid gap-1" htmlFor={`${fieldId}-name`}>
                <span>{t("credential.name")}</span>
                <Input
                  ref={nameInput}
                  id={`${fieldId}-name`}
                  value={name}
                  maxLength={64}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={!!phase}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
            </div>
            {create ? (
              <label className="grid gap-1" htmlFor={`${fieldId}-hex`}>
                <span>{t("credential.hex")}</span>
                <Input
                  ref={secretInput}
                  id={`${fieldId}-hex`}
                  type="password"
                  autoComplete="new-password"
                  maxLength={1024}
                  disabled={!!phase}
                  onChange={(event) =>
                    setSecretReady(event.target.value.length > 0)
                  }
                />
              </label>
            ) : (
              <div className="grid items-end gap-3 sm:grid-cols-2">
                <label className="grid gap-1" htmlFor={`${fieldId}-timeout`}>
                  <span>{t("credential.wait")}</span>
                  <Input
                    id={`${fieldId}-timeout`}
                    inputMode="numeric"
                    value={writeWait}
                    maxLength={4}
                    disabled={!!phase}
                    onChange={(event) => setWriteWait(event.target.value)}
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!destination || !!phase}
                  onClick={() => {
                    setNotice("");
                    setFailure("");
                    setCreate(true);
                  }}
                >
                  {t("credential.create")}
                </Button>
              </div>
            )}
          </div>
        )}
        {status && (
          <p role="status" className="text-sm wrap-anywhere">
            {status}
          </p>
        )}
        {failure && (
          <p role="alert" className="text-sm wrap-anywhere text-destructive">
            {failure}
          </p>
        )}
        <DialogFooter onKeyDown={guardActionEnter}>
          {confirmation ? (
            <>
              <Button
                ref={back}
                type="button"
                variant="outline"
                disabled={!!phase}
                onClick={() => {
                  setConfirmation(undefined);
                  setFailure("");
                }}
              >
                {t("credential.back")}
              </Button>
              <Button
                type="button"
                disabled={!currentConfirmation || !!phase}
                onClick={() => void send()}
              >
                {t(retry ? "credential.retry" : "credential.confirm")}
              </Button>
            </>
          ) : create ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={!!phase}
                onClick={() => {
                  setCreate(false);
                  setSecretReady(false);
                  setFailure("");
                }}
              >
                {t("credential.back")}
              </Button>
              <Button
                type="button"
                disabled={!destination || !nameValid || !secretReady || !!phase}
                onClick={() => void save()}
              >
                {t("credential.save")}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              disabled={!destination || !nameValid || !waitValid || !!phase}
              onClick={review}
            >
              {t("credential.review")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
