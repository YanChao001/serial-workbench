import {
  StrictMode,
  useState,
  type ContextType,
  type ReactElement,
} from "react";
import {
  act,
  cleanup,
  fireEvent,
  render as renderUI,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "sonner";
import type {
  WorkspaceConfigurationInspection,
  WorkspaceDocument,
  WorkspaceDocumentResult,
} from "@serial-workbench/contracts";
import {
  WorkspaceEditor,
  type WorkspaceEditorLabels,
  type WorkspaceEditorProps,
} from "./workspace-editor";
import { session } from "./test-fixtures";
import { controlLabels } from "./session-controls.test-fixtures";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import {
  UnsavedWorkContext,
  type UnsavedWork,
} from "@/providers/unsaved-work-context";

afterEach(cleanup);
function render(element: ReactElement) {
  return renderUI(element, {
    wrapper: ({ children }) => (
      <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
        {children}
      </I18nContext.Provider>
    ),
  });
}
beforeEach(() => {
  render(<Toaster />);
});
function clickFileAction(name: string) {
  const existing = screen.queryByRole("button", { name });
  if (existing) {
    fireEvent.click(existing);
    return;
  }
  fireEvent.click(screen.getByRole("button", { name: "Files" }));
  fireEvent.click(screen.getByRole("button", { name }));
}

function configurationContent() {
  if (!screen.queryByRole("textbox", { name: "Configuration content" }))
    fireEvent.click(screen.getByRole("radio", { name: "Paste JSON" }));
  return screen.getByRole("textbox", { name: "Configuration content" });
}

it("does not mark an unchanged native round-trip document dirty when JSON object keys are reordered", () => {
  const original = base();
  const { bindings, ...rest } = original.document.value;
  const value = {
    bindings,
    ...rest,
  };
  expect(JSON.stringify(value)).not.toBe(
    JSON.stringify(original.document.value),
  );
  render(
    <WorkspaceEditor
      base={original}
      value={value}
      labels={labels}
      onSave={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: labels.save })).toBeDisabled();
  expect(screen.getByRole("button", { name: labels.discard })).toBeDisabled();
});

it("rejects a configuration file beyond the attached request budget before reading it", async () => {
  const file = new File(["x".repeat(32)], "large.json");
  const read = vi.fn().mockResolvedValue("unread content");
  Object.defineProperty(file, "text", { value: read });
  const preview = vi.fn();
  const save = vi.fn();
  render(
    <WorkspaceEditor
      base={base()}
      labels={labels}
      maxImportBytes="16"
      onPreviewImport={preview}
      onSave={save}
    />,
  );
  clickFileAction(labels.import);
  fireEvent.change(
    screen.getByLabelText("Choose file", { selector: 'input[type="file"]' }),
    {
      target: { files: [file] },
    },
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "MESSAGE_TOO_LARGE",
  );
  expect(read).not.toHaveBeenCalled();
  expect(preview).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Workspace name")).toHaveValue("Bench");
});

it("keeps import out of generic save even after validation", async () => {
  let work: UnsavedWork | undefined;
  const save = vi.fn();
  render(
    <UnsavedWorkContext
      value={{
        requestLeave: async () => true,
        releaseScope: () => {},
        register: (next) => {
          work = next;
        },
        unregister: () => {},
      }}
    >
      <WorkspaceEditor
        base={base()}
        labels={labels}
        onSave={save}
        onPreviewImport={async () => ({
          ...base().document.value,
          name: "Imported",
        })}
      />
    </UnsavedWorkContext>,
  );
  clickFileAction(labels.import);
  fireEvent.change(configurationContent(), {
    target: { value: "pending envelope" },
  });
  expect(work?.dirty).toBe(true);
  expect(work?.save).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByRole("region", { name: labels.changes });
  expect(work?.label).toBe(labels.pendingImport);
  expect(work?.save).toBeUndefined();
  expect(save).not.toHaveBeenCalled();
  await act(async () => work?.discard());
  expect(work?.dirty).toBe(false);
  expect(screen.getByRole("textbox", { name: "Workspace name" })).toHaveValue(
    "Bench",
  );
  expect(save).not.toHaveBeenCalled();
});
const labels: WorkspaceEditorLabels = {
  configurationLabels: controlLabels,
  reconnect: {
    title: "Auto reconnect",
    enable: "Enable reconnect",
    initialDelay: "First delay (ms)",
    maxDelay: "Maximum delay (ms)",
    maxAttempts: "Maximum attempts",
    invalidDelay: "Use a positive delay.",
    invalidAttempts: "Use a positive attempt count.",
    delayOrder: "Maximum delay must be at least the first delay.",
    savedHint: "Applies when connecting with this saved configuration.",
  },
  defaultIcon: "Default icon",
  defaultWorkspaceName: "Default workspace",
  details: "Details",
  chooseImportFile: "Choose file",
  emptyImportFile: "No file selected",
  failure: (code) => `Failed: ${code}`,
  title: "Workspace configuration",
  workspaceName: "Workspace name",
  viewName: "View name",
  pinTab: "Pin tab",
  color: "Color",
  icon: "Icon",
  receiveMode: "Receive mode",
  sendMode: "Send mode",
  text: "Text",
  hex: "HEX",
  binding: "Device binding",
  configuration: "Connection configuration",
  baudRate: "Baud rate",
  dataBits: "Data bits",
  parity: "Parity",
  stopBits: "Stop bits",
  flowControl: "Flow control",
  readWaitMs: "Read wait (ms)",
  writeWaitMs: "Write wait (ms)",
  reconnectBackoffMs: "Reconnect backoff (ms)",
  sidebarWidth: "Sidebar width",
  panelHeight: "Panel height",
  save: "Save configuration",
  reload: "Reload saved configuration",
  discard: "Discard changes",
  clone: "Clone view",
  unavailable: "Unavailable",
  conflict: "Configuration changed. Reload to review the saved version.",
  saved: "Configuration saved",
  import: "Import configuration",
  export: "Export configuration",
  workspaceFormat: "Workspace JSON",
  importScope: "Startup variables leave imported fields unchanged.",
  importJson: "Configuration content",
  importFile: "Configuration file",
  apply: "Apply import",
  pendingImport: en["workbench.tools.pendingImport"],
  pendingImportWithEdits: en["workbench.tools.pendingImportWithEdits"],
  importReplacesDraft: en["workbench.tools.importReplacesDraft"],
  cancelImport: "Cancel import",
  changes: "Import changes",
  noView: "Select a named view",
  importUnavailable: "Document preview is unavailable",
};
function base(): WorkspaceDocumentResult {
  return {
    scope: {
      scopeId: "scope",
      target: { hostId: "host", kind: "workspace", id: "bench" },
    },
    document: {
      revision: "7",
      value: {
        name: "Bench",
        layout: { sidebarWidth: 224, panelHeight: 192 },
        captures: [],
        favoriteBindingIds: ["binding"],
        bindings: [
          {
            bindingId: "binding",
            hostId: "host",
            deviceId: "device",
            fingerprint: { transport: "virtual", evidence: "unreliable" },
            configuration: session().configuration,
            reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
          },
        ],
        views: [
          {
            id: "view",
            name: "Motor",
            color: "#2266aa",
            icon: "terminal",
            pinned: false,
            receiveMode: "text",
            sendMode: "hex",
            bindingId: "binding",
          },
        ],
      },
    },
  };
}

