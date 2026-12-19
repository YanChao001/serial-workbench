import { useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  SerialBridgeState,
  Target,
  SessionSnapshot,
  DeviceDescriptor,
} from "@serial-workbench/contracts";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { useToolAction } from "./transfer-capture-actions";
import { formatSerialLine } from "./serial-configuration";
import { canWriteSession } from "./session-write";

function sessionKey(session: SessionSnapshot) {
  return JSON.stringify([session.sessionId, session.sessionEpoch]);
}

function endpointIdentity(item: SessionSnapshot) {
  return [
    item.sessionId,
    item.sessionEpoch,
    item.deviceId,
    item.configurationRevision,
  ];
}

const defaults = {
  address: "127.0.0.1:7000",
  peers: "",
  allowWrite: false,
};

export default function SerialBridgeTool({
  target,
  port,
  sessions = [],
  devices = [],
  manage,
  takeover,
}: {
  target: Target;
  port?: string;
  sessions?: readonly SessionSnapshot[];
  devices?: readonly DeviceDescriptor[];
  manage: NonNullable<HostContextValue["manageSerialBridge"]>;
  takeover?: HostContextValue["takeover"];
}) {
  const { t } = useI18n();
  const id = useId();
  const statusRef = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<SerialBridgeState>();
  const [statusError, setStatusError] = useState<{
    cause: unknown;
    unverified: boolean;
  }>();
  const unverified = statusError?.unverified;
  const [draft, setDraft] = useState(defaults);
  const [committed, setCommitted] = useState(defaults);
  const current = sessions.find(
    (item) =>
      item.sessionId === target.id && item.sessionEpoch === target.sessionEpoch,
  );
  const message = current?.capabilities.semantics === "message";
  const candidates =
    current && canWriteSession(current)
      ? sessions.filter(
          (item) =>
            item.sessionId !== target.id &&
            canWriteSession(item) &&
            item.capabilities.semantics !== current.capabilities.semantics,
        )
      : [];
  const [destination, setDestination] = useState(message ? "" : "tcp");
  const [confirmation, setConfirmation] = useState<string>();
  const selected = candidates.find((item) => sessionKey(item) === destination);
  const linked = state?.kind === "linked" ? state : undefined;
  const remote =
    linked &&
    sessions.find(
      (item) =>
        item.sessionId === linked.peer.id &&
        item.sessionEpoch === linked.peer.sessionEpoch,
    );
  const stopping = state?.kind === "stopping" || linked?.stopping;
  const linking =
    !!linked || (state?.kind === "stopped" && destination !== "tcp");
  const label = (item: SessionSnapshot) =>
    [
      devices.find(
        (d) => d.deviceId === item.deviceId && d.hostId === target.hostId,
      )?.systemName ?? item.deviceId,
      item.sessionId,
      ...(item.capabilities.configuration &&
      item.capabilities.semantics === "stream"
        ? [formatSerialLine(item.configuration)]
        : []),
    ].join(" · ");
  const action = useToolAction((error) =>
    !linking && nativeErrorCode(error) === "INVALID_ARGUMENT"
      ? t("serialBridge.invalidAddress")
      : nativeErrorText(error, t),
  );

  const acceptState = useCallback((next: SerialBridgeState) => {
    setState((previous) =>
      JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
    );
    // A failed link can report its error only once before returning stopped.
    setStatusError((previous) =>
      next.kind !== "stopped"
        ? undefined
        : previous?.unverified
          ? { ...previous, unverified: false }
          : previous,
    );
  }, []);

  useEffect(() => {
    if (action.busy) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      try {
        const reply = await manage(
          { kind: "status", target },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          acceptState(reply.serialBridge);
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted)
          setStatusError({ cause: error, unverified: true });
      } finally {
        if (!controller.signal.aborted)
          timer = window.setTimeout(refresh, 1500);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [acceptState, action.busy, manage, target]);

  const active = state?.kind === "listening" ? state : undefined;
  const stopped = state?.kind === "stopped";
  const editable = stopped && !action.busy;
  const endpoints =
    editable && current && selected && !unverified
      ? JSON.stringify([
          target.hostId,
          endpointIdentity(current),
          endpointIdentity(selected),
        ])
      : undefined;
  const confirmed = !!confirmation && confirmation === endpoints;
  if (confirmation && !confirmed) setConfirmation(undefined);
  useUnsavedWork({
    id,
    label: t("serialBridge.title"),
    dirty: stopped && draft !== committed,
    retainAfterUnmount: false,
    discard: () => setDraft(committed),
  });

  function change(next: Partial<typeof defaults>) {
    setDraft((previous) => ({ ...previous, ...next }));
  }
  function toggle() {
    if (!state || stopping || (stopped && unverified)) return;
    if (stopped && linking) {
      if (!selected || !confirmed) return;
      setConfirmation(undefined);
      void action.run(async (signal) => {
        const reply = await manage(
          {
            kind: "link",
            target,
            peer: {
              hostId: target.hostId,
              kind: "session",
              id: selected.sessionId,
              sessionId: selected.sessionId,
              sessionEpoch: selected.sessionEpoch,
            },
          },
          signal,
        );
        if (!signal.aborted) acceptState(reply.serialBridge);
      });
      return;
    }
    void action.run(async (signal) => {
      const reply = await manage(
        state.kind === "stopped"
          ? {
              kind: "start",
              target,
              address: draft.address.trim(),
              allowedPeers: draft.peers
                .trim()
                .split(/[\s,]+/)
                .filter(Boolean),
              allowWrite: draft.allowWrite,
            }
          : { kind: "stop", target },
        signal,
      );
      if (signal.aborted) return;
      acceptState(reply.serialBridge);
      if (state.kind === "stopped") setCommitted(draft);
    });
  }
  function revoke(actorId: string) {
    if (!takeover) return;
    void action.run(async (signal) => {
      const receipt = await takeover(target, actorId, signal);
      if (receipt.state !== "succeeded") throw receipt.error;
      const reply = await manage({ kind: "status", target }, signal);
      if (!signal.aborted) acceptState(reply.serialBridge);
    });
  }

  const showPreviousError = statusError && !unverified;
  return (
    <section
      className="workbench-tool-form workbench-tool-form-fixed gap-2 text-sm"
      aria-busy={action.busy}
    >
      <div className="workbench-tool-page grid flex-1 content-start gap-3">
        {(current || port) && (
          <div className="workbench-form-row">
            <span>{t("serialBridge.port")}</span>
            <span className="break-all">{current ? label(current) : port}</span>
          </div>
        )}
        {stopped ? (
          <div className="workbench-form-row">
            <label htmlFor={id + "-destination"}>
              {t("serialBridge.destination")}
            </label>
            <Select
              value={
                selected ? destination : destination === "tcp" ? "tcp" : ""
              }
              disabled={!editable || (message && !candidates.length)}
              onValueChange={(value) => {
                setDestination(value);
                setConfirmation(undefined);
              }}
            >
              <SelectTrigger
                id={id + "-destination"}
                className="w-full min-w-0"
              >
                <SelectValue placeholder={t("serialBridge.choose")} />
              </SelectTrigger>
              <SelectContent>
                {!message && (
                  <SelectItem value="tcp">{t("serialBridge.tcp")}</SelectItem>
                )}
                {candidates.map((item) => (
                  <SelectItem key={sessionKey(item)} value={sessionKey(item)}>
                    {label(item)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        {linked ? (
          <div className="workbench-form-row">
            <span>{t("serialBridge.destination")}</span>
            <span className="break-all">
              {remote ? label(remote) : linked.peer.id}
            </span>
          </div>
        ) : linking ? (
          <label className="flex min-w-0 items-start gap-2">
            <Checkbox
              disabled={!endpoints}
              checked={confirmed}
              onCheckedChange={(checked) =>
                setConfirmation(checked === true ? endpoints : undefined)
              }
            />
            {t("serialBridge.confirm")}
          </label>
        ) : (
          !message && (
            <>
              <div className="workbench-form-row">
                <label htmlFor={`${id}-address`}>
                  {t("serialBridge.address")}
                </label>
                <Input
                  id={`${id}-address`}
                  value={
                    active?.address ??
                    (state?.kind === "stopping" ? state.address : draft.address)
                  }
                  readOnly={!editable}
                  spellCheck={false}
                  onChange={(event) =>
                    change({ address: event.currentTarget.value })
                  }
                />
              </div>
              <div className="workbench-form-row">
                <label htmlFor={`${id}-peers`}>
                  {t("serialBridge.allowedPeers")}
                </label>
                <Input
                  id={`${id}-peers`}
                  value={active?.allowedPeers.join(", ") ?? draft.peers}
                  readOnly={!editable}
                  spellCheck={false}
                  placeholder={t("serialBridge.peerExample")}
                  onChange={(event) =>
                    change({ peers: event.currentTarget.value })
                  }
                />
              </div>
              <label className="flex min-w-0 items-center gap-2">
                <Checkbox
                  checked={active?.allowWrite ?? draft.allowWrite}
                  disabled={!editable}
                  onCheckedChange={(checked) =>
                    change({ allowWrite: checked === true })
                  }
                />
                {t("serialBridge.allowWrite")}
              </label>
              <section
                className="grid min-w-0 gap-1.5 border-t pt-2"
                aria-labelledby={`${id}-clients`}
              >
                <h3 id={`${id}-clients`} className="font-medium">
                  {t("serialBridge.clients")}
                </h3>
                {active?.peers.length ? (
                  <ul className="grid divide-y">
                    {active.peers.map((peer) => (
                      <li
                        key={peer.actorId}
                        className="grid min-h-8 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-1"
                      >
                        <div className="min-w-0">
                          <div className="truncate" title={peer.address}>
                            {peer.address}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {t(
                              peer.canWrite
                                ? "serialBridge.readWrite"
                                : "serialBridge.readOnly",
                            )}
                          </div>
                        </div>
                        {peer.canWrite && takeover && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={action.busy}
                            onClick={() => revoke(peer.actorId)}
                            aria-label={t("serialBridge.revokeFor", {
                              address: peer.address,
                            })}
                          >
                            {t("serialBridge.revoke")}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">
                    {t("serialBridge.noClients")}
                  </p>
                )}
              </section>
            </>
          )
        )}
        {stopped && !candidates.length && (
          <p className="text-muted-foreground">
            {t(
              message ? "serialBridge.needStream" : "serialBridge.needMessage",
            )}
          </p>
        )}
      </div>
      {(action.error || statusError) && (
        <div className="grid max-h-24 shrink-0 gap-1 overflow-auto">
          {action.error && (
            <p role="alert" className="break-words text-destructive">
              {action.error}
            </p>
          )}
          {statusError && (
            <div className="flex items-start gap-2">
              <p
                role="alert"
                className="min-w-0 flex-1 break-words text-destructive"
              >
                {showPreviousError && (
                  <span className="block font-medium">
                    {t("serialBridge.lastFailure")}
                  </span>
                )}
                {nativeErrorText(statusError.cause, t)}
              </p>
              {showPreviousError && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setStatusError(undefined);
                    statusRef.current?.focus();
                  }}
                >
                  {t("serialBridge.dismiss")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      <footer className="workbench-tool-footer">
        <span
          ref={statusRef}
          tabIndex={-1}
          role="status"
          className="me-auto text-muted-foreground"
        >
          {t(
            unverified
              ? "serialBridge.unknown"
              : !state
                ? "common.loading"
                : stopping
                  ? "serialBridge.stopping"
                  : linked
                    ? "serialBridge.linked"
                    : active
                      ? "serialBridge.listening"
                      : "serialBridge.stopped",
          )}
        </span>
        <Button
          size="sm"
          className="min-w-24"
          variant={stopped ? "default" : "outline"}
          disabled={
            !state ||
            action.busy ||
            stopping ||
            (stopped &&
              (unverified ||
                (linking ? !selected || !confirmed : !draft.address.trim())))
          }
          onClick={toggle}
        >
          {t(stopped || !state ? "serialBridge.start" : "serialBridge.stop")}
        </Button>
      </footer>
    </section>
  );
}
