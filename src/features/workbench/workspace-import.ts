import type { WorkspaceDocument } from "@serial-workbench/contracts";
import {
  restorePanelHeight,
  sameJsonValue,
  workspaceSidebarWidth,
} from "./workspace-model";

/** 只用于查询分流和预览显示，格式与内容均由 Host 校验。 */
export function workspaceImportHeader(json: string): {
  kind: "workspace" | "configuration";
  version?: string;
} {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value === "object" && value !== null) {
      if (
        "format" in value &&
        value.format === "serial-workbench-configuration"
      )
        return { kind: "configuration" };
      if ("formatVersion" in value && typeof value.formatVersion === "string")
        return { kind: "workspace", version: value.formatVersion };
    }
  } catch {
    // 由普通文档查询返回统一格式错误。
  }
  return { kind: "workspace" };
}

function panelLayout({
  sendDock = "bottom",
  collapsedPanel = "none",
}: WorkspaceDocument["layout"]) {
  return { sendDock, collapsedPanel };
}

export function panelLayoutMessage(
  layout: WorkspaceDocument["layout"],
  field: "sendDock" | "collapsedPanel",
) {
  const { sendDock, collapsedPanel } = panelLayout(layout);
  if (field === "sendDock") return `workbench.panels.${sendDock}` as const;
  switch (collapsedPanel) {
    case "receive":
      return "workbench.panels.collapseReceive";
    case "send":
      return "workbench.panels.collapseSend";
    case "none":
      return "workbench.panels.both";
  }
}

export type WorkspaceImportChange = {
  section: Exclude<keyof WorkspaceDocument, "archived">;
  key: string;
  kind: "added" | "removed" | "changed";
  before?: unknown;
  after?: unknown;
};

/** 候选已由 Host 校验；这里只比较草稿与候选，不解析或验证导入格式。 */
export function diffWorkspaceImport(
  draft: WorkspaceDocument,
  candidate: WorkspaceDocument,
): WorkspaceImportChange[] {
  const changes: WorkspaceImportChange[] = [];
  function compare(
    section: Exclude<keyof WorkspaceDocument, "archived">,
    key: string,
    before: unknown,
    after: unknown,
  ) {
    if (!sameJsonValue(before, after))
      changes.push({ section, key, kind: "changed", before, after });
  }
  function collection<T>(
    section: Exclude<keyof WorkspaceDocument, "archived">,
    before: T[],
    after: T[],
    identity: (value: T) => string,
  ) {
    const previous = new Map(before.map((value) => [identity(value), value]));
    const next = new Map(after.map((value) => [identity(value), value]));
    for (const [key, value] of previous) {
      if (!next.has(key))
        changes.push({ section, key, kind: "removed", before: value });
      else compare(section, key, value, next.get(key));
    }
    for (const [key, value] of next)
      if (!previous.has(key))
        changes.push({ section, key, kind: "added", after: value });
    compare(section, "$order", before.map(identity), after.map(identity));
  }
  compare("name", "name", draft.name, candidate.name);
  collection("views", draft.views, candidate.views, (view) => view.id);
  collection(
    "bindings",
    draft.bindings,
    candidate.bindings,
    (binding) => binding.bindingId,
  );
  collection(
    "favoriteBindingIds",
    draft.favoriteBindingIds,
    candidate.favoriteBindingIds,
    (id) => id,
  );
  compare(
    "layout",
    "sidebarWidth",
    workspaceSidebarWidth(draft.layout),
    workspaceSidebarWidth(candidate.layout),
  );
  compare(
    "layout",
    "sidebarRight",
    draft.layout.sidebarRight ?? false,
    candidate.layout.sidebarRight ?? false,
  );
  compare(
    "layout",
    "panelHeight",
    restorePanelHeight(draft.layout),
    restorePanelHeight(candidate.layout),
  );
  const currentPanels = panelLayout(draft.layout);
  const nextPanels = panelLayout(candidate.layout);
  for (const key of ["sendDock", "collapsedPanel"] as const)
    compare("layout", key, currentPanels[key], nextPanels[key]);
  function columns({ layout }: WorkspaceDocument) {
    const {
      hideUnit = false,
      hideDetails = false,
      ...widths
    } = layout.fieldColumns ?? {};
    return { ...widths, hideUnit, hideDetails };
  }
  compare("layout", "fieldColumns", columns(draft), columns(candidate));
  collection(
    "captures",
    draft.captures,
    candidate.captures,
    (capture) => `${capture.hostId}/${capture.kind}/${capture.id}`,
  );
  return changes;
}