it("keeps incomplete widths out of saved layouts and preserves the other workspace settings", async () => {
  const original = base();
  const save = vi.fn(
    async (snapshot: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
      ...snapshot,
      document: { revision: "8", value },
    }),
  );
  render(<WorkspaceEditor base={original} labels={labels} onSave={save} />);
  fireEvent.click(screen.getByText("Field table columns"));
  const width = screen.getByLabelText("Field width (px)");
  const submit = screen.getByRole("button", { name: labels.save });
  fireEvent.click(screen.getByLabelText("Show unit"));
  for (const value of ["63", "641", "6e1", "96.5"]) {
    fireEvent.change(width, { target: { value } });
    expect(width).toHaveAttribute("aria-invalid", "true");
    expect(submit).toBeDisabled();
  }
  fireEvent.change(width, { target: { value: "64" } });
  fireEvent.change(screen.getByLabelText("Details width (px)"), {
    target: { value: "640" },
  });
  expect(save).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(submit));
  expect(save).toHaveBeenCalledWith(
    original,
    {
      ...original.document.value,
      layout: {
        ...original.document.value.layout,
        fieldColumns: { nameWidth: 64, detailsWidth: 640, hideUnit: true },
      },
    },
    expect.any(AbortSignal),
  );
  fireEvent.click(screen.getByRole("button", { name: "Reset columns" }));
  expect(width).toHaveValue("");
  expect(screen.getByLabelText("Show unit")).toBeChecked();
  await act(async () => fireEvent.click(submit));
  expect(save.mock.calls[1]?.[1].layout).toStrictEqual(
    original.document.value.layout,
  );
});

function confirmDiscard() {
  const review = screen.getByRole("dialog", {
    name: en["workbench.tools.revertTitle"],
  });
  fireEvent.click(
    within(review).getByRole("button", {
      name: en["workbench.tools.confirmRevert"],
    }),
  );
}

it("drops a stale confirmation when the controlled edit or the restore target changes", () => {
  const original = base();
  const change = vi.fn();
  const edited = { ...original.document.value, name: "First" };
  const next = { ...edited, name: "Second" };
  const remote = {
    ...original,
    document: { revision: "99", value: { ...edited, name: "Remote" } },
  };
  const content = (value: WorkspaceDocument, snapshot = original) => (
    <WorkspaceEditor
      base={snapshot}
      value={value}
      labels={labels}
      onChange={change}
    />
  );
  const view = render(content(edited));
  const open = () =>
    fireEvent.click(screen.getByRole("button", { name: labels.discard }));
  open();
  expect(screen.getByRole("dialog")).toBeVisible();
  view.rerender(content(next));
  expect(screen.queryByRole("dialog")).toBeNull();
  open();
  view.rerender(content(next, remote));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  open();
  expect(screen.getByRole("dialog")).toHaveTextContent("Remote");
  confirmDiscard();
  expect(change).toHaveBeenCalledExactlyOnceWith(remote.document.value);
});

it("discards invalid input and returns cleared column widths to automatic sizing", () => {
  const original = base();
  render(<WorkspaceEditor base={original} labels={labels} onSave={vi.fn()} />);
  fireEvent.click(screen.getByText("Field table columns"));
  const width = screen.getByLabelText("Value width (px)");
  const discard = screen.getByRole("button", { name: labels.discard });
  fireEvent.change(width, { target: { value: "5" } });
  fireEvent.click(discard);
  confirmDiscard();
  expect(width).toHaveValue("");
  expect(discard).toBeDisabled();
  fireEvent.change(width, { target: { value: "128" } });
  expect(discard).toBeEnabled();
  fireEvent.change(width, { target: { value: "" } });
  expect(discard).toBeDisabled();
});

function packageFixture() {
  const original = base();
  const workspace = original.document.value;
  workspace.views[0]!.receiveEncoding = null;
  workspace.bindings[0]!.portName = "COM5";
  const preview: WorkspaceConfigurationInspection = {
    workspaceRevision: original.document.revision,
    configuration: {
      format: "serial-workbench-configuration",
      version: 1,
      workspace,
      commands: [],
      groups: [],
      scripts: ["org.example", "org.example.motor"].map((packageId, index) => ({
        packageId,
        actionId: "org.example.motor.read",
        version: "1.2.0",
        archiveSha256: String(index + 1).repeat(64),
      })),
      credentialRefs: [
        { slot: "gateway", hostId: "other", referenceId: "opaque-ref" },
      ],
    },
    scriptStatuses: ["matched", "missing"],
  };
  return { original, preview };
}

