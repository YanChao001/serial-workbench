import type { ObjectRef, WorkspaceDocument } from "@serial-workbench/contracts";
import type { SessionTab } from "./session-tabs";
export function captureTab(reference: ObjectRef): SessionTab {
  return {
    id:
      "capture/" +
      encodeURIComponent(
        JSON.stringify([
          reference.hostId,
          reference.kind,
          reference.id,
          reference.revision,
        ]),
      ),
    captureRef: reference,
  };
}
// 编号只属于已打开的标签。存档、授权和读取仍使用完整引用。
export function appendCaptureTabs(tabs: SessionTab[], additions: SessionTab[]) {
  if (!additions.length) return tabs;
  const visible = new Set(tabs.map((tab) => tab.id));
  let number = tabs.reduce(
    (last, tab) => Math.max(last, tab.captureNumber ?? 0),
    0,
  );
  const added: SessionTab[] = [];
  for (const tab of additions) {
    if (visible.has(tab.id)) continue;
    visible.add(tab.id);
    added.push({ ...tab, captureNumber: ++number });
  }
  return added.length ? [...tabs, ...added] : tabs;
}

// 标签按完整引用去重。可见顺序没变时沿用原关联，避免仅打开编辑器就生成草稿。
export function snapshotCaptures(
  saved: ObjectRef[],
  tabs: readonly SessionTab[],
) {
  const current = tabs.flatMap((tab) =>
    tab.captureRef && !tab.transientCapture ? [tab.captureRef] : [],
  );
  if (saved.length > current.length) {
    const ids = [
      ...new Set(saved.map((reference) => captureTab(reference).id)),
    ];
    if (
      ids.length === current.length &&
      current.every((ref, i) => ids[i] === captureTab(ref).id)
    )
      return saved;
  }
  return current;
}

export function workspaceTabs(
  document: WorkspaceDocument | undefined,
): SessionTab[] {
  return appendCaptureTabs(
    document?.views.map((view) => ({ id: view.id, view })) ?? [],
    document?.captures.map(captureTab) ?? [],
  );
}
