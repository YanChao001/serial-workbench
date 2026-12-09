import { useEffect, useId, useState } from "react";
import type { SerialBridgeState, Target } from "@serial-workbench/contracts";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { useToolAction } from "./transfer-capture-actions";

const defaults = {
  address: "127.0.0.1:7000",
  peers: "",
  allowWrite: false,
};

export default function SerialBridgeTool({
  target,
  port,
  manage,
  takeover,
}: {
  target: Target;
  port?: string;
  manage: NonNullable<HostContextValue["manageSerialBridge"]>;
  takeover?: HostContextValue["takeover"];
}) {
  const { t } = useI18n();
  const id = useId();
  const [state, setState] = useState<SerialBridgeState>();
  const [loadError, setLoadError] = useState<unknown>();
  const [draft, setDraft] = useState(defaults);
  const [committed, setCommitted] = useState(defaults);
  const action = useToolAction((error) =>
    nativeErrorCode(error) === "INVALID_ARGUMENT"
      ? t("serialBridge.invalidAddress")
      : nativeErrorText(error, t),
  );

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
          setState((previous) =>
            JSON.stringify(previous) === JSON.stringify(reply.serialBridge)
              ? previous
              : reply.serialBridge,
          );
          setLoadError(undefined);
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted) setLoadError(error);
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
  }, [action.busy, manage, target]);

  const active = state?.kind === "listening" ? state : undefined;
  const stopped = state?.kind === "stopped";
  const editable = stopped && !action.busy;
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
    if (!state || state.kind === "stopping") return;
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
      setState(reply.serialBridge);
      if (state.kind === "stopped") setCommitted(draft);
    });
  }
  function revoke(actorId: string) {
    if (!takeover) return;
    void action.run(async (signal) => {
      const receipt = await takeover(target, actorId, signal);
      if (receipt.state !== "succeeded") throw receipt.error;
      const reply = await manage({ kind: "status", target }, signal);
      if (!signal.aborted) setState(reply.serialBridge);
    });
  }

  const error =
    action.error ??
    (loadError === undefined ? undefined : nativeErrorText(loadError, t));
  return (
    <section
      className="workbench-tool-form workbench-tool-form-fixed gap-2 text-sm"
      aria-busy={action.busy}
    >
      <div className="workbench-tool-page grid flex-1 content-start gap-3">
        {port && (
          <div className="workbench-form-row">
            <span>{t("serialBridge.port")}</span>
            <span className="truncate">{port}</span>
          </div>
        )}
        <div className="workbench-form-row">
          <label htmlFor={`${id}-address`}>{t("serialBridge.address")}</label>
          <Input
            id={`${id}-address`}
            value={
              active?.address ??
              (state?.kind === "stopping" ? state.address : draft.address)
            }
            readOnly={!editable}
            spellCheck={false}
            onChange={(event) => change({ address: event.currentTarget.value })}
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
            onChange={(event) => change({ peers: event.currentTarget.value })}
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
        {error && (
          <p role="alert" className="break-words text-destructive">
            {error}
          </p>
        )}
      </div>
      <footer className="workbench-tool-footer">
        <span role="status" className="me-auto text-muted-foreground">
          {t(
            !state
              ? "common.loading"
              : state.kind === "stopping"
                ? "serialBridge.stopping"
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
            state.kind === "stopping" ||
            (stopped && !draft.address.trim())
          }
          onClick={toggle}
        >
          {t(stopped || !state ? "serialBridge.start" : "serialBridge.stop")}
        </Button>
      </footer>
    </section>
  );
}
