import { useCallback, useEffect, useId, useMemo, memo, useState } from "react";
import {
  ContractValidationError,
  TX_MAX_BYTES,
  type ReplayPeerProgress,
  type ReplayPeerState,
  type Target,
} from "@serial-workbench/contracts";
import {
  formatHex,
  HostRequestError,
  parseHex,
} from "@serial-workbench/host-client";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { base64ToBytes, bytesToBase64 } from "@/lib/base64";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import type {
  HostActionAvailability,
  HostContextValue,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import type { PeerDraft } from "./view-send";
import { useToolAction } from "./transfer-capture-actions";
import {
  draftCompositionEvents,
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";

export type ReplayPeerAccess = Pick<
  HostContextValue,
  "watchActions" | "invoke" | "waitForOperation"
> & {
  read: NonNullable<HostContextValue["readReplayPeer"]>;
};

export function ReplayPeerPanel({
  target,
  recordingName,
  draft,
  closed,
  access,
}: {
  target: Target;
  recordingName: string;
  draft?: PeerDraft;
  closed: boolean;
  access: ReplayPeerAccess;
}) {
  const { t } = useI18n();
  const title = useId();
  useEffect(() => {
    if (closed && draft) {
      draft.input = "";
      draft.submitted = undefined;
    }
  }, [closed, draft]);
  const inputs = useMemo(
    () => [{ actionId: "replay.peer.state", target, params: {} }],
    [target],
  );
  const { watchActions } = access;
  const [observed, setObserved] = useState<{
    inputs: typeof inputs;
    watchActions: typeof watchActions;
    availability: HostActionAvailability | undefined;
  }>();
  useEffect(
    () =>
      closed
        ? undefined
        : watchActions(inputs, ([availability]) =>
            setObserved({ inputs, watchActions, availability }),
          ),
    [closed, inputs, watchActions],
  );

  const availability =
    observed?.inputs === inputs && observed.watchActions === watchActions
      ? observed.availability
      : undefined;
  const allowed = availability?.result?.allowed === true && !availability.error;
  return (
    <section
      className="@container/recorded-peer grid min-h-0 min-w-0 content-start gap-3 overflow-auto py-3"
      aria-labelledby={title}
    >
      <header className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={title} className="text-base font-medium">
          {t("workbench.replayPeer.title")}
        </h2>
        <p className="wrap-anywhere text-sm text-muted-foreground">
          {recordingName}
        </p>
      </header>
      {closed ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("workbench.replayPeer.closed")}
        </p>
      ) : allowed ? (
        <PeerExchange access={access} target={target} draft={draft} />
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {availability?.error
            ? t("workbench.replayPeer.sourceUnavailable")
            : availability?.result
              ? t("workbench.replayPeer.accessDenied")
              : t("workbench.replayPeer.loading")}
        </p>
      )}
    </section>
  );
}

function parseInput(text: string): Uint8Array | undefined {
  try {
    return parseHex(text);
  } catch {
    return undefined;
  }
}

function blocksRead(code: string | undefined) {
  return (
    code === "PERMISSION_DENIED" ||
    code === "SOURCE_CHANGED" ||
    code === "REFERENCE_CHANGED" ||
    code === "REPLAY_PEER_LIMIT"
  );
}

