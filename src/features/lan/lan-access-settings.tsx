import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  LanAccessResult,
  LanSessionClient,
  SessionSnapshot,
  LanPeer,
  LanShare,
  LanShareAccess,
  ObjectRef,
  Target,
} from "@serial-workbench/contracts";
import { confirmationKeys } from "@/commands/confirmation-keys";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { deviceLabelsById } from "@/features/workbench/device-names";
import { WorkbenchNotice } from "@/features/workbench/workbench-notice";
import { SettingRow } from "@/components/setting-row";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogFooter,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SingleTokenInput } from "../workbench/single-token-input";
import { LanInvitationField, LanPeerIdentity } from "./lan-connection-fields";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { copyText } from "@/lib/clipboard";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { SETTINGS_ICONS } from "@/lib/settings-icons";
import { hostLanAccess } from "@/lib/tauri";
import { HostContext } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { LanClientControls } from "./lan-client-controls";
import {
  matchingClient,
  lanAddressIssue,
  readLanInvitation,
  samePairingVersion,
} from "./lan-pairing";

type SharedSession = {
  key: string;
  label: string;
  target: Target;
  lease?: SessionSnapshot["lease"];
};
type PeerSettings = LanAccessResult["peers"][number];
type ShareChoice = LanShareAccess | "none";

function includeFixedRecording(
  recordings: Map<string, string>,
  reference: ObjectRef,
  hostId: string,
) {
  if (
    reference.kind !== "capture" ||
    reference.hostId !== hostId ||
    !reference.revision
  )
    return;
  const previous = recordings.get(reference.id);
  if (!previous || BigInt(reference.revision) > BigInt(previous))
    recordings.set(reference.id, reference.revision);
}

function samePeer(left: LanPeer, right: LanPeer) {
  return left.hostId === right.hostId && left.fingerprint === right.fingerprint;
}

function shareKey(target: Target) {
  return JSON.stringify([
    target.hostId,
    target.kind,
    target.id,
    target.sessionEpoch,
  ]);
}

function sessionClients(settings: PeerSettings, target: Target) {
  return settings.sessionClients?.find(
    (item) =>
      item.sessionId === target.id && item.sessionEpoch === target.sessionEpoch,
  );
}

function EditPeer({
  peer,
  disabled,
  onSelect,
}: {
  peer: LanPeer;
  disabled: boolean;
  onSelect: (peer: LanPeer) => void;
}) {
  const { t } = useI18n();
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={disabled}
      aria-label={t("lanAccess.managePeer", { name: peer.hostId })}
      onClick={() => onSelect(peer)}
    >
      {t("lanAccess.editPeer")}
    </Button>
  );
}

