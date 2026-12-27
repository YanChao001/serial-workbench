import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LanRoute } from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SingleTokenInput } from "../workbench/single-token-input";
import { LanInvitationField, LanPeerIdentity } from "./lan-connection-fields";
import { Label } from "@/components/ui/label";
import { getHostClient } from "@/lib/host-client";
import { nativeErrorText } from "@/lib/native-error";
import { hostSelectLanRoute, isTauri } from "@/lib/tauri";
import { HostProvider } from "@/providers/host";
import {
  HostContext,
  LocalTimelineContext,
  useHost,
  type HostContextValue,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { UnsavedWorkScope, useRequestLeave } from "@/providers/unsaved-work";
import {
  lanAddressIssue,
  lastLanConnection,
  readLanInvitation,
  rememberLanConnection,
} from "./lan-pairing";
import { LanWorkbenchContext } from "./lan-workbench-context";

const workbenchScope = "workbench-connection";
const RoutedWorkbenchHost = createContext<HostContextValue | null>(null);

function PreserveLocalHost({
  local,
  children,
}: {
  local: HostContextValue;
  children: ReactNode;
}) {
  const routed = useHost();
  const connection = local.connection;
  const peer = routed.connection;
  const timeline =
    connection &&
    !connection.lanRoute &&
    peer?.lanRoute &&
    routed.state.status === "ready" &&
    connection.attachment.hostId !== peer.attachment.hostId
      ? {
          state: local.state,
          watchSession: local.watchSession,
          sessionMetrics: local.state.catalog.some(
            (spec) => spec.actionId === "session.metrics",
          )
            ? local.sessionMetrics
            : undefined,
          generation: connection.generation,
          attachment: {
            hostId: connection.attachment.hostId,
            instanceEpoch: connection.attachment.instanceEpoch,
          },
        }
      : undefined;
  return (
    <RoutedWorkbenchHost.Provider value={routed}>
      <LocalTimelineContext value={timeline}>
        <HostContext.Provider value={local}>{children}</HostContext.Provider>
      </LocalTimelineContext>
    </RoutedWorkbenchHost.Provider>
  );
}

export function LanWorkbenchPage({ children }: { children: ReactNode }) {
  const routed = useContext(RoutedWorkbenchHost);
  return routed ? (
    <UnsavedWorkScope scope={workbenchScope}>
      <HostContext.Provider value={routed}>{children}</HostContext.Provider>
    </UnsavedWorkScope>
  ) : (
    children
  );
}

export function LanWorkbench({ children }: { children: ReactNode }) {
  return isTauri() ? (
    <DesktopLanWorkbench>{children}</DesktopLanWorkbench>
  ) : (
    children
  );
}

function DesktopLanWorkbench({ children }: { children: ReactNode }) {
  const local = useHost();
  const { t } = useI18n();
  const [route, setRoute] = useState<LanRoute>();
  const [prompt, setPrompt] = useState<{
    returnFocus: HTMLButtonElement | null;
  }>();
  const connect = useCallback(async () => {
    const connection = await getHostClient();
    if (
      !route ||
      connection.lanRoute?.hostId !== route.hostId ||
      connection.lanRoute.address !== route.address
    ) {
      connection.dispose();
      throw new HostRequestError({
        code: "EPOCH_MISMATCH",
        message: "The selected computer changed",
        retryable: true,
      });
    }
    return connection;
  }, [route]);
  const workbench = useMemo(
    () => ({
      route,
      title: t("lanConnection.title"),
      source: t("lanConnection.source"),
      description:
        route && t("lanConnection.sourceDetail", { address: route.address }),
      open: (returnFocus: HTMLButtonElement | null) =>
        setPrompt({ returnFocus }),
    }),
    [route, t],
  );
  return (
    <HostProvider
      enabled={route !== undefined}
      connect={connect}
      localWorkspace={local}
    >
      <PreserveLocalHost local={local}>
        <LanWorkbenchContext value={workbench}>{children}</LanWorkbenchContext>
      </PreserveLocalHost>
      {prompt ? (
        <UnsavedWorkScope scope={workbenchScope}>
          <LanConnectionDialog
            current={route}
            returnFocus={prompt.returnFocus}
            onClose={() => setPrompt(undefined)}
            onConnected={(selected) => {
              setRoute(selected);
              setPrompt(undefined);
            }}
          />
        </UnsavedWorkScope>
      ) : null}
    </HostProvider>
  );
}

function LanConnectionDialog({
  current,
  returnFocus,
  onClose,
  onConnected,
}: {
  current?: LanRoute;
  returnFocus: HTMLButtonElement | null;
  onClose: () => void;
  onConnected: (route: LanRoute | undefined) => void;
}) {
  const { t } = useI18n();
  const host = useHost();
  const id = useId();
  const requestLeave = useRequestLeave();
  const [route, setRoute] = useState(lastLanConnection);
  const issue = lanAddressIssue(route?.address ?? "", "connect");
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const operation = useRef<AbortController>(null);
  const pairingInput = useRef<HTMLInputElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const nextFocus = useRef<"pairing" | "address">(null);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    if (nextFocus.current === null) return;
    const input = nextFocus.current === "pairing" ? pairingInput : addressInput;
    input.current?.focus();
    nextFocus.current = null;
  }, [route?.hostId]);

  function chooseInvitation(value: string) {
    const invitation = readLanInvitation(value);
    setError(undefined);
    if (!invitation) {
      setText(value);
      return;
    }
    nextFocus.current = "address";
    setRoute({
      hostId: invitation.peer.hostId,
      address: invitation.address ?? "",
    });
    setText("");
  }

  async function select(next: LanRoute | null) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setError(undefined);
    try {
      if (!(await requestLeave(workbenchScope, controller.signal))) return;
      controller.signal.throwIfAborted();
      const result = await hostSelectLanRoute(
        host.connection?.generation,
        next,
      );
      if (controller.signal.aborted) return;
      if (result.lanRoute) rememberLanConnection(result.lanRoute);
      onConnected(result.lanRoute);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason);
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        {...confirmationKeys(pending, onClose)}
        onCloseAutoFocus={(event) => {
          if (returnFocus?.isConnected) {
            event.preventDefault();
            returnFocus.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("lanConnection.title")}</DialogTitle>
          <DialogDescription>
            {current
              ? t("lanConnection.connected", { address: current.address })
              : route
                ? t("lanConnection.review")
                : t("lanConnection.description")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (current) void select(null);
            else if (route?.address.trim() && !issue)
              void select({ ...route, address: route.address.trim() });
          }}
        >
          {!current && (
            <div className="grid min-w-0 gap-2">
              {route ? (
                <>
                  <LanPeerIdentity hostId={route.hostId} />
                  <Label htmlFor={id}>{t("lanConnection.address")}</Label>
                  <SingleTokenInput
                    id={id}
                    ref={addressInput}
                    required
                    placeholder="192.168.1.8:8022"
                    disabled={pending}
                    value={route.address}
                    aria-invalid={!!issue}
                    aria-describedby={
                      issue
                        ? id + "-address-error"
                        : route.address.includes("%")
                          ? id + "-scope"
                          : undefined
                    }
                    onValueChange={(address) => {
                      setError(undefined);
                      setRoute({ ...route, address });
                    }}
                  />
                  {issue && (
                    <p
                      id={id + "-address-error"}
                      role="alert"
                      className="text-xs text-destructive wrap-anywhere"
                    >
                      {t(issue)}
                    </p>
                  )}
                  {!issue && route.address.includes("%") && (
                    <p
                      id={id + "-scope"}
                      className="text-xs text-muted-foreground"
                    >
                      {t("lanConnection.localScope")}
                    </p>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="justify-self-start"
                    disabled={pending}
                    onClick={() => {
                      nextFocus.current = "pairing";
                      setRoute(undefined);
                      setError(undefined);
                    }}
                  >
                    {t("lanConnection.changeComputer")}
                  </Button>
                </>
              ) : (
                <LanInvitationField
                  id={id}
                  label={t("lanConnection.invitation")}
                  ref={pairingInput}
                  value={text}
                  disabled={pending}
                  invalid={!!text}
                  onValueChange={chooseInvitation}
                />
              )}
            </div>
          )}
          {error !== undefined && (
            <p className="text-sm text-destructive" role="alert">
              {nativeErrorText(error, t)}
            </p>
          )}
          <DialogFooter>
            <Button
              type="submit"
              disabled={
                pending || (!current && (!route?.address.trim() || !!issue))
              }
              aria-busy={pending}
            >
              {pending
                ? t("lanConnection.switching")
                : current
                  ? t("lanConnection.returnLocal")
                  : t("lanConnection.connect")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
