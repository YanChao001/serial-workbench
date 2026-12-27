import type {
  CommandDraft,
  LineEnding,
  TerminalMode,
  TextEncoding,
} from "@serial-workbench/contracts";

import { nativeErrorCode } from "@/lib/native-error";
import {
  CLIENT_DRAFT_MAX_COUNT,
  clientDraftIssue,
} from "@/lib/client-settings";
import type { DraftSelection } from "./send-draft-editor-model";

type DraftPosition = { selection: DraftSelection; top: number; left: number };
export type DraftOwner = { drafts: DraftStore; draftKey: string };

type Drafts = Readonly<Record<string, string>>;

type DraftCommand = {
  application: symbol;
  fromFrame?: boolean;
  mode: TerminalMode;
  encoding: TextEncoding;
  lineEnding?: LineEnding;
};
/** 仅随本次编辑保留，包括尚未通过 HEX 校验的用户输入。 */
export type DraftEnding = {
  kind: LineEnding["kind"];
  /** 未编辑时沿用全局自定义字节，空串表示已手动清空。 */
  customHex?: string;
};
type DraftOptions = { command?: DraftCommand; ending?: DraftEnding };
type DraftUpdate = Drafts | ((current: Drafts) => Drafts);

export function sameDrafts(left: Drafts, right: Drafts) {
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => left[key] === right[key])
  );
}

