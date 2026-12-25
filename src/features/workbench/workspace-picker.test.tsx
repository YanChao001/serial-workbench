import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Toaster, toast } from "sonner";
import type { ComponentProps } from "react";
import {
  defaults,
  type WorkspaceDocumentResult,
  type WorkspaceDocument,
} from "@serial-workbench/contracts";
import { I18nContext } from "@/providers/i18n-context";
import { createTranslator } from "@/i18n/translate";
import { en } from "@/i18n/en";
import { WorkspacePicker } from "./workspace-picker";
const i18n = { language: "en" as const, t: createTranslator(en) };
afterEach(() => {
  cleanup();
  toast.dismiss();
});
const base: WorkspaceDocumentResult = {
  scope: {
    scopeId: "workspace:original",
    target: { hostId: "host", kind: "workspace", id: "original" },
  },
  document: {
    revision: "7",
    value: { ...defaults.workspace, name: "Original" },
  },
};
function fixture(
  options: Partial<Omit<ComponentProps<typeof WorkspacePicker>, "host">> = {},
) {
  const host = {
    state: { status: "ready" as const },
    listWorkspaces: vi.fn().mockResolvedValue({ workspaces: [] }),
    saveWorkspace: vi
      .fn()
      .mockImplementation(
        async (base: WorkspaceDocumentResult, value: WorkspaceDocument) => ({
          ...base,
          document: { revision: "1", value },
        }),
      ),
    loadWorkspace: vi.fn().mockImplementation(async (id: string) => ({
      ...base,
      scope: { ...base.scope, target: { ...base.scope.target, id } },
    })),
  };
  const props = {
    host,
    base,
    value: base.document.value,
    beforeReplace: vi.fn().mockResolvedValue(true),
    onLoaded: vi.fn(),
    onCopySaved: vi.fn(),
    onBusyChange: vi.fn(),
    ...options,
  };
  const content = (snapshot = props.base) => (
    <I18nContext value={i18n}>
      <Toaster />
      <WorkspacePicker
        {...props}
        base={snapshot}
        renderEditor={(saveAs) => saveAs(false)}
      />
    </I18nContext>
  );
  const view = render(content());
  return {
    ...props,
    view,
    replace: (snapshot: WorkspaceDocumentResult) =>
      view.rerender(content(snapshot)),
  };
}
function openWorkspaceActions() {
  fireEvent.click(screen.getByRole("button", { name: "Workspace actions" }));
}
async function createForm(label: string, name: string) {
  if (label === "New workspace") openWorkspaceActions();
  fireEvent.click(screen.getByRole("button", { name: label }));
  const popover = await screen.findByRole("dialog", { name: label });
  fireEvent.change(
    within(popover).getByRole("textbox", { name: "Workspace name" }),
    { target: { value: name } },
  );
  return popover;
}
it.each(["New workspace", "Save copy"])(
  "keeps %s open for IME keys and held keys until a fresh Escape",
  async (action) => {
    const f = fixture();
    const popover = await createForm(action, "测试台");
    const field = within(popover).getByRole("textbox", {
      name: "Workspace name",
    });
    field.focus();
    for (const marker of [
      { isComposing: true },
      { keyCode: 229 },
      { repeat: true },
    ]) {
      expect(fireEvent.keyDown(field, { key: "Enter", ...marker })).toBe(false);
      fireEvent.keyDown(field, { key: "Escape", ...marker });
      expect(field).toHaveFocus();
      expect(field).toHaveValue("测试台");
    }
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true);
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(popover).not.toBeInTheDocument());
    expect(f.host.saveWorkspace).not.toHaveBeenCalled();
    expect(f.host.loadWorkspace).not.toHaveBeenCalled();
  },
);

