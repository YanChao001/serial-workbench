import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaults } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { WorkspaceConfigurationExport } from "./workspace-configuration-export";

afterEach(cleanup);

const exportConfiguration = vi.fn().mockResolvedValue({ json: "preview" });
vi.mock("@/providers/host-context", () => ({
  useHost: () => ({
    connection: { attachment: { hostId: "host" } },
    exportWorkspaceConfiguration: exportConfiguration,
    inspectWorkspaceConfiguration: async () => ({
      workspaceRevision: "7",
      scriptStatuses: ["matched", "matched"],
      configuration: {
        format: "serial-workbench-configuration",
        version: 1,
        workspace: defaults.workspace,
        commands: [],
        groups: [],
        credentialRefs: [],
        scripts,
      },
    }),
  }),
}));

const actionId = "org.example.motor.read";
const packages = ["org.example", "org.example.motor"].map((id, index) => ({
  id,
  displayName: "Motor",
  version: "1.0.0",
  archiveSha256: String(index + 1).repeat(64),
  enabled: true,
  sourceVerified: true,
  executionApproved: true,
}));
const installed = vi.fn(async () => ({ revision: "1", packages }));
const scripts = packages.map(({ id, version, archiveSha256 }) => ({
  actionId,
  packageId: id,
  version,
  archiveSha256,
}));
vi.mock("@/features/plugins/node-management", () => ({
  loadInstalledPlugins: () => installed(),
  loadNodeInstallation: async (
    _connection: unknown,
    {
      id,
      archiveSha256,
    }: {
      id: string;
      archiveSha256: string;
    },
  ) => ({
    archiveSha256,
    manifest: {
      id,
      version: "1.0.0",
      contributes: { actions: [{ actionId }] },
    },
  }),
}));

async function selectBothPackages() {
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <WorkspaceConfigurationExport
        base={{
          scope: {
            scopeId: "workspace.bench",
            target: { kind: "workspace", id: "bench", hostId: "host" },
          },
          document: { revision: "7", value: defaults.workspace },
        }}
        onClose={vi.fn()}
      />
    </I18nContext.Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Choose signed scripts" }),
  );
  const picker = await screen.findByRole("combobox", {
    name: "Signed package",
  });
  for (const { id } of packages) {
    picker.focus();
    fireEvent.keyDown(picker, { key: "ArrowDown" });
    const option = await screen.findByRole("option", {
      name: `Motor · ${id} · v1.0.0`,
    });
    option.focus();
    fireEvent.keyDown(option, { key: "Enter" });
    await waitFor(() =>
      expect(picker).toHaveTextContent(`Motor · ${id} · v1.0.0`),
    );
    const checkbox = screen.getByRole("checkbox", { name: actionId });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
  }
}

it("blocks a stale export after a package refresh until the user chooses how to proceed", async () => {
  await selectBothPackages();
  installed.mockResolvedValueOnce({
    revision: "2",
    packages: [{ ...packages[0]!, archiveSha256: "b".repeat(64) }],
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Choose signed scripts" }),
  );
  const warning = await screen.findByRole("alert");
  expect(warning).toHaveTextContent("org.example, org.example.motor");
  const preview = screen.getByRole("button", {
    name: "Preview configuration package",
  });
  expect(preview).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Use saved scripts" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(preview).toBeEnabled();
});

it("keeps selections from two equally named signed packages with the same action ID", async () => {
  await selectBothPackages();
  expect(exportConfiguration).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Preview configuration package" }),
  );
  expect(exportConfiguration).toHaveBeenCalledWith(
    "bench",
    {
      workspaceRevision: "7",
      scripts,
    },
    expect.any(AbortSignal),
  );
  expect(
    await screen.findByRole("list", { name: "Script dependencies" }),
  ).toHaveTextContent("org.example.motor v1.0.0");
  expect(
    screen.getByText(/Saved panel height Automatic \(compact\)/),
  ).toBeInTheDocument();
});
