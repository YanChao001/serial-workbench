import type {
  ActionSpec,
  DeviceDescriptor,
  ReconnectStatus,
  SessionSnapshot,
  SerialConfiguration,
} from "@serial-workbench/contracts";
import { CompactLabel, needsCompactLabel } from "@/components/compact-label";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { registerScopedCommands } from "@/commands/register-scoped";
import { paneShortcut } from "@/commands/view-navigation";
import { CommandsContext } from "@/providers/commands-context";
import type { LucideIcon } from "lucide-react";
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LanWorkbenchContext } from "@/features/lan/lan-workbench-context";
import {
  Check,
  Plug,
  Unplug,
  Settings2,
  MoreHorizontal,
  Network,
  Play,
  Send,
  Save,
  Usb,
  FileUp,
  Clapperboard,
  Brackets,
  Stethoscope,
  Activity,
  ListTodo,
  ListOrdered,
  History,
  Timer,
  Gauge,
  Zap,
  RotateCw,
  ScrollText,
  PanelsTopLeft,
  Columns2,
  LoaderCircle,
  CircleStop,
  X,
  Cable,
  CaseSensitive,
  ListChecks,
  Code2,
  Repeat2,
  CalendarClock,
  FlaskConical,
  TriangleAlert,
} from "lucide-react";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { isTauri } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import {
  connectionSummary,
  connectionDeviceNames,
  hasSerialSettings,
  transportName,
  wirelessRoutes,
} from "./connection-transport";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuPortal,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type { WorkbenchLabels } from "./labels";
import {
  formatSerialLine,
  sameSerialConfiguration,
} from "./serial-configuration";
import {
  findConnectionPreset,
  type ConnectionPreset,
  type connectionPresets,
} from "./connection-presets";
import { reconnectPending, reconnectStatusLabels } from "./reconnect-status";
import type { WorkbenchTool, WorkspaceLayoutProps } from "./workspace-layout";
import { WorkbenchNotice } from "./workbench-notice";
import { useSessionAnnouncement } from "./use-session-announcement";
import { sameOpenDevice } from "./workspace-model";
import { useDeviceChoices } from "./use-device-choices";

const selectedTabSelector =
  '.workbench-view-tabs [role="tab"][aria-selected="true"]';