it("distinguishes workspaces with the same name without renaming their documents", async () => {
  const f = fixture();
  f.host.listWorkspaces.mockResolvedValue({
    workspaces: [
      { scope: base.scope, name: "Original", revision: "7" },
      {
        scope: {
          ...base.scope,
          target: { ...base.scope.target, id: "another" },
        },
        name: "Original",
        revision: "1",
      },
    ],
  });
  const picker = screen.getByRole("combobox", { name: "Choose workspace" });
  await waitFor(() => expect(picker).toHaveAttribute("aria-busy", "false"));
  fireEvent.click(picker);
  await waitFor(() => expect(f.host.listWorkspaces).toHaveBeenCalledTimes(2));
  expect(
    await screen.findByRole("option", { name: "Original (1)" }),
  ).toBeVisible();
  expect(screen.getByRole("option", { name: "Original (2)" })).toBeVisible();
  expect(f.host.saveWorkspace).not.toHaveBeenCalled();
});
async function reviewDeletion() {
  openWorkspaceActions();
  fireEvent.click(screen.getByRole("button", { name: "Delete workspace" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Delete workspace",
  });
  return {
    dialog,
    cancel: within(dialog).getByRole("button", { name: "Cancel" }),
    submit: within(dialog).getByRole("button", { name: "Delete workspace" }),
  };
}

it("requires a fresh activation on the current workspace revision", async () => {
  const f = fixture();
  const { dialog, submit, cancel } = await reviewDeletion();
  expect(cancel).toHaveFocus();
  for (const marker of [
    { repeat: true },
    { isComposing: true },
    { keyCode: 229 },
  ]) {
    expect(fireEvent.keyDown(submit, { key: "Enter", ...marker })).toBe(false);
  }
  f.replace({ ...base, document: { ...base.document, revision: "8" } });
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(f.beforeReplace).not.toHaveBeenCalled();
  expect(f.host.saveWorkspace).not.toHaveBeenCalled();
});

it("does not archive the same local id on another Host during leave negotiation", async () => {
  let resolve!: (ok: boolean) => void;
  const f = fixture({
    beforeReplace: () =>
      new Promise((done) => {
        resolve = done;
      }),
  });
  const { submit, cancel } = await reviewDeletion();
  fireEvent.click(submit);
  expect(submit).toBeDisabled();
  expect(cancel).toBeDisabled();
  f.replace({
    ...base,
    scope: {
      ...base.scope,
      target: { ...base.scope.target, hostId: "another-host" },
    },
  });
  await act(async () => resolve(true));
  expect(f.host.saveWorkspace).not.toHaveBeenCalled();
  expect(f.host.loadWorkspace).not.toHaveBeenCalled();
  expect(f.onLoaded).not.toHaveBeenCalled();
});

it.each([true, false])(
  "checks a new revision after leave negotiation (matches the edit %s)",
  async (matches) => {
    let resolve!: (ok: boolean) => void;
    const draft = { ...base.document.value, name: "My edit" };
    const f = fixture({
      value: draft,
      beforeReplace: () =>
        new Promise((done) => {
          resolve = done;
        }),
    });
    const { submit } = await reviewDeletion();
    fireEvent.click(submit);
    const next = {
      ...base,
      document: {
        revision: "8",
        value: matches
          ? structuredClone(draft)
          : { ...draft, name: "Other edit" },
      },
    };
    f.replace(next);
    await act(async () => resolve(true));
    if (matches) {
      expect(f.host.saveWorkspace).toHaveBeenCalledExactlyOnceWith(
        next,
        { ...draft, archived: true },
        expect.any(AbortSignal),
      );
      expect(f.host.loadWorkspace).toHaveBeenCalledOnce();
    } else {
      expect(f.host.saveWorkspace).not.toHaveBeenCalled();
      expect(f.host.loadWorkspace).not.toHaveBeenCalled();
      expect(await screen.findByRole("alert")).toBeVisible();
    }
  },
);

it("deletes only after leave negotiation, archives the current revision and selects the default workspace", async () => {
  const f = fixture();
  openWorkspaceActions();
  fireEvent.click(screen.getByRole("button", { name: "Delete workspace" }));
  const confirmation = await screen.findByRole("dialog", {
    name: "Delete workspace",
  });
  expect(f.host.saveWorkspace).not.toHaveBeenCalled();
  fireEvent.click(
    within(confirmation).getByRole("button", { name: "Delete workspace" }),
  );
  await waitFor(() =>
    expect(f.host.loadWorkspace).toHaveBeenCalledWith(
      "default",
      expect.any(AbortSignal),
    ),
  );
  expect(f.beforeReplace).toHaveBeenCalledOnce();
  expect(f.host.saveWorkspace).toHaveBeenCalledWith(
    base,
    { ...base.document.value, archived: true },
    expect.any(AbortSignal),
  );
  expect(f.onLoaded).toHaveBeenLastCalledWith(
    expect.objectContaining({
      scope: expect.objectContaining({
        target: expect.objectContaining({ id: "default" }),
      }),
    }),
  );
});
it("keeps the current workspace when deletion negotiation is cancelled or the archive conflicts", async () => {
  const f = fixture({ beforeReplace: vi.fn().mockResolvedValue(false) });
  openWorkspaceActions();
  fireEvent.click(screen.getByRole("button", { name: "Delete workspace" }));
  const confirmation = await screen.findByRole("dialog", {
    name: "Delete workspace",
  });
  fireEvent.click(
    within(confirmation).getByRole("button", { name: "Delete workspace" }),
  );
  await waitFor(() => expect(f.beforeReplace).toHaveBeenCalledOnce());
  expect(f.host.saveWorkspace).not.toHaveBeenCalled();
  expect(f.host.loadWorkspace).not.toHaveBeenCalled();
});
it("creates a named empty document at revision zero and selects it only after saving", async () => {
  const f = fixture();
  const form = await createForm("New workspace", "  Bench A  ");
  fireEvent.click(within(form).getByRole("button", { name: "Create" }));
  await waitFor(() => expect(f.onLoaded).toHaveBeenCalledOnce());
  expect(f.host.saveWorkspace).toHaveBeenCalledWith(
    expect.objectContaining({
      scope: expect.objectContaining({
        target: expect.objectContaining({
          hostId: "host",
          kind: "workspace",
          id: expect.not.stringMatching(/^original$/),
        }),
      }),
      document: expect.objectContaining({ revision: "0" }),
    }),
    { ...defaults.workspace, name: "Bench A" },
    expect.any(AbortSignal),
  );
  expect(f.beforeReplace).toHaveBeenCalledOnce();
  expect(f.onCopySaved).not.toHaveBeenCalled();
});
it("saves unsaved editor changes as a separate copy without saving or discarding the original first", async () => {
  const f = fixture({
    value: { ...base.document.value, name: "Unsaved edit" },
  });
  const form = await createForm("Save copy", "Copied bench");
  fireEvent.click(within(form).getByRole("button", { name: "Save copy" }));
  await waitFor(() => expect(f.onLoaded).toHaveBeenCalledOnce());
  expect(f.host.saveWorkspace).toHaveBeenCalledWith(
    expect.objectContaining({
      document: expect.objectContaining({ revision: "0" }),
    }),
    expect.objectContaining({ name: "Copied bench" }),
    expect.any(AbortSignal),
  );
  expect(f.beforeReplace).not.toHaveBeenCalled();
  expect(f.onCopySaved).toHaveBeenCalledOnce();
});
it("keeps the original draft when creation fails and does not load a nonexistent workspace", async () => {
  const f = fixture();
  f.host.saveWorkspace.mockRejectedValue({ code: "STORAGE_UNAVAILABLE" });
  const form = await createForm("Save copy", "Failed copy");
  fireEvent.click(within(form).getByRole("button", { name: "Save copy" }));
  await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  expect(f.host.loadWorkspace).not.toHaveBeenCalled();
  expect(f.onCopySaved).not.toHaveBeenCalled();
  expect(
    within(form).getByRole("textbox", { name: "Workspace name" }),
  ).toHaveValue("Failed copy");
});
it("allows the current editor to save during leave negotiation and honors cancellation", async () => {
  let answer!: (allowed: boolean) => void;
  const beforeReplace = vi.fn().mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
  );
  const f = fixture({ beforeReplace });
  const form = await createForm("New workspace", "Other bench");
  fireEvent.click(within(form).getByRole("button", { name: "Create" }));
  await waitFor(() => expect(beforeReplace).toHaveBeenCalledOnce());
  expect(f.onBusyChange).not.toHaveBeenCalledWith(true);
  await act(async () => answer(false));
  expect(f.host.saveWorkspace).not.toHaveBeenCalled();
});
it("loads subsequent directory pages and refreshes without reading workspace documents", async () => {
  const f = fixture();
  f.host.listWorkspaces
    .mockResolvedValueOnce({
      workspaces: [{ scope: base.scope, name: "First", revision: "1" }],
      nextCursor: "next-page",
    })
    .mockResolvedValueOnce({
      workspaces: [
        {
          scope: {
            ...base.scope,
            target: { ...base.scope.target, id: "other" },
          },
          name: "Second",
          revision: "2",
        },
      ],
    });
  const picker = screen.getByRole("combobox", { name: "Choose workspace" });
  await waitFor(() => expect(picker).toHaveAttribute("aria-busy", "false"));
  fireEvent.click(picker);
  await waitFor(() => expect(picker).toHaveAttribute("aria-busy", "false"));
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
  openWorkspaceActions();
  fireEvent.click(
    await screen.findByRole("button", { name: "More workspaces" }),
  );
  await waitFor(() =>
    expect(f.host.listWorkspaces).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      "next-page",
    ),
  );
  expect(f.host.loadWorkspace).not.toHaveBeenCalled();
});

it("clears a directory error after a successful retry", async () => {
  const f = fixture();
  f.host.listWorkspaces.mockRejectedValueOnce({ code: "HOST_UNAVAILABLE" });
  const picker = screen.getByRole("combobox", { name: "Choose workspace" });
  await waitFor(() => expect(picker).toHaveAttribute("aria-busy", "false"));
  fireEvent.click(picker);
  expect(await screen.findByRole("alert")).toBeVisible();
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });

  openWorkspaceActions();
  fireEvent.click(screen.getByRole("button", { name: "Retry workspace list" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(f.host.listWorkspaces).toHaveBeenCalledTimes(3);
  openWorkspaceActions();
  expect(
    screen.queryByRole("button", { name: "Retry workspace list" }),
  ).toBeNull();
});