/** 每个工作台独立持有；正文同步更新，订阅者只在自己的快照变化时重绘。 */
export function createDraftStore(initial: Drafts) {
  let current: Drafts = { ...initial };
  let saved: Drafts = current;
  let dirty = false;
  let pendingSaves = 0;
  let capacityFailure = false;
  let count = 0;
  // 仅为本次窗口内的草稿提供来源提示，仍按原键保存正文。
  const names = new Map<string, string>();
  const positions = new Map<string, DraftPosition>();
  const options = new Map<string, DraftOptions>();
  const listeners = new Set<() => void>();
  // 窗口内的草稿整体保存。逐键输入只检查当前正文，批量替换和身份迁移重建索引。
  const issues = new Map<
    string,
    NonNullable<ReturnType<typeof clientDraftIssue>>
  >();
  const check = (key: string) => {
    const issue = clientDraftIssue(current[key]!);
    if (issue) issues.set(key, issue);
    else issues.delete(key);
  };
  const recheck = () => {
    issues.clear();
    const keys = Object.keys(current);
    count = keys.length;
    for (const key of names.keys())
      if (!Object.hasOwn(current, key)) names.delete(key);
    keys.forEach(check);
  };
  recheck();
  const publish = (changedKey?: string) => {
    if (changedKey !== undefined) check(changedKey);
    // 已知当前键与保存值不同就无需扫描其他视图。撤销到原值时仍要核对整份快照。
    dirty =
      pendingSaves > 0 ||
      (changedKey !== undefined && current[changedKey] !== saved[changedKey]) ||
      !sameDrafts(current, saved);
    if (!dirty) capacityFailure = false;
    for (const listener of listeners) listener();
  };
  const writeText = (key: string, value: string) => {
    if (!Object.hasOwn(current, key)) count++;
    positions.delete(key);
    current = { ...current, [key]: value };
    publish(key);
  };
  const replace = (next: Drafts) => {
    for (const key of positions.keys()) {
      if (next[key] !== current[key]) positions.delete(key);
    }
    for (const key of options.keys()) {
      if (next[key] !== current[key]) options.delete(key);
    }
    current = { ...next };
    recheck();
  };
  const update = (value: DraftUpdate) => {
    const next = typeof value === "function" ? value(current) : value;
    if (sameDrafts(current, next)) return;
    replace(next);
    publish();
  };
  const reidentify = (transform: (drafts: Drafts) => Drafts) => {
    // 身份认领分别保留当前正文与已保存正文；两次变换都成功后才提交并通知。
    const nextCurrent = transform(current);
    const nextSaved = transform(saved);
    const currentChanged = !sameDrafts(current, nextCurrent);
    const savedChanged = !sameDrafts(saved, nextSaved);
    if (!currentChanged && !savedChanged) return;
    if (currentChanged) replace(nextCurrent);
    if (savedChanged) saved = { ...nextSaved };
    publish();
  };
  const loadDraft = (
    key: string,
    command: Pick<CommandDraft, "mode" | "encoding" | "lineEnding" | "body"> & {
      fromFrame?: boolean;
    },
  ) => {
    const application = Symbol();
    options.set(key, {
      ...options.get(key),
      command: {
        application,
        fromFrame: command.fromFrame,
        mode: command.mode,
        encoding: command.encoding,
        lineEnding: command.lineEnding ?? undefined,
      },
    });
    writeText(key, command.body);
    return application;
  };
  return {
    snapshot: () => current,
    get: (key: string) => (Object.hasOwn(current, key) ? current[key]! : ""),
    isDirty: () => dirty,
    capacityFailure: () => capacityFailure,
    // 切换视图时旧编辑器可能晚于正文替换卸载。只记原稿坐标，不触发保存或重绘。
    rememberPosition(key: string, body: string, position: DraftPosition) {
      if (body && current[key] === body) positions.set(key, position);
    },
    position: (key: string) => positions.get(key),
    rememberName(key: string, name: string) {
      if (Object.hasOwn(current, key)) names.set(key, name);
    },
    name: (key: string) => names.get(key),
    saveIssue(key?: string) {
      if (count > CLIENT_DRAFT_MAX_COUNT) return "draftSaveCount";
      if (!issues.size) return;
      if (key === undefined) return issues.values().next().value;
      return issues.get(key) ?? "draftSaveOther";
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    restoreSaved: (drafts: Drafts) => {
      options.clear();
      names.clear();
      positions.clear();
      current = { ...drafts };
      recheck();
      saved = current;
      publish();
    },
    update,
    reidentify,
    change: (key: string, value: string) => {
      if (Object.hasOwn(current, key) && current[key] === value) return;
      writeText(key, value);
    },
    getOptions: (key: string) => options.get(key),
    getCommand: (key: string) => options.get(key)?.command,
    changeEnding: (key: string, ending: DraftEnding) => {
      const command = options.get(key)?.command;
      options.set(key, {
        ending,
        command: command?.lineEnding
          ? { ...command, lineEnding: undefined }
          : command,
      });
      publish();
    },
    useCommand: (key: string, command: CommandDraft) => {
      loadDraft(key, command);
    },
    loadFrame: (key: string, body: string, encoding: TextEncoding) => {
      if (!body || (Object.hasOwn(current, key) && current[key])) return;
      return loadDraft(key, {
        fromFrame: true,
        body,
        mode: "hex",
        encoding,
        lineEnding: { kind: "none" },
      });
    },
    editCommandOptions: (
      key: string,
      patch: Partial<Pick<DraftCommand, "mode" | "encoding" | "lineEnding">>,
    ) => {
      const value = options.get(key);
      if (!value?.command) return;
      options.set(key, { ...value, command: { ...value.command, ...patch } });
      publish();
    },
    clear: (key: string) => {
      const ending = options.get(key)?.ending;
      if (ending) options.set(key, { ending });
      else options.delete(key);
      writeText(key, "");
    },
    claimUnconnected: (key: string) => {
      if (Object.hasOwn(current, key)) return;
      const source = options.get("unconnected");
      if (Object.hasOwn(current, "unconnected")) {
        const { unconnected, ...rest } = current;
        positions.delete("unconnected");
        current = { ...rest, [key]: unconnected! };
        recheck();
      } else if (!source || options.has(key)) return;
      if (source) {
        options.delete("unconnected");
        options.set(key, source);
      }
      publish();
    },
    // 取消退出只结束等待。回执前即使撤销到旧稿，也不能让新一轮退出跳过询问。
    async trackSave(submitted: Drafts, receipt: Promise<void>) {
      pendingSaves++;
      if (!dirty) publish();
      try {
        await receipt;
        saved = submitted;
        capacityFailure = false;
      } catch (error) {
        // 原生文件包含其他窗口，容量由实际回执判定。旧稿失败不能覆盖新稿的状态。
        if (
          nativeErrorCode(error) === "INPUT_TOO_LONG" &&
          sameDrafts(submitted, current)
        )
          capacityFailure = true;
        throw error;
      } finally {
        pendingSaves--;
        publish();
      }
    },
    discard: () => update(saved),
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;
