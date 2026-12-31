import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { KeyRoundIcon } from "lucide-react";
import { HostRequestError } from "@serial-workbench/host-client";
import type { Target } from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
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
import { SingleTokenInput } from "./single-token-input";
import {
  draftCompositionEvents,
  keepComposition,
  useDraftFields,
} from "./use-draft-input";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import type { LocalCredentialIntent } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { commandSequenceMaxWriteWaitMs } from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { credentialName } from "./credential-name";
import { GuardedActionButton } from "./guarded-action-button";
import { confirmedCredentialWrite } from "./recorded-credential-step";
import { CredentialNameField } from "./credential-name-field";

type Destination = {
  target: Target;
  port: string;
  revision: string;
  configurationRevision: string;
};
type Phase = "saving" | "submitting" | "lookingUp" | "running";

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

// 与 serial_credentials::decode_hex 一致。只保存校验状态，不把内容复制到 React 状态。
function checkHex(value: string) {
  if (!value) return "empty";
  if (value.length > 1024) return "invalid";
  let digits = 0;
  for (const char of value) {
    if (/[0-9a-f]/i.test(char)) digits++;
    else if (!/[ \t\r\n\f]/.test(char)) return "invalid";
  }
  return digits > 0 && digits <= 512 && digits % 2 === 0 ? "valid" : "invalid";
}

