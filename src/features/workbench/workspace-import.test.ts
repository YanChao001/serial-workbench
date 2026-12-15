import { DEFAULT_CLIENT_PREFERENCES } from "@/lib/client-settings";
import { expect, it } from "vitest";
import type { WorkspaceDocument } from "@serial-workbench/contracts";
import { diffWorkspaceImport, panelLayoutMessage } from "./workspace-import";
import { restorePanelHeight, withPanelHeight } from "./workspace-model";

function document(): WorkspaceDocument {
  return {
    name: "Bench",
    views: [],
    bindings: [],
    favoriteBindingIds: ["old"],
    layout: { sidebarWidth: 224, panelHeight: 192 },
    captures: [{ hostId: "host", kind: "capture", id: "capture-a" }],
  };
}
it.each([184, 224])(
  "compares restored and explicitly chosen widths at %i px",
  (sidebarWidth) => {
    const legacy = document();
    legacy.layout.sidebarWidth = sidebarWidth;
    const manual = {
      ...legacy,
      layout: { ...legacy.layout, sidebarWidthCustom: true },
    };
    const current = DEFAULT_CLIENT_PREFERENCES.sidebarWidth;
    const change = { section: "layout", key: "sidebarWidth", kind: "changed" };
    expect(diffWorkspaceImport(legacy, manual)).toEqual([
      { ...change, before: current, after: sidebarWidth },
    ]);
    expect(diffWorkspaceImport(manual, legacy)).toEqual([
      { ...change, before: sidebarWidth, after: current },
    ]);
    for (const width of [184, 224, current]) {
      expect(
        diffWorkspaceImport(legacy, {
          ...legacy,
          layout: { ...legacy.layout, sidebarWidth: width },
        }),
      ).toEqual([]);
    }
    expect(legacy.layout).toEqual({ sidebarWidth, panelHeight: 192 });
  },
);
it.each([
  [300, 300],
  [100, 120],
  [400, 360],
])("compares %i px by the effective sidebar width", (width, effective) => {
  const draft = document();
  draft.layout.sidebarWidth = width;
  expect(
    diffWorkspaceImport(draft, {
      ...draft,
      layout: {
        ...draft.layout,
        sidebarWidth: effective,
        sidebarWidthCustom: true,
      },
    }),
  ).toEqual([]);
});
it("compares saved column widths and visibility without reporting implicit defaults", () => {
  const draft = document();
  const candidate = document();
  candidate.layout.fieldColumns = { hideUnit: false };
  expect(diffWorkspaceImport(draft, candidate)).toEqual([]);
  candidate.layout.fieldColumns = { hideUnit: true, valueWidth: 184 };
  expect(diffWorkspaceImport(draft, candidate)).toEqual([
    {
      section: "layout",
      key: "fieldColumns",
      kind: "changed",
      before: { hideUnit: false, hideDetails: false },
      after: { hideUnit: true, hideDetails: false, valueWidth: 184 },
    },
  ]);
  expect(withPanelHeight(candidate.layout, 270).fieldColumns).toEqual(
    candidate.layout.fieldColumns,
  );
});
it("compares sidebar docking while treating legacy layouts as left-docked", () => {
  const left = document();
  const right = document();
  right.layout.sidebarRight = false;
  expect(diffWorkspaceImport(left, right)).toEqual([]);
  right.layout.sidebarRight = true;
  const entry = { section: "layout", key: "sidebarRight", kind: "changed" };
  expect(diffWorkspaceImport(left, right)).toEqual([
    { ...entry, before: false, after: true },
  ]);
  expect(diffWorkspaceImport(right, left)).toEqual([
    { ...entry, before: true, after: false },
  ]);
  expect(withPanelHeight(right.layout, 270).sidebarRight).toBe(true);
});
it("normalizes legacy panel layout and previews docking and visibility independently", () => {
  const legacy = document();
  const candidate = document();
  candidate.layout.sendDock = "bottom";
  candidate.layout.collapsedPanel = "none";
  expect(diffWorkspaceImport(legacy, candidate)).toEqual([]);
  expect(panelLayoutMessage(legacy.layout, "sendDock")).toBe(
    "workbench.panels.bottom",
  );
  expect(panelLayoutMessage(legacy.layout, "collapsedPanel")).toBe(
    "workbench.panels.both",
  );
  candidate.layout.sendDock = "left";
  const dock = {
    section: "layout",
    key: "sendDock",
    kind: "changed",
    before: "bottom",
    after: "left",
  };
  expect(diffWorkspaceImport(legacy, candidate)).toEqual([dock]);
  candidate.layout.collapsedPanel = "receive";
  expect(diffWorkspaceImport(legacy, candidate)).toEqual([
    dock,
    {
      section: "layout",
      key: "collapsedPanel",
      kind: "changed",
      before: "none",
      after: "receive",
    },
  ]);
  expect(panelLayoutMessage(candidate.layout, "sendDock")).toBe(
    "workbench.panels.left",
  );
  expect(panelLayoutMessage(candidate.layout, "collapsedPanel")).toBe(
    "workbench.panels.collapseReceive",
  );
  candidate.layout.collapsedPanel = "send";
  expect(panelLayoutMessage(candidate.layout, "collapsedPanel")).toBe(
    "workbench.panels.collapseSend",
  );
});
it("distinguishes a compact workspace from an explicit height of 240 pixels", () => {
  const compact = document();
  compact.layout = {
    sidebarWidth: 224,
    sidebarWidthCustom: true,
    panelHeight: 240,
  };
  const explicit = {
    ...compact,
    layout: withPanelHeight(compact.layout, 239.75),
  };
  expect(restorePanelHeight(compact.layout)).toBeUndefined();
  expect(restorePanelHeight(explicit.layout)).toBe(240);
  expect(diffWorkspaceImport(compact, explicit)).toEqual([
    {
      section: "layout",
      key: "panelHeight",
      kind: "changed",
      before: undefined,
      after: 240,
    },
  ]);
  expect(withPanelHeight(explicit.layout, 244)).toEqual({
    sidebarWidth: 224,
    sidebarWidthCustom: true,
    panelHeight: 244,
  });
});

