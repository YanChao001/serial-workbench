import { distinctLabels } from "@/lib/distinct-labels";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  DeviceBinding,
  DeviceDescriptor,
  SerialConfiguration,
  WorkspaceConfigurationInspection,
  WorkspaceDocument,
  WorkspaceDocumentResult,
  WorkspaceView,
} from "@serial-workbench/contracts";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { ColorPicker } from "@/components/color-picker";
import { HelpTooltip } from "@/components/help-tooltip";
import {
  DEFAULT_CUSTOM_ACCENT,
  normalizeAccentColor,
} from "@/lib/accent-colors";
import { hexToHsl, hslToHex } from "@/lib/color-picker-model";
import {
  WorkspaceViewIconPicker,
  type WorkspaceViewIconLabels,
} from "./workspace-view-icon";
import { Input } from "@/components/ui/input";
import { pasteSeparatedLines } from "./single-line-paste";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { useI18n } from "@/providers/i18n";
import { FieldColumnsEditor, type InvalidWidths } from "./field-columns-editor";
import { FieldColumnsSummary } from "./field-columns-summary";
import { stateScopeKey } from "@/lib/host-scope";
import { receiveEncodingFor } from "@/lib/text-encoding";
import {
  diffWorkspaceImport,
  panelLayoutMessage,
  workspaceImportHeader,
} from "./workspace-import";
import {
  DashboardSummary,
  WorkspaceConfigurationSummary,
} from "./workspace-configuration-summary";
import { connectionKey } from "@/lib/client-connection-defaults";
import { deviceNames } from "./device-names";
import { useDeviceChoices } from "./use-device-choices";
import { WorkspaceConfigurationExport } from "./workspace-configuration-export";
import {
  SerialConfigurationFields,
  type SerialConfigurationLabels,
} from "./serial-configuration-fields";
import {
  reconnectErrors,
  WorkspaceReconnectSettings,
  type WorkspaceReconnectLabels,
} from "./workspace-reconnect-settings";
import { validSerialConfiguration } from "./serial-configuration";
import { supportsAutomaticReconnect } from "./reconnect-status";
import {
  Popover,
  PopoverActions,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { operationFailureEventKey, WorkbenchNotice } from "./workbench-notice";
import { nativeErrorCode } from "@/lib/native-error";
import {
  withSidebarDock,
  uniqueViewName,
  sameWorkspace,
  workspaceViewNames,
} from "./workspace-model";
import {
  RotateCw,
  Undo2,
  FileDown,
  FileUp,
  Save,
  Copy,
  Minus,
  ChevronDown,
  ChevronLeft,
  Ellipsis,
  Package,
} from "lucide-react";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { WorkbenchFileField } from "./workbench-file-field";
import { TextEncodingSelect } from "./text-encoding-select";

function workspaceDeviceKey(device: DeviceDescriptor | DeviceBinding) {
  return connectionKey(device.hostId, device.deviceId);
}

const WorkspaceChartEditor = lazy(() => import("./workspace-chart-editor"));

export type WorkspaceEditorLabels = {
  configurationLabels: SerialConfigurationLabels;
  reconnect: WorkspaceReconnectLabels;
  defaultIcon: string;
  defaultWorkspaceName: string;
  details: string;
  chooseImportFile: string;
  emptyImportFile: string;
  failure: (code: string) => string;
  title: string;
  workspaceName: string;
  viewName: string;
  pinTab: string;
  color: string;
  icon: string;
  receiveMode: string;
  sendMode: string;
  receiveEncoding?: string;
  sendEncoding?: string;
  encodingAuto?: string;
  text: string;
  hex: string;
  binding: string;
  configuration: string;
  baudRate: string;
  dataBits: string;
  parity: string;
  stopBits: string;
  flowControl: string;
  readWaitMs: string;
  writeWaitMs: string;
  reconnectBackoffMs: string;
  sidebarWidth: string;
  panelHeight: string;
  save: string;
  reload: string;
  reloadDescription?: string;
  latestSummary?: (name: string, revision: string) => string;
  archived?: string;
  confirmReload?: string;
  cancel?: string;
  discard: string;
  clone: string;
  unavailable: string;
  conflict: string;
  saved: string;
  import: string;
  export: string;
  exportWorkspaceFile?: string;
  exportConfiguration?: string;
  apply: string;
  pendingImport: string;
  pendingImportWithEdits: string;
  importReplacesDraft: string;
  cancelImport: string;
  changes: string;
  noView: string;
  importUnavailable: string;
  importJson?: string;
  importFromFile?: string;
  pasteJson?: string;
  changeImportSource?: string;
  importSource?: string;
  currentView?: string;
  importFile?: string;
  previewImport?: string;
  recheckDependencies?: string;
  added?: string;
  removed?: string;
  changed?: string;
  before?: string;
  after?: string;
  noChanges?: string;
  workspaceFormat?: string;
  importScope?: string;
  views?: string;
  bindings?: string;
  favorites?: string;
  layout?: string;
  captures?: string;
  order?: string;
  editedWhileSaving?: string;
  chartBinding?: string;
  viewSettings?: string;
  chooseColor?: string;
  customIcon?: string;
  customIconPlaceholder?: string;
  viewIcons?: WorkspaceViewIconLabels;
  configurationHint?: string;
  viewActions?: string;
  fileActions?: string;
  experimentActions?: string;
  noDevices?: string;
  durationUnit?: string;
  addView?: string;
  removeView?: string;
  availableDevices?: string;
};
export type WorkspaceEditorProps = {
  base: WorkspaceDocumentResult;
  value?: WorkspaceDocument;
  initialFileActionsOpen?: boolean;
  initialSelectedViewId?: string;
  selectedViewId?: string;
  bindingNames?: Readonly<Record<string, string>>;
  devices?: readonly DeviceDescriptor[];
  devicesStale?: boolean;
  onAddDevice?: (
    document: WorkspaceDocument,
    device: DeviceDescriptor,
  ) => { document: WorkspaceDocument; viewId: string } | undefined;
  disabled?: boolean;
  maxImportBytes?: string;
  labels: WorkspaceEditorLabels;
  onChange?: (value: WorkspaceDocument, expected?: WorkspaceDocument) => void;
  onSelectView?: (viewId: string) => void;
  onAcknowledged?: (result: WorkspaceDocumentResult) => void;
  onSave?: (
    base: WorkspaceDocumentResult,
    value: WorkspaceDocument,
    signal?: AbortSignal,
  ) => Promise<WorkspaceDocumentResult>;
  onReload?: (signal?: AbortSignal) => Promise<WorkspaceDocumentResult>;
  onPreviewImport?: (
    json: string,
    signal: AbortSignal,
    kind: "workspace" | "configuration",
  ) => Promise<WorkspaceDocument | WorkspaceConfigurationInspection>;
  onApplyConfiguration?: (
    base: WorkspaceDocumentResult,
    preview: WorkspaceConfigurationInspection,
    json: string,
    signal: AbortSignal,
  ) => Promise<WorkspaceDocumentResult>;
  onExport?: (
    base: WorkspaceDocumentResult,
    signal?: AbortSignal,
  ) => Promise<void>;
  configurationExport?: boolean;
  saveAs?: (disabled: boolean) => ReactNode;
  experimentEntry?: {
    label: string;
    ref: RefObject<HTMLButtonElement | null>;
    open: () => void;
  };
};

export function cloneWorkspaceView(
  value: WorkspaceDocument,
  viewId: string,
): { value: WorkspaceDocument; viewId: string } | undefined {
  const source = value.views.find((view) => view.id === viewId);
  const binding = value.bindings.find(
    (item) => item.bindingId === source?.bindingId,
  );
  if (!source || !binding) return undefined;
  const id = `view-${crypto.randomUUID()}`;
  const bindingId = `binding-${crypto.randomUUID()}`;
  return {
    viewId: id,
    value: {
      ...value,
      views: [
        ...value.views,
        {
          ...source,
          id,
          bindingId,
          name: uniqueViewName(source.name, value.views),
        },
      ],
      bindings: [...value.bindings, { ...structuredClone(binding), bindingId }],
      favoriteBindingIds: value.favoriteBindingIds.includes(binding.bindingId)
        ? [...value.favoriteBindingIds, bindingId]
        : value.favoriteBindingIds,
    },
  };
}

export function WorkspaceEditor(props: WorkspaceEditorProps) {
  return (
    <WorkspaceEditorDraft key={stateScopeKey(props.base.scope)} {...props} />
  );
}

function WorkspaceEditorDraft({
  base,
  value,
  initialFileActionsOpen = false,
  initialSelectedViewId,
  selectedViewId,
  bindingNames,
  devices = [],
  devicesStale,
  onAddDevice,
  disabled = false,
  maxImportBytes = "1048576",
  labels,
  onChange,
  onSelectView,
  onAcknowledged,
  onSave,
  onReload,
  onExport,
  onPreviewImport,
  onApplyConfiguration,
  configurationExport,
  saveAs,
  experimentEntry,
}: WorkspaceEditorProps) {
  const { t } = useI18n();
  const [invalidWidths, setInvalidWidths] = useState<InvalidWidths>({});
  const invalidColumns = Object.keys(invalidWidths).length > 0;
  const [original, setOriginal] = useState(base);
  const [conflicted, setConflicted] = useState(false);
  const cancelReview = useRef<HTMLButtonElement>(null);
  const reviewReturn = useRef<HTMLElement>(null);
  const [review, setReview] = useState<{
    action: "discard" | "reload";
    widths: InvalidWidths;
    result: WorkspaceDocumentResult;
    draft: WorkspaceDocument;
  }>();
  const deviceChoices = useDeviceChoices(devices, {
    keyOf: workspaceDeviceKey,
  });
  const sources = useMemo(() => {
    const names = deviceNames(devices);
    return new Map(
      devices.map((device) => [
        workspaceDeviceKey(device),
        names.source(device),
      ]),
    );
  }, [devices]);
  const addViewButton = useRef<HTMLButtonElement>(null);
  const workspaceNameInput = useRef<HTMLInputElement>(null);
  const viewActionsButton = useRef<HTMLButtonElement>(null);
  const [removal, setRemoval] = useState<{
    draft: WorkspaceDocument;
    viewId: string;
    label: string;
  }>();
  const [fileActionsOpen, setFileActionsOpen] = useState(
    initialFileActionsOpen,
  );
  const [exportOpen, setExportOpen] = useState(false);
  const [local, setLocal] = useState(base.document.value);
  const [localSelection, setLocalSelection] = useState(
    selectedViewId ?? initialSelectedViewId ?? base.document.value.views[0]?.id,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [eventKey, setEventKey] = useState<string>();
  const [failureIndex, setFailureIndex] = useState(0);
  const [saved, setSaved] = useState(false);
  const [pickerColor, setPickerColor] = useState(() =>
    hexToHsl(DEFAULT_CUSTOM_ACCENT),
  );
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState<"file" | "paste">("file");
  const importBody = useRef<HTMLDivElement>(null);
  const importTitle = useRef<HTMLHeadingElement>(null);
  const importText = useRef<HTMLTextAreaElement>(null);
  const [pastedJson, setPastedJson] = useState("");
  const [importFile, setImportFile] = useState<{
    name: string;
    json?: string;
  }>();
  const importJson =
    importSource === "paste" ? pastedJson : (importFile?.json ?? "");
  const hasImport = importOpen && Boolean(pastedJson || importFile);
  const importFileControl = useRef<HTMLInputElement | null>(null);
  const importBrowseButton = useRef<HTMLButtonElement>(null);
  const localFileActionsButton = useRef<HTMLButtonElement>(null);
  const fileActionsButton = experimentEntry?.ref ?? localFileActionsButton;
  const returnToFileActions = useRef(false);
  useEffect(() => {
    if (!importOpen && !exportOpen && returnToFileActions.current) {
      returnToFileActions.current = false;
      fileActionsButton.current?.focus();
    }
  }, [exportOpen, fileActionsButton, importOpen]);
  const [inspection, setCandidate] = useState<{
    preview: WorkspaceDocument | WorkspaceConfigurationInspection;
    version?: string;
  }>();
  const importCandidate = inspection?.preview;
  const packagePreview =
    importCandidate && "configuration" in importCandidate
      ? importCandidate
      : undefined;
  const candidate =
    importCandidate && "configuration" in importCandidate
      ? {
          ...importCandidate.configuration.workspace,
          captures: original.document.value.captures,
        }
      : importCandidate;
  const canApplyImport = packagePreview ? onApplyConfiguration : onSave;
  useEffect(() => {
    if (!importOpen) return;
    if (importBody.current) importBody.current.scrollTop = 0;
    const target = importCandidate
      ? importTitle.current
      : (importText.current ?? importBrowseButton.current);
    target?.focus({ preventScroll: true });
  }, [importOpen, importCandidate]);
  const importGeneration = useRef(0);
  const importPending = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const draft = value ?? local;
  const latest = useRef(draft);
  const previousDraft = latest.current;
  latest.current = draft;
  const [observedRevision, setObservedRevision] = useState(
    base.document.revision,
  );
  function hasNewerBase() {
    return (
      stateScopeKey(base.scope) === stateScopeKey(original.scope) &&
      BigInt(base.document.revision) > BigInt(original.document.revision)
    );
  }
  if (observedRevision !== base.document.revision) {
    // 受控正文可能与外部快照一起变化，先核对更新前的草稿，避免把新快照误记为本地编辑。
    // 保存中已观察到的版本不在解除 busy 后追认，实际保存终态仍拥有自己的 CAS 基线。
    setObservedRevision(base.document.revision);
    if (
      hasNewerBase() &&
      !pending.current &&
      !importPending.current &&
      !hasImport &&
      !invalidColumns &&
      sameWorkspace(previousDraft, original.document.value) &&
      (value === undefined
        ? sameWorkspace(draft, original.document.value)
        : sameWorkspace(value, base.document.value))
    ) {
      setOriginal(base);
      setLocal(base.document.value);
      setSaved(false);
    }
  }
  const id = useId();
  const [chartOpen, setChartOpen] = useState(false);
  const view =
    draft.views.find(
      (item) => item.id === (selectedViewId ?? localSelection),
    ) ?? draft.views[0];
  const {
    choices: viewChoices,
    byBinding,
    byView,
  } = workspaceViewNames(draft.views);
  if (
    removal &&
    (view?.id !== removal.viewId || !sameWorkspace(draft, removal.draft))
  )
    setRemoval(undefined);
  // 来源按整个目录消歧，已保存的绑定始终显示自己的序列号。
  function deviceLabel(item: DeviceDescriptor | DeviceBinding, name: string) {
    return [
      name,
      sources.get(workspaceDeviceKey(item)),
      item.fingerprint.serialNumber,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const bindingChoices = distinctLabels(
    draft.bindings
      .filter(
        (item) =>
          byBinding.has(item.bindingId) ||
          draft.favoriteBindingIds.includes(item.bindingId),
      )
      .map((item, index) => ({
        value: item.bindingId,
        label: deviceLabel(
          item,
          bindingNames?.[item.bindingId] ??
            byBinding.get(item.bindingId) ??
            `${labels.binding} ${index + 1}`,
        ),
      })),
  );
  const binding = draft.bindings.find(
    (item) => item.bindingId === view?.bindingId,
  );
  const bindingLabel = binding?.portName
    ? deviceLabel(binding, binding.portName)
    : bindingChoices[0]?.label;
  const invalidBinding = draft.bindings.find(
    (item) =>
      !validSerialConfiguration(item.configuration) ||
      (supportsAutomaticReconnect(item.fingerprint.transport) &&
        Object.values(reconnectErrors(item, labels.reconnect)).some(Boolean)),
  );
  const invalidDraft = invalidColumns || !!invalidBinding;
  const dirty =
    invalidColumns || !sameWorkspace(draft, original.document.value);
  // 用户手动改回旧值时允许继续打字，退出已无修改的编辑器时才释放旧版本。
  const releaseUnchanged = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    releaseUnchanged.current =
      !dirty && value && hasNewerBase()
        ? () => onChange?.(base.document.value, value)
        : undefined;
  });
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
      releaseUnchanged.current?.();
    },
    [],
  );
  function change(next: WorkspaceDocument) {
    latest.current = next;
    setLocal(next);
    onChange?.(next);
    setSaved(false);
  }
  async function request<T>(
    action: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
    dedupeOperationFailure = false,
  ) {
    signal?.throwIfAborted();
    if (pending.current) throw new Error(labels.unavailable);
    const controller = new AbortController();
    const release = () => {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    };
    controller.signal.addEventListener("abort", release, { once: true });
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    setEventKey(undefined);
    setSaved(false);
    try {
      const result = await action(controller.signal);
      controller.signal.throwIfAborted();
      return result;
    } catch (reason) {
      if (!controller.signal.aborted) {
        const nativeCode = nativeErrorCode(reason);
        const code =
          nativeCode === "CONFLICT"
            ? "REVISION_CONFLICT"
            : (nativeCode ?? "OPERATION_FAILED");
        setError(code);
        if (code === "REVISION_CONFLICT") setConflicted(true);
        setEventKey(
          dedupeOperationFailure ? operationFailureEventKey(reason) : undefined,
        );
        setFailureIndex((value) => value + 1);
      }
      throw reason;
    } finally {
      signal?.removeEventListener("abort", abort);
      controller.signal.removeEventListener("abort", release);
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  async function save(signal?: AbortSignal) {
    if (!onSave || disabled || invalidDraft)
      throw new Error(labels.unavailable);
    const snapshot = draft;
    const result = await request(
      (nextSignal) => onSave(original, snapshot, nextSignal),
      signal,
      true,
    );
    setOriginal(result);
    setConflicted(false);
    const unchanged = sameWorkspace(latest.current, snapshot);
    if (unchanged) change(result.document.value);
    setSaved(unchanged);
    onAcknowledged?.(result);
    if (!unchanged && signal)
      throw new Error(labels.editedWhileSaving ?? "New changes need saving");
  }
  function restoreDocument(result: WorkspaceDocumentResult) {
    setInvalidWidths({});
    if (packagePreview) setCandidate(undefined);
    setOriginal(result);
    change(result.document.value);
    setConflicted(false);
    setReview(undefined);
  }
  function applyLatest(result: WorkspaceDocumentResult) {
    restoreDocument(result);
    onAcknowledged?.(result);
  }
  async function reviewLatest() {
    if (!onReload) return;
    const snapshot = latest.current;
    const result = await request(onReload);
    if (!sameWorkspace(latest.current, snapshot)) return;
    if (result.document.value.archived) {
      setError("WORKSPACE_DELETED");
      setFailureIndex((value) => value + 1);
      return;
    }
    if (dirty)
      setReview({
        action: "reload",
        result,
        draft: snapshot,
        widths: invalidWidths,
      });
    else applyLatest(result);
  }
  function invalidateImport() {
    importGeneration.current += 1;
    if (importPending.current) {
      pending.current?.abort();
      importPending.current = false;
    }
    setCandidate(undefined);
  }
  function changeImportJson(json: string) {
    invalidateImport();
    setPastedJson(json);
  }
  function cancelImport() {
    invalidateImport();
    setImportSource("file");
    setImportOpen(false);
    setPastedJson("");
    setImportFile(undefined);
  }
  async function previewImport() {
    if (!onPreviewImport || disabled) return;
    const generation = importGeneration.current;
    importPending.current = true;
    try {
      const { kind, version } = workspaceImportHeader(importJson);
      const { preview, current } = await request(async (signal) => {
        const preview = await onPreviewImport(importJson, signal, kind);
        if (
          !("configuration" in preview) ||
          preview.workspaceRevision === original.document.revision
        )
          return { preview };
        const current = await onReload?.(signal);
        if (current?.document.revision !== preview.workspaceRevision)
          throw { code: "REVISION_CONFLICT" };
        return { preview, current };
      });
      if (generation !== importGeneration.current) return;
      if (current) {
        const pristine = sameWorkspace(latest.current, original.document.value);
        setOriginal(current);
        if (pristine) change(current.document.value);
      }
      setCandidate({ preview, version });
    } catch (reason) {
      if (generation === importGeneration.current) setCandidate(undefined);
      throw reason;
    } finally {
      if (generation === importGeneration.current)
        importPending.current = false;
    }
  }
  async function readImportFile(file: File) {
    invalidateImport();
    setImportFile({ name: file.name });
    setImportSource("file");
    const generation = importGeneration.current;
    importPending.current = true;
    try {
      const json = await request(() => {
        if (BigInt(file.size) > BigInt(maxImportBytes))
          throw { code: "MESSAGE_TOO_LARGE" };
        return file.text();
      });
      if (generation === importGeneration.current)
        setImportFile({ name: file.name, json });
    } catch (reason) {
      if (generation === importGeneration.current) setImportFile(undefined);
      throw reason;
    } finally {
      if (generation === importGeneration.current)
        importPending.current = false;
    }
  }
  async function applyImport() {
    if (!candidate || disabled) return;
    const submit = packagePreview
      ? onApplyConfiguration &&
        ((signal: AbortSignal) =>
          onApplyConfiguration(original, packagePreview, importJson, signal))
      : onSave &&
        ((signal: AbortSignal) => onSave(original, candidate, signal));
    if (!submit) return;
    const snapshot = latest.current;
    const generation = importGeneration.current;
    const result = await request(submit, undefined, true).catch(
      (reason: unknown) => {
        if (
          packagePreview &&
          generation === importGeneration.current &&
          nativeErrorCode(reason) === "REVISION_CONFLICT"
        )
          setCandidate(undefined);
        throw reason;
      },
    );
    setOriginal(result);
    setConflicted(false);
    const unchanged = sameWorkspace(latest.current, snapshot);
    if (unchanged) change(result.document.value);
    const sourceUnchanged = generation === importGeneration.current;
    setSaved(unchanged && sourceUnchanged);
    if (sourceUnchanged) cancelImport();
    onAcknowledged?.(result);
  }
  const importChanges = candidate ? diffWorkspaceImport(draft, candidate) : [];
  function changeName(item: (typeof importChanges)[number]) {
    if (item.key === "$order") return labels.order ?? "Order";
    if (item.section === "layout") {
      if (item.key === "fieldColumns") return t("workbench.columns.title");
      if (item.key === "sendDock") return t("workbench.panels.send");
      if (item.key === "collapsedPanel")
        return t("workbench.panels.visibility");
      if (item.key === "sidebarRight") return t("workbench.sidebarDock");
      if (item.key === "sidebarWidth") return labels.sidebarWidth;
      if (item.key === "panelHeight") return labels.panelHeight;
    }
    if (item.section === "bindings" || item.section === "favoriteBindingIds") {
      const views = item.kind === "removed" ? draft.views : candidate?.views;
      return views?.find((view) => view.bindingId === item.key)?.name ?? "";
    }
    for (const value of [item.after, item.before])
      if (
        typeof value === "object" &&
        value !== null &&
        "name" in value &&
        typeof value.name === "string"
      )
        return value.name;
    return "";
  }
  const sectionLabels = {
    name: labels.workspaceName,
    views: labels.views ?? labels.viewName,
    bindings: labels.bindings ?? labels.binding,
    favoriteBindingIds: labels.favorites ?? "Favorites",
    layout: labels.layout ?? "Layout",
    captures: labels.captures ?? "Capture references",
  };
  const restoreTarget = hasNewerBase() ? base : original;
  // 只允许丢弃确认时看到的编辑。其他窗口送来更新版本时需要重新核对恢复目标。
  if (
    review &&
    (!dirty ||
      review.widths !== invalidWidths ||
      !sameWorkspace(draft, review.draft) ||
      BigInt(restoreTarget.document.revision) >
        BigInt(review.result.document.revision))
  )
    setReview(undefined);

  function discard() {
    setInvalidWidths({});
    // 编辑期间保留原修订以检测冲突。明确放弃后才采用已收到的较新版本。
    if (restoreTarget !== original) restoreDocument(restoreTarget);
    else change(original.document.value);
    setError(undefined);
  }
  useUnsavedWork({
    id: `workspace-configuration-${base.scope.scopeId}`,
    label: hasImport
      ? dirty
        ? labels.pendingImportWithEdits
        : labels.pendingImport
      : labels.title,
    dirty: dirty || hasImport,
    // 离开时的通用保存只能保存工作区草稿，导入必须在预览页单独确认。
    save: hasImport || invalidDraft ? undefined : save,
    discard: () => {
      discard();
      cancelImport();
    },
  });
  function editView(patch: Partial<WorkspaceView>) {
    if (view)
      change({
        ...draft,
        views: draft.views.map((item) =>
          item.id === view.id ? { ...item, ...patch } : item,
        ),
      });
  }
  function editBinding(patch: Partial<DeviceBinding>) {
    if (binding)
      change({
        ...draft,
        bindings: draft.bindings.map((item) =>
          item.bindingId === binding.bindingId ? { ...item, ...patch } : item,
        ),
      });
  }
  function editConfiguration(configuration: SerialConfiguration) {
    editBinding({ configuration });
  }
  function selectView(viewId: string) {
    setLocalSelection(viewId);
    onSelectView?.(viewId);
  }
  function removeView() {
    if (
      !removal ||
      view?.id !== removal.viewId ||
      !sameWorkspace(latest.current, removal.draft)
    )
      return;
    const index = draft.views.indexOf(view);
    const adjacent = draft.views[index + 1] ?? draft.views[index - 1];
    reviewReturn.current = adjacent
      ? viewActionsButton.current
      : (addViewButton.current ?? workspaceNameInput.current);
    setRemoval(undefined);
    change({
      ...draft,
      views: draft.views.filter((item) => item.id !== view.id),
    });
    if (adjacent) selectView(adjacent.id);
  }
  function clone() {
    const next = view && cloneWorkspaceView(draft, view.id);
    if (next) {
      change(next.value);
      selectView(next.viewId);
    }
  }
  const locked = disabled || busy;
  const modes = [
    { value: "text", label: labels.text },
    { value: "hex", label: labels.hex },
  ];
  const choice = (
    label: string,
    current: string,
    options: readonly { value: string; label: string }[],
    onValueChange: (next: string) => void,
    encodingControl?: ReactNode,
  ) => {
    const control = (
      <Select value={current} onValueChange={onValueChange} disabled={locked}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
    return (
      <div className="workbench-workspace-row text-sm">
        <span>{label}</span>
        {encodingControl ? (
          <div className="workbench-workspace-format-controls grid min-w-0 grid-cols-2 gap-2">
            {control}
            {encodingControl}
          </div>
        ) : (
          control
        )}
      </div>
    );
  };
  const deviceNotice = devicesStale
    ? t("workbench.deviceListOutdated")
    : deviceChoices.changed?.size
      ? t("workbench.deviceChanged")
      : !devices.length
        ? (labels.noDevices ?? t("workbench.noDevices"))
        : undefined;
  const addViewAction = onAddDevice ? (
    <Popover open={deviceChoices.open} onOpenChange={deviceChoices.toggle}>
      <PopoverTrigger asChild>
        <Button
          ref={addViewButton}
          type="button"
          variant="outline"
          size="sm"
          disabled={locked}
        >
          {labels.addView ?? "Add view"}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={view ? "end" : "start"}
        layout="choices"
        collisionPadding={8}
        aria-label={labels.availableDevices ?? "Choose a serial port"}
        onKeyDownCapture={guardControlActivation}
        onCloseAutoFocus={() => {
          // 首次创建视图时，外层弹窗有时先接住焦点。已移到其他控件时保留用户选择。
          const button = addViewButton.current;
          if (
            button &&
            button.ownerDocument.activeElement ===
              button.closest('[role="dialog"]')
          )
            button.focus({ preventScroll: true });
        }}
      >
        {devices.length > 0 && (
          <PopoverActions>
            {devices.map((device) => {
              const key = workspaceDeviceKey(device);
              const unavailable =
                devicesStale || deviceChoices.changed?.has(key);
              return (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="wrap-anywhere"
                  disabled={locked}
                  aria-disabled={unavailable || undefined}
                  onClick={() => {
                    if (unavailable) return;
                    const added = onAddDevice(draft, device);
                    if (!added) return;
                    change(added.document);
                    selectView(added.viewId);
                    deviceChoices.toggle(false);
                  }}
                >
                  {deviceLabel(device, device.systemName)}
                </Button>
              );
            })}
          </PopoverActions>
        )}
        {deviceNotice && (
          <p
            role="status"
            className="max-w-72 px-2 py-1 text-sm whitespace-normal"
          >
            {deviceNotice}
          </p>
        )}
      </PopoverContent>
    </Popover>
  ) : null;
  const exportWorkspaceFile = onExport
    ? () => {
        setFileActionsOpen(false);
        void request((signal) => onExport(original, signal)).catch(() => {});
      }
    : undefined;
  const exportHint =
    dirty && (configurationExport || exportWorkspaceFile)
      ? id + "-saved-export"
      : undefined;
  const errorMessage =
    error === "REVISION_CONFLICT"
      ? labels.conflict
      : error === "WORKSPACE_DELETED"
        ? (labels.archived ?? labels.failure(error))
        : error
          ? labels.failure(error)
          : "";
  const reloadAction = conflicted &&
    onReload &&
    error !== "WORKSPACE_DELETED" && (
      <Button
        size="sm"
        variant="outline"
        disabled={locked}
        onKeyDown={guardControlActivation}
        onClick={(event) => {
          reviewReturn.current = event.currentTarget;
          void reviewLatest().catch(() => {});
        }}
      >
        <RotateCw aria-hidden="true" />
        {labels.reload}
      </Button>
    );

  if (exportOpen) {
    return (
      <WorkspaceConfigurationExport
        key={`${original.scope.scopeId}:${original.document.revision}`}
        base={original}
        onClose={() => setExportOpen(false)}
      />
    );
  }

  return (
    <section
      aria-label={labels.title}
      aria-busy={busy}
      className="workbench-workspace-editor"
      data-workspace-mode={importOpen ? "import" : undefined}
    >
      <h2 className="sr-only">{labels.title}</h2>
      {importOpen && (
        <header className="workbench-workspace-step-bar">
          <h3
            className="workbench-workspace-step-title"
            ref={importTitle}
            tabIndex={-1}
          >
            {labels.import}
          </h3>
          {candidate && (
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={invalidateImport}
            >
              {labels.changeImportSource ?? "Change source"}
            </Button>
          )}
        </header>
      )}
      <div
        ref={importBody}
        className="workbench-workspace-content app-scroll-region"
      >
        {reloadAction && (
          <div className="workbench-workspace-reload">{reloadAction}</div>
        )}
        <fieldset
          disabled={disabled}
          hidden={importOpen}
          className="workbench-workspace-fields"
        >
          <label className="workbench-workspace-row text-sm">
            {labels.workspaceName}
            <Input
              ref={workspaceNameInput}
              value={draft.name}
              placeholder={labels.defaultWorkspaceName}
              onPaste={(event) =>
                pasteSeparatedLines(event, (name) => change({ ...draft, name }))
              }
              onChange={(event) =>
                change({ ...draft, name: event.target.value })
              }
            />
          </label>
          <div className="workbench-workspace-columns">
            <fieldset
              className="workbench-workspace-view-fields"
              aria-labelledby={`${id}-views-label`}
            >
              <legend id={`${id}-views-label`} className="text-sm font-medium">
                {labels.viewSettings ?? labels.views ?? labels.viewName}
              </legend>
              <div
                className={
                  view
                    ? "workbench-workspace-row text-sm"
                    : "workbench-workspace-empty text-sm"
                }
              >
                <span>
                  {view
                    ? (labels.currentView ?? labels.views ?? labels.viewName)
                    : labels.noView}
                </span>
                <div className="workbench-workspace-view-selector">
                  {view && (
                    <>
                      <Select
                        value={view?.id ?? ""}
                        onValueChange={selectView}
                        disabled={locked}
                      >
                        <SelectTrigger
                          aria-label={labels.views ?? labels.viewName}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {viewChoices.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <WorkbenchIconButton
                            ref={viewActionsButton}
                            onKeyDownCapture={guardControlActivation}
                            label={labels.viewActions ?? "View actions"}
                            variant="outline"
                            disabled={locked}
                          >
                            <Ellipsis aria-hidden="true" />
                          </WorkbenchIconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          onKeyDownCapture={guardControlActivation}
                          onCloseAutoFocus={(event) => {
                            if (cancelReview.current) event.preventDefault();
                          }}
                        >
                          <DropdownMenuItem
                            disabled={!binding}
                            onSelect={clone}
                          >
                            <Copy aria-hidden="true" />
                            {labels.clone}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              reviewReturn.current = viewActionsButton.current;
                              setRemoval({
                                draft,
                                viewId: view.id,
                                label:
                                  byView.get(view.id)?.trim() ||
                                  t("workbench.tools.unnamedView", {
                                    index: draft.views.indexOf(view) + 1,
                                  }),
                              });
                            }}
                          >
                            <Minus aria-hidden="true" />
                            {labels.removeView ?? "Remove view"}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                  {addViewAction}
                </div>
              </div>
              {view && (
                <>
                  <div className="grid gap-1 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-x-2">
                      <label htmlFor={`${id}-view-name`}>
                        {labels.viewName}
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={view.pinned}
                          disabled={locked}
                          onCheckedChange={(checked) =>
                            editView({ pinned: checked === true })
                          }
                        />
                        {labels.pinTab}
                      </label>
                    </div>
                    <Input
                      id={`${id}-view-name`}
                      value={view.name}
                      onChange={(event) =>
                        editView({ name: event.target.value })
                      }
                    />
                  </div>
                  <div className="workbench-workspace-row">
                    <label htmlFor={`${id}-color`}>{labels.color}</label>
                    <div className="workbench-workspace-color">
                      <Popover
                        key={view.id}
                        onOpenChange={(open) => {
                          if (open)
                            setPickerColor(
                              hexToHsl(
                                normalizeAccentColor(view.color) ??
                                  DEFAULT_CUSTOM_ACCENT,
                              ),
                            );
                        }}
                      >
                        <PopoverTrigger asChild>
                          <WorkbenchIconButton
                            label={labels.chooseColor ?? labels.color}
                            variant="outline"
                            disabled={locked}
                          >
                            <span
                              aria-hidden="true"
                              className="workbench-workspace-color-swatch"
                              style={{ backgroundColor: view.color }}
                            />
                          </WorkbenchIconButton>
                        </PopoverTrigger>
                        <PopoverContent
                          align="start"
                          aria-label={labels.chooseColor ?? labels.color}
                        >
                          <ColorPicker
                            label={labels.chooseColor ?? labels.color}
                            value={pickerColor}
                            onValueChange={(next) => {
                              setPickerColor(next);
                              editView({ color: hslToHex(next) });
                            }}
                          />
                        </PopoverContent>
                      </Popover>
                      <Input
                        id={`${id}-color`}
                        value={view.color}
                        onChange={(event) =>
                          editView({ color: event.target.value })
                        }
                      />
                    </div>
                  </div>
                  <div className="workbench-workspace-row">
                    <span>{labels.icon}</span>
                    <WorkspaceViewIconPicker
                      key={view.id}
                      value={view.icon}
                      disabled={locked}
                      label={labels.icon}
                      defaultLabel={labels.defaultIcon}
                      customLabel={labels.customIcon ?? labels.icon}
                      customPlaceholder={
                        labels.customIconPlaceholder ?? labels.defaultIcon
                      }
                      optionLabels={labels.viewIcons}
                      onValueChange={(icon) => editView({ icon })}
                    />
                  </div>
                  {choice(
                    labels.receiveMode,
                    view.receiveMode,
                    modes,
                    (mode) => {
                      if (mode === "text" || mode === "hex")
                        editView({ receiveMode: mode });
                    },
                    <TextEncodingSelect
                      value={receiveEncodingFor(view.receiveEncoding)}
                      label={labels.receiveEncoding ?? "Receive encoding"}
                      automatic={labels.encodingAuto ?? "Auto detect"}
                      disabled={locked}
                      onChange={(receiveEncoding) =>
                        editView({ receiveEncoding })
                      }
                    />,
                  )}
                  {choice(
                    labels.sendMode,
                    view.sendMode,
                    modes,
                    (mode) => {
                      if (mode === "text" || mode === "hex")
                        editView({ sendMode: mode });
                    },
                    <TextEncodingSelect
                      value={view.sendEncoding ?? "utf-8"}
                      label={labels.sendEncoding ?? "Send encoding"}
                      disabled={locked}
                      onChange={(sendEncoding) => {
                        if (sendEncoding) editView({ sendEncoding });
                      }}
                    />,
                  )}
                  {bindingChoices.length > 1 ? (
                    choice(
                      labels.binding,
                      view.bindingId,
                      bindingChoices,
                      (bindingId) => editView({ bindingId }),
                    )
                  ) : (
                    <div className="workbench-workspace-row text-sm">
                      <span>{labels.binding}</span>
                      <span className="min-w-0 truncate" title={bindingLabel}>
                        {bindingLabel}
                      </span>
                    </div>
                  )}
                </>
              )}
            </fieldset>
            {binding && (
              <fieldset
                className="workbench-workspace-configuration"
                aria-labelledby={`${id}-configuration-label`}
              >
                <legend className="text-sm font-medium">
                  <span className="inline-flex items-center">
                    <span id={`${id}-configuration-label`}>
                      {labels.configuration}
                    </span>
                    {labels.configurationHint && (
                      <HelpTooltip label={labels.details}>
                        {labels.configurationHint}
                      </HelpTooltip>
                    )}
                    {supportsAutomaticReconnect(
                      binding.fingerprint.transport,
                    ) && (
                      <WorkspaceReconnectSettings
                        binding={binding}
                        disabled={locked}
                        labels={labels.reconnect}
                        onChange={editBinding}
                      />
                    )}
                  </span>
                </legend>
                <SerialConfigurationFields
                  id={id + "-binding"}
                  value={binding.configuration}
                  labels={labels.configurationLabels}
                  showReconnectBackoff={false}
                  validation={{
                    baud: t("workbench.tools.invalidBaud"),
                    baudTooLarge: t("workbench.tools.baudTooLarge"),
                    duration: t("workbench.tools.invalidDuration"),
                  }}
                  durationUnit={labels.durationUnit}
                  onChange={(value) => editConfiguration(value)}
                />
              </fieldset>
            )}
          </div>
          {view && (
            <details
              className="min-w-0 rounded-md border p-2 text-sm"
              open={chartOpen}
              onToggle={(event) => setChartOpen(event.currentTarget.open)}
            >
              <summary className="cursor-pointer wrap-anywhere">
                <span className="font-medium">
                  {labels.chartBinding ?? "Live chart binding"}
                  {view.chart && " · " + view.chart.fields.join(", ")}
                </span>
                <span className="ms-2 inline-block max-w-full border-s ps-2 text-xs text-muted-foreground wrap-anywhere">
                  {labels.currentView ?? labels.viewName} ·{" "}
                  {byView.get(view.id)}
                </span>
              </summary>
              {chartOpen && (
                <Suspense fallback={<span aria-busy="true">…</span>}>
                  <WorkspaceChartEditor
                    key={view.id}
                    chart={view.chart}
                    disabled={locked}
                    onChange={(chart) => editView({ chart })}
                  />
                </Suspense>
              )}
            </details>
          )}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={draft.layout.sidebarRight === true}
              disabled={locked}
              onCheckedChange={(checked) => {
                change(withSidebarDock(draft, checked === true));
              }}
            />
            <span>{t("workbench.dockRight")}</span>
          </label>
          <FieldColumnsEditor
            layout={draft.layout}
            disabled={locked}
            invalid={invalidWidths}
            onInvalid={(next) => {
              setSaved(false);
              setInvalidWidths(next);
            }}
            onChange={(layout) => change({ ...draft, layout })}
          />
        </fieldset>
        {importOpen && (
          <section
            aria-label={labels.import}
            className="workbench-workspace-import"
          >
            {!candidate && (
              <>
                <ToggleGroup
                  type="single"
                  value={importSource}
                  aria-label={labels.importSource ?? "Import source"}
                  disabled={disabled || (busy && !importPending.current)}
                  onValueChange={(value) => {
                    if (
                      value !== importSource &&
                      (value === "file" || value === "paste")
                    ) {
                      invalidateImport();
                      if (importFile?.json === undefined)
                        setImportFile(undefined);
                      setImportSource(value);
                    }
                  }}
                >
                  <ToggleGroupItem value="file">
                    {labels.importFromFile ?? "File"}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="paste">
                    {labels.pasteJson ?? "Paste JSON"}
                  </ToggleGroupItem>
                </ToggleGroup>
                {importSource === "file" ? (
                  <WorkbenchFileField
                    label={labels.importFile ?? "Configuration file"}
                    actionLabel={labels.chooseImportFile}
                    filename={importFile?.name}
                    placeholder={labels.emptyImportFile}
                    buttonRef={importBrowseButton}
                    disabled={disabled || (busy && !importPending.current)}
                    onChoose={() => importFileControl.current?.click()}
                  />
                ) : (
                  <Textarea
                    ref={importText}
                    aria-label={labels.importJson ?? "Configuration content"}
                    className="workbench-workspace-json"
                    value={importJson}
                    disabled={disabled || (busy && !importPending.current)}
                    rows={7}
                    onChange={(event) => changeImportJson(event.target.value)}
                  />
                )}
                <input
                  ref={importFileControl}
                  hidden
                  aria-label={labels.chooseImportFile}
                  type="file"
                  accept=".json,application/json"
                  disabled={disabled || (busy && !importPending.current)}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void readImportFile(file).catch(() => {});
                  }}
                />
              </>
            )}
            {candidate && (
              <div className="@container/configuration-preview min-w-0">
                {dirty && (
                  <p
                    id={`${id}-import-replaces-draft`}
                    className="mb-2 border-s-2 border-destructive ps-2 text-sm font-medium wrap-anywhere"
                  >
                    {labels.importReplacesDraft}
                  </p>
                )}
                <div
                  className={
                    packagePreview
                      ? "grid min-w-0 items-start gap-4 @min-[32rem]/configuration-preview:grid-cols-2"
                      : "min-w-0"
                  }
                >
                  <section
                    aria-label={labels.changes}
                    className="grid min-w-0 gap-2"
                  >
                    <h4 className="text-sm font-medium">{labels.changes}</h4>
                    <p className="text-xs text-muted-foreground wrap-anywhere">
                      {!packagePreview && inspection?.version && (
                        <>
                          {labels.workspaceFormat} {inspection.version} ·{" "}
                        </>
                      )}
                      {labels.importScope}
                    </p>
                    {importChanges.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {labels.noChanges ?? "No changes"}
                      </p>
                    ) : (
                      <ul className="workbench-workspace-changes">
                        {importChanges.map((item) => (
                          <li
                            key={`${item.section}/${item.key}`}
                            className="workbench-workspace-change"
                          >
                            <div className="workbench-workspace-change-heading">
                              <p>
                                {[sectionLabels[item.section], changeName(item)]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                              <span className="text-xs text-muted-foreground">
                                {labels[item.kind] ??
                                  {
                                    added: "Added",
                                    removed: "Removed",
                                    changed: "Changed",
                                  }[item.kind]}
                              </span>
                            </div>
                            {item.section === "layout" &&
                              (item.key === "sendDock" ||
                                item.key === "collapsedPanel") && (
                                <p>
                                  {t(
                                    panelLayoutMessage(draft.layout, item.key),
                                  )}{" "}
                                  →{" "}
                                  {t(
                                    panelLayoutMessage(
                                      candidate.layout,
                                      item.key,
                                    ),
                                  )}
                                </p>
                              )}
                            {item.section === "layout" &&
                              item.key === "sidebarRight" && (
                                <p>
                                  {t(
                                    item.before
                                      ? "workbench.dockRight"
                                      : "workbench.dockLeft",
                                  )}{" "}
                                  →{" "}
                                  {t(
                                    item.after
                                      ? "workbench.dockRight"
                                      : "workbench.dockLeft",
                                  )}
                                </p>
                              )}
                            {item.section === "layout" &&
                              item.key === "fieldColumns" && (
                                <>
                                  <div>
                                    <span className="me-1 text-muted-foreground">
                                      {labels.before ?? "Current draft"}
                                    </span>
                                    <FieldColumnsSummary
                                      columns={draft.layout.fieldColumns}
                                    />
                                  </div>
                                  <div>
                                    <span className="me-1 text-muted-foreground">
                                      {labels.after ?? "After import"}
                                    </span>
                                    <FieldColumnsSummary
                                      columns={candidate?.layout.fieldColumns}
                                    />
                                  </div>
                                </>
                              )}
                            {item.section === "views" &&
                              item.key !== "$order" && (
                                <>
                                  <DashboardSummary
                                    pages={
                                      draft.views.find(
                                        (view) => view.id === item.key,
                                      )?.chart?.pages
                                    }
                                    label={labels.before}
                                  />
                                  <DashboardSummary
                                    pages={
                                      candidate.views.find(
                                        (view) => view.id === item.key,
                                      )?.chart?.pages
                                    }
                                    label={labels.after}
                                  />
                                </>
                              )}
                            {item.section === "name" && (
                              <dl className="grid grid-cols-2 gap-3">
                                <div>
                                  <dt className="text-xs text-muted-foreground">
                                    {labels.before ?? "Current draft"}
                                  </dt>
                                  <dd className="font-medium">{draft.name}</dd>
                                </div>
                                <div>
                                  <dt className="text-xs text-muted-foreground">
                                    {labels.after ?? "After import"}
                                  </dt>
                                  <dd className="font-medium">
                                    {candidate.name}
                                  </dd>
                                </div>
                              </dl>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                  {packagePreview && (
                    <WorkspaceConfigurationSummary
                      preview={packagePreview}
                      hostId={original.scope.target.hostId}
                      targetName={original.document.value.name}
                    />
                  )}
                </div>
              </div>
            )}
          </section>
        )}
        <WorkbenchNotice
          noticeKey={`workspace-editor:${failureIndex}`}
          eventKey={eventKey}
          log={{
            module: "workspace",
            level: "error",
            code: error,
            message: errorMessage,
          }}
        >
          {error ? <span role="alert">{errorMessage}</span> : null}
        </WorkbenchNotice>
        {saved && (
          <p role="status" className="sr-only">
            {labels.saved}
          </p>
        )}
      </div>
      {!importOpen && invalidBinding && invalidBinding !== binding && (
        <p
          role="status"
          className="max-h-20 overflow-y-auto text-xs text-destructive wrap-anywhere"
        >
          {t("workbench.reconnect.checkBinding", {
            name:
              byBinding.get(invalidBinding.bindingId) ??
              bindingChoices.find(
                (item) => item.value === invalidBinding.bindingId,
              )?.label ??
              invalidBinding.portName ??
              invalidBinding.bindingId,
          })}
        </p>
      )}
      <footer
        className="workbench-workspace-actions"
        onKeyDownCapture={guardControlActivation}
      >
        {importOpen ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || (busy && !importPending.current)}
              onClick={cancelImport}
            >
              <ChevronLeft aria-hidden="true" />
              {labels.cancelImport}
            </Button>
            <div className="workbench-workspace-draft-actions">
              {packagePreview &&
                packagePreview.configuration.scripts.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked || !onPreviewImport}
                    onClick={() => void previewImport().catch(() => {})}
                  >
                    {labels.recheckDependencies ?? "Recheck dependencies"}
                  </Button>
                )}
              <Button
                size="sm"
                aria-describedby={
                  candidate && dirty ? `${id}-import-replaces-draft` : undefined
                }
                disabled={
                  locked ||
                  !importJson.trim() ||
                  !onPreviewImport ||
                  (!!candidate && !canApplyImport)
                }
                onClick={() =>
                  void (candidate ? applyImport() : previewImport()).catch(
                    () => {},
                  )
                }
              >
                <FileDown aria-hidden="true" />
                {candidate
                  ? labels.apply
                  : (labels.previewImport ?? "Preview import")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <Popover
              open={fileActionsOpen}
              onOpenChange={(open) => {
                // 导出等待期间保留菜单触发器的焦点，回执到达时不再主动移焦。
                if (!open || !(locked || invalidColumns))
                  setFileActionsOpen(open);
              }}
            >
              <PopoverTrigger asChild>
                <Button
                  ref={fileActionsButton}
                  size="sm"
                  variant="outline"
                  disabled={disabled || invalidColumns}
                  aria-disabled={busy || undefined}
                >
                  {labels.fileActions ?? "Files"}
                  <ChevronDown aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                layout="actions"
                aria-label={labels.fileActions ?? "Files"}
                onCloseAutoFocus={(event) => {
                  if (importBrowseButton.current) {
                    event.preventDefault();
                    importBrowseButton.current.focus();
                  }
                }}
              >
                <PopoverActions>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={locked || !onPreviewImport}
                    title={
                      !onPreviewImport ? labels.importUnavailable : undefined
                    }
                    onClick={() => {
                      returnToFileActions.current = true;
                      setFileActionsOpen(false);
                      setImportOpen(true);
                    }}
                  >
                    <FileDown aria-hidden="true" />
                    {labels.import}
                  </Button>
                  {exportHint && (
                    <p
                      id={exportHint}
                      className="max-w-64 border-t px-2 py-1 text-xs text-muted-foreground wrap-anywhere"
                    >
                      {t("workbench.tools.savedExportHint")}
                    </p>
                  )}
                  {(!configurationExport || exportWorkspaceFile) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={locked || !exportWorkspaceFile}
                      aria-describedby={exportHint}
                      onClick={exportWorkspaceFile}
                    >
                      <FileUp aria-hidden="true" />
                      {configurationExport
                        ? (labels.exportWorkspaceFile ?? labels.export)
                        : labels.export}
                    </Button>
                  )}
                  {configurationExport && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={locked}
                      onClick={() => {
                        returnToFileActions.current = true;
                        setFileActionsOpen(false);
                        setExportOpen(true);
                      }}
                      aria-describedby={exportHint}
                    >
                      <Package aria-hidden="true" />
                      {labels.exportConfiguration ??
                        "Export configuration package"}
                    </Button>
                  )}
                  {experimentEntry && (
                    <>
                      <hr />
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={locked}
                        onClick={() => {
                          setFileActionsOpen(false);
                          experimentEntry.open();
                        }}
                      >
                        <Package aria-hidden="true" />
                        {labels.experimentActions ?? experimentEntry.label}
                      </Button>
                    </>
                  )}
                </PopoverActions>
              </PopoverContent>
            </Popover>
            <div className="workbench-workspace-draft-actions">
              <Button
                size="sm"
                variant="outline"
                disabled={locked || !dirty}
                onClick={(event) => {
                  reviewReturn.current = event.currentTarget;
                  setReview({
                    action: "discard",
                    result: restoreTarget,
                    draft,
                    widths: invalidWidths,
                  });
                }}
              >
                <Undo2 aria-hidden="true" />
                {labels.discard}
              </Button>
              {saveAs?.(locked || invalidDraft)}
              <Button
                size="sm"
                disabled={locked || invalidDraft || !dirty || !onSave}
                onClick={() => void save().catch(() => {})}
              >
                <Save aria-hidden="true" />
                {labels.save}
              </Button>
            </div>
          </>
        )}
      </footer>
      {removal && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoval(undefined);
          }}
        >
          <DialogContent
            showCloseButton={false}
            initialFocusRef={cancelReview}
            returnFocusRef={reviewReturn}
            onKeyDownCapture={guardControlActivation}
            {...confirmationKeys(false, () => setRemoval(undefined))}
          >
            <DialogTitle>{t("workbench.tools.removeViewTitle")}</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {t("workbench.tools.removeViewDescription", {
                name: removal.label,
              })}
            </DialogDescription>
            <DialogFooter>
              <DialogCancel size="sm" ref={cancelReview}>
                {labels.cancel ?? "Cancel"}
              </DialogCancel>
              <Button
                size="sm"
                variant="destructive"
                disabled={locked}
                onClick={removeView}
              >
                {labels.removeView ?? "Remove view"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {review && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setReview(undefined);
          }}
        >
          <DialogContent
            showCloseButton={false}
            initialFocusRef={cancelReview}
            returnFocusRef={reviewReturn}
            {...confirmationKeys(false, () => setReview(undefined))}
          >
            <DialogTitle>
              {review.action === "discard"
                ? t("workbench.tools.revertTitle")
                : labels.reload}
            </DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {review.action === "discard"
                ? t("workbench.tools.revertDescription", {
                    name:
                      review.result.document.value.name ||
                      labels.defaultWorkspaceName,
                  })
                : (labels.reloadDescription ??
                  "Loading the latest version replaces your unsaved changes.")}
            </DialogDescription>
            {review.action === "reload" && labels.latestSummary && (
              <p className="wrap-anywhere">
                {labels.latestSummary(
                  review.result.document.value.name ||
                    labels.defaultWorkspaceName,
                  review.result.document.revision,
                )}
              </p>
            )}
            <DialogFooter>
              <DialogCancel ref={cancelReview} size="sm">
                {labels.cancel ?? "Cancel"}
              </DialogCancel>
              <Button
                size="sm"
                variant="destructive"
                disabled={locked}
                onClick={() => {
                  if (!sameWorkspace(latest.current, review.draft)) return;
                  reviewReturn.current = fileActionsButton.current;
                  setReview(undefined);
                  if (review.action === "discard") discard();
                  else applyLatest(review.result);
                }}
              >
                {review.action === "discard"
                  ? t("workbench.tools.confirmRevert")
                  : (labels.confirmReload ?? "Discard and load")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
