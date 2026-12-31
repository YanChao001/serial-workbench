import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type Ref,
  type RefObject,
} from "react";
import { confirmationKeys } from "@/commands/confirmation-keys";
import {
  Dialog,
  DialogContent,
  DialogCancel,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { GuardedActionButton } from "./guarded-action-button";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import {
  matchesShortcut,
  REDO_EDIT_ALTERNATE,
  REDO_EDIT_SHORTCUT,
  UNDO_EDIT_SHORTCUT,
} from "@/commands/shortcuts";
import { ContractValidationError } from "@serial-workbench/contracts";
import type {
  CommandDraft,
  CommandGroup,
  CommandLibraryChange,
  CommandLibraryReadResult,
  CommandSummary,
  LineEnding,
} from "@serial-workbench/contracts";
import {
  HexInputError,
  parseHex,
  formatHex,
} from "@serial-workbench/host-client";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  GripVertical,
  Pencil,
  Upload,
} from "lucide-react";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { keepComposition, useDraftInput } from "./use-draft-input";
import { base64ToBytes, bytesToBase64 } from "@/lib/base64";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { isMacOS } from "@/lib/platform";
import { ENCODING_NAMES, TEXT_ENCODINGS } from "@/lib/text-encoding";
import { useI18n } from "@/providers/i18n";
import type {
  CommandBodyFileAccess,
  CommandLibraryAccess,
} from "@/providers/host-context";
import { pasteSeparatedLines } from "./single-line-paste";
import { WorkbenchListFilter } from "./workbench-list-filter";
import { useCommandDrag } from "./use-command-drag";
import { dismissWorkbenchPopup } from "./workbench-dialog-exit";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { CommandBodyFile } from "./command-body-file";
import {
  commandFieldErrors,
  commandNameMaxBytes,
  commandNoteMaxBytes,
  COMMAND_BODY_MAX_BYTES,
} from "./command-library-validation";
import { CommandTemplateApplication } from "./command-template-application";

type Page<Item> = {
  items: Item[];
  cursors: Array<string | undefined>;
  next?: string;
};

type Directory = {
  revision: string;
  groups: Page<CommandGroup>;
  group?: CommandGroup;
  commands?: Page<CommandSummary>;
};

function versionConflict(error: unknown) {
  const code = nativeErrorCode(error);
  return code === "REVISION_CONFLICT" || code === "CONFLICT";
}

type MoveSource = {
  command: CommandSummary;
  groups: Page<CommandGroup>;
  group: CommandGroup;
  commands: Page<CommandSummary>;
  query: string;
};

type Editor =
  | { kind: "group"; value: CommandGroup; revision: string; isNew: boolean }
  | { kind: "command"; value: CommandDraft; revision: string; isNew: boolean };

type LibraryFocus =
  | "filter"
  | "editor"
  | "review"
  | "import"
  | "export"
  | "new-group"
  | "new-command"
  | "groups"
  | "commands"
  | "destination"
  | `move:${string}`
  | `group:${string}`
  | `edit:${string}`
  | `command:${string}`;

type EditorDraft = { editor: Editor; endingInput?: string };
type TypingEdit = { field: Element; inputType: string; at: number };
type EditDirection = "undo" | "redo";
type EditorHistory = {
  // 同一撤销步骤可以合并多次输入，按压需要区分每一次改稿。
  editVersion: number;
  conflict?: boolean;
  baseline: EditorDraft;
  steps: readonly EditorDraft[];
  position: number;
  composition?: { initial: string; preview?: EditorDraft };
  variableComposing?: boolean;
  typing?: TypingEdit;
  announcement?: EditDirection;
};
const HISTORY_DEPTH = 32;
const TYPING_GROUP_MS = 500;

function appendEdit(
  current: EditorHistory,
  next: EditorDraft,
  typing?: TypingEdit,
): EditorHistory {
  const previous = current.typing;
  const coalesce =
    typing &&
    previous?.field === typing.field &&
    previous.inputType === typing.inputType &&
    typing.at - previous.at <= TYPING_GROUP_MS;
  const steps = [
    ...current.steps.slice(0, current.position + (coalesce ? 0 : 1)),
    next,
  ].slice(-(HISTORY_DEPTH + 1));
  return {
    ...current,
    steps,
    editVersion: current.editVersion + 1,
    position: steps.length - 1,
    typing,
    announcement: undefined,
  };
}

function typingEdit(
  event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
) {
  const { nativeEvent, currentTarget, timeStamp } = event;
  if (
    nativeEvent instanceof InputEvent &&
    /^(insertText|insertCompositionText|deleteContentBackward|deleteContentForward)$/.test(
      nativeEvent.inputType,
    )
  )
    return {
      field: currentTarget,
      inputType: nativeEvent.inputType,
      at: timeStamp,
    };
}

export type LibrarySession = {
  controller: AbortController;
  initial: Promise<CommandLibraryReadResult>;
};

function groupPage(
  { records }: CommandLibraryReadResult,
  cursors: Page<CommandGroup>["cursors"],
): Page<CommandGroup> {
  if (records.view !== "groups") throw new ContractValidationError();
  return {
    items: records.groups,
    cursors,
    next: records.nextCursor ?? undefined,
  };
}

function commandPage(
  { records }: CommandLibraryReadResult,
  cursors: Page<CommandSummary>["cursors"],
): Page<CommandSummary> {
  if (records.view !== "commands") throw new ContractValidationError();
  return {
    items: records.commands,
    cursors,
    next: records.nextCursor ?? undefined,
  };
}

function matchesFilter({ name, note }: CommandSummary, filter: string) {
  return (
    name.toLowerCase().includes(filter) || note.toLowerCase().includes(filter)
  );
}

function pageSteps(page: Page<unknown> | undefined) {
  if (!page) return;
  const { next, cursors } = page;
  if (!next && cursors.length <= 1) return;
  return {
    number: cursors.length,
    previous: cursors.length > 1 ? () => cursors.slice(0, -1) : undefined,
    next: next ? () => [...cursors, next] : undefined,
  };
}