it("compares imported fields against the current draft with values and stable identities", () => {
  const draft = document();
  const candidate = {
    ...document(),
    name: "Imported",
    favoriteBindingIds: ["new"],
    layout: { sidebarWidth: 300, panelHeight: 192 },
    captures: [{ hostId: "host", kind: "capture" as const, id: "capture-b" }],
  };
  expect(diffWorkspaceImport(draft, candidate)).toEqual([
    {
      section: "name",
      key: "name",
      kind: "changed",
      before: "Bench",
      after: "Imported",
    },
    {
      section: "favoriteBindingIds",
      key: "old",
      kind: "removed",
      before: "old",
    },
    { section: "favoriteBindingIds", key: "new", kind: "added", after: "new" },
    {
      section: "favoriteBindingIds",
      key: "$order",
      kind: "changed",
      before: ["old"],
      after: ["new"],
    },
    {
      section: "layout",
      key: "sidebarWidth",
      kind: "changed",
      before: DEFAULT_CLIENT_PREFERENCES.sidebarWidth,
      after: 300,
    },
    {
      section: "captures",
      key: "host/capture/capture-a",
      kind: "removed",
      before: draft.captures[0],
    },
    {
      section: "captures",
      key: "host/capture/capture-b",
      kind: "added",
      after: candidate.captures[0],
    },
    {
      section: "captures",
      key: "$order",
      kind: "changed",
      before: ["host/capture/capture-a"],
      after: ["host/capture/capture-b"],
    },
  ]);
  expect(draft.name).toBe("Bench");
});
it("previews a dashboard-only move in its owning view", () => {
  const project = (slot: number): WorkspaceDocument => ({
    ...document(),
    views: [
      {
        id: "view",
        name: "Motor",
        color: "blue",
        icon: "terminal",
        pinned: false,
        receiveMode: "text",
        sendMode: "hex",
        bindingId: "b",
        chart: {
          format: "json",
          definition: "{}",
          fields: ["current"],
          pages: [
            {
              name: "Motor",
              widgets: [{ kind: "value", field: "current", slot }],
            },
          ],
        },
      },
    ],
  });
  const before = project(0);
  const after = project(15);
  expect(diffWorkspaceImport(before, after)).toEqual([
    {
      section: "views",
      key: "view",
      kind: "changed",
      before: before.views[0],
      after: after.views[0],
    },
  ]);
});

it("shows view and binding additions, removals and changed configuration without treating object key order as an edit", () => {
  const view = {
    id: "v",
    name: "Motor",
    color: "blue",
    icon: "terminal",
    pinned: false,
    receiveMode: "text" as const,
    sendMode: "hex" as const,
    bindingId: "b",
  };
  const draft = { ...document(), views: [view] };
  const candidate = { ...document(), views: [{ ...view, name: "Motor 2" }] };
  expect(diffWorkspaceImport(draft, candidate)).toEqual([
    {
      section: "views",
      key: "v",
      kind: "changed",
      before: view,
      after: candidate.views[0],
    },
  ]);
  expect(
    diffWorkspaceImport(document(), {
      ...document(),
      layout: { panelHeight: 192, sidebarWidth: 224 },
    }),
  ).toEqual([]);
});

