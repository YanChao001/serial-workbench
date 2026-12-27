import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  defaults,
  type WorkspaceDocument,
  type WorkspaceDocumentResult,
  type WorkspaceSummary,
} from "@serial-workbench/contracts";
import { stateScopeKey } from "@/lib/host-scope";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { isImeKey } from "@/commands/shortcuts";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { pasteSeparatedLines } from "./single-line-paste";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverActions,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  FolderOpen,
  FolderPlus,
  Ellipsis,
  RotateCw,
  FolderMinus,
} from "lucide-react";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { WorkbenchNotice } from "./workbench-notice";
import {
  copyWorkspace,
  distinctWorkspaceLabels,
  sameWorkspace,
} from "./workspace-model";

function guardWorkspaceEscape(event: KeyboardEvent) {
  if (event.repeat || isImeKey(event)) event.preventDefault();
}

/** 目录只读取摘要；明确选择后才加载文档，创建只复用工作区 CAS 保存。 */
// 收起时也保留名称末尾的工位号或同名编号，分界不切开组合字符。
const workspaceCharacters = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});
function WorkspaceLabel({ name }: { name: string }) {
  if (name.length <= 12) return name;
  const split =
    workspaceCharacters.segment(name).containing(name.length - 10)?.index ??
    name.length;
  return (
    <span className="flex min-w-0">
      <span className="truncate">{name.slice(0, split)}</span>
      <span className="truncate shrink-0">{name.slice(split)}</span>
    </span>
  );
}
export function WorkspacePicker({
  host,
  base,
  value,
  beforeReplace,
  onLoaded,
  onCopySaved,
  onBusyChange,
  startup,
  renderEditor,
}: {
  host: Pick<
    HostContextValue,
    "listWorkspaces" | "loadWorkspace" | "saveWorkspace"
  > & { state: Pick<HostContextValue["state"], "status"> };
  base?: WorkspaceDocumentResult;
  value?: WorkspaceDocument;
  beforeReplace: () => Promise<boolean>;
  onLoaded: (value: WorkspaceDocumentResult) => void;
  onCopySaved: () => void;
  onBusyChange: (busy: boolean) => void;
  startup?: ReactNode;
  renderEditor?: (saveAs: (disabled: boolean) => ReactNode) => ReactNode;
}) {
  const { t } = useI18n();
  const ready = host.state.status === "ready";
  const [items, setItems] = useState<WorkspaceSummary[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [after, setAfter] = useState<string>();
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string>();
  const [listFailure, setListFailure] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState(0);
  const [panel, setPanel] = useState<
    | "actions"
    | "new"
    | "copy"
    | { scope: string; revision: string; label: string }
    | null
  >(null);
  const removal = typeof panel === "object" ? panel : null;
  const removalDescription = useId();
  const [name, setName] = useState("");
  const pickerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Host 先切换工作区再返回加载回执。旧目录已卸载时由新目录接续焦点，保留用户另选的控件。
    const trigger = pickerRef.current;
    const dialog = trigger?.closest('[role="dialog"]');
    if (!trigger || !dialog) return;
    const owner = trigger.ownerDocument;
    if (owner.activeElement === dialog || owner.activeElement === owner.body)
      trigger.focus({ preventScroll: true });
  }, []);
  const nameInput = useRef<HTMLInputElement>(null);
  const cancelRemove = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (panel === "new" || panel === "copy") nameInput.current?.focus();
    if (removal && !busy) cancelRemove.current?.focus();
  }, [panel, removal, busy]);
  const currentBase = useRef(base);
  currentBase.current = base;
  const pending = useRef<AbortController | null>(null);
  const reader = useRef(host.listWorkspaces);
  reader.current = host.listWorkspaces;
  useEffect(
    () => () => {
      pending.current?.abort();
      onBusyChange(false);
    },
    [onBusyChange],
  );
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    void reader
      .current(controller.signal, after)
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems((current) => [
          ...new Map(
            [...(after ? current : []), ...result.workspaces].map((item) => [
              item.scope.target.id,
              item,
            ]),
          ).values(),
        ]);
        setCursor(result.nextCursor ?? undefined);
        setListError(undefined);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setListError(nativeErrorCode(reason) ?? "HOST_UNAVAILABLE");
          setListFailure((index) => index + 1);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [ready, after, reload]);
  const entries = [
    ...new Map(
      [
        ...items,
        ...(base && !base.document.value.archived
          ? [
              {
                scope: base.scope,
                name: base.document.value.name,
                revision: base.document.revision,
              },
            ]
          : []),
      ].map((item) => [item.scope.target.id, item]),
    ).values(),
  ];
  const choices = distinctWorkspaceLabels(
    entries.map((item, index) => ({
      value: item.scope.target.id,
      label:
        item.name ||
        (item.scope.target.id === "default"
          ? t("workbench.tools.defaultWorkspace")
          : `${t("workbench.tools.workspace")} ${index + 1}`),
    })),
  );
  const selectedLabel = choices.find(
    (item) => item.value === base?.scope.target.id,
  )?.label;
  // 目录翻页可能重排同名编号，外部保存也可能改变待删除的版本。
  if (
    removal &&
    !busy &&
    (!ready ||
      removal.scope !== stateScopeKey(base?.scope) ||
      removal.revision !== base?.document.revision ||
      removal.label !== selectedLabel)
  )
    setPanel(null);
  const refresh = () => {
    setAfter(undefined);
    setReload((index) => index + 1);
  };
  async function run(
    action: (signal: AbortSignal) => Promise<void>,
    negotiate = false,
  ) {
    if (!ready || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      if (negotiate && !(await beforeReplace())) return;
      controller.signal.throwIfAborted();
      // 离开协商可调用编辑器保存；完成协商后才能禁用它。
      onBusyChange(true);
      await action(controller.signal);
    } catch (reason: unknown) {
      if (!controller.signal.aborted) {
        setError(nativeErrorCode(reason) ?? "OPERATION_FAILED");
        setFailure((index) => index + 1);
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        if (!controller.signal.aborted) {
          setBusy(false);
          onBusyChange(false);
        }
      }
    }
  }
  function load(id: string) {
    void run(async (signal) => {
      const loaded = await host.loadWorkspace(id, signal);
      signal.throwIfAborted();
      onLoaded(loaded);
    }, true);
  }
  function remove() {
    const selected = base?.scope.target.id;
    if (!removal || !selected || selected === "default") return;
    void run(async (signal) => {
      const current = currentBase.current;
      if (
        !current ||
        stateScopeKey(current.scope) !== removal.scope ||
        current.document.value.archived
      )
        return;
      // 离开协商可能保存了当前草稿，但不能把同时收到的另一份配置一并归档。
      if (
        current.document.revision !== removal.revision &&
        !sameWorkspace(current.document.value, value)
      ) {
        setPanel(null);
        setError("REVISION_CONFLICT");
        setFailure((index) => index + 1);
        return;
      }
      const removed = await host.saveWorkspace(
        current,
        { ...current.document.value, archived: true },
        signal,
      );
      signal.throwIfAborted();
      onLoaded(removed);
      setItems((items) =>
        items.filter((item) => item.scope.target.id !== selected),
      );
      setPanel(null);
      const fallback = await host.loadWorkspace("default", signal);
      signal.throwIfAborted();
      onLoaded(fallback);
      refresh();
    }, true);
  }
  function create() {
    const copy = panel === "copy";
    const nextName = name.trim();
    if (!nextName || !base || (copy && !value)) return;
    const document = copy
      ? copyWorkspace(value!, nextName)
      : { ...structuredClone(defaults.workspace), name: nextName };
    void run(async (signal) => {
      const id = crypto.randomUUID();
      const target = { ...base.scope.target, id };
      const saved = await host.saveWorkspace(
        {
          scope: { scopeId: `workspace:${id}`, target },
          document: { revision: "0", value: document },
        },
        document,
        signal,
      );
      signal.throwIfAborted();
      // 保存成功即更新目录。后续加载失败也可从目录重开，不能重放保存。
      setItems((current) => [
        ...current,
        {
          scope: saved.scope,
          name: saved.document.value.name,
          revision: saved.document.revision,
        },
      ]);
      setPanel(null);
      // 目标加载会切换所有者并取消旧界面等待；副本提交后先结清原编辑草稿。
      if (copy) onCopySaved();
      const loaded = await host.loadWorkspace(id, signal);
      signal.throwIfAborted();
      onLoaded(loaded);
    }, !copy);
  }
  const panelLabel = t(
    panel === "new"
      ? "workbench.tools.newWorkspace"
      : panel === "copy"
        ? "workbench.tools.saveWorkspaceAs"
        : removal
          ? "workbench.tools.removeWorkspace"
          : "workbench.tools.manageWorkspaces",
  );
  const nameForm = (
    <form
      className="grid gap-2"
      onKeyDown={guardActionEnter}
      onSubmit={(event) => {
        event.preventDefault();
        create();
      }}
    >
      <label className="grid gap-1 text-sm">
        {t("workbench.tools.workspaceName")}
        <Input
          ref={nameInput}
          value={name}
          disabled={busy}
          onPaste={(event) => pasteSeparatedLines(event, setName)}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setPanel(null)}
        >
          {t("common.cancel")}
        </Button>
        <Button size="sm" type="submit" disabled={busy || !name.trim()}>
          {t(
            panel === "copy"
              ? "workbench.tools.saveWorkspaceAs"
              : "workbench.tools.createWorkspace",
          )}
        </Button>
      </div>
    </form>
  );
  const saveAs = (disabled: boolean) => (
    <Popover
      open={panel === "copy"}
      onOpenChange={(open) => {
        if (open) {
          setName(
            value?.name
              ? `${value.name} ${t("workbench.tools.workspaceCopySuffix")}`
              : "",
          );
          setPanel("copy");
        } else if (!busy) setPanel(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || !ready || busy || !base || !value}
        >
          {t("workbench.tools.saveWorkspaceAs")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        onEscapeKeyDown={guardWorkspaceEscape}
        aria-label={t("workbench.tools.saveWorkspaceAs")}
        className="workbench-detail-popover workbench-form-popover"
      >
        <p className="text-sm text-muted-foreground">
          {t("workbench.tools.copyWorkspaceHint")}
        </p>
        {nameForm}
      </PopoverContent>
    </Popover>
  );
  return (
    <>
      <div className="workbench-workspace-picker">
        <Select
          value={base?.scope.target.id ?? ""}
          disabled={!ready || busy || (loading && !base)}
          onValueChange={load}
          onOpenChange={(open) => {
            if (open && !loading && !after) refresh();
          }}
        >
          <SelectTrigger
            ref={pickerRef}
            title={selectedLabel}
            aria-label={t("workbench.tools.chooseWorkspace")}
            aria-busy={loading}
          >
            <FolderOpen aria-hidden="true" className="size-4 shrink-0" />
            <SelectValue placeholder={t("workbench.tools.chooseWorkspace")}>
              {selectedLabel && <WorkspaceLabel name={selectedLabel} />}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {choices.map((item) => (
              <SelectItem
                key={item.value}
                value={item.value}
                className="whitespace-pre-wrap wrap-anywhere"
              >
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="workbench-workspace-picker-actions">
          {startup}
          <Popover
            open={panel !== null && panel !== "copy"}
            onOpenChange={(open) => {
              if (open) setPanel("actions");
              else if (!busy) setPanel(null);
            }}
          >
            <PopoverTrigger asChild>
              <WorkbenchIconButton
                label={t("workbench.tools.manageWorkspaces")}
                variant="outline"
                disabled={!ready || busy}
              >
                <Ellipsis aria-hidden="true" />
              </WorkbenchIconButton>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              onEscapeKeyDown={guardWorkspaceEscape}
              aria-label={panelLabel}
              aria-describedby={removal ? removalDescription : undefined}
              onKeyDownCapture={guardControlActivation}
              layout={panel === "actions" ? "actions" : undefined}
              className={
                panel === "actions"
                  ? undefined
                  : "workbench-detail-popover workbench-form-popover"
              }
            >
              {panel === "actions" && (
                <PopoverActions>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!base}
                    onClick={() => {
                      setName("");
                      setPanel("new");
                    }}
                  >
                    <FolderPlus aria-hidden="true" />
                    {t("workbench.tools.newWorkspace")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={
                      !base ||
                      !selectedLabel ||
                      base.scope.target.id === "default"
                    }
                    onClick={() => {
                      if (base && selectedLabel)
                        setPanel({
                          scope: stateScopeKey(base.scope),
                          revision: base.document.revision,
                          label: selectedLabel,
                        });
                    }}
                  >
                    <FolderMinus aria-hidden="true" />
                    {t("workbench.tools.removeWorkspace")}
                  </Button>
                  {(listError || cursor) && <hr />}
                  {listError && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={loading}
                      onClick={() => {
                        refresh();
                        setPanel(null);
                      }}
                    >
                      <RotateCw aria-hidden="true" />
                      {t("workbench.tools.retryWorkspaces")}
                    </Button>
                  )}
                  {cursor && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={loading}
                      onClick={() => {
                        setAfter(cursor);
                        setPanel(null);
                      }}
                    >
                      {t("workbench.tools.moreWorkspaces")}
                    </Button>
                  )}
                </PopoverActions>
              )}
              {panel === "new" && nameForm}
              {removal && (
                <>
                  <div id={removalDescription} className="grid gap-1">
                    <p className="font-medium wrap-anywhere">
                      <bdi>{removal.label}</bdi>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("workbench.tools.removeWorkspaceHelp")}
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      ref={cancelRemove}
                      disabled={busy}
                      variant="outline"
                      onClick={() => setPanel(null)}
                    >
                      {t("common.cancel")}
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={busy}
                      aria-describedby={removalDescription}
                      onClick={remove}
                    >
                      {panelLabel}
                    </Button>
                  </div>
                </>
              )}
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {renderEditor?.(saveAs)}
      {(
        [
          ["list", listFailure, listError],
          ["action", failure, error],
        ] as const
      ).map(([source, count, code]) => {
        const message = code ? nativeErrorText({ code }, t) : undefined;
        return (
          <WorkbenchNotice
            key={source}
            noticeKey={`workspace-picker:${source}:${count}:${code}`}
            log={
              message
                ? { module: "workspace", level: "error", code, message }
                : undefined
            }
          >
            {message ? <span role="alert">{message}</span> : null}
          </WorkbenchNotice>
        );
      })}
    </>
  );
}
