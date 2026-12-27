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

export function workspaceTabs(
  document: WorkspaceDocument | undefined,
): SessionTab[] {
  return appendCaptureTabs(
    document?.views.map((view) => ({ id: view.id, view })) ?? [],
    document?.captures.map(captureTab) ?? [],
  );
}