it("previews unchanged views and disambiguates scripts before applying a package", async () => {
  const { original, preview } = packageFixture();
  const apply = vi.fn();
  const save = vi.fn();
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onPreviewImport={async () => preview}
      onApplyConfiguration={apply}
      onSave={save}
    />,
  );
  clickFileAction(labels.import);
  fireEvent.change(configurationContent(), {
    target: { value: JSON.stringify(preview.configuration) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  const summary = within(
    await screen.findByRole("region", {
      name: "Configuration package contents",
    }),
  );
  const layout = summary.getByText(/serial-workbench-configuration v1/);
  fireEvent.click(layout);
  expect(summary.getByText(/Restored sidebar width 144 px/)).toBeVisible();
  const views = summary.getByRole("list", { name: "Views" });
  expect(views).toHaveTextContent("Motor · COM5");
  expect(views).toHaveTextContent("RX Text Auto · TX HEX");
  const [first, second] = within(
    summary.getByRole("list", { name: "Script dependencies" }),
  ).getAllByRole("listitem");
  expect(first).toHaveTextContent("org.example v1.2.0");
  expect(first).toHaveTextContent("Installed and trusted");
  expect(second).toHaveTextContent("Install the signed package");
  const digest = summary.getByText("2".repeat(64));
  expect(digest).not.toBeVisible();
  fireEvent.click(
    summary.getByText("org.example.motor v1.2.0 · Package archive SHA-256"),
  );
  expect(digest).toBeVisible();
  expect(summary.getByText("1".repeat(64))).not.toBeVisible();
  expect(
    summary.getByText("Bind a credential on the current host"),
  ).toBeVisible();
  expect(summary.queryByText(/opaque-ref/)).toBeNull();
  expect(apply).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it("keeps the input but drops stale results when a dependency recheck fails", async () => {
  const { original, preview } = packageFixture();
  const json = JSON.stringify(preview.configuration, null, 2);
  const apply = vi.fn();
  let fail!: (error: Error) => void;
  const inspect = vi
    .fn()
    .mockResolvedValueOnce(preview)
    .mockImplementationOnce(
      () =>
        new Promise<WorkspaceConfigurationInspection>((_, reject) => {
          fail = reject;
        }),
    )
    .mockResolvedValueOnce({
      ...preview,
      scriptStatuses: ["matched", "matched"],
    });
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onPreviewImport={inspect}
      onApplyConfiguration={apply}
    />,
  );
  clickFileAction(labels.import);
  fireEvent.change(configurationContent(), { target: { value: json } });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByText("Install the signed package");
  const recheck = screen.getByRole("button", { name: "Recheck dependencies" });
  fireEvent.click(recheck);
  expect(inspect).toHaveBeenNthCalledWith(
    2,
    json,
    expect.any(AbortSignal),
    "configuration",
  );
  expect(recheck).toBeDisabled();
  expect(screen.getByRole("button", { name: "Apply import" })).toBeDisabled();

  await act(async () => fail(new Error("Host offline")));
  expect(screen.queryByRole("button", { name: "Apply import" })).toBeNull();
  expect(screen.queryByText("Install the signed package")).toBeNull();
  expect(configurationContent()).toHaveValue(json);

  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByRole("button", { name: "Recheck dependencies" });
  expect(screen.getAllByText("Installed and trusted")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Apply import" })).toBeEnabled();
  expect(inspect).toHaveBeenCalledTimes(3);
  expect(apply).not.toHaveBeenCalled();
});

async function selectSetting(label: string, value: string) {
  const trigger = screen.getByRole("combobox", { name: label });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const option = await screen.findByRole("option", {
    name: value,
  });
  option.focus();
  fireEvent.keyDown(option, { key: "Enter" });
}

it("saves independent encodings with the selected view through HEX mode round trips", async () => {
  const original = base();
  const onSave = vi.fn(
    async (snapshot: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
      ...snapshot,
      document: { revision: "8", value },
    }),
  );
  render(
    <WorkspaceEditor
      base={original}
      selectedViewId="view"
      labels={labels}
      onSave={onSave}
    />,
  );
  expect(
    screen.getByRole("combobox", { name: "Receive encoding" }),
  ).toHaveTextContent("UTF-8");
  expect(
    screen.getByRole("combobox", { name: "Send encoding" }),
  ).toHaveTextContent("UTF-8");
  await selectSetting("Receive encoding", "Auto detect");
  await selectSetting("Send encoding", "GBK");
  await selectSetting(labels.receiveMode, labels.hex);
  await selectSetting(labels.sendMode, labels.text);
  expect(
    screen.getByRole("combobox", { name: "Receive encoding" }),
  ).toHaveTextContent("Auto detect");
  expect(
    screen.getByRole("combobox", { name: "Send encoding" }),
  ).toHaveTextContent("GBK");
  await selectSetting(labels.receiveMode, labels.text);
  await selectSetting(labels.sendMode, labels.hex);
  fireEvent.click(screen.getByRole("button", { name: labels.save }));
  await screen.findByRole("status");
  const saved = onSave.mock.calls[0]?.[1];
  expect(saved?.views).toEqual([
    expect.objectContaining({
      id: "view",
      receiveMode: "text",
      sendMode: "hex",
      receiveEncoding: null,
      sendEncoding: "gbk",
    }),
  ]);
  expect(saved?.bindings).toEqual(original.document.value.bindings);
  expect(onSave.mock.calls[0]?.[0]).toBe(original);
});

it("adopts a clean external revision for lifecycle discard and subsequent saves", async () => {
  const original = base();
  const remote: WorkspaceDocumentResult = {
    ...original,
    document: {
      revision: "8",
      value: { ...original.document.value, name: "Updated elsewhere" },
    },
  };
  let work: UnsavedWork | undefined;
  const onSave = vi.fn(
    async (snapshot: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
      ...snapshot,
      document: { revision: "9", value },
    }),
  );
  const registry: ContextType<typeof UnsavedWorkContext> = {
    requestLeave: async () => true,
    releaseScope: () => {},
    register: (next) => {
      work = next;
    },
    unregister: () => {},
  };
  function ControlledEditor({
    snapshot,
  }: {
    snapshot: WorkspaceDocumentResult;
  }) {
    const [value, setValue] = useState<WorkspaceDocument>();
    return (
      <WorkspaceEditor
        base={snapshot}
        value={value ?? snapshot.document.value}
        labels={labels}
        onChange={setValue}
        onSave={onSave}
      />
    );
  }
  const content = (snapshot: WorkspaceDocumentResult) => (
    <UnsavedWorkContext value={registry}>
      <ControlledEditor snapshot={snapshot} />
    </UnsavedWorkContext>
  );
  const rendered = render(content(original));
  rendered.rerender(content(remote));
  await waitFor(() => expect(work?.dirty).toBe(false));
  expect(screen.getByRole("button", { name: labels.save })).toBeDisabled();
  fireEvent.change(
    screen.getByRole("textbox", { name: labels.workspaceName }),
    {
      target: { value: "Unsubmitted local edit" },
    },
  );
  await waitFor(() => expect(work?.dirty).toBe(true));
  await act(async () => work?.discard());
  expect(
    screen.getByRole("textbox", { name: labels.workspaceName }),
  ).toHaveValue("Updated elsewhere");
  fireEvent.change(
    screen.getByRole("textbox", { name: labels.workspaceName }),
    {
      target: { value: "Saved after the update" },
    },
  );
  await act(async () => work?.save?.(new AbortController().signal));
  expect(onSave).toHaveBeenCalledWith(
    remote,
    expect.objectContaining({ name: "Saved after the update" }),
    expect.any(AbortSignal),
  );
  expect(work?.dirty).toBe(false);
});

it.each(["button", "lifecycle"])(
  "restores a newer shared revision on explicit %s discard after a conflict",
  async (path) => {
    const original = base();
    const remote = base();
    remote.document.revision = "8";
    remote.document.value.name = "Updated elsewhere";
    remote.document.value.captures = [
      { hostId: "host", kind: "capture", id: "recovered", revision: "1" },
    ];
    let work: UnsavedWork | undefined;
    const registry: ContextType<typeof UnsavedWorkContext> = {
      requestLeave: async () => true,
      releaseScope: () => {},
      register: (next) => {
        work = next;
      },
      unregister: () => {},
    };
    const save = vi
      .fn<NonNullable<WorkspaceEditorProps["onSave"]>>()
      .mockRejectedValueOnce({ code: "REVISION_CONFLICT" })
      .mockImplementationOnce(async (current, value) => ({
        ...current,
        document: { revision: "9", value },
      }));
    const change = vi.fn();
    const acknowledge = vi.fn();
    const reload = vi.fn();
    const content = (snapshot: WorkspaceDocumentResult) => (
      <UnsavedWorkContext value={registry}>
        <WorkspaceEditor
          base={snapshot}
          labels={labels}
          onChange={change}
          onSave={save}
          onAcknowledged={acknowledge}
          onReload={reload}
        />
      </UnsavedWorkContext>
    );
    const view = render(content(original));
    const name = screen.getByRole("textbox", { name: labels.workspaceName });
    fireEvent.change(name, { target: { value: "Local edit" } });
    view.rerender(content(remote));
    fireEvent.click(screen.getByRole("button", { name: labels.save }));
    expect(await screen.findByRole("alert")).toHaveTextContent(labels.conflict);
    expect(save.mock.calls[0]?.[0]).toBe(original);
    expect(name).toHaveValue("Local edit");

    if (path === "button") {
      fireEvent.click(screen.getByRole("button", { name: labels.discard }));
      confirmDiscard();
    } else await act(async () => work?.discard());
    expect(name).toHaveValue("Updated elsewhere");
    expect(change).toHaveBeenLastCalledWith(remote.document.value);
    expect(work?.dirty).toBe(false);
    expect(
      screen.queryByRole("button", { name: labels.reload }),
    ).not.toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledOnce();

    fireEvent.change(name, { target: { value: "Next edit" } });
    fireEvent.click(screen.getByRole("button", { name: labels.save }));
    await waitFor(() => expect(acknowledge).toHaveBeenCalledOnce());
    expect(save.mock.calls[1]?.[0]).toBe(remote);
    expect(save.mock.calls[1]?.[1].captures).toEqual(
      remote.document.value.captures,
    );
  },
);

it("keeps a newer save receipt on discard only in its own workspace scope", async () => {
  const original = base();
  const save = vi
    .fn<NonNullable<WorkspaceEditorProps["onSave"]>>()
    .mockImplementation(async (current, value) => ({
      ...current,
      document: { revision: "8", value },
    }));
  const content = (snapshot: WorkspaceDocumentResult) => (
    <WorkspaceEditor base={snapshot} labels={labels} onSave={save} />
  );
  const view = render(content(original));
  const name = () =>
    screen.getByRole("textbox", { name: labels.workspaceName });
  fireEvent.change(name(), { target: { value: "Saved here" } });
  fireEvent.click(screen.getByRole("button", { name: labels.save }));
  await screen.findByRole("status");
  fireEvent.change(name(), { target: { value: "Another edit" } });
  fireEvent.click(screen.getByRole("button", { name: labels.discard }));
  confirmDiscard();
  expect(name()).toHaveValue("Saved here");

  const other = base();
  other.scope.target.hostId = "other-host";
  other.document.value.name = "Other bench";
  view.rerender(content(other));
  fireEvent.change(name(), { target: { value: "Other edit" } });
  fireEvent.click(screen.getByRole("button", { name: labels.discard }));
  confirmDiscard();
  expect(name()).toHaveValue("Other bench");
  expect(save).toHaveBeenCalledOnce();
});

it("uses the initial view once while allowing later view selection", async () => {
  const original = base();
  const first = original.document.value.views[0]!;
  original.document.value.views.push(
    { ...first, id: "second", name: "Second view" },
    { ...first, id: "third", name: "Third view" },
  );
  const content = (initialSelectedViewId: string) => (
    <WorkspaceEditor
      base={original}
      initialSelectedViewId={initialSelectedViewId}
      labels={labels}
    />
  );
  const rendered = render(content("second"));
  expect(screen.getByRole("textbox", { name: labels.viewName })).toHaveValue(
    "Second view",
  );
  await selectSetting(labels.viewName, "Motor");
  expect(screen.getByRole("textbox", { name: labels.viewName })).toHaveValue(
    "Motor",
  );
  rendered.rerender(content("third"));
  expect(screen.getByRole("textbox", { name: labels.viewName })).toHaveValue(
    "Motor",
  );
});

it("preserves edited fields and the original CAS revision when a newer base arrives", async () => {
  const original = base();
  const remote: WorkspaceDocumentResult = {
    ...original,
    document: {
      revision: "8",
      value: { ...original.document.value, name: "Updated elsewhere" },
    },
  };
  const onSave = vi.fn(
    async (snapshot: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
      ...snapshot,
      document: { revision: "9", value },
    }),
  );
  const content = (snapshot: WorkspaceDocumentResult) => (
    <WorkspaceEditor base={snapshot} labels={labels} onSave={onSave} />
  );
  const rendered = render(content(original));
  fireEvent.change(
    screen.getByRole("textbox", { name: labels.workspaceName }),
    {
      target: { value: "Local draft" },
    },
  );
  rendered.rerender(content(remote));
  expect(
    screen.getByRole("textbox", { name: labels.workspaceName }),
  ).toHaveValue("Local draft");
  fireEvent.click(screen.getByRole("button", { name: labels.save }));
  await screen.findByRole("status");
  expect(onSave.mock.calls[0]?.[0]).toBe(original);
  expect(onSave.mock.calls[0]?.[1].name).toBe("Local draft");
});

it("keeps a pending save and later input separate from an external revision", async () => {
  const original = base();
  const remote: WorkspaceDocumentResult = {
    ...original,
    document: {
      revision: "9",
      value: { ...original.document.value, name: "Updated elsewhere" },
    },
  };
  let finish!: (result: WorkspaceDocumentResult) => void;
  const onSave = vi
    .fn<NonNullable<WorkspaceEditorProps["onSave"]>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockRejectedValue({ code: "REVISION_CONFLICT" });
  const content = (snapshot: WorkspaceDocumentResult) => (
    <WorkspaceEditor base={snapshot} labels={labels} onSave={onSave} />
  );
  const rendered = render(content(original));
  fireEvent.change(
    screen.getByRole("textbox", { name: labels.workspaceName }),
    {
      target: { value: "Submitted draft" },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: labels.save }));
  const submitted = onSave.mock.calls[0]![1];
  const signal = onSave.mock.calls[0]?.[2];
  rendered.rerender(content(remote));
  expect(signal?.aborted).toBe(false);
  expect(
    screen.getByRole("textbox", { name: labels.workspaceName }),
  ).toHaveValue("Submitted draft");
  fireEvent.change(
    screen.getByRole("textbox", { name: labels.workspaceName }),
    {
      target: { value: "Typed while saving" },
    },
  );
  await act(async () =>
    finish({
      ...original,
      document: { revision: "8", value: submitted },
    }),
  );
  expect(
    screen.getByRole("textbox", { name: labels.workspaceName }),
  ).toHaveValue("Typed while saving");
  fireEvent.click(screen.getByRole("button", { name: labels.save }));
  await screen.findByRole("alert");
  expect(onSave.mock.calls[1]?.[0].document.revision).toBe("8");
  expect(onSave.mock.calls[1]?.[1].name).toBe("Typed while saving");
  expect(
    screen.getByRole("textbox", { name: labels.workspaceName }),
  ).toHaveValue("Typed while saving");
});