function pageButtons(
  steps: ReturnType<typeof pageSteps>,
  go: (cursors: Page<unknown>["cursors"]) => void,
  label: string,
  previous: string,
  next: string,
) {
  if (!steps) return null;
  return (
    <nav aria-label={label} className="flex items-center gap-1">
      <WorkbenchIconButton
        label={previous}
        variant="outline"
        disabled={!steps.previous}
        onClick={() => steps.previous && go(steps.previous())}
      >
        <ChevronLeft aria-hidden="true" />
      </WorkbenchIconButton>
      <span
        aria-current="page"
        className="min-w-6 text-center text-sm tabular-nums"
      >
        {steps.number}
      </span>
      <WorkbenchIconButton
        label={next}
        variant="outline"
        disabled={!steps.next}
        onClick={() => steps.next && go(steps.next())}
      >
        <ChevronRight aria-hidden="true" />
      </WorkbenchIconButton>
    </nav>
  );
}

export default function CommandLibraryPanel({
  access,
  workspaceId,
  session,
  hasDraft,
  onUse,
}: {
  access: CommandLibraryAccess;
  workspaceId: string;
  session: LibrarySession;
  hasDraft: boolean;
  onUse?: (command: CommandDraft) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [groups, setGroups] = useState<Page<CommandGroup>>();
  const [commands, setCommands] = useState<Page<CommandSummary>>();
  const [group, setGroup] = useState<CommandGroup>();
  const [revision, setRevision] = useState<string>();
  const [history, setHistory] = useState<EditorHistory>();
  const composing = !!(history?.composition || history?.variableComposing);
  const committed = history?.steps[history.position];
  const draft = history?.composition?.preview ?? committed;
  const editor = draft?.editor;
  const endingInput = draft?.endingInput;
  const dirty = draft !== history?.baseline;
  const canUndo = history !== undefined && history.position > 0;
  const canRedo =
    history !== undefined && history.position < history.steps.length - 1;
  const [busy, setBusy] = useState(true);
  const conflict = history?.conflict === true;
  const hasLocalEdits = dirty || canUndo || canRedo;
  const [review, setReview] = useState<{
    latest: Directory;
    draft: EditorDraft;
  }>();
  const cancelReview = useRef<HTMLButtonElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState<{ error: unknown }>();
  const [completed, setCompleted] = useState<{
    message: "saved" | "savedFilterCleared" | "imported" | "exported";
    commandId?: string;
  }>();
  const [query, setQuery] = useState("");
  const firstResult = useRef<HTMLButtonElement>(null);
  const [moveSource, setMoveSource] = useState<MoveSource>();
  const picked = moveSource?.command;
  const panel = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<
    { from: Element | null; target: LibraryFocus } | undefined
  >(undefined);

  function restoreFocus(target: LibraryFocus) {
    pendingFocus.current = { from: document.activeElement, target };
  }
  const endingChoice = useRef<HTMLButtonElement>(null);
  const customEndingField = useRef<HTMLInputElement>(null);
  const working = useRef(true);
  const owner = session.controller.signal;
  const writable = access.change !== undefined;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const result = await session.initial;
        if (!active || owner.aborted) return;
        setGroups(groupPage(result, [undefined]));
        setRevision(result.revision);
      } catch (error: unknown) {
        if (active && !owner.aborted) setProblem({ error });
      } finally {
        if (active && !owner.aborted) {
          working.current = false;
          setBusy(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [session, owner]);

  // 翻页和保存会禁用或替换触发按钮。只在原焦点丢失时接续键盘操作。
  useLayoutEffect(() => {
    const request = pendingFocus.current;
    if (!request || busy) return;
    pendingFocus.current = undefined;
    const active = document.activeElement;
    const dialog = panel.current?.closest('[role="dialog"]');
    if (
      owner.aborted ||
      (active !== document.body && active !== dialog && active !== request.from)
    )
      return;
    if (
      request.target === "filter" &&
      request.from instanceof HTMLInputElement &&
      request.from.isConnected &&
      !request.from.disabled
    ) {
      request.from.focus({ preventScroll: true });
      return;
    }
    const controls = Array.from(
      panel.current?.querySelectorAll<HTMLElement>("[data-library-focus]") ??
        [],
    );
    const target = controls.find(({ dataset: { libraryFocus: key } }) =>
      request.target === "destination"
        ? key?.startsWith("move:") && key !== `move:${picked?.id}`
        : key === request.target,
    );
    const fallback = conflict
      ? "review"
      : editor
        ? "editor"
        : group
          ? "commands"
          : "groups";
    const next =
      request.target === "destination" && group && picked ? "end" : fallback;
    (
      target ??
      controls.find((control) => control.dataset.libraryFocus === next)
    )?.focus();
  });

  function toggleMove(command: CommandSummary) {
    if (moveSource) cancelMove();
    else if (group && groups && commands) {
      endDrag();
      setCompleted(undefined);
      setMoveSource({ command, group, groups, commands, query });
    }
  }

  // 选落点期间只在同一版本内翻页。取消时同步还原来源，重新加载会丢弃旧版本。
  function cancelMove() {
    if (!moveSource) return;
    restoreFocus(`move:${moveSource.command.id}`);
    setGroup(moveSource.group);
    setGroups(moveSource.groups);
    setCommands(moveSource.commands);
    setQuery(moveSource.query);
    setMoveSource(undefined);
  }

  useLayoutEffect(() => {
    const list = panel.current;
    if (!moveSource || busy || !list) return;
    function dismiss(event: Event) {
      event.preventDefault();
      cancelMove();
    }
    list.addEventListener(dismissWorkbenchPopup, dismiss, true);
    return () => list.removeEventListener(dismissWorkbenchPopup, dismiss, true);
  });

  async function run(
    task: (signal: AbortSignal) => Promise<void>,
    additional?: AbortSignal,
  ) {
    const signal = additional ? AbortSignal.any([additional, owner]) : owner;
    if (working.current || signal.aborted) return false;
    endDrag();
    working.current = true;
    setBusy(true);
    setCompleted(undefined);
    setProblem(undefined);
    try {
      await task(signal);
      return !signal.aborted;
    } catch (error: unknown) {
      if (!signal.aborted) {
        if (editor && versionConflict(error)) {
          // 冲突属于整份编辑历史。撤销、重做或再次读取失败均不能把旧稿变成可保存版本。
          setHistory((current) => current && { ...current, conflict: true });
        }
        setProblem({ error });
      }
      return false;
    } finally {
      working.current = false;
      if (!owner.aborted) setBusy(false);
    }
  }

  async function fetchCommands(
    selected: CommandGroup,
    atRevision: string,
    cursors: Page<CommandSummary>["cursors"],
    signal: AbortSignal,
  ) {
    const result = await access.read(
      workspaceId,
      {
        selection: {
          view: "commands",
          groupId: selected.id,
          after: cursors.at(-1),
        },
        revision: atRevision,
      },
      signal,
    );
    signal.throwIfAborted();
    return commandPage(result, cursors);
  }

  async function readDirectory(
    signal: AbortSignal,
    keepGroup?: CommandGroup,
  ): Promise<Directory> {
    const result = await access.read(
      workspaceId,
      { selection: { view: "groups" } },
      signal,
    );
    signal.throwIfAborted();
    const page = groupPage(result, [undefined]);
    const selected = page.items.find(({ id }) => id === keepGroup?.id);
    const items = selected
      ? await fetchCommands(selected, result.revision, [undefined], signal)
      : undefined;
    signal.throwIfAborted();
    return {
      groups: page,
      revision: result.revision,
      group: selected,
      commands: items,
    };
  }

  function showDirectory(latest: Directory) {
    setGroups(latest.groups);
    setQuery("");
    setRevision(latest.revision);
    setGroup(latest.group);
    setCommands(latest.commands);
  }

  async function reload(signal: AbortSignal, keepGroup?: CommandGroup) {
    // 翻页沿用同一版本。重新读取目录时不能把旧的移动意图带入新版本。
    setMoveSource(undefined);
    const latest = await readDirectory(signal, keepGroup);
    signal.throwIfAborted();
    showDirectory(latest);
  }

  function reviewLatest() {
    if (!conflict || !draft) return;
    if (hasLocalEdits) restoreFocus("review");
    else returnToEntry(draft.editor, false);
    void run(async (signal) => {
      const latest = await readDirectory(signal, group);
      signal.throwIfAborted();
      if (hasLocalEdits) setReview({ latest, draft });
      else {
        showDirectory(latest);
        discard();
      }
    });
  }

  function browseGroups(cursors: Page<CommandGroup>["cursors"]) {
    if (revision === undefined) return;
    restoreFocus("groups");
    void run(async (signal) => {
      const result = await access.read(
        workspaceId,
        {
          selection: { view: "groups", after: cursors.at(-1) },
          revision,
        },
        signal,
      );
      signal.throwIfAborted();
      setGroups(groupPage(result, cursors));
    });
  }

  function browseCommands(
    selected: CommandGroup,
    cursors: Page<CommandSummary>["cursors"],
    focus?: LibraryFocus,
  ) {
    if (revision === undefined) return;
    restoreFocus(
      focus ??
        (picked
          ? "destination"
          : selected.id === group?.id
            ? "commands"
            : `group:${selected.id}`),
    );
    void run(async (signal) => {
      const page = await fetchCommands(selected, revision, cursors, signal);
      signal.throwIfAborted();
      if (selected.id !== group?.id) setQuery("");
      setGroup(selected);
      setCommands(page);
    });
  }

  function openCommand(command: CommandSummary) {
    if (revision === undefined) return;
    restoreFocus("editor");
    void run(async (signal) => {
      const result = await access.read(
        workspaceId,
        {
          selection: { view: "entry", id: command.id },
          revision,
        },
        signal,
      );
      signal.throwIfAborted();
      if (result.records.view !== "entry") throw new ContractValidationError();
      beginEdit({
        kind: "command",
        value: result.records.command,
        revision,
        isNew: false,
      });
    });
  }

  function discard() {
    setHistory(undefined);
  }

  function returnToEntry(entry: Editor, saved: boolean) {
    if (entry.kind === "group")
      restoreFocus(
        entry.isNew && !saved ? "new-group" : `edit:${entry.value.id}`,
      );
    else
      restoreFocus(
        entry.isNew && !saved
          ? "new-command"
          : `command:${entry.value.summary.id}`,
      );
  }

  async function commit(
    change: CommandLibraryChange,
    atRevision: string,
    additional?: AbortSignal,
  ) {
    const save = access.change;
    if (!save) return false;
    let accepted = false;
    await run(async (signal) => {
      const nextRevision = await save(workspaceId, atRevision, change, signal);
      signal.throwIfAborted();
      accepted = true;
      discard();
      // 同组原位编辑只更新一条摘要，保留页边界 ID。续页和详情始终使用回执版本。
      if (
        change.kind === "saveCommand" &&
        editor?.kind === "command" &&
        !editor.isNew &&
        atRevision === revision &&
        BigInt(nextRevision) === BigInt(atRevision) + 1n &&
        commands &&
        change.command.summary.groupId === group?.id
      ) {
        const { summary } = change.command;
        if (commands.items.some(({ id }) => id === summary.id)) {
          setRevision(nextRevision);
          setCommands({
            ...commands,
            items: commands.items.map((item) =>
              item.id === summary.id ? summary : item,
            ),
          });
          const clear = !!filter && !matchesFilter(summary, filter);
          if (clear) setQuery("");
          setCompleted({
            message: clear ? "savedFilterCleared" : "saved",
            commandId: summary.id,
          });
          return;
        }
      }
      setRevision(undefined);
      setGroups(undefined);
      setCommands(undefined);
      setCompleted({ message: "saved" });
      // 保存与随后的页面读取独立结算，刷新失败不撤销已提交的写入。
      await reload(signal, change.kind === "saveGroup" ? change.group : group);
    }, additional);
    return accepted;
  }

  function transferArchive(direction: "import" | "export") {
    const files = access.files;
    if (revision === undefined || !files || editor) return;
    restoreFocus(direction);
    void run(async (signal) => {
      const transfer =
        direction === "import" ? files.importArchive : files.exportArchive;
      const done = await transfer(workspaceId, revision, signal);
      signal.throwIfAborted();
      if (!done) return;
      if (direction === "export") {
        setCompleted({ message: "exported" });
        return;
      }
      setCompleted({ message: "imported" });
      setRevision(undefined);
      setGroups(undefined);
      setCommands(undefined);
      await reload(signal, group);
    });
  }

  function saveEditor(additional?: AbortSignal) {
    if (!editor || !readyToSave) return Promise.resolve(false);
    if (!additional) returnToEntry(editor, true);
    return commit(
      editor.kind === "group"
        ? { kind: "saveGroup", group: editor.value }
        : { kind: "saveCommand", command: editor.value },
      editor.revision,
      additional,
    );
  }

  function move(
    command: CommandSummary,
    destination: CommandGroup,
    before?: string,
  ) {
    if (!revision || command.id === before || editor) return;
    if (commands && group?.id === destination.id) {
      const index = commands.items.findIndex((item) => item.id === command.id);
      const next = commands.items[index + 1];
      if (
        index >= 0 &&
        (next ? next.id === before : !commands.next && !before)
      ) {
        if (picked) cancelMove();
        return;
      }
    }
    restoreFocus(`move:${command.id}`);
    void commit(
      { kind: "moveCommand", id: command.id, groupId: destination.id, before },
      revision,
    );
  }

  const invalidEnding =
    endingInput !== undefined && customEndingBytes(endingInput) === undefined;
  const errors = useMemo(
    () => (editor ? commandFieldErrors(editor.value) : undefined),
    [editor],
  );
  const readyToSave =
    !composing &&
    !conflict &&
    dirty &&
    !!errors &&
    !errors.name &&
    !errors.note &&
    !errors.body &&
    !invalidEnding;
  const nameError =
    errors?.name === "limit"
      ? t("commandLibrary.byteLimit", { max: commandNameMaxBytes })
      : errors?.name === "invalid" && (dirty || !editor?.isNew)
        ? t("commandLibrary.invalidName")
        : undefined;
  const editScope = JSON.stringify([
    history?.editVersion,
    composing,
    busy,
    conflict,
    writable,
  ]);
  const moveScope = JSON.stringify([revision, picked?.id, group?.id, busy]);
  const [deletePending, setDeletePending] = useState(false);
  function beginEdit(next: Editor) {
    endDrag();
    setMoveSource(undefined);
    if (next.isNew || next.kind === "group") restoreFocus("editor");
    const baseline = { editor: next };
    setCompleted(undefined);
    setProblem(undefined);
    setDeletePending(false);
    setHistory({ baseline, steps: [baseline], position: 0, editVersion: 0 });
  }

  function changeEditor(next: EditorDraft, typing?: TypingEdit) {
    setDeletePending(false);
    setHistory((current) => {
      if (!current) return current;
      // 候选更新只预览，避免截断重做分支或把拼音分段写入撤销历史。
      if (current.composition)
        return {
          ...current,
          composition: { ...current.composition, preview: next },
        };
      return appendEdit(current, next, typing);
    });
  }

  function finishInput(target: EventTarget) {
    if (!(
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
    ))
      return;
    const value = target.value;
    setHistory((current) => {
      if (!current?.composition && !current?.typing) return current;
      const { composition } = current;
      const finished = {
        ...current,
        composition: undefined,
        typing: undefined,
      };
      return composition?.preview && composition.initial !== value
        ? appendEdit(finished, composition.preview)
        : finished;
    });
  }

  function moveHistory(direction: EditDirection) {
    if (!history || composing || busy || !writable) return;
    const delta = direction === "undo" ? -1 : 1;
    const next = history.steps[history.position + delta]?.editor;
    if (!next) return;
    if (
      next.kind === "command" &&
      next.value.lineEnding?.kind !== "custom" &&
      document.activeElement === customEndingField.current
    )
      endingChoice.current?.focus();
    setDeletePending(false);
    setHistory((current) => {
      if (!current) return current;
      const position = current.position + delta;
      if (position < 0 || position >= current.steps.length) return current;
      return {
        ...current,
        position,
        editVersion: current.editVersion + 1,
        typing: undefined,
        announcement: direction,
      };
    });
  }

  useUnsavedWork({
    id: "command-library-" + id,
    label: t("commandLibrary.title"),
    dirty,
    save:
      writable && readyToSave
        ? async (signal) => {
            if (!(await saveEditor(signal)))
              throw new Error(t("commandLibrary.unsaved"));
          }
        : undefined,
    discard,
  });

  // 移动时显示全部落点。取消后恢复原筛选和焦点。
  const commandPages = pageSteps(commands);
  const filter = picked ? "" : query.trim().toLowerCase();
  const visibleCommands = filter
    ? commands?.items.filter((item) => matchesFilter(item, filter))
    : commands?.items;
  const latestName =
    editor && !editor.isNew && review
      ? editor.kind === "command"
        ? review.latest.commands?.items.find(
            (item) => item.id === editor.value.summary.id,
          )?.name
        : review.latest.groups.items.find((item) => item.id === editor.value.id)
            ?.name
      : undefined;
  const canBrowse = !editor && revision !== undefined;
  const empty = canBrowse && groups?.items.length === 0 && !pageSteps(groups);
  const newGroup = writable && (
    <Button
      type="button"
      size="sm"
      variant={empty ? "default" : "outline"}
      disabled={busy}
      data-library-focus="new-group"
      onClick={() =>
        revision !== undefined &&
        beginEdit({
          kind: "group",
          value: { id: crypto.randomUUID(), name: "" },
          revision,
          isNew: true,
        })
      }
    >
      {t("commandLibrary.addGroup")}
    </Button>
  );
  const importProps = {
    "data-library-focus": "import",
    disabled: busy,
    onClick: () => transferArchive("import"),
  };
  const { endDrag, startDrag, dropTarget, canDrag } = useCommandDrag(
    writable && !busy && !picked && !editor,
    move,
  );

  return (
    <div
      ref={panel}
      className={editor ? "grid gap-3" : "workbench-command-browser"}
      data-empty={empty || undefined}
      data-opening={revision === undefined || undefined}
      aria-busy={busy}
      onKeyDownCapture={(event) => {
        // 选词和长按不能保存命令、替换草稿或确认删除。正文仍可连续换行。
        if (event.target instanceof HTMLInputElement) guardActionEnter(event);
        else guardControlActivation(event);
      }}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
        {moveSource && (
          <div className="flex w-full min-w-0 items-center gap-2 rounded-md bg-primary/10 px-2 py-1 text-sm">
            <span
              id={id + "-moving"}
              role="status"
              className="min-w-0 flex-1 wrap-anywhere"
            >
              {t("commandLibrary.moving", {
                group: moveSource.group.name,
                name: moveSource.command.name,
              })}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={cancelMove}
            >
              {t("common.cancel")}
            </Button>
          </div>
        )}
        {canBrowse && !moveSource && (
          <div className="flex w-full min-w-0 flex-wrap items-center gap-1">
            {empty ? (
              <>
                <p
                  tabIndex={-1}
                  data-library-focus="groups"
                  className="w-full mb-2 text-sm text-muted-foreground"
                >
                  {t("commandLibrary.noGroups")}
                </p>
                {newGroup}
              </>
            ) : (
              <WorkbenchListFilter
                className="min-w-0 flex-1"
                label={t("commandLibrary.filterPage")}
                query={query}
                onQueryChange={(value) => {
                  // 来源行可能被筛掉，不能等待原生 dragend 清除这次移动。
                  if (value.trim().toLowerCase() !== filter) endDrag();
                  setQuery(value);
                  setCompleted(undefined);
                }}
                onPage={
                  group && commandPages
                    ? (direction) => {
                        const cursors = commandPages[direction]?.();
                        if (cursors) browseCommands(group, cursors, "filter");
                      }
                    : undefined
                }
                disabled={busy || !commands?.items.length}
                result={firstResult}
              />
            )}
            {access.files && (
              <>
                {empty ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    {...importProps}
                  >
                    <Upload aria-hidden="true" />
                    {t("commandLibrary.importArchive")}
                  </Button>
                ) : (
                  <WorkbenchIconButton
                    label={t("commandLibrary.importArchive")}
                    variant="outline"
                    {...importProps}
                  >
                    <Upload aria-hidden="true" />
                  </WorkbenchIconButton>
                )}
                <WorkbenchIconButton
                  label={t("commandLibrary.exportArchive")}
                  data-library-focus="export"
                  className={empty ? "ms-auto" : undefined}
                  variant="outline"
                  disabled={busy}
                  onClick={() => transferArchive("export")}
                >
                  <Download aria-hidden="true" />
                </WorkbenchIconButton>
              </>
            )}
          </div>
        )}
        {busy && <span role="status">{t("common.loading")}</span>}
        {completed && !completed.commandId && (
          <span role="status">{t(`commandLibrary.${completed.message}`)}</span>
        )}
        {conflict && (
          <span role="alert" className="min-w-0 wrap-anywhere text-destructive">
            {t(
              hasLocalEdits
                ? "commandLibrary.conflict"
                : "commandLibrary.stale",
            )}
            {problem && !versionConflict(problem.error) && (
              <> {nativeErrorText(problem.error, t)}</>
            )}
          </span>
        )}
        {conflict && (
          <Button
            ref={reviewButton}
            type="button"
            size="sm"
            variant="outline"
            data-library-focus="review"
            disabled={busy}
            onFocus={(event) =>
              event.currentTarget.parentElement?.scrollIntoView({
                block: "nearest",
              })
            }
            onClick={reviewLatest}
          >
            {t(hasLocalEdits ? "workbench.tools.reload" : "common.reload")}
          </Button>
        )}
        {problem && !conflict && (
          <span role="alert" className="min-w-0 wrap-anywhere text-destructive">
            {nativeErrorText(problem.error, t)}
          </span>
        )}
        {problem && !editor && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run((signal) => reload(signal, group))}
          >
            {t("common.reload")}
          </Button>
        )}
      </div>
      {canBrowse && !empty && (
        <div className="workbench-command-lists">
          <section
            aria-labelledby={id + "-groups"}
            className="flex min-h-0 min-w-0 flex-col gap-2"
          >
            <div className="flex min-h-(--control-small-height) items-center justify-between gap-2">
              <h3
                tabIndex={-1}
                data-library-focus="groups"
                id={id + "-groups"}
                className="font-medium"
              >
                {t("commandLibrary.groups")}
              </h3>
              {newGroup}
            </div>
            <fieldset disabled={busy}>
              <ul>
                {groups?.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex min-w-0 gap-1"
                    {...dropTarget(item)}
                  >
                    <Button
                      type="button"
                      size="sm"
                      data-library-focus={`group:${item.id}`}
                      aria-pressed={group?.id === item.id}
                      className="workbench-command-name min-w-0 flex-1 justify-start"
                      variant={group?.id === item.id ? "secondary" : "ghost"}
                      onClick={() => {
                        if (!picked && group?.id === item.id && commands)
                          return;
                        browseCommands(item, [undefined]);
                      }}
                    >
                      <span className="min-w-0 wrap-anywhere">{item.name}</span>
                    </Button>
                    {writable && group?.id === item.id && (
                      <WorkbenchIconButton
                        data-library-focus={`edit:${item.id}`}
                        label={t("commandLibrary.editGroup")}
                        onClick={() =>
                          revision !== undefined &&
                          beginEdit({
                            kind: "group",
                            value: item,
                            revision,
                            isNew: false,
                          })
                        }
                      >
                        <Pencil aria-hidden="true" />
                      </WorkbenchIconButton>
                    )}
                  </li>
                ))}
              </ul>
              {pageButtons(
                pageSteps(groups),
                browseGroups,
                t("commandLibrary.groups"),
                t("commandLibrary.previous"),
                t("commandLibrary.next"),
              )}
            </fieldset>
          </section>
          <section
            aria-labelledby={id + "-commands"}
            className="flex min-h-0 min-w-0 flex-col gap-2"
          >
            <div className="flex min-h-(--control-small-height) items-center justify-between gap-2">
              <h3
                data-library-focus="commands"
                tabIndex={-1}
                id={id + "-commands"}
                className="min-w-0 wrap-anywhere font-medium"
              >
                {group?.name ?? t("commandLibrary.commands")}
              </h3>
              {moveSource && writable && (
                <GuardedActionButton
                  scope={moveScope}
                  aria-describedby={id + "-moving " + id + "-commands"}
                  size="sm"
                  variant="outline"
                  data-library-focus="end"
                  disabled={busy || !group}
                  onClick={() => group && move(moveSource.command, group)}
                >
                  {t("commandLibrary.placeLast")}
                </GuardedActionButton>
              )}
              {writable && group && !moveSource && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  data-library-focus="new-command"
                  onClick={() =>
                    revision !== undefined &&
                    beginEdit({
                      kind: "command",
                      value: {
                        summary: {
                          id: crypto.randomUUID(),
                          groupId: group.id,
                          name: "",
                          note: "",
                        },
                        body: "",
                        mode: "text",
                        encoding: "utf-8",
                      },
                      revision,
                      isNew: true,
                    })
                  }
                >
                  {t("commandLibrary.addCommand")}
                </Button>
              )}
            </div>
            <fieldset disabled={busy}>
              {!group && groups && groups.items.length > 0 && (
                <p>{t("commandLibrary.chooseGroup")}</p>
              )}
              {visibleCommands?.length === 0 && (
                <p role="status" className="text-muted-foreground">
                  {t(
                    filter
                      ? "commandLibrary.noMatch"
                      : !writable || !group
                        ? "commandLibrary.noCommands"
                        : moveSource
                          ? "commandLibrary.emptyDestination"
                          : "commandLibrary.firstCommand",
                  )}
                  {filter && commandPages && (
                    <span className="mt-1 block">
                      {t("commandLibrary.filterPaging")}
                    </span>
                  )}
                </p>
              )}
              <ul>
                {visibleCommands?.map((command, index) => (
                  <li
                    key={command.id}
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1"
                    draggable={canDrag}
                    data-saved={
                      completed?.commandId === command.id || undefined
                    }
                    data-moving={picked?.id === command.id || undefined}
                    onDragStart={(event) => startDrag(event, command)}
                    onDragEnd={endDrag}
                    {...dropTarget(group, command)}
                  >
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="workbench-command-name min-w-0 flex-1 justify-start"
                      ref={index === 0 ? firstResult : undefined}
                      aria-current={
                        completed?.commandId === command.id || undefined
                      }
                      aria-describedby={
                        command.note ? `${id}-note-${index}` : undefined
                      }
                      data-library-focus={`command:${command.id}`}
                      onClick={() => openCommand(command)}
                    >
                      <span className="min-w-0 wrap-anywhere">
                        {command.name}
                      </span>
                    </Button>
                    {command.note && (
                      <span
                        id={`${id}-note-${index}`}
                        className="order-last col-span-full min-w-0 wrap-anywhere px-2 pb-1 text-xs text-muted-foreground"
                      >
                        {command.note}
                      </span>
                    )}
                    {completed?.commandId === command.id && (
                      <span
                        role="status"
                        className="order-last col-span-full flex items-center gap-1 px-2 pb-1 text-xs"
                      >
                        <Check aria-hidden="true" className="size-3 shrink-0" />
                        {t(`commandLibrary.${completed.message}`)}
                      </span>
                    )}
                    {writable &&
                      (picked && picked.id !== command.id ? (
                        <GuardedActionButton
                          scope={moveScope}
                          aria-describedby={id + "-moving " + id + "-commands"}
                          size="sm"
                          variant="outline"
                          data-library-focus={`move:${command.id}`}
                          aria-label={t("commandLibrary.placeBeforeName", {
                            name: command.name,
                          })}
                          onClick={() =>
                            group && move(picked, group, command.id)
                          }
                        >
                          {t("commandLibrary.placeBefore")}
                        </GuardedActionButton>
                      ) : (
                        <WorkbenchIconButton
                          data-library-focus={`move:${command.id}`}
                          tooltip={t("commandLibrary.move")}
                          label={t("commandLibrary.moveName", {
                            name: command.name,
                          })}
                          aria-pressed={picked?.id === command.id}
                          onClick={() => toggleMove(command)}
                        >
                          <GripVertical aria-hidden="true" />
                        </WorkbenchIconButton>
                      ))}
                  </li>
                ))}
              </ul>
              {pageButtons(
                commandPages,
                (cursors) => group && browseCommands(group, cursors),
                t("commandLibrary.commands"),
                t("commandLibrary.previous"),
                t("commandLibrary.next"),
              )}
            </fieldset>
          </section>
        </div>
      )}
      {editor && (
        <form
          className="workbench-command-editor grid gap-3"
          data-editor={editor.kind}
          onCompositionStart={({ target }) => {
            if (!(
              target instanceof HTMLInputElement ||
              target instanceof HTMLTextAreaElement
            ))
              return;
            const initial = target.value;
            setHistory(
              (current) => current && { ...current, composition: { initial } },
            );
          }}
          onCompositionEnd={({ target }) => finishInput(target)}
          onBlur={({ target }) => {
            if (target.ownerDocument.activeElement !== target)
              finishInput(target);
          }}
          onKeyDown={(event) => {
            if (composing) return;
            const key = event.nativeEvent;
            const direction = matchesShortcut(key, UNDO_EDIT_SHORTCUT)
              ? "undo"
              : matchesShortcut(key, REDO_EDIT_SHORTCUT) ||
                  (!isMacOS() && matchesShortcut(key, REDO_EDIT_ALTERNATE))
                ? "redo"
                : undefined;
            if (!direction || !writable || busy) return;
            event.preventDefault();
            moveHistory(direction);
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (readyToSave) void saveEditor();
          }}
        >
          <fieldset className="grid gap-3" disabled={busy || !writable}>
            {editor.kind === "group" && (
              <legend className="max-w-full wrap-anywhere">
                {t(
                  editor.isNew
                    ? "commandLibrary.addGroup"
                    : "commandLibrary.editGroup",
                )}
                {!editor.isNew && history?.baseline.editor.kind === "group" && (
                  <>
                    {" "}
                    <bdi className="font-normal text-muted-foreground">
                      {history.baseline.editor.value.name}
                    </bdi>
                  </>
                )}
              </legend>
            )}
            <label className="grid gap-1 text-sm">
              {t("commandLibrary.name")}
              <Input
                data-library-focus={writable ? "editor" : undefined}
                required
                aria-invalid={!!nameError}
                aria-describedby={nameError ? id + "-name-error" : undefined}
                value={
                  editor.kind === "group"
                    ? editor.value.name
                    : editor.value.summary.name
                }
                onChange={(event) =>
                  changeEditor(
                    {
                      endingInput,
                      editor:
                        editor.kind === "group"
                          ? {
                              ...editor,
                              value: {
                                ...editor.value,
                                name: event.target.value,
                              },
                            }
                          : {
                              ...editor,
                              value: {
                                ...editor.value,
                                summary: {
                                  ...editor.value.summary,
                                  name: event.target.value,
                                },
                              },
                            },
                    },
                    typingEdit(event),
                  )
                }
              />
            </label>
            {nameError && (
              <p
                id={id + "-name-error"}
                role="status"
                className="text-sm text-destructive"
              >
                {nameError}
              </p>
            )}
            {editor.kind === "command" && (
              <CommandFields
                key={editor.value.summary.id}
                command={editor.value}
                bodyFiles={writable ? access.bodyFiles : undefined}
                owner={owner}
                disabled={busy}
                composing={composing}
                endingChoice={endingChoice}
                customEndingField={customEndingField}
                endingInput={endingInput}
                noteTooLong={!!errors?.note}
                bodyTooLong={!!errors?.body}
                invalidEnding={invalidEnding}
                onChange={(value, endingInput, typing) =>
                  changeEditor(
                    { editor: { ...editor, value }, endingInput },
                    typing,
                  )
                }
              />
            )}
          </fieldset>
          <div className="workbench-tool-footer">
            {writable && (
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label={t("commandLibrary.editHistory")}
              >
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  {...(composing && keepComposition)}
                  disabled={composing}
                  aria-disabled={composing || busy || !canUndo}
                  aria-keyshortcuts={isMacOS() ? "Meta+Z" : "Control+Z"}
                  className="aria-disabled:opacity-50"
                  onClick={() => moveHistory("undo")}
                >
                  {t("commandLibrary.undo")}
                </Button>
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  {...(composing && keepComposition)}
                  disabled={composing}
                  aria-disabled={composing || busy || !canRedo}
                  aria-keyshortcuts={
                    isMacOS() ? "Meta+Shift+Z" : "Control+Shift+Z Control+Y"
                  }
                  className="aria-disabled:opacity-50"
                  onClick={() => moveHistory("redo")}
                >
                  {t("commandLibrary.redo")}
                </Button>
                <span role="status" className="sr-only">
                  {history?.announcement && (
                    <span key={history.position}>
                      {t(
                        history.announcement === "undo"
                          ? "commandLibrary.undone"
                          : "commandLibrary.redone",
                      )}
                    </span>
                  )}
                </span>
              </div>
            )}
            <div className="workbench-command-actions flex flex-wrap items-center gap-2">
              {!conflict && (
                <GuardedActionButton
                  scope={editScope}
                  size="sm"
                  variant="outline"
                  {...(composing && keepComposition)}
                  disabled={busy || composing}
                  data-library-focus={writable ? undefined : "editor"}
                  onClick={() => {
                    returnToEntry(editor, false);
                    discard();
                  }}
                >
                  {t(dirty ? "common.cancel" : "commandLibrary.backToList")}
                </GuardedActionButton>
              )}
              {writable && !editor.isNew && (
                <GuardedActionButton
                  scope={editScope}
                  size="sm"
                  variant={deletePending ? "destructive" : "ghost"}
                  onBlur={() => setDeletePending(false)}
                  {...(composing && keepComposition)}
                  disabled={busy || conflict || composing}
                  onClick={() => {
                    if (!deletePending) {
                      setDeletePending(true);
                      return;
                    }
                    setDeletePending(false);
                    restoreFocus(
                      editor.kind === "group" ? "groups" : "commands",
                    );
                    void commit(
                      editor.kind === "group"
                        ? { kind: "deleteGroup", id: editor.value.id }
                        : {
                            kind: "deleteCommand",
                            id: editor.value.summary.id,
                          },
                      editor.revision,
                    );
                  }}
                >
                  {t(
                    deletePending
                      ? "commandLibrary.confirmDelete"
                      : "common.delete",
                  )}
                </GuardedActionButton>
              )}
              {writable && (
                <GuardedActionButton
                  scope={editScope}
                  size="sm"
                  type="submit"
                  {...(composing && keepComposition)}
                  disabled={busy || !readyToSave}
                >
                  {t("common.save")}
                </GuardedActionButton>
              )}
            </div>
          </div>
        </form>
      )}
      {review && editor && conflict && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setReview(undefined);
          }}
        >
          <DialogContent
            showCloseButton={false}
            initialFocusRef={cancelReview}
            returnFocusRef={reviewButton}
            {...confirmationKeys(false, () => setReview(undefined))}
          >
            <DialogTitle>{t("workbench.tools.reload")}</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {t("commandLibrary.replaceStale", {
                revision: review.latest.revision,
                name:
                  editor.kind === "command"
                    ? editor.value.summary.name
                    : editor.value.name,
              })}
            </DialogDescription>
            {latestName && (
              <p className="text-sm wrap-anywhere">
                <span className="text-muted-foreground">
                  {t("commandLibrary.latestName")}
                </span>{" "}
                <bdi className="font-medium">{latestName}</bdi>
              </p>
            )}
            <DialogFooter>
              <DialogCancel ref={cancelReview} size="sm">
                {t("common.cancel")}
              </DialogCancel>
              <Button
                size="sm"
                type="button"
                variant="destructive"
                disabled={busy || review.draft !== draft}
                onClick={() => {
                  if (owner.aborted || review.draft !== draft) return;
                  returnToEntry(editor, false);
                  showDirectory(review.latest);
                  setReview(undefined);
                  discard();
                }}
              >
                {t("workbench.tools.confirmReload")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {committed?.editor.kind === "command" &&
        !committed.editor.isNew &&
        committed === history?.baseline &&
        !conflict &&
        onUse && (
          <CommandTemplateApplication
            key={committed.editor.value.summary.id}
            command={committed.editor.value}
            hidden={!!history?.composition}
            composing={!!history?.variableComposing}
            setComposing={(variableComposing) =>
              setHistory(
                (current) => current && { ...current, variableComposing },
              )
            }
            disabled={busy}
            hasDraft={hasDraft}
            onUse={onUse}
          />
        )}
    </div>
  );
}