it("shows stable binding changes and capture revision changes", async () => {
  const { session } = await import("./test-fixtures");
  const binding = {
    bindingId: "binding-a",
    hostId: "host",
    deviceId: "device",
    fingerprint: {
      transport: "virtual" as const,
      evidence: "unreliable" as const,
    },
    configuration: session().configuration,
    reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
  };
  const draft = {
    ...document(),
    bindings: [binding, { ...binding, bindingId: "removed" }],
  };
  const candidate = {
    ...document(),
    bindings: [
      {
        ...binding,
        configuration: { ...binding.configuration, baudRate: "57600" },
      },
      { ...binding, bindingId: "added" },
    ],
    captures: [
      {
        hostId: "host",
        kind: "capture" as const,
        id: "capture-a",
        revision: "2",
      },
    ],
  };
  expect(diffWorkspaceImport(draft, candidate)).toEqual([
    {
      section: "bindings",
      key: "binding-a",
      kind: "changed",
      before: binding,
      after: candidate.bindings[0],
    },
    {
      section: "bindings",
      key: "removed",
      kind: "removed",
      before: draft.bindings[1],
    },
    {
      section: "bindings",
      key: "added",
      kind: "added",
      after: candidate.bindings[1],
    },
    {
      section: "bindings",
      key: "$order",
      kind: "changed",
      before: ["binding-a", "removed"],
      after: ["binding-a", "added"],
    },
    {
      section: "captures",
      key: "host/capture/capture-a",
      kind: "changed",
      before: draft.captures[0],
      after: candidate.captures[0],
    },
  ]);
});

it("shows ordered view reordering as a change even when each view is unchanged", () => {
  const view = {
    id: "first",
    name: "Motor",
    color: "blue",
    icon: "terminal",
    pinned: false,
    receiveMode: "text" as const,
    sendMode: "hex" as const,
    bindingId: "binding",
  };
  const draft = { ...document(), views: [view, { ...view, id: "second" }] };
  const candidate = {
    ...document(),
    views: [draft.views[1]!, draft.views[0]!],
  };
  expect(diffWorkspaceImport(draft, candidate)).toEqual([
    {
      section: "views",
      key: "$order",
      kind: "changed",
      before: ["first", "second"],
      after: ["second", "first"],
    },
  ]);
});

it.each(["views", "bindings", "favoriteBindingIds", "captures"] as const)(
  "previews the final %s order when adding a member and reordering existing members",
  async (section) => {
    const { session } = await import("./test-fixtures");
    function ordered(ids: string[]): WorkspaceDocument {
      const value = document();
      if (section === "views")
        value.views = ids.map((id) => ({
          id,
          name: id,
          color: "blue",
          icon: "terminal",
          pinned: false,
          receiveMode: "text",
          sendMode: "hex",
          bindingId: id,
        }));
      if (section === "bindings")
        value.bindings = ids.map((bindingId) => ({
          bindingId,
          hostId: "host",
          deviceId: "device",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          configuration: session().configuration,
          reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
        }));
      if (section === "favoriteBindingIds") value.favoriteBindingIds = ids;
      if (section === "captures")
        value.captures = ids.map((id) => ({
          hostId: "host",
          kind: "capture",
          id,
        }));
      return value;
    }
    const changes = diffWorkspaceImport(
      ordered(["a", "b"]),
      ordered(["b", "a", "c"]),
    );
    expect
      .soft(
        changes.find(
          (change) => change.section === section && change.key === "$order",
        ),
      )
      .toEqual({
        section,
        key: "$order",
        kind: "changed",
        before:
          section === "captures"
            ? ["host/capture/a", "host/capture/b"]
            : ["a", "b"],
        after:
          section === "captures"
            ? ["host/capture/b", "host/capture/a", "host/capture/c"]
            : ["b", "a", "c"],
      });
    expect(
      changes.find(
        (change) => change.section === section && change.kind === "added",
      )?.key,
    ).toBe(section === "captures" ? "host/capture/c" : "c");
    const removed = diffWorkspaceImport(
      ordered(["a", "b", "c"]),
      ordered(["c", "a"]),
    );
    expect(
      removed.find(
        (change) => change.section === section && change.key === "$order",
      ),
    ).toEqual({
      section,
      key: "$order",
      kind: "changed",
      before:
        section === "captures"
          ? ["host/capture/a", "host/capture/b", "host/capture/c"]
          : ["a", "b", "c"],
      after:
        section === "captures"
          ? ["host/capture/c", "host/capture/a"]
          : ["c", "a"],
    });
    expect(
      removed.find(
        (change) => change.section === section && change.kind === "removed",
      )?.key,
    ).toBe(section === "captures" ? "host/capture/b" : "b");
  },
);