function UnpairComputer({
  pairing,
  disabled,
  onConfirm,
}: {
  pairing: PeerSettings;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const submitted = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) submitted.current = false;
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          ref={trigger}
          variant="outline"
          disabled={disabled}
        >
          {t("lanAccess.unpair")}
        </Button>
      </DialogTrigger>
      <DialogContent
        initialFocusRef={cancel}
        returnFocusRef={trigger}
        showCloseButton={false}
        {...confirmationKeys(false, () => setOpen(false))}
        onCloseAutoFocus={(event) => {
          if (submitted.current) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("lanAccess.unpairTitle")}</DialogTitle>
          <DialogDescription asChild>
            <div className="grid min-w-0 gap-2 text-start wrap-anywhere">
              <bdi className="font-mono text-foreground">
                {pairing.peer.hostId}
              </bdi>
              <p>{t("lanAccess.unpairImpact")}</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogCancel ref={cancel}>{t("common.cancel")}</DialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={!open || disabled}
            onClick={() => {
              if (submitted.current) return;
              submitted.current = true;
              setOpen(false);
              onConfirm();
            }}
          >
            {t("lanAccess.confirmUnpair")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SessionCollaborators({
  canTakeOver,
  onControl,
  sessions,
  peers,
  stale,
  onSelect,
  disabled,
}: {
  sessions: SharedSession[];
  peers: LanAccessResult["peers"];
  canTakeOver: boolean;
  onControl: (
    settings: PeerSettings,
    target: Target,
    client: LanSessionClient,
  ) => void;
  stale: boolean;
  onSelect: (peer: LanPeer) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const grants = new Map<
    string,
    { settings: PeerSettings; share: LanShare }[]
  >();
  for (const settings of peers) {
    for (const share of settings.shares) {
      if (share.target.kind !== "session") continue;
      const key = shareKey(share.target);
      const entries = grants.get(key) ?? [];
      entries.push({ settings, share });
      grants.set(key, entries);
    }
  }
  const shared = sessions.filter(({ key }) => grants.has(key));
  // 会话列表只覆盖当前可共享的串口。保留仅共享录制、旧会话或暂无授权的配对入口。
  const listed = new Set(
    shared.flatMap(
      ({ key }) => grants.get(key)?.map(({ settings }) => settings) ?? [],
    ),
  );
  const others = peers.filter((settings) => !listed.has(settings));
  const saved =
    others.length > 0 ? (
      <section
        className="min-w-0 space-y-2 border-t pt-4"
        aria-label={t("lanAccess.savedComputers")}
      >
        <h3 className="text-sm font-medium">{t("lanAccess.savedComputers")}</h3>
        <ul className="divide-y">
          {others.map(({ peer }) => (
            <li
              key={peer.hostId}
              className="flex min-w-0 items-center justify-between gap-2 py-1.5 text-xs"
            >
              <bdi className="min-w-0 font-mono wrap-anywhere">
                {peer.hostId}
              </bdi>
              <EditPeer peer={peer} onSelect={onSelect} disabled={disabled} />
            </li>
          ))}
        </ul>
      </section>
    ) : null;
  if (!shared.length) return saved;
  return (
    <>
      <section
        className="min-w-0 space-y-2 border-t pt-4"
        aria-label={t("lanAccess.collaborators")}
      >
        <h3 className="text-sm font-medium">{t("lanAccess.collaborators")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("lanAccess.grantsHint")}
        </p>
        {stale && (
          <p role="status" className="text-xs">
            {t("lanAccess.presenceUnavailable")}
          </p>
        )}
        {shared.map(({ key, label, lease, target }) => (
          <div key={key} className="min-w-0 space-y-1">
            <h4 className="text-sm font-medium [overflow-wrap:anywhere]">
              {label}
            </h4>
            <ul>
              {grants.get(key)?.map(({ settings, share }) => {
                const { peer, connectedActors } = settings;
                const counts = sessionClients(settings, target);
                const ownsLease =
                  lease &&
                  lease.sessionId === share.target.id &&
                  lease.sessionEpoch === share.target.sessionEpoch &&
                  connectedActors?.includes(lease.actorId);
                return (
                  <li
                    className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-xs"
                    key={peer.hostId}
                  >
                    <div className="min-w-0 basis-full [overflow-wrap:anywhere]">
                      <bdi className="font-mono">{peer.hostId}</bdi>
                      {!stale && (
                        <div className="text-muted-foreground">
                          {counts
                            ? t("lanAccess.presence", {
                                readOnly: counts.readOnly,
                                operate: counts.operate,
                              })
                            : t("lanAccess.noClients")}
                          {ownsLease && lease.state === "active" && (
                            <> · {t("lanAccess.leaseActive")}</>
                          )}
                          {ownsLease && lease.state === "revoking" && (
                            <> · {t("lanAccess.leaseRevoking")}</>
                          )}
                        </div>
                      )}
                    </div>
                    <span className="min-w-0 flex-1">
                      {t(`lanAccess.${share.access}`)}
                      {share.recording && <> · {t("lanAccess.recording")}</>}
                    </span>
                    <EditPeer
                      peer={peer}
                      onSelect={onSelect}
                      disabled={disabled}
                    />
                    {!stale && !!counts?.clients?.length && (
                      <LanClientControls
                        key={peer.fingerprint}
                        clients={counts.clients}
                        version={settings.version}
                        writable={share.access === "operate"}
                        disabled={disabled}
                        canTakeOver={canTakeOver}
                        onConfirm={(client) =>
                          onControl(settings, target, client)
                        }
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
      {saved}
    </>
  );
}

export function LanAccessSettings() {
  const host = useContext(HostContext);
  const connection = host?.connection;
  const hostId = connection?.attachment.hostId;
  const devices = host?.state.devices;
  const sessions = host?.state.sessions;
  const workspace = host?.state.workspace;
  const operations = host?.state.operations;
  const available = useMemo<SharedSession[]>(() => {
    if (!hostId || !sessions || connection?.lanRoute) return [];
    const labels = deviceLabelsById(devices ?? []);
    return sessions
      .filter((session) => session.state === "open" && !session.readOnly)
      .map((session) => {
        const target: Target = {
          hostId,
          kind: "session",
          id: session.sessionId,
          sessionId: session.sessionId,
          sessionEpoch: session.sessionEpoch,
        };
        return {
          target,
          label: labels.get(session.deviceId) ?? session.deviceId,
          key: shareKey(target),
          lease: session.lease,
        };
      });
  }, [connection?.lanRoute, devices, hostId, sessions]);
  const recordings = useMemo(() => {
    const known = new Map<string, string>();
    if (!hostId || connection?.lanRoute) return known;
    for (const reference of workspace?.document.value.captures ?? [])
      includeFixedRecording(known, reference, hostId);
    for (const operation of operations ?? []) {
      if (
        operation.state === "succeeded" &&
        operation.result?.kind === "capture_status"
      )
        includeFixedRecording(known, operation.result.value.captureRef, hostId);
    }
    return known;
  }, [connection?.lanRoute, hostId, operations, workspace]);
  return (
    <LanAccessRow
      key={connection?.generation}
      generation={connection?.generation}
      sessions={available}
      recordings={recordings}
    />
  );
}

// 复制结果只属于当前弹窗里这一份邀请，不能清除共享配置的失败提示。
function CopyInvitation({
  peer,
  address,
  disabled,
}: {
  peer: LanPeer;
  address?: string;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<"ready" | "copying" | "copied">("ready");
  const [error, setError] = useState<unknown>(null);
  const copying = state === "copying";
  async function copy() {
    if (disabled || copying) return;
    setState("copying");
    setError(null);
    try {
      await copyText(JSON.stringify({ ...peer, address }));
      setState("copied");
    } catch (reason) {
      setState("ready");
      setError(reason);
    }
  }
  return (
    <div className="grid min-w-0 gap-1">
      <Button
        variant="outline"
        className="h-auto min-h-(--control-height) min-w-0 max-w-full justify-self-start py-1 text-balance whitespace-normal aria-disabled:opacity-50"
        disabled={disabled}
        aria-busy={copying}
        aria-disabled={copying || disabled}
        onKeyDown={guardActionEnter}
        onClick={() => void copy()}
      >
        {t("lanAccess.copy")}
      </Button>
      {error !== null ? (
        <p role="alert" className="text-sm text-destructive wrap-anywhere">
          {nativeErrorText(error, t)}
        </p>
      ) : state !== "ready" ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t(copying ? "workbench.copyWorking" : "lanAccess.copied")}
        </p>
      ) : null}
    </div>
  );
}

function LanAccessRow({
  generation,
  sessions,
  recordings,
}: {
  generation?: string;
  sessions: SharedSession[];
  recordings: ReadonlyMap<string, string>;
}) {
  const { t } = useI18n();
  const takeover = useContext(HostContext)?.takeover;
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState<LanAccessResult>();
  const [address, setAddress] = useState("");
  const addressIssue = lanAddressIssue(address, "listen");
  const [peerText, setPeerText] = useState("");
  const [choices, setChoices] = useState<ReadonlyMap<string, ShareChoice>>(
    new Map(),
  );
  const [sessionRecording, setSessionRecording] = useState<
    ReadonlyMap<string, boolean>
  >(() => new Map());
  const [recordingChoices, setRecordingChoices] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());
  const [operation, setOperation] = useState<
    "read" | "change" | "listener" | null
  >(null);
  const pending = operation !== null;
  const changingListener = operation === "listener";
  const [error, setError] = useState<unknown>(null);
  const [peerFeedback, setPeerFeedback] = useState<
    | "lanAccess.saved"
    | "lanAccess.unpaired"
    | "lanAccess.notSubmitted"
    | { error: unknown }
  >();
  const [notice, setNotice] = useState<
    | "lanAccess.pairingChanged"
    | "lanAccess.takeoverDone"
    | "lanAccess.restoreDone"
    | "lanAccess.clientChanged"
  >();
  const busy = useRef<{ reviewing: boolean } | null>(null);
  const mounted = useRef(false);
  const [presenceStale, setPresenceStale] = useState(false);
  const readRequest = useRef<symbol | null>(null);
  const listenerStatus = useRef<HTMLSpanElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const nextFocus = useRef<"peer" | "change" | "listener" | null>(null);
  const peerInput = useRef<HTMLInputElement>(null);
  const peerMessage = useRef<HTMLParagraphElement>(null);
  const changePeer = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const clientFocus = useRef<{
    control: HTMLElement;
    toggle: HTMLButtonElement;
  } | null>(null);
  useLayoutEffect(() => {
    // 仅接回已被移除的客户端焦点，不把后续按键交给相邻客户端。
    const previous = clientFocus.current;
    if (!previous || previous.control.isConnected) return;
    clientFocus.current = null;
    if (open && document.activeElement === document.body) {
      const { toggle } = previous;
      (toggle.isConnected && !toggle.disabled
        ? toggle
        : title.current
      )?.focus();
    }
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // 离页时结束尚未提交的权限核对。保留选择，原查询返回时不能代替用户授权。
      if (busy.current?.reviewing) {
        busy.current = null;
        setPeerFeedback("lanAccess.notSubmitted");
        setOperation(null);
      }
      // 初始读取尚无可编辑的配置。
      if (readRequest.current) {
        readRequest.current = null;
        setOperation(null);
        setOpen(false);
        setError(null);
      }
    };
  }, []);
  const peer = useMemo(() => readLanInvitation(peerText)?.peer, [peerText]);
  const pairing =
    peer && access?.peers.find((item) => samePeer(item.peer, peer));
  const sessionShares = new Map(
    pairing?.shares
      .filter((share) => share.target.kind === "session")
      .map((share) => [shareKey(share.target), share]),
  );
  const sharedRecordings = new Map(
    pairing?.shares
      .filter((share) => share.target.kind === "capture")
      .map((share) => [share.target.id, share.captureRevision]),
  );
  const recordingIds = new Set([
    ...recordings.keys(),
    ...sharedRecordings.keys(),
  ]);
  const recordingChoiceChanged = [...recordingIds].some((id) =>
    recordingChoices.has(id),
  );
  const staleRecordingChoice = [...recordingChoices].some(
    ([id, choice]) =>
      choice !== "none" &&
      choice !== recordings.get(id) &&
      choice !== sharedRecordings.get(id),
  );
  const changed =
    recordingChoiceChanged ||
    sessions.some(({ key }) => choices.has(key) || sessionRecording.has(key));
  const listening =
    access?.listener.kind === "listening" ? access.listener.address : undefined;
  useEffect(() => {
    if (!open || pending || nextFocus.current === null) return;
    const target = {
      change: changePeer,
      peer: peerInput,
      listener: listening ? listenerStatus : addressInput,
    }[nextFocus.current];
    if (target.current) {
      target.current.focus();
      nextFocus.current = null;
    }
  }, [open, pending, pairing, listening]);

  const showPresence =
    open &&
    !pending &&
    !peerText &&
    !!listening &&
    access?.peers.some(({ shares }) =>
      shares.some(
        ({ target }) =>
          target.kind === "session" &&
          sessions.some(({ key }) => key === shareKey(target)),
      ),
    );
  useEffect(() => {
    if (!showPresence || !generation) return;
    let disposed = false;
    let timer: number;
    async function refresh(instance: string) {
      try {
        if (document.hidden || busy.current) return;
        const next = await hostLanAccess(instance, { kind: "status" });
        if (!disposed && !busy.current) {
          setAccess(next);
          setPresenceStale(false);
        }
      } catch {
        if (!disposed) setPresenceStale(true);
      } finally {
        if (!disposed) timer = window.setTimeout(refresh, 3000, instance);
      }
    }
    timer = window.setTimeout(refresh, 3000, generation);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [generation, showPresence]);

  function pairingChanged() {
    clearPeer();
    setNotice("lanAccess.pairingChanged");
  }

  function changedSinceSelection(next: LanAccessResult) {
    if (!peer) return false;
    const now = next.peers.find((item) => samePeer(item.peer, peer))?.version;
    return !samePairingVersion(now, pairing?.version);
  }

  async function apply(
    work: (instance: string) => Promise<LanAccessResult>,
    kind: "shares" | "unpair" | "listener" | "control" = "control",
  ) {
    if (!generation || busy.current) return;
    const request = { reviewing: kind === "shares" };
    busy.current = request;
    const saved = kind === "shares" || kind === "unpair";
    setOperation(kind === "listener" ? "listener" : "change");
    setError(null);
    setNotice(undefined);
    if (saved) setPeerFeedback(undefined);
    try {
      if (request.reviewing) {
        const current = await hostLanAccess(generation, { kind: "status" });
        if (busy.current !== request) return;
        request.reviewing = false;
        if (changedSinceSelection(current)) {
          setAccess(current);
          setPresenceStale(false);
          pairingChanged();
          return;
        }
      }
      const next = await work(generation);
      // 已提交的配置属于当前 Host 代次，缓存页恢复时沿用回执。在线客户端只在当前页面有效。
      if (!mounted.current && kind === "control") return;
      setAccess(next);
      setPresenceStale(false);
      // 启停监听也会返回最新配对，不能让未提交的选择继承其他窗口的新授权。
      if (!saved && changedSinceSelection(next)) {
        pairingChanged();
        return;
      }
      if (saved) {
        setChoices(new Map());
        setSessionRecording(new Map());
        setRecordingChoices(new Map());
        if (kind === "unpair") setPeerFeedback("lanAccess.unpaired");
        else if (pairing) setPeerFeedback("lanAccess.saved");
      }
    } catch (reason) {
      if (busy.current !== request || (!mounted.current && kind === "control"))
        return;
      if (nativeErrorCode(reason) === "LAN_PAIRING_CHANGED") {
        if (!mounted.current) {
          clearPeer();
          setAccess(undefined);
          setError(reason);
          return;
        }
        pairingChanged();
        try {
          const current = await hostLanAccess(generation, { kind: "status" });
          setAccess(current);
          setPresenceStale(false);
        } catch (failure) {
          setAccess(undefined);
          setError(failure);
        }
      } else if (saved) setPeerFeedback({ error: reason });
      else setError(reason);
    } finally {
      if (busy.current === request) {
        busy.current = null;
        setOperation(null);
      }
    }
  }

  const invalidListener = !listening && (!address.trim() || !!addressIssue);
  function changeListener(origin: HTMLButtonElement) {
    if (pending || invalidListener) return;
    void apply(async (instance) => {
      const result = await hostLanAccess(
        instance,
        listening
          ? { kind: "disable" }
          : { kind: "enable", address: address.trim() },
      );
      if (mounted.current && document.activeElement === origin)
        nextFocus.current = "listener";
      return result;
    }, "listener");
  }

  function controlClient(
    selected: PeerSettings,
    target: Target,
    client: LanSessionClient,
  ) {
    const { peer, version } = selected;
    const { actorId, canOperate, restrictionRevision } = client;
    if (
      presenceStale ||
      peerText ||
      (canOperate ? !takeover : !restrictionRevision)
    )
      return;
    void apply(async (instance) => {
      try {
        const current = await hostLanAccess(instance, { kind: "status" });
        if (!mounted.current) return current;
        const settings = current.peers.find((item) =>
          samePeer(item.peer, peer),
        );
        if (
          current.listener.kind !== "listening" ||
          !settings ||
          !samePairingVersion(version, settings.version) ||
          !settings.shares.some(
            (share) =>
              share.access === "operate" &&
              shareKey(share.target) === shareKey(target),
          ) ||
          !matchingClient(
            sessionClients(settings, target)?.clients ?? [],
            client,
          )
        ) {
          setNotice("lanAccess.clientChanged");
          return current;
        }
        if (canOperate && takeover) {
          await takeover(target, actorId);
          if (!mounted.current) return current;
          setNotice("lanAccess.takeoverDone");
          return await hostLanAccess(instance, { kind: "status" });
        }
        if (!restrictionRevision) return current;
        const next = await hostLanAccess(instance, {
          kind: "restoreWrite",
          peer,
          target,
          actorId,
          revision: restrictionRevision,
        });
        if (mounted.current) setNotice("lanAccess.restoreDone");
        return next;
      } catch (reason) {
        if (mounted.current) setPresenceStale(true);
        throw reason;
      }
    });
  }

  // 只读查询可以随弹窗关闭。实际配置变更仍由 apply 持有到回执返回。
  async function loadStatus(origin?: HTMLButtonElement) {
    if (!generation || busy.current || pending) return;
    const request = Symbol();
    readRequest.current = request;
    setOperation("read");
    try {
      const current = await hostLanAccess(generation, { kind: "status" });
      if (!mounted.current || readRequest.current !== request) return;
      if (origin && document.activeElement === origin)
        nextFocus.current = "listener";
      setAccess(current);
      setPresenceStale(false);
      setError(null);
    } catch (reason) {
      if (mounted.current && readRequest.current === request) setError(reason);
    } finally {
      if (readRequest.current === request) {
        readRequest.current = null;
        setOperation(null);
      }
    }
  }

  function changeOpen(next: boolean) {
    if (busy.current) return;
    setOpen(next);
    if (next) void loadStatus();
    else {
      readRequest.current = null;
      setOperation(null);
      setError(null);
      setAccess(undefined);
      selectPeer("");
      nextFocus.current = null;
    }
  }

  function savePeer() {
    if (!access || !peer || staleRecordingChoice) return;
    void apply(async (instance) => {
      const shares = new Map<string, LanShare>(
        pairing?.shares.map((share) => [shareKey(share.target), share]),
      );
      for (const { key, target } of sessions) {
        const choice = choices.get(key);
        const recording = sessionRecording.get(key);
        if (choice === "none") {
          shares.delete(key);
        } else if (choice !== undefined || recording !== undefined) {
          const previous = shares.get(key);
          const access = choice ?? previous?.access;
          if (access)
            shares.set(key, {
              target,
              access,
              ...((recording ?? previous?.recording)
                ? { recording: true }
                : {}),
            });
        }
      }
      for (const [id, revision] of recordingChoices) {
        const target: Target = {
          kind: "capture",
          hostId: access.localPeer.hostId,
          id,
        };
        if (revision === "none") shares.delete(shareKey(target));
        else
          shares.set(shareKey(target), {
            target,
            access: "readOnly",
            captureRevision: revision,
          });
      }
      if (pairing && !changed) return access;
      const next = await hostLanAccess(instance, {
        kind: "setShares",
        expected: pairing
          ? { kind: "paired", version: pairing.version }
          : { kind: "unpaired" },
        peer,
        shares: [...shares.values()],
      });
      if (mounted.current) nextFocus.current = "change";
      return next;
    }, "shares");
  }

  function selectPeer(value: string) {
    const entered = readLanInvitation(value)?.peer;
    if (entered && access?.peers.some(({ peer }) => samePeer(peer, entered)))
      nextFocus.current = "change";
    setPeerText(value);
    setPeerFeedback(undefined);
    setChoices(new Map());
    setSessionRecording(new Map());
    setRecordingChoices(new Map());
    setNotice(undefined);
  }

  function clearPeer() {
    if (mounted.current) nextFocus.current = "peer";
    selectPeer("");
  }

  function unpairPeer() {
    if (!pairing) return;
    void apply(async (instance) => {
      const next = await hostLanAccess(instance, {
        kind: "unpair",
        expected: pairing.version,
        peer: pairing.peer,
      });
      clearPeer();
      return next;
    }, "unpair");
  }

  const listenerButton = (
    <Button
      variant={listening || changingListener ? "outline" : "default"}
      className="aria-busy:cursor-wait aria-busy:opacity-100"
      disabled={invalidListener || (pending && !changingListener)}
      aria-busy={changingListener}
      aria-disabled={changingListener || undefined}
      onKeyDownCapture={guardControlActivation}
      onClick={(event) => changeListener(event.currentTarget)}
    >
      {changingListener
        ? t(listening ? "lanAccess.stopping" : "lanAccess.starting")
        : t(listening ? "lanAccess.stop" : "lanAccess.start")}
    </Button>
  );
  return (
    <SettingRow
      id="settings-lan-access"
      icon={SETTINGS_ICONS.lanAccess}
      label={t("lanAccess.title")}
    >
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogTrigger asChild>
          <Button variant="outline" disabled={!generation}>
            {t("lanAccess.manage")}
          </Button>
        </DialogTrigger>
        <DialogContent
          initialFocusRef={
            peerFeedback
              ? peerMessage
              : pairing
                ? changePeer
                : peerText
                  ? peerInput
                  : undefined
          }
          className="max-h-[85dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto"
          onFocusCapture={({ target }) => {
            const toggle = target
              .closest("li")
              ?.querySelector<HTMLButtonElement>("[data-lan-clients]");
            clientFocus.current = toggle ? { control: target, toggle } : null;
          }}
          onEscapeKeyDown={(event) => {
            if (!isInitialShortcutPress(event)) {
              event.preventDefault();
              return;
            }
            if (!(event.target instanceof Element)) return;
            const cancel = event.target
              .closest("[data-lan-confirming]")
              ?.querySelector<HTMLButtonElement>("[data-lan-cancel]");
            if (cancel) {
              event.preventDefault();
              cancel.click();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle ref={title} tabIndex={-1}>
              {t("lanAccess.title")}
            </DialogTitle>
            <DialogDescription>{t("lanAccess.description")}</DialogDescription>
          </DialogHeader>
          {!access && error === null && pending && (
            <p role="status">{t("lanAccess.loading")}</p>
          )}
          {!access && error !== null && (
            <>
              <p
                role="alert"
                className="text-sm text-destructive wrap-anywhere"
              >
                {nativeErrorText(error, t)}
              </p>
              <Button
                variant="outline"
                aria-disabled={pending}
                aria-busy={pending}
                onKeyDown={guardActionEnter}
                onClick={(event) => void loadStatus(event.currentTarget)}
              >
                {t(pending ? "lanAccess.loading" : "lanAccess.retry")}
              </Button>
            </>
          )}
          {access && (
            <>
              <div className="grid gap-2">
                {listening ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      ref={listenerStatus}
                      tabIndex={-1}
                      role="status"
                      className="min-w-0 rounded-sm wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {t("lanAccess.listening", { address: listening })}
                    </span>
                    {listenerButton}
                  </div>
                ) : (
                  <div className="grid gap-2">
                    <Label htmlFor="lan-listen-address">
                      {t("lanAccess.address")}
                    </Label>
                    <div className="flex flex-wrap gap-2">
                      <SingleTokenInput
                        aria-invalid={!!addressIssue}
                        aria-describedby={
                          addressIssue ? "lan-listen-error" : undefined
                        }
                        ref={addressInput}
                        id="lan-listen-address"
                        className="min-w-40 flex-1"
                        placeholder="192.168.1.8:8022"
                        value={address}
                        onValueChange={setAddress}
                        disabled={pending}
                      />
                      {listenerButton}
                    </div>
                    {addressIssue && (
                      <p
                        id="lan-listen-error"
                        role="alert"
                        className="text-xs text-destructive wrap-anywhere"
                      >
                        {t(addressIssue)}
                      </p>
                    )}
                  </div>
                )}
                <CopyInvitation
                  key={listening}
                  peer={access.localPeer}
                  address={listening}
                  disabled={pending}
                />
              </div>
              {!peerText && (
                <SessionCollaborators
                  sessions={sessions}
                  peers={access.peers}
                  stale={presenceStale}
                  canTakeOver={!!takeover}
                  onControl={controlClient}
                  disabled={pending}
                  onSelect={(selected) => selectPeer(JSON.stringify(selected))}
                />
              )}
              <div className="grid gap-2 border-t pt-4">
                {pairing ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 text-sm">
                      <span role="status">{t("lanAccess.paired")}</span>
                      <bdi className="block font-mono [overflow-wrap:anywhere]">
                        {pairing.peer.hostId}
                      </bdi>
                    </div>
                    <Button
                      ref={changePeer}
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={clearPeer}
                    >
                      {t("lanAccess.changePeer")}
                    </Button>
                  </div>
                ) : (
                  <LanInvitationField
                    id="lan-peer-info"
                    label={t("lanAccess.peer")}
                    ref={peerInput}
                    value={peerText}
                    invalid={!!peerText && !peer}
                    disabled={pending}
                    onValueChange={selectPeer}
                  />
                )}
                {typeof peerFeedback === "string" &&
                  !(peerFeedback === "lanAccess.saved" && changed) && (
                    <p
                      ref={peerMessage}
                      tabIndex={-1}
                      role="status"
                      className="text-sm wrap-anywhere"
                    >
                      {t(peerFeedback)}
                    </p>
                  )}
                {peer && (
                  <>
                    {!pairing && (
                      <>
                        <LanPeerIdentity hostId={peer.hostId} />
                        <p className="text-sm text-muted-foreground">
                          {t("lanAccess.pairInstruction")}
                        </p>
                      </>
                    )}
                    {sessions.length === 0 && (
                      <p className="text-sm text-muted-foreground">
                        {t("lanAccess.noOpenSession")}
                      </p>
                    )}
                    {sessions.map(({ key, label }, i) => {
                      const share = sessionShares.get(key);
                      const choice =
                        choices.get(key) ?? share?.access ?? "none";
                      const recording =
                        sessionRecording.get(key) ?? share?.recording ?? false;
                      return (
                        <div
                          key={key}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <Label
                            className="min-w-0 wrap-anywhere"
                            htmlFor={`lan-session-${i}`}
                          >
                            {label}
                          </Label>
                          <Select
                            value={choice}
                            disabled={pending}
                            onValueChange={(choice) => {
                              if (
                                choice === "none" ||
                                choice === "readOnly" ||
                                choice === "operate"
                              )
                                setChoices((before) =>
                                  new Map(before).set(key, choice),
                                );
                            }}
                          >
                            <SelectTrigger id={`lan-session-${i}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">
                                {t("lanAccess.none")}
                              </SelectItem>
                              <SelectItem value="readOnly">
                                {t("lanAccess.readOnly")}
                              </SelectItem>
                              <SelectItem value="operate">
                                {t("lanAccess.operate")}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                          <Label className="flex items-center gap-2">
                            <Checkbox
                              aria-label={t("lanAccess.recordingFor", {
                                name: label,
                              })}
                              checked={choice !== "none" && recording}
                              disabled={pending || choice === "none"}
                              onCheckedChange={(value) =>
                                setSessionRecording((before) =>
                                  new Map(before).set(key, value === true),
                                )
                              }
                            />
                            {t("lanAccess.recording")}
                          </Label>
                        </div>
                      );
                    })}
                    {recordingIds.size > 0 ? (
                      <fieldset className="grid min-w-0 gap-2 border-t pt-2">
                        <legend className="text-sm font-medium">
                          {t("lanRecording.title")}
                        </legend>
                        {[...recordingIds].map((id, index) => {
                          const input = `lan-recording-${index}`;
                          const current = sharedRecordings.get(id);
                          const revisions = [
                            ...new Set([recordings.get(id), current]),
                          ].filter((version) => version !== undefined);
                          const choice = recordingChoices.get(id);
                          return (
                            <div
                              key={id}
                              className="grid min-w-0 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"
                            >
                              <Label
                                htmlFor={input}
                                className="min-w-0 wrap-anywhere"
                              >
                                {t("lanRecording.name", { id })}
                              </Label>
                              <Select
                                value={
                                  choice &&
                                  (choice === "none" ||
                                    revisions.includes(choice))
                                    ? choice
                                    : (current ?? "none")
                                }
                                disabled={pending}
                                onValueChange={(value) =>
                                  setRecordingChoices((old) =>
                                    new Map(old).set(id, value),
                                  )
                                }
                              >
                                <SelectTrigger id={input}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">
                                    {t("lanAccess.none")}
                                  </SelectItem>
                                  {revisions.map((version) => (
                                    <SelectItem key={version} value={version}>
                                      {t("lanRecording.shareVersion", {
                                        version,
                                      })}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          );
                        })}
                      </fieldset>
                    ) : null}
                    {staleRecordingChoice ? (
                      <p
                        role="status"
                        className="text-sm text-muted-foreground"
                      >
                        {t("lanRecording.versionChanged")}
                      </p>
                    ) : null}
                    {typeof peerFeedback === "object" && (
                      <p
                        ref={peerMessage}
                        tabIndex={-1}
                        role="alert"
                        className="text-sm text-destructive wrap-anywhere"
                        onFocus={(event) =>
                          event.currentTarget.scrollIntoView({
                            block: "center",
                          })
                        }
                      >
                        {nativeErrorText(peerFeedback.error, t)}
                      </p>
                    )}
                    <div
                      className="flex flex-wrap gap-2"
                      onKeyDown={guardActionEnter}
                    >
                      {(!pairing || changed) && (
                        <Button
                          disabled={pending || staleRecordingChoice}
                          onClick={savePeer}
                        >
                          {t(pairing ? "lanAccess.save" : "lanAccess.pair")}
                        </Button>
                      )}
                      {pairing && (
                        <UnpairComputer
                          key={JSON.stringify([
                            pairing.peer.hostId,
                            pairing.version.pairingId,
                            pairing.version.revision,
                          ])}
                          pairing={pairing}
                          disabled={pending}
                          onConfirm={unpairPeer}
                        />
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
          <WorkbenchNotice noticeKey={notice ?? "lan-access"} level="info">
            {notice ? <p role="status">{t(notice)}</p> : null}
          </WorkbenchNotice>
          <WorkbenchNotice noticeKey="lan-access-error" level="error">
            {access && error !== null ? (
              <p role="alert">{nativeErrorText(error, t)}</p>
            ) : null}
          </WorkbenchNotice>
        </DialogContent>
      </Dialog>
    </SettingRow>
  );
}