function customEndingBytes(input: string) {
  try {
    const bytes = parseHex(input);
    return bytes.length <= 768 ? bytes : undefined;
  } catch (error: unknown) {
    if (!(error instanceof HexInputError)) throw error;
    return undefined;
  }
}

function CommandFields({
  command,
  bodyFiles,
  owner,
  disabled,
  composing,
  endingChoice,
  customEndingField,
  endingInput,
  invalidEnding,
  noteTooLong,
  bodyTooLong,
  onChange,
}: {
  command: CommandDraft;
  bodyFiles?: CommandBodyFileAccess;
  owner: AbortSignal;
  disabled: boolean;
  composing: boolean;
  endingChoice: RefObject<HTMLButtonElement | null>;
  customEndingField: Ref<HTMLInputElement>;
  endingInput?: string;
  invalidEnding: boolean;
  noteTooLong: boolean;
  bodyTooLong: boolean;
  onChange: (
    command: CommandDraft,
    endingInput?: string,
    typing?: TypingEdit,
  ) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const bodyZone = useRef<HTMLDivElement>(null);
  const bodyField = useDraftInput();
  const custom =
    command.lineEnding?.kind === "custom" ? command.lineEnding : undefined;
  function changeEnding(value: string, typing?: TypingEdit) {
    const bytes = customEndingBytes(value);
    onChange(
      bytes
        ? {
            ...command,
            lineEnding: { kind: "custom", bytesBase64: bytesToBase64(bytes) },
          }
        : command,
      value,
      typing,
    );
  }
  const endingKinds = [
    "inherit",
    "none",
    "cr",
    "lf",
    "crlf",
    "custom",
  ] as const;
  return (
    <>
      <label className="grid gap-1 text-sm">
        {t("commandLibrary.note")}
        <Input
          aria-invalid={noteTooLong}
          aria-describedby={noteTooLong ? id + "-note-error" : undefined}
          value={command.summary.note}
          onChange={(event) =>
            onChange(
              {
                ...command,
                summary: { ...command.summary, note: event.target.value },
              },
              endingInput,
              typingEdit(event),
            )
          }
        />
      </label>
      {noteTooLong && (
        <p
          id={id + "-note-error"}
          role="status"
          className="text-sm text-destructive"
        >
          {t("commandLibrary.byteLimit", { max: commandNoteMaxBytes })}
        </p>
      )}
      <div ref={bodyZone} className="grid gap-1 text-sm">
        {bodyFiles ? (
          <CommandBodyFile
            access={bodyFiles}
            owner={owner}
            zone={bodyZone}
            fieldId={id + "-body"}
            hasBody={!!command.body}
            disabled={disabled}
            composing={composing}
            onApply={(body) => {
              onChange({ ...command, mode: "hex", body }, endingInput);
              bodyField.current?.focus();
            }}
          />
        ) : (
          <label htmlFor={id + "-body"}>{t("commandLibrary.body")}</label>
        )}
        <Textarea
          id={id + "-body"}
          ref={bodyField}
          aria-describedby={id + "-template"}
          rows={5}
          aria-invalid={bodyTooLong}
          value={command.body}
          spellCheck={false}
          className="font-mono"
          onChange={(event) =>
            onChange(
              { ...command, body: event.target.value },
              endingInput,
              typingEdit(event),
            )
          }
        />
        <span id={id + "-template"} className="text-xs text-muted-foreground">
          {bodyTooLong ? (
            <span role="status" className="text-destructive">
              {t("commandLibrary.byteLimit", { max: COMMAND_BODY_MAX_BYTES })}
            </span>
          ) : (
            t("commandLibrary.templateSyntax")
          )}
        </span>
      </div>
      <div className="workbench-form-grid workbench-command-format-fields">
        <div className="grid content-start gap-1 text-sm">
          <label htmlFor={id + "-mode"}>{t("commandLibrary.mode")}</label>
          <OptionsSelect<CommandDraft["mode"]>
            id={id + "-mode"}
            value={command.mode}
            options={[
              { value: "text", label: t("commandLibrary.text") },
              { value: "hex", label: "HEX" },
            ]}
            onValueChange={(mode) =>
              onChange({ ...command, mode }, endingInput)
            }
          />
        </div>
        <div className="grid content-start gap-1 text-sm">
          <label htmlFor={id + "-encoding"}>
            {t("commandLibrary.encoding")}
          </label>
          <OptionsSelect
            id={id + "-encoding"}
            value={command.encoding}
            options={TEXT_ENCODINGS.map((value) => ({
              value,
              label: ENCODING_NAMES[value],
            }))}
            onValueChange={(encoding) =>
              onChange({ ...command, encoding }, endingInput)
            }
          />
        </div>
        <div className="grid content-start gap-1 text-sm">
          <label htmlFor={id + "-ending"}>{t("commandLibrary.ending")}</label>
          <OptionsSelect<(typeof endingKinds)[number]>
            id={id + "-ending"}
            triggerRef={endingChoice}
            value={command.lineEnding?.kind ?? "inherit"}
            options={endingKinds.map((kind) => ({
              value: kind,
              label:
                kind === "inherit"
                  ? t("commandLibrary.inheritEnding")
                  : kind === "none"
                    ? t("commandLibrary.noEnding")
                    : kind === "custom"
                      ? t("commandLibrary.customEnding")
                      : kind.toUpperCase(),
            }))}
            onValueChange={(kind) => {
              const lineEnding: LineEnding | undefined =
                kind === "inherit"
                  ? undefined
                  : kind === "custom"
                    ? { kind, bytesBase64: "" }
                    : { kind };
              onChange({ ...command, lineEnding });
            }}
          />
        </div>
      </div>
      {custom && (
        <label className="grid gap-1 text-sm">
          {t("commandLibrary.customEnding")}
          <Input
            ref={customEndingField}
            aria-invalid={invalidEnding}
            value={endingInput ?? formatHex(base64ToBytes(custom.bytesBase64))}
            onPaste={(event) => pasteSeparatedLines(event, changeEnding)}
            onChange={(event) =>
              changeEnding(event.target.value, typingEdit(event))
            }
          />
          {invalidEnding && (
            <span
              role="alert"
              className="min-w-0 wrap-anywhere text-destructive"
            >
              {t("commandLibrary.invalidHex")}
            </span>
          )}
        </label>
      )}
    </>
  );
}