function PeerExchange({
  draft,
  target,
  access,
}: {
  draft?: PeerDraft;
  target: Target;
  access: ReplayPeerAccess;
}) {
  const { t } = useI18n();
  const id = useId();
  const editor = useDraftInput();
  const [edited, setEdited] = useState(false);
  const [input, setInput] = useState(() => draft?.input ?? "");
  const hex = useDraftPreedit(input, (value) => {
    if (draft) draft.input = value;
    setInput(value);
    setEdited(true);
  });
  const protect = hex.composing && keepComposition;
  const [current, setCurrent] = useState<
    | { value: ReplayPeerState }
    | { error: unknown; submitted?: ReplayPeerProgress }
  >();
  const updateState = useCallback((value: ReplayPeerState) => {
    setCurrent((previous) =>
      previous &&
      "value" in previous &&
      BigInt(previous.value.progress.revision) > BigInt(value.progress.revision)
        ? previous
        : { value },
    );
  }, []);
  function failureText(error: unknown) {
    const code = nativeErrorCode(error);
    if (code === "REPLAY_PEER_MISMATCH") {
      const offset =
        error instanceof HostRequestError
          ? error.details.details?.mismatchOffset
          : undefined;
      return typeof offset === "number"
        ? t("workbench.replayPeer.mismatchAt", { position: offset + 1 })
        : t("workbench.replayPeer.mismatch");
    }
    if (code === "REPLAY_PEER_COMPLETE")
      return t("workbench.replayPeer.complete");
    if (code === "PERMISSION_DENIED")
      return t("workbench.replayPeer.accessDenied");
    if (code === "REFERENCE_CHANGED" || code === "SOURCE_CHANGED")
      return t("workbench.replayPeer.sourceChanged");
    return nativeErrorText(error, t);
  }
  const action = useToolAction(failureText);
  const { read, invoke, waitForOperation } = access;
  const readProgress = useCallback(
    async (signal: AbortSignal, submitted?: ReplayPeerProgress) => {
      const latest = await read(target, signal);
      signal.throwIfAborted();
      // 切回标签的首次查询和手动重读都要覆盖当前进度及原来的提交回执。
      for (const progress of [latest.progress, submitted]) {
        if (
          progress &&
          (BigInt(progress.revision) > BigInt(latest.progress.revision) ||
            BigInt(progress.responseStart) + BigInt(progress.responseCount) >
              BigInt(latest.responses.length))
        )
          throw new ContractValidationError();
      }
      if (draft && submitted && draft.submitted === submitted)
        draft.submitted = undefined;
      return latest;
    },
    [draft, read, target],
  );

  useEffect(() => {
    const controller = new AbortController();
    const submitted = draft?.submitted;
    void readProgress(controller.signal, submitted).then(
      (value) => {
        if (!controller.signal.aborted) updateState(value);
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setCurrent((previous) => previous ?? { error, submitted });
      },
    );
    return () => controller.abort();
  }, [draft, readProgress, updateState]);

  async function reload(signal: AbortSignal, submitted?: ReplayPeerProgress) {
    try {
      const latest = await readProgress(signal, submitted);
      signal.throwIfAborted();
      updateState(latest);
    } catch (error) {
      signal.throwIfAborted();
      setCurrent({ error, submitted });
    }
  }

  const state = current && "value" in current ? current.value : undefined;
  const failed = current && "error" in current ? current : undefined;
  const retryable = failed && !blocksRead(nativeErrorCode(failed.error));
  const limit =
    state && !state.progress.atEnd
      ? Math.min(TX_MAX_BYTES, Number(state.progress.remainingRequestBytes))
      : TX_MAX_BYTES;
  const bytes = useMemo(() => parseInput(input), [input]);
  const mismatch = action.errorCode === "REPLAY_PEER_MISMATCH";
  const issue = hex.composing
    ? undefined
    : !bytes
      ? t("workbench.replayPeer.invalidHex")
      : bytes.length > limit
        ? t("workbench.replayPeer.limit", { bytes: limit })
        : mismatch && !edited
          ? action.error
          : undefined;
  const canSubmit =
    state &&
    !state.progress.atEnd &&
    !action.busy &&
    !hex.composing &&
    bytes?.length &&
    !issue;
  const reading = !current || (retryable && action.busy);
  function exchangeError() {
    if (!failed) return mismatch ? undefined : action.error;
    if (!retryable) return failureText(failed.error);
    if (reading) return;
    return t(
      failed.submitted
        ? "workbench.replayPeer.submitted"
        : "workbench.replayPeer.readFailed",
    );
  }
  const errorText = exchangeError();
  return (
    <div className="grid min-w-0 items-start gap-4 @min-[36rem]/recorded-peer:grid-cols-2">
      <form
        className="grid min-w-0 gap-2"
        onKeyDownCapture={guardControlActivation}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSubmit || !bytes || !state) return;
          editor.current?.focus();
          setEdited(false);
          void action.run(async (signal) => {
            try {
              // 已发起的请求不能在切回时被当成未提交的输入。
              if (draft) draft.input = "";
              const accepted = await invoke(
                {
                  actionId: "replay.peer.submit",
                  target,
                  params: { bytesBase64: bytesToBase64(bytes) },
                  expectedRevision: state.progress.revision,
                  executionMode: "independent",
                },
                signal,
              );
              signal.throwIfAborted();
              const receipt = await waitForOperation(accepted, signal);
              signal.throwIfAborted();
              if (receipt.result?.kind !== "replay_peer_progress")
                throw new ContractValidationError();
              // 已确认的输入不能因后续读取失败而重新变为待提交草稿。
              if (draft) draft.submitted = receipt.result.value;
              setInput("");
              await reload(signal, receipt.result.value);
            } catch (error: unknown) {
              signal.throwIfAborted();
              const code = nativeErrorCode(error);
              if (draft && code === "REPLAY_PEER_MISMATCH") draft.input = input;
              if (blocksRead(code)) setCurrent({ error });
              else if (
                code === "REVISION_CONFLICT" ||
                code === "REPLAY_PEER_COMPLETE"
              ) {
                await reload(signal);
              }
              throw error;
            }
          });
        }}
      >
        <label htmlFor={id + "-input"} className="text-sm font-medium">
          {t("workbench.replayPeer.hexInput")}
        </label>
        <Textarea
          ref={editor}
          id={id + "-input"}
          value={hex.input.value}
          {...draftCompositionEvents(
            hex.composing,
            hex.input.onCompositionChange,
          )}
          onChange={hex.input.onChange}
          className="min-h-24 font-mono text-sm"
          spellCheck={false}
          aria-invalid={!!issue}
          aria-describedby={
            issue ? id + "-issue" : errorText ? id + "-error" : undefined
          }
          readOnly={action.busy}
        />
        {issue && (
          <p
            id={id + "-issue"}
            role="alert"
            data-surface="reading"
            className="rounded-md px-2 py-1 text-sm text-destructive"
          >
            {issue}
          </p>
        )}
        {errorText && (
          <p
            id={id + "-error"}
            role="alert"
            data-surface="reading"
            className={
              retryable && failed.submitted
                ? "rounded-md px-2 py-1 text-sm"
                : "rounded-md px-2 py-1 text-sm text-destructive"
            }
          >
            {errorText}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={!canSubmit} {...protect}>
            {t("workbench.replayPeer.submit")}
          </Button>
          {retryable && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={action.busy || hex.composing}
              {...protect}
              onClick={() => {
                editor.current?.focus();
                void action.run((signal) => reload(signal, failed.submitted));
              }}
            >
              {t("workbench.replayPeer.reload")}
            </Button>
          )}
          {reading && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("workbench.replayPeer.loading")}
            </p>
          )}
          {state && (
            <p role="status" className="text-sm text-muted-foreground">
              {state.progress.atEnd
                ? t("workbench.replayPeer.complete")
                : t("workbench.replayPeer.progress", {
                    turns: state.progress.completedTurns,
                    bytes: state.progress.remainingRequestBytes,
                  })}
            </p>
          )}
        </div>
      </form>
      {state && <RecordedResponses responses={state.responses} />}
    </div>
  );
}

const RecordedResponses = memo(function RecordedResponses({
  responses,
}: {
  responses: ReplayPeerState["responses"];
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <section className="grid min-w-0 gap-2" aria-labelledby={id + "-responses"}>
      <h3 id={id + "-responses"} className="text-sm font-medium">
        {t("workbench.replayPeer.responses")}
      </h3>
      <div
        data-surface="reading"
        className="min-h-24 min-w-0 rounded-md border px-3 py-2"
      >
        {responses.length ? (
          <ul className="grid max-h-48 gap-2 overflow-y-auto">
            {responses.map((response) => (
              <li key={response.recordOrdinal} className="grid min-w-0 gap-1">
                <span className="text-sm text-muted-foreground">
                  {t("workbench.replayPeer.record", {
                    ordinal: response.recordOrdinal,
                  })}
                </span>
                <code className="wrap-anywhere font-mono text-sm">
                  {formatHex(base64ToBytes(response.bytesBase64))}
                </code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("workbench.replayPeer.noResponse")}
          </p>
        )}
      </div>
    </section>
  );
});