it("localizes only the placeholder of an unnamed workspace without changing the stored name", () => {
  const original = base();
  original.scope.target.id = "default";
  original.document.value.name = "";
  const onChange = vi.fn();
  const view = render(
    <WorkspaceEditor base={original} labels={labels} onChange={onChange} />,
  );
  expect(
    screen.getByRole("textbox", { name: labels.workspaceName }),
  ).toHaveValue("");
  expect(
    screen.getByRole("textbox", { name: labels.workspaceName }),
  ).toHaveAttribute("placeholder", "Default workspace");
  view.rerender(
    <WorkspaceEditor
      base={original}
      labels={{
        ...labels,
        workspaceName: "工作区名称",
        defaultWorkspaceName: "默认工作区",
      }}
      onChange={onChange}
    />,
  );
  expect(screen.getByRole("textbox", { name: "工作区名称" })).toHaveValue("");
  expect(screen.getByRole("textbox", { name: "工作区名称" })).toHaveAttribute(
    "placeholder",
    "默认工作区",
  );
  expect(onChange).not.toHaveBeenCalled();
  expect(original.document.value.name).toBe("");
});

it("preserves a custom Workspace name through language changes, import, save and export", async () => {
  const original = base();
  original.scope.target.id = "default";
  original.document.value.name = "Workspace";
  const onSave = vi.fn(
    async (snapshot: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
      ...snapshot,
      document: { revision: "8", value },
    }),
  );
  const onExport = vi.fn().mockResolvedValue(undefined);
  const onPreviewImport = vi.fn().mockResolvedValue({
    ...original.document.value,
    views: [],
  });
  const chineseLabels = {
    ...labels,
    workspaceName: "工作区名称",
    defaultWorkspaceName: "默认工作区",
  };
  const content = (localized: WorkspaceEditorLabels) => (
    <WorkspaceEditor
      base={original}
      labels={localized}
      onSave={onSave}
      onExport={onExport}
      onPreviewImport={onPreviewImport}
    />
  );
  const view = render(content(labels));
  expect(screen.getByLabelText("Workspace name")).toHaveValue("Workspace");
  view.rerender(content(chineseLabels));
  expect(screen.getByLabelText("工作区名称")).toHaveValue("Workspace");
  clickFileAction(labels.import);
  fireEvent.change(configurationContent(), {
    target: { value: "validated Workspace envelope" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByRole("region", { name: labels.changes });
  fireEvent.click(screen.getByRole("button", { name: labels.apply }));
  await screen.findByRole("status");
  expect(onSave).toHaveBeenCalledWith(
    original,
    expect.objectContaining({ name: "Workspace" }),
    expect.any(AbortSignal),
  );
  expect(screen.getByLabelText("工作区名称")).toHaveValue("Workspace");
  clickFileAction(labels.export);
  await waitFor(() =>
    expect(onExport).toHaveBeenCalledWith(
      expect.objectContaining({
        document: expect.objectContaining({
          revision: "8",
          value: expect.objectContaining({ name: "Workspace" }),
        }),
      }),
      expect.any(AbortSignal),
    ),
  );
});

it("saves edited view, connection and panel configuration with the original document revision", async () => {
  const original = base();
  const onSave = vi.fn(
    async (snapshot: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
      ...snapshot,
      document: { revision: "8", value },
    }),
  );
  render(
    <WorkspaceEditor
      base={original}
      selectedViewId="view"
      labels={labels}
      onSave={onSave}
    />,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
    target: { value: "Motor 2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Icon" }));
  fireEvent.click(screen.getByRole("button", { name: "cpu" }));
  fireEvent.click(screen.getByRole("checkbox", { name: labels.pinTab }));
  fireEvent.change(screen.getByRole("textbox", { name: "Color" }), {
    target: { value: "#3366AA" },
  });
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: "57600" },
  });
  expect(screen.queryByRole("spinbutton", { name: "Panel height" })).toBeNull();
  expect(
    screen.queryByRole("spinbutton", { name: "Sidebar width" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save configuration" }));
  await screen.findByRole("status");
  expect(onSave).toHaveBeenCalledWith(
    original,
    expect.objectContaining({
      layout: { sidebarWidth: 224, panelHeight: 192 },
      views: [
        expect.objectContaining({
          name: "Motor 2",
          pinned: true,
          icon: "cpu",
          color: "#3366AA",
        }),
      ],
      bindings: [
        expect.objectContaining({
          configuration: expect.objectContaining({ baudRate: "57600" }),
        }),
      ],
    }),
    expect.any(AbortSignal),
  );
  expect(
    screen.getByRole("button", { name: "Save configuration" }),
  ).toBeDisabled();
});
it("keeps the draft and pending save when an equivalent scope uses another JSON field order", async () => {
  const original = base();
  let finish!: (value: WorkspaceDocumentResult) => void;
  const onSave = vi.fn<NonNullable<WorkspaceEditorProps["onSave"]>>(
    () =>
      new Promise<WorkspaceDocumentResult>((resolve) => {
        finish = resolve;
      }),
  );
  const content = (value: WorkspaceDocumentResult) => (
    <WorkspaceEditor base={value} labels={labels} onSave={onSave} />
  );
  const view = render(content(original));
  fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
    target: { value: "Unsent edit" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save configuration" }));
  const reordered = {
    ...original,
    scope: {
      target: { id: "bench", kind: "workspace", hostId: "host" },
      scopeId: original.scope.scopeId,
    },
  };
  view.rerender(content(reordered));
  expect(screen.getByRole("textbox", { name: "View name" })).toHaveValue(
    "Unsent edit",
  );
  const signal = onSave.mock.calls[0]?.[2];
  expect(signal?.aborted).toBe(false);
  await act(async () =>
    finish({
      ...reordered,
      document: { revision: "8", value: onSave.mock.calls[0]![1] },
    }),
  );
  expect(
    screen.getByRole("button", { name: "Save configuration" }),
  ).toBeDisabled();
});

it("retains a conflicting draft until explicit reload and uses the reloaded revision", async () => {
  const original = base();
  const onSave = vi
    .fn()
    .mockRejectedValue({ code: "REVISION_CONFLICT", message: "Conflict" });
  const onReload = vi.fn().mockResolvedValue({
    ...original,
    document: { ...original.document, revision: "9" },
  });
  render(
    <WorkspaceEditor
      base={original}
      selectedViewId="view"
      labels={labels}
      onSave={onSave}
      onReload={onReload}
    />,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
    target: { value: "Unsent" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save configuration" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("textbox", { name: "View name" })).toHaveValue(
    "Unsent",
  );
  expect(onReload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: labels.reload }));
  const confirmation = await screen.findByRole("dialog", {
    name: labels.reload,
  });
  fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("textbox", { name: "View name" })).toHaveValue(
    "Unsent",
  );
  fireEvent.click(screen.getByRole("button", { name: labels.reload }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Discard and load" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "View name" })).toHaveValue(
      "Motor",
    ),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
    target: { value: "Revised" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save configuration" }));
  await waitFor(() =>
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        document: expect.objectContaining({ revision: "9" }),
      }),
      expect.anything(),
      expect.any(AbortSignal),
    ),
  );
});
it("dismisses a stale removal when the selected view or its draft changes", async () => {
  const original = base();
  const first = original.document.value.views[0]!;
  const value = {
    ...original.document.value,
    views: [first, { ...first, id: "second" }],
  };
  const onChange = vi.fn();
  const content = (selectedViewId: string, draft = value) => (
    <WorkspaceEditor
      base={original}
      selectedViewId={selectedViewId}
      value={draft}
      labels={labels}
      onChange={onChange}
    />
  );
  const editor = render(content(first.id));
  const open = async () => {
    fireEvent.keyDown(screen.getByRole("button", { name: "View actions" }), {
      key: "Enter",
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove view" }));
    return screen.findByRole("dialog", {
      name: en["workbench.tools.removeViewTitle"],
    });
  };
  expect(await open()).toHaveTextContent(first.name + " (1)");
  editor.rerender(content("second"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await open()).toHaveTextContent(first.name + " (2)");
  editor.rerender(
    content("second", {
      ...value,
      views: [first, { ...first, id: "second", name: "Updated" }],
    }),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it("clones complete view configuration into new identities through the controlled draft", async () => {
  const original = base();
  let latest: WorkspaceDocument = original.document.value;
  function Controlled() {
    const [value, setValue] = useState(latest);
    const [selected, setSelected] = useState("view");
    return (
      <WorkspaceEditor
        base={original}
        value={value}
        onChange={(next) => {
          latest = next;
          setValue(next);
        }}
        selectedViewId={selected}
        onSelectView={setSelected}
        labels={labels}
      />
    );
  }
  render(<Controlled />);
  fireEvent.keyDown(screen.getByRole("button", { name: "View actions" }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "Clone view" }));
  expect(latest.views).toHaveLength(2);
  expect(latest.views[1]).toEqual(
    expect.objectContaining({
      name: "Motor (2)",
      receiveMode: "text",
      sendMode: "hex",
      color: "#2266aa",
      icon: "terminal",
    }),
  );
  expect(latest.views[1]!.id).not.toBe("view");
  expect(latest.views[1]!.bindingId).not.toBe("binding");
  expect(latest.bindings[1]!.configuration).toEqual(
    original.document.value.bindings[0]!.configuration,
  );
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: "38400" },
  });
  expect(latest.bindings[0]!.configuration.baudRate).toBe(
    original.document.value.bindings[0]!.configuration.baudRate,
  );
});
it("aborts an outstanding save on unmount and ignores its late acknowledgment in StrictMode", async () => {
  let finish!: (value: WorkspaceDocumentResult) => void;
  let signal: AbortSignal | undefined;
  const onAcknowledged = vi.fn();
  const onSave = vi.fn(
    (
      _base: WorkspaceDocumentResult,
      _value: WorkspaceDocument,
      nextSignal?: AbortSignal,
    ) => {
      signal = nextSignal;
      return new Promise<WorkspaceDocumentResult>((resolve) => {
        finish = resolve;
      });
    },
  );
  const view = render(
    <StrictMode>
      <WorkspaceEditor
        base={base()}
        selectedViewId="view"
        labels={labels}
        onSave={onSave}
        onAcknowledged={onAcknowledged}
      />
    </StrictMode>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
    target: { value: "Changed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save configuration" }));
  view.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(base()));
  expect(onAcknowledged).not.toHaveBeenCalled();
});