export function WorkbenchConnection({
  connectionScope,
  viewCommandScope,
  recovery,
  notice,
  draftRecovery,
  labels,
  toolLabels,
  workspaceName,
  hasWorkspace,
  devices,
  catalog,
  hostId,
  deviceId,
  tcpAddress,
  deviceListOpen,
  onDeviceListOpenChange,
  presets,
  activePreset,
  presetUnavailable,
  unmatchedDeviceName,
  device,
  session,
  viewSessionId,
  viewTabs,
  configuration,
  opening,
  closing,
  reconnect,
  reconnectTarget,
  stoppingReconnect,
  canStopReconnect,
  recordedPeer = false,
  readOnly = false,
  disabled,
  devicesStale,
  canClose,
  canControl,
  openFailed,
  canRestoreAccess,
  canSave,
  canReplay,
  canReplayTransmit,
  canConnectionSequence,
  canSerialBridge,
  historyUnavailable,
  toolsAvailable,
  onDeviceChange,
  onTool,
  onOpen,
  onClose,
  onStopReconnect,
  onReviewReconnectBinding,
  onSave,
  onRefresh,
  onUnavailableFocus,
  onReplay,
  onReplayPeer,
  onSharedRecordings,
  onCloseOtherViews,
  onCloseAllViews,
}: {
  connectionScope: string;
  viewCommandScope: string;
  recovery?: WorkspaceLayoutProps["connectionRecovery"];
  notice: {
    key: string;
    log?: WorkspaceLayoutProps["connectionLog"];
    forDevices: boolean;
    inDeviceLibrary: boolean;
    content: ReactNode;
  };
  draftRecovery?: WorkspaceLayoutProps["draftRecovery"];
  labels: WorkbenchLabels;
  toolLabels: WorkspaceLayoutProps["toolLabels"];
  workspaceName: string;
  hasWorkspace: boolean;
  devices: readonly DeviceDescriptor[];
  catalog: readonly ActionSpec[];
  hostId: string | undefined;
  deviceId: string;
  tcpAddress?: string;
  deviceListOpen: boolean;
  onDeviceListOpenChange: (open: boolean) => void;
  presets: ReturnType<typeof connectionPresets>;
  activePreset?: ConnectionPreset;
  presetUnavailable: (preset: ConnectionPreset) => boolean;
  unmatchedDeviceName?: string;
  device?: DeviceDescriptor;
  session?: SessionSnapshot;
  viewSessionId?: string;
  viewTabs?: ReactNode;
  configuration: SerialConfiguration;
  opening: string | null;
  closing: boolean;
  reconnect?: ReconnectStatus;
  reconnectTarget?: { deviceId: string; label?: string };
  stoppingReconnect: boolean;
  canStopReconnect: boolean;
  recordedPeer?: boolean;
  readOnly?: boolean;
  disabled: boolean;
  devicesStale: boolean;
  canClose: boolean;
  canControl: boolean;
  openFailed: boolean;
  canRestoreAccess: boolean;
  canSave: boolean;
  canReplay: boolean;
  canReplayTransmit?: boolean;
  canConnectionSequence?: boolean;
  canSerialBridge?: boolean;
  historyUnavailable?: string;
  toolsAvailable: boolean;
  onDeviceChange: (device: DeviceDescriptor, preset?: ConnectionPreset) => void;
  onTool: (
    tool:
      | WorkbenchTool
      | "workspaceFiles"
      | "tasks"
      | "metrics"
      | "logs"
      | "sendHistory",
    returnPoint?: HTMLElement | null,
  ) => void;
  onOpen: () => void;
  onClose: () => void;
  onStopReconnect: () => void;
  onReviewReconnectBinding: (trigger: HTMLElement) => void;
  onSave: () => void;
  onUnavailableFocus?: () => void;
  onRefresh: () => void;
  onReplay: (returnFocus: HTMLButtonElement | null) => void;
  onReplayPeer?: (returnFocus: HTMLButtonElement | null) => void;
  onSharedRecordings?: (returnFocus: HTMLButtonElement | null) => void;
  onCloseOtherViews?: () => void;
  onCloseAllViews?: () => void;
}) {
  const lan = useContext(LanWorkbenchContext);
  const { t } = useI18n();
  const live = useSessionAnnouncement();
  const reconnectText =
    !stoppingReconnect && reconnect
      ? reconnectStatusLabels(t)[reconnect.state]
      : undefined;
  const resetHint =
    !session && opening === null && device?.fingerprint.transport === "serial"
      ? t("workbench.openResetHint")
      : undefined;
  const staleHint = devicesStale
    ? t("workbench.tools.deviceListStale")
    : undefined;
  const openDescription =
    staleHint ??
    (resetHint && reconnectText
      ? `${reconnectText} · ${resetHint}`
      : (resetHint ?? reconnectText));
  const stopLabel = t(
    stoppingReconnect
      ? "workbench.reconnect.stopping"
      : "workbench.reconnect.stop",
  );
  const announcement = stoppingReconnect ? stopLabel : reconnectText;
  const names = useMemo(() => connectionDeviceNames(devices, t), [devices, t]);
  const selectedName = device && names.label(device);
  const source = device && names.source(device);
  const endpoint = !unmatchedDeviceName && !source && tcpAddress;
  const showSource = !unmatchedDeviceName && (source || endpoint);
  // 服务不可用时没有新的枚举结果。保留原目标，但不能把空清单当成无设备。
  const serviceStatus = !recovery
    ? undefined
    : lan?.route
      ? t(recovery.busy ? "lanConnection.pending" : "workbench.disconnected")
      : t(
          recovery.busy
            ? "workbench.servicePending"
            : "workbench.serviceOffline",
        );
  const selection = endpoint ? "TCP · " + endpoint : selectedName;
  // 过期会阻止新连接。单次刷新失败仅提示仍在使用上次结果。
  const directoryWarning = recovery
    ? undefined
    : (staleHint ??
      (notice.forDevices ? t("workbench.deviceRefreshFailed") : undefined));
  const emptyLabel = devicesStale
    ? t("workbench.deviceListOutdated")
    : notice.forDevices
      ? t("workbench.deviceRefreshError")
      : labels.noDevices;
  const target = unmatchedDeviceName || selection;
  const reconnectName = reconnectTarget?.label;
  const reconnectDescription =
    reconnectName &&
    (reconnectTarget.deviceId !== deviceId ||
      (selectedName && selectedName !== reconnectName))
      ? t("workbench.reconnect.originalPort", { name: reconnectName })
      : reconnectName;
  const bindingStatus = devicesStale
    ? t("workbench.deviceListOutdated")
    : labels.bindingUnmatched;
  const showBinding = !serviceStatus && !!unmatchedDeviceName;
  const compactName =
    !serviceStatus &&
    !showBinding &&
    !showSource &&
    selectedName &&
    needsCompactLabel(selectedName)
      ? selectedName
      : undefined;
  const pickerTarget = showBinding ? target + " · " + bindingStatus : target;
  const openTooltip = !device
    ? unmatchedDeviceName
      ? labels.bindingUnavailable
      : (toolLabels?.chooseDevice ?? labels.devices)
    : (openDescription ?? labels.open);
  const groups = [
    { label: t("workbench.tools.favorites"), entries: presets.favorites },
    { label: t("workbench.tools.recentConnections"), entries: presets.history },
  ];
  const header = useRef<HTMLElement | null>(null);
  const primaryTools = useRef<HTMLDivElement | null>(null);
  const [commonOverflow, setCommonOverflow] = useState(true);
  const [detailedList, setDetailedList] = useState(false);
  useEffect(() => {
    const element = header.current;
    if (!element) return;
    const measure = () =>
      setCommonOverflow(
        element.getBoundingClientRect().width === 0 ||
          !primaryTools.current ||
          getComputedStyle(primaryTools.current).display === "none",
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (disabled) onDeviceListOpenChange(false);
  }, [disabled, onDeviceListOpenChange]);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const wirelessTrigger = useRef<HTMLDivElement | null>(null);
  // 同一设备 ID 可能被另一端口或另一块板复用。只关心打开设备所需的身份，忽略枚举顺序和描述更新。
  const [identity, setIdentity] = useState({ device, revision: 0 });
  if (!sameOpenDevice(identity.device, device))
    setIdentity({ device, revision: identity.revision + 1 });
  const actionScope = JSON.stringify([
    connectionScope,
    deviceId,
    identity.revision,
  ]);
  const menuTarget = canRestoreAccess
    ? JSON.stringify([viewCommandScope, actionScope])
    : viewCommandScope;
  const [menuScope, setMenuScope] = useState<string>();
  const menuOpen = menuScope === menuTarget;
  if (menuScope !== undefined && !menuOpen) setMenuScope(undefined);
  const listOpen = deviceListOpen && !disabled && !recordedPeer;
  const choosing = menuOpen || listOpen;
  useLayoutEffect(() => {
    // 两个模态列表都挂在外壳之外。隐藏背景时同步移出焦点顺序，退出时先恢复再回焦。
    if (!choosing) return;
    const shell = header.current?.closest<HTMLElement>(".app-shell");
    if (!shell || shell.inert) return;
    shell.inert = true;
    return () => {
      shell.inert = false;
    };
  }, [choosing]);
  const menuOpensDialog = useRef(false);
  const menuViewFocus = useRef<HTMLElement | null>(null);
  function closeFocusTarget(id: string) {
    return (
      header.current?.querySelector<HTMLElement>(
        id === "closeOtherViews"
          ? selectedTabSelector
          : ".workbench-device-select:not(:disabled)",
      ) ?? null
    );
  }
  const commands = useContext(CommandsContext);
  const register = commands?.register;
  const paletteReturnFocus = commands?.paletteReturnFocus;
  const actionButton = useRef<HTMLButtonElement | null>(null);
  // 目标换代或中途失效时撤销旧按压，原设备恢复可用也需要重新按下。
  function actionKey(kind: string, availability: boolean | number) {
    return JSON.stringify([kind, actionScope, availability]);
  }
  const bindAction = useCallback(
    (button: HTMLButtonElement | null) => {
      actionButton.current = button;
      if (!button) return;
      return () => {
        actionButton.current = null;
        if (document.activeElement !== button) return;
        if (recordedPeer)
          header.current
            ?.querySelector<HTMLElement>(selectedTabSelector)
            ?.focus();
        else onUnavailableFocus?.();
      };
    },
    [onUnavailableFocus, recordedPeer],
  );
  const stopping = reconnectPending(reconnect) || stoppingReconnect;
  const reviewing = reconnect?.state === "requires_rebind";
  const disconnecting =
    closing ||
    (session?.state === "open" &&
      session.deviceId === deviceId &&
      session.sessionId === viewSessionId);
  const openLabel = labels.open + " " + (selectedName ?? "");
  const reviewLabel = t("workbench.reconnect.reviewDevice");
  const stopDisabled = !canStopReconnect || stoppingReconnect;
  const reviewDisabled = !toolsAvailable || disabled;
  const restoreDisabled = disabled || opening !== null || devicesStale;
  const openDisabled = restoreDisabled || !device;
  const closeDisabled =
    !canClose || closing || (!recordedPeer && opening !== null);
  // 初次授权完成时保留已经展示的关闭按钮。只有从可用转为不可用才需要撤销按压。
  const [closeGate, setCloseGate] = useState({
    disabled: closeDisabled,
    revision: 0,
  });
  if (closeGate.disabled !== closeDisabled)
    setCloseGate({
      disabled: closeDisabled,
      revision: closeGate.revision + (closeDisabled ? 1 : 0),
    });
  const wireless = useMemo(
    () => wirelessRoutes(devices, catalog, hostId),
    [devices, catalog, hostId],
  );
  const choices = useDeviceChoices(devices, { presets });
  // 模态菜单会隔离后台通知，刷新错误就地显示，仍由同一个通知实例入账。
  const inlineRefresh = notice.forDevices && choices.open && choosing;
  // 说明关联到菜单本身，避免把提示当成可操作的选项。
  const refreshDescriptionId = useId();
  const refreshMessage =
    inlineRefresh && notice.content ? notice.content : staleHint;
  const refreshHint = refreshMessage ? (
    <div
      id={refreshDescriptionId}
      className="max-w-72 px-2 py-1 text-sm wrap-anywhere whitespace-normal"
    >
      {refreshMessage}
    </div>
  ) : null;
  const changedHint = choices.changed?.size ? (
    <p className="max-w-72 px-2 py-1 text-xs whitespace-normal">
      {listOpen && choices.presetChanged
        ? t("workbench.presetChanged")
        : t("workbench.deviceChanged")}
    </p>
  ) : null;
  function chooseWireless(target: DeviceDescriptor) {
    if (restoreDisabled || choices.changed?.has(target.deviceId)) return;
    menuViewFocus.current = closeFocusTarget("wireless");
    if (target.deviceId !== deviceId || !activePreset) onDeviceChange(target);
  }
  function wirelessItem(target: DeviceDescriptor, title?: string) {
    const changed = choices.changed?.has(target.deviceId);
    const current =
      !changed &&
      !unmatchedDeviceName &&
      !!device &&
      sameOpenDevice(device, target);
    return (
      <DropdownMenuItem
        key={target.deviceId}
        className="pr-7"
        aria-current={current || undefined}
        disabled={restoreDisabled || changed}
        onSelect={() => chooseWireless(target)}
      >
        <span className="min-w-0 flex-1 whitespace-normal wrap-anywhere">
          {names.label(target, title)}
        </span>
        {current && <Check aria-hidden="true" className="absolute right-2" />}
      </DropdownMenuItem>
    );
  }
  const menuLabel = toolLabels?.more ?? labels.expand;
  // 关闭会话已有 Host 目录命令。设备操作只定位按钮，保留显式确认。
  function connectionAction() {
    if (recordedPeer) return;
    if (recovery)
      return recovery.busy
        ? undefined
        : { name: recovery.label, icon: RotateCw };
    if (stopping || reviewing) {
      if (stopping ? stopDisabled : reviewDisabled) return;
      return {
        name: stopping ? stopLabel : reviewLabel,
        icon: stopping ? CircleStop : Usb,
        deviceId: reconnectTarget?.deviceId,
        description: reconnectDescription,
      };
    }
    if (disconnecting) {
      if (canRestoreAccess && !restoreDisabled && !closing)
        return {
          name: menuLabel + " · " + labels.restoreAccess,
          deviceId,
          description: selection,
          icon: Plug,
          menu: true,
        };
      return;
    }
    if (!device || disabled || opening !== null) return;
    return {
      name: openLabel,
      deviceId,
      icon: Plug,
      reason: staleHint,
    };
  }
  const action = connectionAction();
  const focusAction = action?.name;
  const focusMenu = action?.menu;
  const focusIcon = action?.icon;
  const focusTarget = action?.description;
  const searchId = action?.deviceId;
  const unavailableReason = action?.reason;
  const focusLabel =
    focusAction && t("workbench.focusAction", { name: focusAction });
  useLayoutEffect(() => {
    const button = focusMenu ? menuTrigger.current : actionButton.current;
    if (!button || !register || !focusAction || !focusLabel) return;
    const unregister = registerScopedCommands(register, [
      {
        id: "workbench:focusConnectionAction",
        selectionScope: JSON.stringify([
          viewCommandScope,
          actionScope,
          focusAction,
          focusTarget,
        ]),
        group: "tools",
        labelKey: "commands.groupTools",
        label: focusLabel,
        icon: focusIcon,
        description: focusTarget,
        keywords: [
          focusAction,
          ...(searchId ? [searchId] : []),
          ...(focusTarget ? [focusTarget] : []),
        ],
        unavailableReason,
        run: () => {
          if (!button.isConnected || button.disabled) return;
          if (paletteReturnFocus) paletteReturnFocus.current = button;
          else button.focus();
        },
      },
    ]);
    return () => {
      if (paletteReturnFocus?.current === button)
        paletteReturnFocus.current = null;
      unregister();
    };
  }, [
    register,
    paletteReturnFocus,
    focusLabel,
    focusAction,
    focusIcon,
    focusMenu,
    unavailableReason,
    searchId,
    focusTarget,
    actionScope,
    viewCommandScope,
  ]);
  const saveLabel = toolLabels?.saveCurrentLayout ?? labels.saveDrafts;
  const viewActions = useRef({ onSave, onCloseAllViews, onCloseOtherViews });
  useLayoutEffect(() => {
    viewActions.current = { onSave, onCloseAllViews, onCloseOtherViews };
  }, [onSave, onCloseAllViews, onCloseOtherViews]);
  const canCloseOthers = !!onCloseOtherViews;
  const canCloseAll = !!onCloseAllViews;
  const closeTools = useMemo(
    () => [
      {
        id: "closeOtherViews",
        label: labels.closeOtherViews,
        icon: PanelsTopLeft,
        enabled: canCloseOthers,
        run: () => viewActions.current.onCloseOtherViews?.(),
      },
      {
        id: "closeAllViews",
        label: labels.closeAllViews,
        icon: X,
        enabled: canCloseAll,
        run: () => viewActions.current.onCloseAllViews?.(),
      },
    ],
    [canCloseOthers, canCloseAll, labels.closeOtherViews, labels.closeAllViews],
  );
  const saveAvailable = canSave && !draftRecovery;
  useLayoutEffect(() => {
    if (!register) return;
    const entries = closeTools.filter((item) => item.enabled);
    if (saveAvailable)
      entries.unshift({
        id: "saveCurrentLayout",
        label: saveLabel,
        icon: Save,
        enabled: true,
        run: () => viewActions.current.onSave(),
      });
    if (!entries.length) return;
    return registerScopedCommands(
      register,
      entries.map(({ id, label, icon, run }) => ({
        id: "workbench:" + id,
        selectionScope: viewCommandScope,
        group: "tools",
        labelKey: "commands.groupTools",
        label,
        icon,
        run: () => {
          if (id !== "saveCurrentLayout" && paletteReturnFocus)
            paletteReturnFocus.current = closeFocusTarget(id);
          run();
        },
      })),
    );
  }, [
    register,
    paletteReturnFocus,
    connectionScope,
    viewCommandScope,
    closeTools,
    saveAvailable,
    saveLabel,
  ]);
  // 回放回调随工作台刷新；只有入口或权限变化才更新命令目录。
  const replayActions = useRef({ onReplay, onReplayPeer });
  useLayoutEffect(() => {
    replayActions.current = { onReplay, onReplayPeer };
  }, [onReplay, onReplayPeer]);
  const canReplayPeer = !!onReplayPeer;
  const replayTools = useMemo(
    () => [
      {
        id: "openReplay",
        label: labels.openReplay,
        icon: Play,
        enabled: canReplay,
        open: () => replayActions.current.onReplay(menuTrigger.current),
      },
      ...(canReplayPeer
        ? [
            {
              id: "replayPeer",
              label: t("workbench.replayPeer.open"),
              icon: Clapperboard,
              enabled: true,
              open: () =>
                replayActions.current.onReplayPeer?.(menuTrigger.current),
            },
          ]
        : []),
    ],
    [canReplay, canReplayPeer, labels.openReplay, t],
  );
  const lanTools = useMemo(() => {
    const entries: {
      id: string;
      label: string;
      icon: LucideIcon;
      open: (trigger: HTMLButtonElement | null) => void;
    }[] = [];
    if (lan)
      entries.push({
        id: "lanConnection",
        label: lan.title,
        icon: Network,
        open: lan.open,
      });
    if (onSharedRecordings)
      entries.push({
        id: "sharedRecordings",
        label: t("lanRecording.title"),
        icon: ScrollText,
        open: onSharedRecordings,
      });
    return entries;
  }, [lan, onSharedRecordings, t]);
  // 失联时仍可打开连接选择器，录制目录则只属于当前远端。
  useLayoutEffect(() => {
    if (!register) return;
    const commands = [
      ...lanTools,
      ...replayTools.filter((item) => item.enabled),
    ];
    if (!commands.length) return;
    return registerScopedCommands(
      register,
      commands.map(({ id, label, icon, open }) => ({
        id: "workbench:" + id,
        group: "tools",
        labelKey: "commands.groupTools",
        label,
        icon,
        run: () => open(menuTrigger.current),
      })),
    );
  }, [register, lanTools, replayTools, connectionScope]);
  type Tool = Parameters<typeof onTool>[0];
  const menuTools = useMemo(() => {
    const items: {
      tool: Tool;
      label: string;
      icon?: LucideIcon;
      unavailableReason?: string;
    }[] = [];
    function add(
      tool: Tool,
      label: string | false | undefined,
      icon: LucideIcon,
      unavailableReason?: string,
    ) {
      if (label) items.push({ tool, label, icon, unavailableReason });
    }
    add("sessionTemplates", toolLabels?.sessionTemplates, ListOrdered);
    add(
      "connectionSequence",
      canConnectionSequence && toolLabels?.connectionSequence,
      ListOrdered,
    );
    add("serialBridge", canSerialBridge && t("serialBridge.title"), Cable);
    add("diagnostics", toolLabels?.diagnostics ?? labels.title, Stethoscope);
    add("transfer", toolLabels?.transfer ?? labels.sendFile, FileUp);
    add("framing", toolLabels?.framing, Brackets);
    add("uartWaveform", toolLabels?.uartWaveform, Activity);
    add("liveComparison", toolLabels?.liveComparison, Columns2);
    add("repeatSend", toolLabels?.repeatSend, Timer);
    add("broadcastSend", toolLabels?.broadcastSend, Network);
    add("calendarSchedule", toolLabels?.calendarSchedule, CalendarClock);
    add("commandSequence", toolLabels?.commandSequence, ListOrdered);
    add("testSuite", toolLabels?.testSuite, ListChecks);
    add("characterRemap", toolLabels?.characterRemap, CaseSensitive);
    add("trustedScript", toolLabels?.trustedScript, Code2);
    add("loopback", toolLabels?.loopback, Repeat2);
    add("ruleTrigger", toolLabels?.ruleTrigger, Zap);
    add("sendHistory", labels.sendHistory, History, historyUnavailable);
    add("tasks", labels.tasks, ListTodo);
    add("metrics", labels.metrics, Gauge);
    add("logs", labels.logs, ScrollText);
    return items;
  }, [
    canConnectionSequence,
    canSerialBridge,
    historyUnavailable,
    labels,
    t,
    toolLabels,
  ]);

  useLayoutEffect(() => {
    if (!register || !toolsAvailable || !toolLabels) return;
    const entries = [...menuTools];
    function add(tool: Tool, label?: string, unavailableReason?: string) {
      if (label) entries.push({ tool, label, unavailableReason });
    }
    add("workspace", toolLabels.workspace);
    if (hasWorkspace)
      add(
        "workspaceFiles",
        toolLabels.workspace +
          " · " +
          t("workbench.tools.workspaceFileActions"),
      );
    add("devices", toolLabels.devices);
    add("captureTools", toolLabels.captureTools);
    if (!recordedPeer) {
      add(
        "parameters",
        toolLabels.parameters,
        readOnly ? labels.readOnly : undefined,
      );
      add(
        "controls",
        toolLabels.controls,
        canControl ? undefined : t("workbench.controlsRequireSession"),
      );
    }
    if (canReplayTransmit)
      add("replayTransmit", t("workbench.replayTransmit.title"));
    if (isTauri()) add("offlineFixture", toolLabels.offlineFixture);
    return registerScopedCommands(
      register,
      entries.map(({ tool, label, icon, unavailableReason }) => ({
        id: "workbench:" + tool,
        group: "tools",
        labelKey: "commands.groupTools",
        label,
        icon,
        unavailableReason,
        keywordKeys:
          tool === "workspaceFiles"
            ? [
                "workbench.tools.import",
                "workbench.tools.exportWorkspaceFile",
                "workbench.configuration.export",
                "workbench.tools.manageExperimentPackages",
              ]
            : undefined,
        run: () => onTool(tool, menuTrigger.current),
      })),
    );
  }, [
    register,
    connectionScope,
    toolsAvailable,
    toolLabels,
    hasWorkspace,
    menuTools,
    recordedPeer,
    readOnly,
    labels.readOnly,
    canControl,
    t,
    canReplayTransmit,
    onTool,
    deviceId,
    session?.sessionId,
    session?.sessionEpoch,
    viewSessionId,
  ]);
  function runConnectionAction(button: HTMLButtonElement, run: () => void) {
    // 请求发出后按钮即禁用。只在点击时接回焦点，回执不得打断后续输入。
    if (button.matches(":focus")) onUnavailableFocus?.();
    run();
  }
  function selectToolFromMenu(tool: Parameters<typeof onTool>[0]) {
    menuOpensDialog.current = true;
    onTool(tool, menuTrigger.current);
  }
  const parameterSummary = connectionSummary(device, session, configuration, t);
  const parameterPurpose = toolLabels?.parameters ?? labels.status;
  const unmatchedSelection = "unmatched/device";
  function selectedValue() {
    if (!activePreset)
      return deviceId || (unmatchedDeviceName ? unmatchedSelection : "");
    // 保留预设下的参数草稿，允许重选同一项恢复原值。
    return sameSerialConfiguration(activePreset.configuration, configuration)
      ? activePreset.key
      : unmatchedSelection;
  }
  return (
    <header
      ref={header}
      className="workbench-connection"
      onKeyDownCapture={guardControlActivation}
      data-surface="transparent"
    >
      <WorkbenchNotice
        noticeKey={notice.key}
        log={notice.log}
        level={recovery?.busy ? "info" : (notice.log?.level ?? "error")}
        duration={recovery?.busy ? Infinity : 5000}
        inline={inlineRefresh || notice.inDeviceLibrary}
      >
        {notice.content && (
          <div role={recovery?.busy ? "status" : "alert"}>{notice.content}</div>
        )}
      </WorkbenchNotice>
      {announcement && !recovery && (
        <div className="workbench-reconnect-status text-xs">
          {reconnectDescription && (
            <bdi className="truncate font-mono" title={reconnectDescription}>
              {reconnectDescription}
            </bdi>
          )}
          <span
            role="status"
            aria-live={live}
            className="min-w-0 wrap-anywhere"
          >
            {announcement}
          </span>
          {reconnect && (
            <span className="text-muted-foreground tabular-nums">
              {t("workbench.guide.attemptCount")} {reconnect.attempts}
            </span>
          )}
        </div>
      )}
      <WorkbenchIconButton
        label={toolLabels?.workspace ?? labels.title}
        tooltip={
          workspaceName
            ? `${toolLabels?.workspace ?? labels.title}: ${workspaceName}`
            : (toolLabels?.workspace ?? labels.title)
        }
        className="workbench-workspace-name"
        disabled={!toolsAvailable}
        onClick={(event) => onTool("workspace", event.currentTarget)}
      >
        <PanelsTopLeft aria-hidden="true" />
      </WorkbenchIconButton>
      {recordedPeer ? (
        <WorkbenchIconButton
          key={actionKey("peer-close", closeGate.revision)}
          ref={bindAction}
          label={closing ? labels.closing : labels.closeSession}
          className="workbench-device-action"
          aria-busy={closing || undefined}
          disabled={closeDisabled}
          onClick={onClose}
        >
          {closing ? (
            <LoaderCircle
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <X aria-hidden="true" />
          )}
        </WorkbenchIconButton>
      ) : (
        <>
          <Select
            open={listOpen}
            value={selectedValue()}
            onValueChange={(value) => {
              if (choices.changed?.has(value)) return;
              const preset = findConnectionPreset(presets, value);
              if (preset) {
                if (!presetUnavailable(preset))
                  onDeviceChange(preset.device, preset);
              } else {
                const target = devices.find((item) => item.deviceId === value);
                if (target) onDeviceChange(target);
              }
            }}
            onOpenChange={(open) => {
              choices.toggle(open);
              onDeviceListOpenChange(open);
              if (open) {
                // 刷新可能在按下与松开之间补入长标识或预设，展开时确定列宽。
                setDetailedList(
                  !!unmatchedDeviceName ||
                    groups.some((group) => group.entries.length > 0) ||
                    devices.some(names.source),
                );
                onRefresh();
              }
            }}
            disabled={disabled}
          >
            <SelectTrigger
              size="sm"
              className="workbench-device-select"
              aria-keyshortcuts={
                disabled
                  ? undefined
                  : paneShortcut(commands?.commands, "device")
              }
              title={
                directoryWarning
                  ? [pickerTarget, directoryWarning].filter(Boolean).join(" · ")
                  : pickerTarget
              }
              data-directory-warning={directoryWarning ? "" : undefined}
              data-service-status={serviceStatus ? "" : undefined}
              data-show-source={showSource ? "" : undefined}
              data-unmatched={showBinding ? "" : undefined}
              data-long-name={compactName ? "" : undefined}
              data-lan={lan?.route ? "" : undefined}
              aria-label={toolLabels?.chooseDevice ?? labels.devices}
              aria-description={
                [
                  recovery?.label,
                  directoryWarning,
                  recovery || showSource || showBinding || compactName
                    ? pickerTarget
                    : undefined,
                  lan?.description,
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined
              }
            >
              {target && directoryWarning && (
                <TriangleAlert className="size-3.5" aria-hidden="true" />
              )}
              <SelectValue
                placeholder={
                  serviceStatus ??
                  (devices.length
                    ? (toolLabels?.chooseDevice ?? labels.devices)
                    : emptyLabel)
                }
              >
                {serviceStatus ??
                  (unmatchedDeviceName ? (
                    <>
                      <bdi className="truncate">{unmatchedDeviceName}</bdi>
                      <span className="shrink-0">
                        {" · "}
                        {bindingStatus}
                      </span>
                    </>
                  ) : showSource && device ? (
                    <>
                      <span>{endpoint ? "TCP" : names.name(device)}</span> ·{" "}
                      <span className="workbench-port-source">
                        <bdi>{showSource}</bdi>
                      </span>
                    </>
                  ) : compactName ? (
                    <CompactLabel name={compactName} />
                  ) : (
                    selectedName
                  ))}
              </SelectValue>
              {lan?.route && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {lan.source}
                </span>
              )}
            </SelectTrigger>
            <SelectContent
              position="popper"
              className={
                detailedList ? "workbench-port-menu" : "workbench-port-list"
              }
              aria-live="polite"
              aria-describedby={refreshHint ? refreshDescriptionId : undefined}
              onCloseAutoFocus={(event) => {
                if (disabled && onUnavailableFocus) {
                  event.preventDefault();
                  // 退场回调可能晚于用户的下一次焦点切换，只接管仍归菜单的焦点。
                  const active = document.activeElement;
                  if (
                    !active ||
                    active === document.body ||
                    (event.currentTarget instanceof Node &&
                      event.currentTarget.contains(active))
                  )
                    onUnavailableFocus();
                }
              }}
            >
              {refreshHint}
              {changedHint}
              {/* 选项变为禁用时保留程序焦点，使方向键仍能继续导航。 */}
              {groups.map(
                ({ label, entries }) =>
                  entries.length > 0 && (
                    <SelectGroup key={label}>
                      <SelectLabel>{label}</SelectLabel>
                      {entries.map((preset) => {
                        const port = names.label(preset.device);
                        const name =
                          preset.name && preset.name !== port
                            ? `${preset.name} · ${port}`
                            : port;
                        return (
                          <SelectItem
                            className="workbench-port-option"
                            key={preset.key}
                            value={preset.key}
                            tabIndex={-1}
                            disabled={
                              presetUnavailable(preset) ||
                              choices.changed?.has(preset.key)
                            }
                          >
                            <span
                              className="workbench-preset-option"
                              title={name}
                            >
                              <span>{name}</span>
                              <span>
                                {hasSerialSettings(preset.device)
                                  ? formatSerialLine(preset.configuration)
                                  : transportName(preset.device, t)}
                              </span>
                            </span>
                          </SelectItem>
                        );
                      })}
                      <SelectSeparator />
                    </SelectGroup>
                  ),
              )}
              {unmatchedDeviceName && (
                <SelectItem
                  value={unmatchedSelection}
                  disabled
                  className="workbench-port-option"
                >
                  <bdi>{unmatchedDeviceName}</bdi> · {bindingStatus}
                </SelectItem>
              )}
              {devices.length === 0 && !refreshHint && (
                <p className="px-3 py-2 text-sm text-muted-foreground">
                  {labels.noDevices}
                </p>
              )}
              {devices.map((value) => (
                <SelectItem
                  className="workbench-port-option"
                  key={value.deviceId}
                  value={value.deviceId}
                  tabIndex={-1}
                  disabled={choices.changed?.has(value.deviceId)}
                  aria-description={transportName(value, t)}
                >
                  {names.label(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <WorkbenchIconButton
            disabled={!toolsAvailable || readOnly}
            label={parameterPurpose}
            aria-description={parameterSummary}
            tooltip={`${parameterPurpose}: ${parameterSummary}`}
            onClick={(event) => onTool("parameters", event.currentTarget)}
          >
            <Settings2 aria-hidden="true" />
          </WorkbenchIconButton>
          {recovery ? (
            <WorkbenchIconButton
              variant="outline"
              key="recovery"
              ref={bindAction}
              label={recovery.label}
              aria-disabled={recovery.busy}
              className="aria-disabled:opacity-50"
              aria-busy={recovery.busy}
              onClick={() => {
                if (!recovery.busy) recovery.onRetry();
              }}
            >
              <RotateCw aria-hidden="true" />
            </WorkbenchIconButton>
          ) : stopping ? (
            <WorkbenchIconButton
              variant="outline"
              className="workbench-device-action"
              key={actionKey("stop", stopDisabled)}
              ref={bindAction}
              label={stopLabel}
              tooltip={
                reconnectText ? `${reconnectText} · ${stopLabel}` : stopLabel
              }
              aria-description={reconnectText}
              aria-busy={stoppingReconnect || undefined}
              disabled={stopDisabled}
              onClick={(event) =>
                runConnectionAction(event.currentTarget, onStopReconnect)
              }
            >
              {stoppingReconnect ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <CircleStop aria-hidden="true" />
              )}
            </WorkbenchIconButton>
          ) : reviewing ? (
            <WorkbenchIconButton
              variant="outline"
              className="workbench-device-action"
              key={actionKey("review", reviewDisabled)}
              ref={bindAction}
              label={reviewLabel}
              tooltip={reconnectText}
              aria-description={reconnectText}
              disabled={reviewDisabled}
              onClick={(event) => onReviewReconnectBinding(event.currentTarget)}
            >
              <Usb aria-hidden="true" />
            </WorkbenchIconButton>
          ) : disconnecting ? (
            <WorkbenchIconButton
              key={actionKey("close", closeGate.revision)}
              ref={bindAction}
              label={closing ? labels.closing : labels.closeSession}
              tooltip={closing ? labels.closing : labels.disconnect}
              className="workbench-device-action"
              variant="default"
              aria-pressed="true"
              aria-busy={closing || undefined}
              disabled={closeDisabled}
              onClick={(event) =>
                runConnectionAction(event.currentTarget, onClose)
              }
            >
              {closing ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <Unplug aria-hidden="true" />
              )}
            </WorkbenchIconButton>
          ) : (
            <WorkbenchIconButton
              variant="outline"
              className="workbench-device-action"
              aria-busy={opening === deviceId || undefined}
              aria-description={openDescription}
              key={actionKey("open", openDisabled)}
              data-open-revision={identity.revision}
              ref={bindAction}
              disabled={openDisabled}
              label={openLabel}
              tooltip={opening ? labels.opening : (staleHint ?? openTooltip)}
              onClick={(event) => {
                // 插件先打开参数框，保留触发按钮供取消时返回。
                if (device?.fingerprint.transport === "plugin") onOpen();
                else runConnectionAction(event.currentTarget, onOpen);
              }}
            >
              {opening === deviceId ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <Plug aria-hidden="true" />
              )}
            </WorkbenchIconButton>
          )}
          <WorkbenchIconButton
            label={
              openFailed
                ? t("workbench.diagnostics.openFailure")
                : (toolLabels?.controls ?? labels.receipt)
            }
            disabled={!toolsAvailable || (!openFailed && !canControl)}
            onClick={(event) =>
              onTool(
                openFailed ? "diagnostics" : "controls",
                event.currentTarget,
              )
            }
          >
            {openFailed ? (
              <Stethoscope aria-hidden="true" className="text-destructive" />
            ) : (
              <Cable aria-hidden="true" />
            )}
          </WorkbenchIconButton>
        </>
      )}
      <WorkbenchIconButton
        disabled={!draftRecovery && !canSave}
        label={draftRecovery?.label ?? saveLabel}
        tooltip={
          draftRecovery?.label ?? toolLabels?.saveCurrentLayoutHint ?? saveLabel
        }
        onClick={draftRecovery?.onRetry ?? onSave}
      >
        {draftRecovery ? (
          <RotateCw aria-hidden="true" />
        ) : (
          <Save aria-hidden="true" />
        )}
      </WorkbenchIconButton>
      <div ref={primaryTools} className="workbench-primary-tools">
        {(
          [
            ["devices", Usb],
            ["captureTools", Clapperboard],
          ] as const
        ).map(([tool, Icon]) => (
          <WorkbenchIconButton
            key={tool}
            label={toolLabels?.[tool] ?? labels.title}
            disabled={!toolsAvailable}
            onClick={(event) => onTool(tool, event.currentTarget)}
          >
            <Icon aria-hidden="true" />
          </WorkbenchIconButton>
        ))}
      </div>
      <div className="workbench-view-tabs">{viewTabs}</div>
      <DropdownMenu
        open={menuOpen}
        onOpenChange={(open) => setMenuScope(open ? menuTarget : undefined)}
      >
        <DropdownMenuTrigger asChild>
          <WorkbenchIconButton ref={menuTrigger} label={menuLabel}>
            <MoreHorizontal aria-hidden="true" />
          </WorkbenchIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          data-workspace-menu=""
          align="end"
          onCloseAutoFocus={(event) => {
            // 工具窗负责进入与退出焦点，菜单的退出动画可能更晚结束。
            const target = menuViewFocus.current;
            menuViewFocus.current = null;
            if (target?.isConnected) {
              target.focus();
              if (document.activeElement === target) event.preventDefault();
            }
            if (menuOpensDialog.current) event.preventDefault();
            menuOpensDialog.current = false;
          }}
        >
          {!recordedPeer &&
            !readOnly &&
            !disconnecting &&
            !stopping &&
            !reviewing &&
            !recovery &&
            (wireless.ports.length > 0 || wireless.adapters.length > 0) && (
              <DropdownMenuSub
                open={menuOpen && choices.open}
                onOpenChange={(open) => {
                  choices.toggle(open);
                  if (open && !restoreDisabled) onRefresh();
                }}
              >
                <DropdownMenuSubTrigger
                  ref={wirelessTrigger}
                  disabled={restoreDisabled}
                >
                  <Network aria-hidden="true" />
                  {t("workbench.wireless.title")}
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent
                    onEscapeKeyDown={(event) => {
                      event.preventDefault();
                      choices.toggle(false);
                      wirelessTrigger.current?.focus({ preventScroll: true });
                    }}
                    aria-live="polite"
                    aria-describedby={
                      refreshHint ? refreshDescriptionId : undefined
                    }
                  >
                    {refreshHint}
                    {(wireless.ports.some((port) =>
                      choices.changed?.has(port.deviceId),
                    ) ||
                      wireless.adapters.some(({ device }) =>
                        choices.changed?.has(device.deviceId),
                      )) &&
                      changedHint}
                    {wireless.adapters.map(({ device: target, title }) =>
                      wirelessItem(
                        target,
                        t(title, {
                          packageId: target.driver ?? target.systemName,
                        }),
                      ),
                    )}
                    {wireless.ports.length > 0 && (
                      <DropdownMenuLabel className="whitespace-normal text-muted-foreground">
                        {t("workbench.wireless.spp")}
                      </DropdownMenuLabel>
                    )}
                    {wireless.ports.map((port) => wirelessItem(port))}
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            )}
          {lanTools.map(({ id, label, icon: Icon, open }) => (
            <DropdownMenuItem
              key={id}
              onSelect={() => {
                menuOpensDialog.current = true;
                open(menuTrigger.current);
              }}
            >
              <Icon aria-hidden="true" />
              {label}
            </DropdownMenuItem>
          ))}
          {canRestoreAccess && (
            <DropdownMenuItem
              disabled={restoreDisabled || !menuOpen}
              onSelect={onOpen}
            >
              <Plug aria-hidden="true" />
              {opening === deviceId
                ? labels.restoringAccess
                : labels.restoreAccess}
            </DropdownMenuItem>
          )}
          {commonOverflow &&
            toolsAvailable &&
            (
              [
                ["devices", Usb],
                ["captureTools", Clapperboard],
              ] as const
            ).map(([tool, Icon]) => (
              <DropdownMenuItem
                key={tool}
                onSelect={() => selectToolFromMenu(tool)}
              >
                <Icon aria-hidden="true" />
                {toolLabels?.[tool] ?? tool}
              </DropdownMenuItem>
            ))}
          {menuTools.map(({ tool, label, icon: Icon, unavailableReason }) => (
            <Fragment key={tool}>
              {(tool === "repeatSend" || tool === "sendHistory") && (
                <DropdownMenuSeparator />
              )}
              <DropdownMenuItem
                disabled={!!unavailableReason}
                aria-description={unavailableReason}
                onSelect={() => selectToolFromMenu(tool)}
              >
                {Icon && <Icon aria-hidden="true" />}
                {label}
                {unavailableReason && (
                  <span aria-hidden="true" className="ms-auto text-xs">
                    {unavailableReason}
                  </span>
                )}
              </DropdownMenuItem>
            </Fragment>
          ))}
          <DropdownMenuSeparator />
          {replayTools.map(({ id, label, icon: Icon, enabled, open }) => (
            <DropdownMenuItem
              key={id}
              disabled={!enabled}
              onSelect={() => {
                if (id === "openReplay" && onSharedRecordings)
                  menuOpensDialog.current = true;
                open();
              }}
            >
              <Icon aria-hidden="true" />
              {label}
            </DropdownMenuItem>
          ))}
          {canReplayTransmit && (
            <DropdownMenuItem
              disabled={!toolsAvailable}
              onSelect={() => selectToolFromMenu("replayTransmit")}
            >
              <Send aria-hidden="true" />
              {t("workbench.replayTransmit.title")}
            </DropdownMenuItem>
          )}
          {isTauri() && toolLabels?.offlineFixture ? (
            <DropdownMenuItem
              disabled={!toolsAvailable}
              onSelect={() => selectToolFromMenu("offlineFixture")}
            >
              <FlaskConical aria-hidden="true" />
              {toolLabels.offlineFixture}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          {closeTools.map(({ id, label, icon: Icon, enabled, run }) => (
            <DropdownMenuItem
              key={id}
              disabled={!enabled}
              onSelect={() => {
                if (!menuOpen) return;
                menuViewFocus.current = closeFocusTarget(id);
                run();
              }}
            >
              <Icon aria-hidden="true" />
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