export function CredentialSendControl({
  destination,
  credential,
  receiptTarget = destination,
  recording = false,
}: {
  destination: Destination | undefined;
  credential: NonNullable<HostContextValue["credential"]>;
  receiptTarget?: Pick<Destination, "target" | "port">;
  recording?: boolean;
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
    recovery?: boolean;
  }>();
  const [phase, setPhase] = useState<Phase>();
  const [missing, setMissing] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [hexState, setHexState] =
    useState<ReturnType<typeof checkHex>>("empty");
  const fields = useDraftFields({ name, writeWait }, (key, text) => {
    if (key === "name") setName(text);
    else setWriteWait(text);
    setNotice("");
    setFailure("");
  });
  const { onChange: changeWait, ...waitInput } = fields.field("writeWait");
  // 掩码值只留在原生输入框。结束选词时仅刷新合法性。
  const [editingHex, setEditingHex] = useState(false);
  const composing = fields.composing || editingHex;
  const protect = composing && keepComposition;
  function validateHex(text: string) {
    setHexState(checkHex(text));
    setFailure("");
  }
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
  }, [open, confirmation, create, missing]);

  const previous = receiptTarget && credential.pending(receiptTarget.target);
  const recovery = !!confirmation?.recovery;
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

  const allowRetry = !!currentConfirmation && !recording;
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
    if (
      composing ||
      !destination ||
      !nameValid ||
      !field ||
      checkHex(field.value) !== "valid"
    )
      return;
    const controller = start("saving");
    if (!controller) return;
    const hex = field.value;
    field.value = "";
    setHexState("empty");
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
    if (
      composing ||
      !destination ||
      !nameValid ||
      !waitValid ||
      pending.current
    )
      return;
    setNotice("");
    setFailure("");
    setMissing(false);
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

  async function send(action: "submit" | "lookup" | "retry") {
    if (!confirmation) return;
    if (action === "submit" && (recovery || !currentConfirmation)) return;
    if (action === "retry" && (!recovery || !missing || !allowRetry)) return;
    const controller = start(action === "lookup" ? "lookingUp" : "submitting");
    if (!controller) return;
    setMissing(false);
    const { intent } = confirmation;
    let admitted = false;
    try {
      const operation = await (action === "submit"
        ? credential.send(intent, controller.signal)
        : action === "lookup"
          ? credential.lookup(intent, controller.signal)
          : credential.retry(intent, controller.signal));
      if (controller.signal.aborted) return;
      if (!operation) {
        setMissing(true);
        return;
      }
      admitted = true;
      setPhase("running");
      const settled = await credential.receipt(
        intent,
        operation,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setConfirmation(undefined);
      if (
        settled.result?.kind !== "credential_tx" ||
        (settled.state === "succeeded" &&
          !confirmedCredentialWrite(operation, settled, intent.target))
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
      if (credential.pending(intent.target) === intent) {
        setConfirmation({ ...confirmation, recovery: true });
        setFailure(
          t(
            admitted || action === "lookup"
              ? "credential.lookupFailed"
              : "credential.admissionUnconfirmed",
          ),
        );
      } else {
        setConfirmation(undefined);
        setFailure(t(errorLabel(error)));
      }
    } finally {
      finish(controller);
    }
  }

  function openChange(next: boolean) {
    if (!next) {
      fields.reset();
      setEditingHex(false);
      if (secretInput.current) secretInput.current.value = "";
      setHexState("empty");
      setMissing(false);
      // 录制仍需观察首次交接。收起弹窗不会打断接纳，也不会向新录制补记旧操作。
      if (phase !== "saving" && phase !== "submitting") {
        pending.current?.abort();
        pending.current = undefined;
        setPhase(undefined);
        setCreate(false);
        setConfirmation(undefined);
        if (confirmation) setFailure("");
      }
    } else if (!pending.current && previous && receiptTarget) {
      setNotice("");
      setFailure("");
      setConfirmation({
        intent: previous,
        port: receiptTarget.port,
        recovery: true,
      });
    }
    setOpen(next);
  }

  const status = phase ? t(`credential.${phase}`) : notice;

  return (
    <Dialog open={open} onOpenChange={openChange}>
      <DialogTrigger asChild>
        <WorkbenchIconButton
          label={t("credential.title")}
          disabled={!destination && !previous && !phase && !notice && !failure}
        >
          <KeyRoundIcon aria-hidden="true" />
        </WorkbenchIconButton>
      </DialogTrigger>
      <DialogContent
        onKeyDownCapture={guardControlActivation}
        className="grid-rows-[auto_minmax(min(3rem,15dvh),1fr)_auto] gap-2 sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>
            {t(
              recovery
                ? "credential.recovery"
                : confirmation
                  ? "credential.confirm"
                  : "credential.title",
            )}
          </DialogTitle>
          <DialogDescription
            ref={trackOverflowTabStop}
            className="max-h-[22dvh] overflow-y-auto font-medium wrap-anywhere select-text"
          >
            {confirmation ? (
              t("credential.confirmTarget", {
                port: confirmation.port,
                epoch: confirmation.intent.target.sessionEpoch ?? "",
              })
            ) : (
              <>
                {t("credential.target")} ·{" "}
                <bdi className="font-mono">
                  {destination?.port ??
                    receiptTarget?.port ??
                    t("credential.unavailable")}
                </bdi>
                {!destination && receiptTarget && (
                  <> · {t("credential.writeBlocked")}</>
                )}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <div
          className="app-scroll-dialog-body px-0.5 py-0.5"
          ref={trackOverflowTabStop}
        >
          {confirmation ? (
            <div className="grid gap-1 text-sm">
              <div>
                {t("credential.name")}{" "}
                <span className="block font-mono break-all select-text">
                  {confirmation.intent.params.credentialRef.referenceId}
                </span>
              </div>
              <div>
                {t("credential.wait")}{" "}
                <b className="font-mono">
                  {confirmation.intent.params.writeWaitMs}
                </b>
              </div>
            </div>
          ) : (
            <div className="grid min-w-0 gap-3 text-sm">
              <CredentialNameField
                label={t("credential.name")}
                inputRef={nameInput}
                {...fields.field("name")}
                confirmed={name}
                disabled={!!phase}
              />
              {create ? (
                <div className="grid min-w-0 gap-1">
                  <label htmlFor={`${fieldId}-hex`}>
                    {t("credential.hex")}
                  </label>
                  <Input
                    ref={secretInput}
                    id={`${fieldId}-hex`}
                    type="password"
                    autoComplete="new-password"
                    disabled={!!phase}
                    aria-describedby={fieldId + "-hex-hint"}
                    aria-invalid={hexState === "invalid" || undefined}
                    {...draftCompositionEvents(editingHex, (active, text) => {
                      setEditingHex(active);
                      if (!active) validateHex(text);
                    })}
                    onChange={(event) => {
                      if (!editingHex) validateHex(event.currentTarget.value);
                    }}
                  />
                  <p
                    id={fieldId + "-hex-hint"}
                    className={
                      hexState === "invalid"
                        ? "text-xs text-destructive"
                        : "text-xs text-muted-foreground"
                    }
                  >
                    {t("credential.hexHint")}
                  </p>
                </div>
              ) : (
                <div className="grid items-end gap-3 sm:grid-cols-2">
                  <div className="grid min-w-0 gap-1">
                    <label htmlFor={`${fieldId}-timeout`}>
                      {t("credential.wait")}
                    </label>
                    <SingleTokenInput
                      id={`${fieldId}-timeout`}
                      inputMode="numeric"
                      {...waitInput}
                      disabled={!!phase}
                      aria-invalid={!waitValid || undefined}
                      aria-describedby={
                        !waitValid ? fieldId + "-wait-hint" : undefined
                      }
                      onValueChange={changeWait}
                    />
                    {!waitValid && (
                      <p
                        id={fieldId + "-wait-hint"}
                        role="alert"
                        className="text-xs text-destructive"
                      >
                        {t("credential.waitHint", {
                          max: commandSequenceMaxWriteWaitMs,
                        })}
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    {...protect}
                    disabled={composing || !destination || !!phase}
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
        </div>
        <DialogFooter className="flex-row flex-wrap justify-end [&>p]:basis-full">
          {recovery && !phase && !failure && (!missing || allowRetry) && (
            <p role="status" className="text-sm wrap-anywhere">
              {t(missing ? "credential.notFound" : "credential.lookupHint")}
            </p>
          )}
          {recovery && missing && !phase && !allowRetry && (
            <p role="alert" className="text-destructive">
              {t(
                !destination
                  ? "credential.retryBlocked"
                  : !currentConfirmation
                    ? "credential.retryStale"
                    : "credential.recording",
              )}
            </p>
          )}
          {confirmation && !recovery && !currentConfirmation && (
            <p role="alert" className="text-destructive">
              {t("credential.scopeChanged")}
            </p>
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
          {composing && (
            <span
              role="status"
              className="me-auto self-center text-sm text-muted-foreground"
            >
              {t("workbench.finishComposition")}
            </span>
          )}
          {confirmation ? (
            <>
              <Button
                id={fieldId + "-back"}
                ref={back}
                type="button"
                variant="outline"
                disabled={!!phase}
                onClick={() => {
                  if (recovery) openChange(false);
                  else {
                    setConfirmation(undefined);
                    setFailure("");
                  }
                }}
              >
                {t(recovery ? "credential.later" : "credential.back")}
              </Button>
              {recovery ? (
                <>
                  <Button
                    type="button"
                    disabled={!!phase}
                    onClick={() => void send("lookup")}
                  >
                    {t("credential.lookup")}
                  </Button>
                  {missing && (
                    <GuardedActionButton
                      variant="outline"
                      scope={String(allowRetry)}
                      focusTargetId={fieldId + "-back"}
                      disabled={!allowRetry || !!phase}
                      onClick={() => void send("retry")}
                    >
                      {t("credential.retry")}
                    </GuardedActionButton>
                  )}
                </>
              ) : (
                <GuardedActionButton
                  scope={String(!!currentConfirmation)}
                  focusTargetId={fieldId + "-back"}
                  disabled={!currentConfirmation || !!phase}
                  onClick={() => void send("submit")}
                >
                  {t("credential.confirm")}
                </GuardedActionButton>
              )}
            </>
          ) : create ? (
            <>
              <Button
                type="button"
                variant="outline"
                {...protect}
                disabled={!!phase || composing}
                onClick={() => {
                  setCreate(false);
                  setHexState("empty");
                  setFailure("");
                }}
              >
                {t("credential.back")}
              </Button>
              <Button
                type="button"
                {...protect}
                disabled={
                  composing ||
                  !destination ||
                  !nameValid ||
                  hexState !== "valid" ||
                  !!phase
                }
                onClick={() => void save()}
              >
                {t("credential.save")}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              {...protect}
              disabled={
                composing || !destination || !nameValid || !waitValid || !!phase
              }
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
