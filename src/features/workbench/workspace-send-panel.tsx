import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useLayoutEffect,
  useState,
  type ComponentProps,
  useRef,
  useSyncExternalStore,
} from "react";
import type {
  CommandDraft,
  Target,
  TerminalMode,
  TextEncoding,
} from "@serial-workbench/contracts";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { bytesToBase64 } from "@/lib/base64";
import { nativeErrorCode } from "@/lib/native-error";
import type { WriteWaitMode } from "@/lib/generated/bindings";
import { sendWaitMs } from "./send-wait";
import {
  sameActionInput,
  useObservedActions,
} from "./use-tool-action-availability";
import type { TextSendPreview } from "@/lib/text-encoding";
import { CommandsContext } from "@/providers/commands-context";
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
  labels,
  save,
}: {
  drafts: DraftStore;
  labels: SendPanelProps["labels"];
  save: (signal?: AbortSignal) => Promise<void>;
}) {
  const read = () => (drafts.isDirty() ? drafts.snapshot() : null);
  const pending = useSyncExternalStore(drafts.subscribe, read, read);
  const issue = drafts.saveIssue();
  useUnsavedWork({
    id: "workbench-drafts",
    label: issue ? `${labels.draft} · ${labels[issue]}` : labels.draft,
    dirty: pending !== null,
    save: issue ? undefined : save,
    discard: drafts.discard,
  });
  return null;
}

// 工作台只关心明确拒绝和工具正在读取的草稿。普通编辑不订阅整份发送预览。
export function createSendAccess() {
  let denied = false;
  let bytes: Uint8Array | undefined;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    denied: () => denied,
    bytes: () => bytes,
    update(blocked: boolean, draft: Uint8Array | undefined) {
      if (denied === blocked && bytes === draft) return;
      denied = blocked;
      bytes = draft;
      for (const listener of listeners) listener();
    },
  };
}

export function CheckedSendPanel({
  access,
  target,
  watchActions,
  writeWaitMode,
  allowShortcut,
  ...props
}: Omit<
  ComponentProps<typeof WorkspaceSendPanel>,
  "onPreviewChange" | "globalSendPreview"
> & {
  access: ReturnType<typeof createSendAccess>;
  target: Target | undefined;
  watchActions: HostContextValue["watchActions"];
  writeWaitMode: WriteWaitMode;
  allowShortcut: boolean;
}) {
  const [preview, setPreview] = useState<SendPermissionPreview | null>(null);
  const globalSend = useContext(CommandsContext)?.globalSend;
  const bytes = preview?.bytes;
  const configuration = props.session?.configuration;
  const readOnly = props.readOnly || props.session?.readOnly;
  const rs485 = props.turnaround?.params;
  const wait =
    configuration && bytes?.length
      ? sendWaitMs(configuration, bytes.length, writeWaitMode)
      : undefined;
  const inputs = useMemo((): HostActionCheckInput[] => {
    if (readOnly || !target || wait === undefined || !bytes) return [];
    return [
      {
        actionId: "session.tx",
        target,
        params: {
          bytesBase64: bytesToBase64(bytes),
          writeWaitMs: wait,
          ...(rs485 && { rs485 }),
        },
      },
    ];
  }, [target, wait, bytes, rs485, readOnly]);
  const values = useObservedActions(
    inputs,
    watchActions,
    props.preprocessScope,
  );
  const input = inputs[0];
  const current =
    input && values.find((value) => sameActionInput(value.input, input));
  // 改稿会撤下旧预检。对同一目标已经明确拒绝时，新结果到达前不能重新开放发送。
  const owner = target && JSON.stringify([props.preprocessScope, target]);
  const [refusedOwner, setRefusedOwner] = useState<string>();
  const refused =
    current?.result?.allowed === false ||
    nativeErrorCode(current?.error) === "PERMISSION_DENIED";
  const granted = current?.result?.allowed === true && current.error === null;
  const denied = refused || (!!owner && refusedOwner === owner && !granted);
  useLayoutEffect(() => {
    setRefusedOwner(denied ? owner : undefined);
  }, [denied, owner]);
  useLayoutEffect(() => {
    access.update(denied, bytes);
  }, [access, denied, bytes]);
  useLayoutEffect(() => () => access.update(false, undefined), [access]);
  const allowed = props.permissionAllowed && !denied;
  return (
    <WorkspaceSendPanel
      {...props}
      permissionAllowed={allowed}
      onPreviewChange={setPreview}
      globalSendPreview={
        allowShortcut && globalSend && allowed && granted
          ? preview?.prepared
          : undefined
      }
    />
  );
}

/** 文字只订阅当前草稿，权限预览在输入停顿后才编码。保存和发送始终使用同步正文。 */
export const WorkspaceSendPanel = memo(function WorkspaceSendPanel({
  drafts,
  draftKey,
  draftName,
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
  | "draftSaveIssue"
  | "draftReview"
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
  draftName?: string;
  commandLibrary?: CommandLibrarySource;
  onPreviewChange?: (preview: SendPermissionPreview | null) => void;
}) {
  const draftsDirty = useSyncExternalStore(
    drafts.subscribe,
    drafts.isDirty,
    drafts.isDirty,
  );
  const readIssue = useCallback(
    () => drafts.saveIssue(draftKey),
    [drafts, draftKey],
  );
  const issue = useSyncExternalStore(drafts.subscribe, readIssue, readIssue);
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
  const hasDraft = draft.length > 0;
  useLayoutEffect(() => {
    if (draftName && hasDraft) drafts.rememberName(draftKey, draftName);
  }, [drafts, draftKey, draftName, hasDraft]);
  const actions = useMemo(
    () => (
      <>
        {commandLibrary && (
          <CommandLibraryButton
            key={commandLibrary.scope}
            {...commandLibrary}
            hasDraft={hasDraft}
            onUse={draftReadOnly ? undefined : applyCommand}
          />
        )}
        {draftActions}
      </>
    ),
    [applyCommand, commandLibrary, draftActions, draftReadOnly, hasDraft],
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
      draftSaveIssue={issue && props.labels[issue]}
      draftReview={{ drafts, draftKey }}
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
});
