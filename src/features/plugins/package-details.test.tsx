import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type {
  NodePackageSourceKey,
  NodePackageSummary,
} from "@serial-workbench/contracts";
import type { HostConnection } from "@/lib/host-client";
import { operation, session } from "@/features/workbench/test-fixtures";
import builtin from "../../../packages/plugin-sdk/examples/reference-chart/builtin-manifest.json";
import reference from "../../../packages/plugin-sdk/examples/reference-chart/manifest.json";
import { PackageDetails } from "./package-details";
import type { BrowserViewOpen } from "./browser-plugin-view";

const archiveSha256 = "a".repeat(64);
const receipt = {
  source: "swb.product",
  keyId: "product",
  publicKeySha256: "b".repeat(64),
};
const external: NodePackageSourceKey = {
  ...receipt,
  source: "example",
  keyId: "example",
  approved: true,
  publicKey: Array(32).fill(0) as NodePackageSourceKey["publicKey"],
};
const load = vi.fn();
const invoke = vi.fn();

vi.mock("./analysis-drafts", () => ({ useAnalysisDrafts: () => ({}) }));
vi.mock("./node-management", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./node-management")>()),
  loadNodeInstallation: () => load(),
  queryNode: async (
    _connection: unknown,
    _query: string,
    { id }: { id: string },
  ) => ({
    kind: "node_package_runtime",
    value: { id, archiveSha256, phase: "active", generation: "1" },
  }),
}));
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({ language: "en", t: (key: string) => key }),
}));
vi.mock("@/providers/host-context", () => ({
  useHost: () => ({
    state: {
      catalog: [builtin, reference].flatMap(({ contributes }) => [
        ...contributes.parsers,
        ...contributes.actions,
      ]),
      sessions: [session("bench")],
      devices: [],
    },
    invoke,
    waitForOperation: async (accepted: unknown) => accepted,
  }),
}));
vi.mock("./browser-plugin-view", () => ({
  BrowserPluginView: ({ view }: { view: BrowserViewOpen }) => (
    <div data-en={view.titles.en} data-zh={view.titles.zh}>
      {view.viewId} · {view.operationId}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function pairedDetails(
  source: typeof receipt | undefined,
  sources: NodePackageSourceKey[] = [],
  changes: Partial<NodePackageSummary> = {},
) {
  const manifest = source?.source === external.source ? reference : builtin;
  load.mockResolvedValue({ manifest, verifiedSource: source });
  const connection: Partial<HostConnection> = {
    generation: "1",
    hostTarget: { kind: "host", id: "host", hostId: "host" },
    browser: {
      closed: new AbortController().signal,
      openViewConnection: vi.fn(),
    },
  };
  render(
    <PackageDetails
      connection={connection as HostConnection}
      summary={{
        id: manifest.id,
        archiveSha256,
        enabled: true,
        executionApproved: true,
        sourceVerified: !!source,
        ...changes,
      }}
      revision="2"
      sources={sources}
      blocked={false}
      run={vi.fn()}
      confirm={vi.fn()}
    />,
  );
  await screen.findByText("plugins.declaredExtensions");
  return screen.queryByRole("button", { name: "plugins.openView" });
}

it("opens the bundled voltage chart on a paired browser without a user source or desktop file access", async () => {
  const open = await pairedDetails(receipt);
  expect(open).toBeEnabled();
  expect(screen.queryByText("plugins.exportChartCsv")).toBeNull();
  invoke.mockResolvedValue({
    ...operation("chart-run", "bench"),
    actionId: "swb.builtin.chart.sample",
    state: "running",
    dependencies: [
      { id: builtin.id, version: builtin.version, digest: archiveSha256 },
    ],
  });
  const user = userEvent.setup();
  const start = screen.getByLabelText("plugins.chartStart");
  await user.clear(start);
  await user.type(start, "17");
  expect(open).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "plugins.openView" }));
  const view = await screen.findByText("swb.builtin.chart.view · chart-run");
  expect(view).toBeVisible();
  expect(view).toHaveAttribute("data-en", builtin.displayName);
  expect(view).toHaveAttribute("data-zh", "电压图表");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith(
    {
      actionId: "swb.builtin.chart.sample",
      target: {
        kind: "session",
        hostId: "host",
        id: "bench",
        sessionId: "bench",
        sessionEpoch: "1",
      },
      params: { startEventSeq: "17", sampleCount: 3 },
      executionMode: "independent",
    },
    expect.any(AbortSignal),
  );
});

it.each([
  { sourceVerified: false },
  { executionApproved: false },
  { enabled: false },
])("keeps unavailable bundled views closed for %o", async (changes) => {
  expect(await pairedDetails(receipt, [], changes)).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
});

it("does not infer a product receipt from the built-in package ID", async () => {
  expect(await pairedDetails(undefined)).toBeNull();
});

it("rejects an external source whose approved key has changed", async () => {
  expect(
    await pairedDetails(external, [
      { ...external, publicKeySha256: "c".repeat(64) },
    ]),
  ).toBeNull();
});

it.each([true, false])(
  "requires current approval for an external chart (approved=%s)",
  async (approved) => {
    const open = await pairedDetails(external, [{ ...external, approved }]);
    if (approved) expect(open).toBeEnabled();
    else expect(open).toBeNull();
  },
);
