import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import type {
  CommandDraft,
  TerminalMode,
  TextEncoding,
} from "@serial-workbench/contracts";
import type { TextSendPreview } from "@/lib/text-encoding";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { SendPanel, type SendPanelProps } from "./send-panel";
import type { DraftEnding, DraftStore } from "./draft-store";
import {
  CommandLibraryButton,
  type CommandLibrarySource,
} from "./command-library";

export type SendPermissionPreview = {
  prepared: TextSendPreview;
  bytes: Uint8Array;
};

/** 退出保存期间的再次编辑需要独立登记，即使脏状态仍为 true。 */
export function WorkspaceDraftRegistration({
  drafts,
  label,
  save,
}: {
  drafts: DraftStore;
  label: string;
  save: (signal?: AbortSignal) => Promise<void>;
}) {
  const read = () => (drafts.isDirty() ? drafts.snapshot() : null);
  const pending = useSyncExternalStore(drafts.subscribe, read, read);
  useUnsavedWork({
    id: "workbench-drafts",
    label,
    dirty: pending !== null,
    save,
    discard: drafts.discard,
  });
  return null;
}

/** 文字只订阅当前草稿，权限预览在输入停顿后才编码。保存和发送始终使用同步正文。 */
export function WorkspaceSendPanel({
  drafts,
  draftKey,
  onPreviewChange,
  commandLibrary,
  draftActions,
  draftReadOnly,
  onSendModeChange,
  onEncodingChange,
  ...props
}: Omit<
  SendPanelProps,
  | "draft"
  | "draftsDirty"
  | "onDraftChange"
  | "onPreviewChange"
  | "command"
  | "manualEnding"
  | "onManualEndingChange"
  | "onClearCommandEnding"
  | "onClearDraft"
> & {
  drafts: DraftStore;
  draftKey: string;
  commandLibrary?: CommandLibrarySource;
  onPreviewChange?: (preview: SendPermissionPreview | null) => void;
}) {
  const draftsDirty = useSyncExternalStore(
    drafts.subscribe,
    drafts.isDirty,
    drafts.isDirty,
  );
  const snapshot = useCallback(() => drafts.get(draftKey), [drafts, draftKey]);
  const draft = useSyncExternalStore(drafts.subscribe, snapshot, snapshot);
  const optionsSnapshot = useCallback(
    () => drafts.getOptions(draftKey),
    [drafts, draftKey],
  );
  const options = useSyncExternalStore(
    drafts.subscribe,
    optionsSnapshot,
    optionsSnapshot,
  );
  const command = options?.command;
  const changeEnding = useCallback(
    (ending: DraftEnding) => drafts.changeEnding(draftKey, ending),
    [drafts, draftKey],
  );
  const onDraftChange = useCallback(
    (value: string) => drafts.change(draftKey, value),
    [drafts, draftKey],
  );
  const applyCommand = useCallback(
    (value: CommandDraft) => drafts.useCommand(draftKey, value),
    [drafts, draftKey],
  );
  const clearDraft = useCallback(
    () => drafts.clear(draftKey),
    [drafts, draftKey],
  );
  const clearCommandEnding = useCallback(
    () => drafts.editCommandOptions(draftKey, { lineEnding: undefined }),
    [drafts, draftKey],
  );
  const changeMode = useCallback(
    (mode: TerminalMode) => {
      drafts.editCommandOptions(draftKey, { mode });
      onSendModeChange?.(mode);
    },
    [drafts, draftKey, onSendModeChange],
  );
  const changeEncoding = useCallback(
    (encoding: TextEncoding) => {
      drafts.editCommandOptions(draftKey, { encoding });
      onEncodingChange?.(encoding);
    },
    [drafts, draftKey, onEncodingChange],
  );
  const actions = useMemo(
    () => (
      <>
        {commandLibrary && (
          <CommandLibraryButton
            key={commandLibrary.scope}
            {...commandLibrary}
            onUse={draftReadOnly ? undefined : applyCommand}
          />
        )}
        {draftActions}
      </>
    ),
    [applyCommand, commandLibrary, draftActions, draftReadOnly],
  );
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const invalidated = useRef<typeof onPreviewChange>(undefined);
  const preview = useCallback(
    (prepared: TextSendPreview | null) => {
      clearTimeout(timer.current);
      // 首次编辑立即告知工作台旧预览失效。新预览发布前，连续输入只重排定时器。
      if (invalidated.current !== onPreviewChange) {
        invalidated.current = onPreviewChange;
        onPreviewChange?.(null);
      }
      if (onPreviewChange && prepared?.byteLength)
        timer.current = setTimeout(() => {
          invalidated.current = undefined;
          onPreviewChange({ prepared, bytes: prepared.readBytes() });
        }, 150);
    },
    [onPreviewChange],
  );
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <SendPanel
      {...props}
      draft={draft}
      draftsDirty={draftsDirty}
      draftReadOnly={draftReadOnly}
      command={command}
      manualEnding={options?.ending}
      onManualEndingChange={changeEnding}
      onClearCommandEnding={clearCommandEnding}
      onClearDraft={clearDraft}
      mode={command?.mode ?? props.mode}
      onSendModeChange={changeMode}
      encoding={command?.encoding ?? props.encoding}
      onEncodingChange={changeEncoding}
      draftActions={actions}
      draftOwnerKey={draftKey}
      onDraftChange={onDraftChange}
      onPreviewChange={preview}
    />
  );
}