it("releases a cancelled lifecycle save without losing the edited draft", async () => {
  let work: UnsavedWork | undefined;
  let finish!: (value: WorkspaceDocumentResult) => void;
  const original = base();
  const onSave = vi.fn(
    () =>
      new Promise<WorkspaceDocumentResult>((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <UnsavedWorkContext.Provider
      value={{
        requestLeave: async () => true,
        releaseScope: () => {},
        register: (next) => {
          work = next;
        },
        unregister: () => {},
      }}
    >
      <WorkspaceEditor
        base={original}
        selectedViewId="view"
        labels={labels}
        onSave={onSave}
      />
    </UnsavedWorkContext.Provider>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
    target: { value: "Still editing" },
  });
  expect(work?.dirty).toBe(true);
  const controller = new AbortController();
  let saving!: Promise<void>;
  act(() => {
    saving = work!.save!(controller.signal);
  });
  controller.abort();
  await act(async () => {
    finish(original);
    await expect(saving).rejects.toThrow();
  });
  expect(screen.getByRole("textbox", { name: "View name" })).toHaveValue(
    "Still editing",
  );
  expect(screen.getByRole("textbox", { name: "View name" })).toBeEnabled();
});

it("shows document import and export as unavailable when real document file callbacks are absent", () => {
  render(
    <WorkspaceEditor base={base()} selectedViewId="view" labels={labels} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Files" }));
  expect(
    screen.getByRole("button", { name: "Import configuration" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Export configuration" }),
  ).toBeDisabled();
  expect(screen.queryByText("Document preview is unavailable")).toBeNull();
});

it("exports the saved workspace only after an explicit click through the controlled file callback", async () => {
  const original = base();
  const onExport = vi.fn().mockResolvedValue(undefined);
  render(
    <WorkspaceEditor
      base={original}
      selectedViewId="view"
      labels={labels}
      onExport={onExport}
    />,
  );
  expect(onExport).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
    target: { value: "Draft stays local" },
  });
  clickFileAction("Export configuration");
  await waitFor(() =>
    expect(onExport).toHaveBeenCalledWith(original, expect.any(AbortSignal)),
  );
  expect(screen.getByRole("textbox", { name: "View name" })).toHaveValue(
    "Draft stays local",
  );
});

it("previews Host-validated JSON against the edited draft and only saves on explicit apply", async () => {
  const original = base();
  const candidate = { ...original.document.value, name: "Imported", views: [] };
  const onPreviewImport = vi.fn().mockResolvedValue(candidate);
  const onSave = vi.fn(
    async (snapshot: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
      ...snapshot,
      document: { revision: "8", value: { ...value, name: "Host receipt" } },
    }),
  );
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onSave={onSave}
      onPreviewImport={onPreviewImport}
    />,
  );
  fireEvent.change(screen.getByLabelText("Workspace name"), {
    target: { value: "Current draft" },
  });
  clickFileAction("Import configuration");
  fireEvent.change(configurationContent(), {
    target: {
      value: JSON.stringify({ formatVersion: "0.1", value: candidate }),
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByRole("region", { name: "Import changes" });
  expect(onPreviewImport).toHaveBeenCalledWith(
    JSON.stringify({ formatVersion: "0.1", value: candidate }),
    expect.any(AbortSignal),
    "workspace",
  );
  expect(screen.getByText(/Workspace JSON 0\.1/)).toHaveTextContent(
    /Startup variables leave imported fields unchanged/,
  );
  expect(screen.getAllByText("Current draft").length).toBeGreaterThan(0);
  expect(screen.getByText("Imported")).toBeInTheDocument();
  expect(screen.getByText("Removed")).toBeInTheDocument();
  expect(onSave).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Workspace name")).toHaveValue("Current draft");
  fireEvent.click(screen.getByRole("button", { name: "Apply import" }));
  await screen.findByRole("status");
  expect(onSave).toHaveBeenCalledWith(
    original,
    candidate,
    expect.any(AbortSignal),
  );
  expect(screen.getByLabelText("Workspace name")).toHaveValue("Host receipt");
});

it("cancels a validated candidate without saving or changing the local draft", async () => {
  const original = base();
  const onSave = vi.fn();
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onSave={onSave}
      onPreviewImport={async () => ({
        ...original.document.value,
        name: "Imported",
      })}
    />,
  );
  clickFileAction("Import configuration");
  fireEvent.change(configurationContent(), {
    target: { value: "{}" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByRole("region", { name: "Import changes" });
  fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
  expect(
    screen.queryByRole("region", { name: "Import changes" }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Workspace name")).toHaveValue("Bench");
  expect(onSave).not.toHaveBeenCalled();
});

it("preserves JSON, validated candidate and draft on CAS conflict and reviews against an explicit reload", async () => {
  const original = base();
  const candidate = { ...original.document.value, name: "Imported" };
  const onSave = vi
    .fn()
    .mockRejectedValueOnce({ code: "REVISION_CONFLICT", message: "Conflict" })
    .mockImplementationOnce(
      async (snapshot: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
        ...snapshot,
        document: { revision: "10", value },
      }),
    );
  const onReload = vi.fn().mockResolvedValue({
    ...original,
    document: {
      revision: "9",
      value: { ...original.document.value, name: "New saved version" },
    },
  });
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onSave={onSave}
      onReload={onReload}
      onPreviewImport={async () => candidate}
    />,
  );
  fireEvent.change(screen.getByLabelText("Workspace name"), {
    target: { value: "My draft" },
  });
  clickFileAction("Import configuration");
  fireEvent.change(configurationContent(), {
    target: { value: "original imported envelope" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByRole("region", { name: "Import changes" });
  fireEvent.click(screen.getByRole("button", { name: "Apply import" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(labels.conflict);
  expect(screen.getByRole("region", { name: "Import changes" })).toBeVisible();
  expect(screen.getByLabelText("Workspace name")).toHaveValue("My draft");
  expect(screen.getByText("Imported")).toBeInTheDocument();
  expect(onReload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: labels.reload }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Discard and load" }),
  );
  await screen.findByText("New saved version");
  expect(onSave).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Change source" }));
  expect(configurationContent()).toHaveValue("original imported envelope");
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByRole("region", { name: "Import changes" });
  fireEvent.click(screen.getByRole("button", { name: "Apply import" }));
  await screen.findByRole("status");
  expect(onSave).toHaveBeenLastCalledWith(
    expect.objectContaining({
      document: expect.objectContaining({ revision: "9" }),
    }),
    candidate,
    expect.any(AbortSignal),
  );
});

it("ignores a late preview after changing the import source and allows a new preview without waiting for the old Host call", async () => {
  const original = base();
  let finish!: (value: WorkspaceDocument) => void;
  let signal: AbortSignal | undefined;
  const onPreviewImport = vi
    .fn()
    .mockImplementationOnce((_json: string, nextSignal: AbortSignal) => {
      signal = nextSignal;
      return new Promise<WorkspaceDocument>((resolve) => {
        finish = resolve;
      });
    })
    .mockResolvedValueOnce({ ...original.document.value, name: "Newest" });
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onPreviewImport={onPreviewImport}
    />,
  );
  clickFileAction("Import configuration");
  fireEvent.change(configurationContent(), {
    target: { value: "old" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  fireEvent.click(screen.getByRole("radio", { name: /^File$/ }));
  expect(signal?.aborted).toBe(true);
  expect(screen.getByRole("button", { name: "Preview import" })).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: "Paste JSON" }));
  expect(configurationContent()).toHaveValue("old");
  fireEvent.change(configurationContent(), {
    target: { value: "new" },
  });
  expect(signal?.aborted).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByText("Newest");
  await act(async () => finish({ ...original.document.value, name: "Stale" }));
  expect(screen.queryByText("Stale", { exact: true })).not.toBeInTheDocument();
  expect(screen.getByText("Newest")).toBeInTheDocument();
});

it("reads a JSON file as text and requires the same explicit Host preview and apply", async () => {
  const original = base();
  const onPreviewImport = vi
    .fn()
    .mockResolvedValue({ ...original.document.value, name: "From file" });
  const onSave = vi.fn();
  const file = new File(["file envelope"], "workspace.json", {
    type: "application/json",
  });
  Object.defineProperty(file, "text", { value: async () => "file envelope" });
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onSave={onSave}
      onPreviewImport={onPreviewImport}
    />,
  );
  clickFileAction("Import configuration");
  fireEvent.change(
    screen.getByLabelText("Choose file", { selector: 'input[type="file"]' }),
    {
      target: { files: [file] },
    },
  );
  const preview = screen.getByRole("button", { name: "Preview import" });
  await waitFor(() => expect(preview).toBeEnabled());
  expect(
    screen.getByRole("textbox", { name: "Configuration file" }),
  ).toHaveValue("workspace.json");
  expect(onPreviewImport).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(preview);
  await screen.findByText("From file");
  expect(onPreviewImport).toHaveBeenCalledWith(
    "file envelope",
    expect.any(AbortSignal),
    "workspace",
  );
  expect(onSave).not.toHaveBeenCalled();
});

it("keeps rejected future-format input and the current draft without offering apply", async () => {
  const original = base();
  const onSave = vi.fn();
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onSave={onSave}
      onPreviewImport={async () => {
        throw {
          code: "UNSUPPORTED_FORMAT",
          message: "Future workspace format",
        };
      }}
    />,
  );
  clickFileAction("Import configuration");
  fireEvent.change(configurationContent(), {
    target: { value: "future envelope" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "UNSUPPORTED_FORMAT",
  );
  expect(configurationContent()).toHaveValue("future envelope");
  expect(screen.getByLabelText("Workspace name")).toHaveValue("Bench");
  expect(
    screen.queryByRole("button", { name: "Apply import" }),
  ).not.toBeInTheDocument();
  expect(onSave).not.toHaveBeenCalled();
});

it("aborts an import preview when the workspace target changes and ignores late results", async () => {
  const original = base();
  let finish!: (value: WorkspaceDocument) => void;
  let signal: AbortSignal | undefined;
  const onPreviewImport = (_json: string, nextSignal?: AbortSignal) => {
    signal = nextSignal;
    return new Promise<WorkspaceDocument>((resolve) => {
      finish = resolve;
    });
  };
  const view = render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onPreviewImport={onPreviewImport}
    />,
  );
  clickFileAction("Import configuration");
  fireEvent.change(configurationContent(), {
    target: { value: "old target" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  view.rerender(
    <WorkspaceEditor
      base={{
        ...original,
        scope: { ...original.scope, scopeId: "other-scope" },
        document: {
          revision: "1",
          value: { ...original.document.value, name: "Other target" },
        },
      }}
      labels={labels}
      onPreviewImport={onPreviewImport}
    />,
  );
  expect(signal?.aborted).toBe(true);
  await act(async () =>
    finish({ ...original.document.value, name: "Stale import" }),
  );
  expect(screen.getByLabelText("Workspace name")).toHaveValue("Other target");
  expect(
    screen.queryByRole("region", { name: "Import changes" }),
  ).not.toBeInTheDocument();
});

it("keeps edits made during import apply while acknowledging the actual saved document", async () => {
  const original = base();
  let finish!: (result: WorkspaceDocumentResult) => void;
  const onAcknowledged = vi.fn();
  const candidate = { ...original.document.value, name: "Imported" };
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onPreviewImport={async () => candidate}
      onAcknowledged={onAcknowledged}
      onSave={() =>
        new Promise((resolve) => {
          finish = resolve;
        })
      }
    />,
  );
  clickFileAction("Import configuration");
  fireEvent.change(configurationContent(), {
    target: { value: "envelope" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
  await screen.findByRole("region", { name: "Import changes" });
  fireEvent.click(screen.getByRole("button", { name: "Apply import" }));
  expect(screen.getByLabelText("Workspace name")).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Workspace name"), {
    target: { value: "New edit" },
  });
  const receipt = {
    ...original,
    document: { revision: "8", value: candidate },
  };
  await act(async () => finish(receipt));
  expect(onAcknowledged).toHaveBeenCalledWith(receipt);
  expect(screen.getByLabelText("Workspace name")).toHaveValue("New edit");
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Save configuration" }),
  ).toBeEnabled();
});

it("does not overwrite edits made while an explicit reload is waiting", async () => {
  const original = base();
  let finish!: (value: WorkspaceDocumentResult) => void;
  const onAcknowledged = vi.fn();
  render(
    <WorkspaceEditor
      base={original}
      labels={labels}
      onAcknowledged={onAcknowledged}
      onSave={vi.fn().mockRejectedValue({ code: "REVISION_CONFLICT" })}
      onPreviewImport={vi.fn()}
      onReload={() =>
        new Promise((resolve) => {
          finish = resolve;
        })
      }
    />,
  );
  fireEvent.change(screen.getByLabelText("Workspace name"), {
    target: { value: "Draft" },
  });
  clickFileAction(labels.import);
  expect(
    screen.queryByRole("button", { name: labels.reload }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: labels.cancelImport }));
  fireEvent.click(screen.getByRole("button", { name: labels.save }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: labels.reload }));
  fireEvent.change(screen.getByLabelText("Workspace name"), {
    target: { value: "New edit" },
  });
  await act(async () =>
    finish({
      ...original,
      document: {
        revision: "9",
        value: { ...original.document.value, name: "Loaded" },
      },
    }),
  );
  expect(screen.getByLabelText("Workspace name")).toHaveValue("New edit");
  expect(onAcknowledged).not.toHaveBeenCalled();
});

it("keeps lifecycle navigation pending when new edits arrive during its save", async () => {
  let work: UnsavedWork | undefined;
  let finish!: (value: WorkspaceDocumentResult) => void;
  const original = base();
  render(
    <UnsavedWorkContext.Provider
      value={{
        requestLeave: async () => true,
        releaseScope: () => {},
        register: (next) => {
          work = next;
        },
        unregister: () => {},
      }}
    >
      <WorkspaceEditor
        base={original}
        labels={labels}
        onSave={() =>
          new Promise((resolve) => {
            finish = resolve;
          })
        }
      />
    </UnsavedWorkContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText("Workspace name"), {
    target: { value: "Submitted" },
  });
  let saving!: Promise<void>;
  act(() => {
    saving = work!.save!(new AbortController().signal);
  });
  fireEvent.change(screen.getByLabelText("Workspace name"), {
    target: { value: "Still unsaved" },
  });
  await act(async () => {
    finish({
      ...original,
      document: {
        revision: "8",
        value: { ...original.document.value, name: "Submitted" },
      },
    });
    await expect(saving).rejects.toThrow("New changes need saving");
  });
  expect(work?.dirty).toBe(true);
  expect(screen.getByLabelText("Workspace name")).toHaveValue("Still unsaved");
});

it("does not replace newer pasted JSON when an older file read completes", async () => {
  let finish!: (value: string) => void;
  const file = new File([], "workspace.json");
  Object.defineProperty(file, "text", {
    value: () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  });
  render(
    <WorkspaceEditor
      base={base()}
      labels={labels}
      onPreviewImport={async () => base().document.value}
    />,
  );
  clickFileAction("Import configuration");
  fireEvent.change(
    screen.getByLabelText("Choose file", { selector: 'input[type="file"]' }),
    {
      target: { files: [file] },
    },
  );
  fireEvent.change(configurationContent(), {
    target: { value: "new pasted envelope" },
  });
  await act(async () => finish("old file envelope"));
  expect(configurationContent()).toHaveValue("new pasted envelope");
});
