import type { WorkspaceDocument } from "@serial-workbench/contracts";
import { restorePanelHeight, sameJsonValue } from "./workspace-model";

/** 仅选择 Host 查询，文件内容和版本继续由 Host 校验。 */
export function isWorkspaceConfiguration(json: string): boolean {
  try {
    const value: unknown = JSON.parse(json);
    return (
      typeof value === "object" &&
      value !== null &&
      "format" in value &&
      value.format === "serial-workbench-configuration"
    );
  } catch {
    // 普通导入查询会返回统一的格式错误。
    return false;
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
    draft.layout.sidebarWidth,
    candidate.layout.sidebarWidth,
  );
  compare(
    "layout",
    "panelHeight",
    restorePanelHeight(draft.layout),
    restorePanelHeight(candidate.layout),
  );
  collection(
    "captures",
    draft.captures,
    candidate.captures,
    (capture) => `${capture.hostId}/${capture.kind}/${capture.id}`,
  );
  return changes;
}
