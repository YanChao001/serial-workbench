import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HostRequestError } from "@serial-workbench/host-client";
import { afterEach, expect, it, vi } from "vitest";
import type { NodePackageView } from "@serial-workbench/contracts";
import type { HostConnection } from "@/lib/host-client";
import { operation, session } from "@/features/workbench/test-fixtures";
import type { BrowserViewOpen } from "./browser-plugin-view";
import { PluginViewLauncher } from "./plugin-view-launcher";

import chartManifest from "../../../packages/plugin-sdk/examples/reference-chart/manifest.json";

let language = "en";
let samplingSchema: unknown;
let withdrawn: string | undefined;
afterEach(() => {
  language = "en";
  withdrawn = undefined;
  samplingSchema = undefined;
  cleanup();
  vi.resetAllMocks();
  sessions = [session("first"), session("second")];
  devices = [];
});

const packageId = "swb.reference.chart";
const archiveSha256 = "a".repeat(64);
const actionId = "swb.reference.chart.sample";
const exportCsv = "swb.reference.chart.exportCsv";
const openNative = vi.fn();
const saveChart = vi.fn();
const invoke = vi.fn();
const checkAction =
  vi.fn<
    (request: unknown, signal: AbortSignal) => Promise<{ allowed: boolean }>
  >();
const waitForOperation = vi.fn((accepted: unknown, _signal: AbortSignal) =>
  Promise.resolve(accepted),
);
let sessions = [session("first"), session("second")];
let devices: { deviceId: string; hostId: string; systemName: string }[] = [];

vi.mock("@/lib/tauri", () => ({
  hostOpenNodeView: (...args: unknown[]) => openNative(...args),
  hostSaveChartArtifact: (...args: unknown[]) => saveChart(...args),
}));
vi.mock("@/providers/host-context", () => ({
  useHost: () => ({
    state: {
      catalog: [
        { actionId, targetKinds: ["session"], inputSchema: samplingSchema },
        {
          actionId: exportCsv,
          inputSchema: samplingSchema,
          targetKinds: ["session"],
          outputSchema: { "x-swb-file-result": "text/csv" },
        },
      ].filter((item) => item.actionId !== withdrawn),
      sessions,
      devices,
    },
    invoke,
    checkAction,
    waitForOperation,
  }),
}));
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({
    language,
    t: (key: string, params?: { view?: string; action?: string }) =>
      params === undefined ? key : `${key} ${params.action ?? params.view}`,
  }),
}));
vi.mock("./browser-plugin-view", () => ({
  BrowserPluginView: ({
    view,
    onClose,
  }: {
    view: BrowserViewOpen;
    onClose: () => void;
  }) => <button onClick={onClose}>Close {view.operationId}</button>,
}));

function sample(id: string, epoch = "1") {
  return {
    ...operation(`sampling-${id}-${epoch}`, id),
    actionId,
    target: {
      kind: "session",
      hostId: "host",
      id,
      sessionId: id,
      sessionEpoch: epoch,
    },
    state: "running",
    dependencies: [{ id: packageId, version: "0.1.0", digest: archiveSha256 }],
  };
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function mountChart(
  platform: "browser" | "desktop" = "browser",
  views: NodePackageView[] = [
    { id: "chart", actionId, feed: "derived", stateScopes: [] },
  ],
) {
  const connection = {
    generation: "1",
    hostTarget: { kind: "host", hostId: "host", id: "host" },
    browser:
      platform === "desktop"
        ? undefined
        : {
            closed: new AbortController().signal,
            openViewConnection: vi.fn(),
          },
  } satisfies Partial<HostConnection>;
  const user = userEvent.setup();
  const chart = (generation = "1") => (
    <PluginViewLauncher
      key={generation}
      generation={generation}
      connection={connection as unknown as HostConnection}
      packageId={packageId}
      displayName="Reference Chart"
      archiveSha256={archiveSha256}
      views={views}
    />
  );
  const { rerender, unmount } = render(chart());
  const open = () =>
    screen.getAllByRole("button", {
      name: /^plugins\.(open(View|NamedView)|stopWaiting|resumeWaiting)/,
    })[0]!;
  async function choose(id: string) {
    await user.click(screen.getByRole("combobox"));
    await user.click(
      screen.getByRole("option", {
        name: `device · ${id} / 1`,
      }),
    );
  }
  return {
    user,
    open,
    choose,
    rerender: (generation?: string) => rerender(chart(generation)),
    unmount,
  };
}

it("never redirects a pending Space press to a reconnected device", async () => {
  sessions = [session("first")];
  const { user, open, rerender } = mountChart("desktop");
  open().focus();
  await user.keyboard("[Space>]");
  sessions = [{ ...session("first"), sessionEpoch: "2" }];
  rerender();
  expect(open()).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "plugins.exportChartCsv" }),
  ).toBeDisabled();
  expect(screen.getByRole("combobox")).toHaveFocus();
  expect(screen.getByRole("combobox")).toHaveAccessibleDescription(
    "plugins.viewSessionChanged",
  );
  await user.keyboard("[/Space]");
  expect(invoke).not.toHaveBeenCalled();
  expect(openNative).not.toHaveBeenCalled();
  expect(saveChart).not.toHaveBeenCalled();
});

it("does not infer a choice when two connections become one", () => {
  const { open, rerender } = mountChart();
  sessions = [session("second")];
  rerender();
  expect(open()).toBeDisabled();
  expect(screen.getByRole("combobox")).toHaveTextContent(
    "plugins.selectViewSession",
  );
});

it("retains a view's identity when another action disappears", async () => {
  sessions = [session("first")];
  invoke.mockResolvedValue(sample("first"));
  const { user, rerender } = mountChart("desktop", [
    { id: packageId + ".voltage", actionId: exportCsv, stateScopes: [] },
    { id: packageId + ".current", actionId, feed: "derived", stateScopes: [] },
  ]);
  const current = screen.getByRole("button", {
    name: "plugins.openNamedView current",
  });
  current.focus();
  withdrawn = exportCsv;
  rerender();
  expect(current).toHaveFocus();
  expect(current).toHaveAccessibleName("plugins.openNamedView current");
  await user.keyboard("{Enter}");
  expect(openNative).toHaveBeenCalledWith(
    "1",
    "sampling-first-1",
    packageId + ".current",
    expect.objectContaining({
      titles: expect.objectContaining({
        en: expect.stringContaining("current"),
        zh: expect.stringContaining("current"),
      }),
    }),
  );
});

it("opens a native view in the language selected while waiting for its feed", async () => {
  sessions = [session("first")];
  const waiting = gate();
  invoke.mockResolvedValue(sample("first"));
  waitForOperation.mockImplementationOnce((accepted) =>
    waiting.promise.then(() => accepted),
  );
  const { user, open, rerender } = mountChart("desktop");
  await user.click(open());
  expect(waitForOperation).toHaveBeenCalledTimes(1);
  language = "zh";
  rerender();
  await act(async () => waiting.release());
  expect(openNative).toHaveBeenCalledTimes(1);
  expect(openNative).toHaveBeenCalledWith(
    "1",
    "sampling-first-1",
    "chart",
    expect.objectContaining({ locale: "zh" }),
  );
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("keeps the original launcher usable when a second session joins an implicit selection", async () => {
  sessions = [session("first")];
  invoke.mockResolvedValue(sample("first"));
  const { user, open, rerender } = mountChart();
  await user.click(open());
  const close = await screen.findByRole("button", {
    name: "Close sampling-first-1",
  });
  sessions = [session("second"), session("first")];
  rerender();
  await user.click(close);
  expect(screen.getByRole("combobox")).toHaveTextContent("device · first / 1");
  expect(open()).toBeEnabled();
  open().focus();
  expect(open()).toHaveFocus();
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("keeps same-name sources distinguishable through reordering and directory loss", async () => {
  devices = ["lab-a", "lab-b"].map((deviceId) => ({
    deviceId,
    hostId: "host",
    systemName: "Bench",
  }));
  sessions = sessions.map((s, i) => ({ ...s, deviceId: devices[i]!.deviceId }));
  const { user, open, rerender } = mountChart();
  const select = screen.getByRole("combobox");
  await user.click(select);
  expect(
    screen.getByRole("option", { name: "Bench · lab-a · first / 1" }),
  ).toBeVisible();
  await user.click(
    screen.getByRole("option", { name: "Bench · lab-b · second / 1" }),
  );
  sessions = [...sessions].reverse();
  devices = [...devices].reverse();
  rerender();
  expect(select).toHaveTextContent("Bench · lab-b · second / 1");
  devices = [];
  rerender();
  expect(select).toHaveTextContent("lab-b · second / 1");
  invoke.mockResolvedValue(sample("second"));
  await user.click(open());
  expect(invoke.mock.calls[0]?.[0].target).toMatchObject({
    sessionId: "second",
    sessionEpoch: "1",
  });
});

it("pins the edited window when a peer opens and requires a choice after replacement", async () => {
  samplingSchema = chartManifest.contributes.parsers[0]!.inputSchema;
  sessions = [session("first")];
  const { user, open, rerender } = mountChart();
  const start = screen.getByLabelText("plugins.chartStart");
  await user.clear(start);
  await user.type(start, "91");
  sessions = [session("second"), session("first")];
  rerender();
  expect(start).toHaveValue("91");
  expect(open()).toBeEnabled();
  fireEvent.compositionStart(start);
  fireEvent.change(start, { target: { value: "919" } });
  sessions = [session("second")];
  rerender();
  expect(open()).toBeDisabled();
  expect(start).not.toBeInTheDocument();
  expect(screen.getByLabelText("plugins.chartStart")).toBeDisabled();
  expect(screen.getByRole("combobox")).toHaveFocus();
  sessions = [{ ...session("first"), sessionEpoch: "2" }];
  rerender();
  expect(open()).toBeDisabled();
  await user.click(screen.getByRole("combobox"));
  await user.click(screen.getByRole("option", { name: "device · first / 2" }));
  fireEvent.compositionEnd(start, { data: "919" });
  expect(screen.getByLabelText("plugins.chartStart")).toHaveValue("1");
  expect(open()).toBeEnabled();
  expect(invoke).not.toHaveBeenCalled();
});

it("uses the declared sample window, validates it and reuses only identical requests", async () => {
  samplingSchema = chartManifest.contributes.parsers[0]!.inputSchema;
  sessions = [session("first")];
  invoke.mockResolvedValue(sample("first"));
  checkAction.mockResolvedValue({ allowed: true });
  const { user, open, rerender } = mountChart();
  const start = screen.getByLabelText("plugins.chartStart");
  const count = screen.getByLabelText("plugins.chartCount");
  expect(start).toHaveValue("1");
  expect(count).toHaveValue("3");
  for (const invalid of ["0", "01", "18446744073709551616"]) {
    await user.clear(start);
    await user.type(start, invalid);
    expect(open()).toBeDisabled();
    expect(start).toHaveAccessibleDescription("plugins.chartStartError");
  }
  await user.clear(start);
  await user.type(start, "9007199254740993");
  await user.clear(count);
  await user.type(count, "129");
  expect(open()).toBeDisabled();
  expect(count).toHaveAttribute("aria-invalid", "true");
  expect(count).toHaveAccessibleDescription("plugins.chartCountError");
  expect(start).not.toHaveAccessibleDescription();
  expect(invoke).not.toHaveBeenCalled();
  await user.clear(count);
  await user.type(count, "128");
  const launch = async () => {
    await user.click(open());
    await user.click(
      await screen.findByRole("button", { name: "Close sampling-first-1" }),
    );
  };
  await launch();
  await launch();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0]?.[0].params).toEqual({
    startEventSeq: "9007199254740993",
    sampleCount: 128,
  });
  await user.clear(count);
  await user.type(count, "4");
  await launch();
  await user.clear(start);
  await user.type(start, "11");
  await launch();
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(invoke.mock.calls[2]?.[0].params).toEqual({
    startEventSeq: "11",
    sampleCount: 4,
  });
  sessions = [{ ...session("first"), sessionEpoch: "2" }];
  rerender();
  expect(screen.getByLabelText("plugins.chartStart")).toHaveValue("1");
  expect(screen.getByLabelText("plugins.chartCount")).toHaveValue("3");
});

it("leaves unrelated derived views on their original empty parameters", async () => {
  sessions = [session("first")];
  invoke.mockResolvedValue(sample("first"));
  const { user, open } = mountChart();
  expect(screen.queryByLabelText("plugins.chartStart")).toBeNull();
  await user.click(open());
  expect(invoke.mock.calls[0]?.[0].params).toEqual({});
});

it.each(["allowed", "retired"])(
  "ignores a late %s feed check after session replacement",
  async (outcome) => {
    sessions = [session("first")];
    invoke.mockResolvedValue(sample("first"));
    const access = gate();
    checkAction.mockReturnValue(
      access.promise.then(() => {
        if (outcome === "retired")
          throw new HostRequestError({
            code: "NOT_FOUND",
            message: "Retired",
            retryable: false,
          });
        return { allowed: true };
      }),
    );
    const { user, open, rerender } = mountChart();
    await user.click(open());
    await user.click(
      await screen.findByRole("button", { name: "Close sampling-first-1" }),
    );
    await user.click(open());
    expect(checkAction).toHaveBeenCalledTimes(1);
    sessions = [{ ...session("first"), sessionEpoch: "2" }];
    rerender();
    await act(async () => access.release());
    expect(
      screen.queryByRole("button", { name: "Close sampling-first-1" }),
    ).not.toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(checkAction.mock.calls[0]?.[1].aborted).toBe(true);
    expect(open()).toBeDisabled();
    await user.click(screen.getByRole("combobox"));
    await user.click(
      screen.getByRole("option", { name: "device · first / 2" }),
    );
    invoke.mockResolvedValue(sample("first", "2"));
    await user.click(open());
    expect(
      await screen.findByRole("button", { name: "Close sampling-first-2" }),
    ).toBeVisible();
  },
);

it("retires only the old session's view after a new epoch opens", async () => {
  invoke.mockResolvedValue(sample("first"));
  const { user, open, choose, rerender } = mountChart();
  await choose("first");
  await user.click(open());
  const view = await screen.findByRole("button", {
    name: "Close sampling-first-1",
  });
  sessions = [session("first"), { ...session("second"), sessionEpoch: "2" }];
  rerender();
  expect(view).toBeVisible();
  expect(screen.getByRole("combobox")).toHaveTextContent("device · first / 1");
  sessions = sessions.map((item) => ({ ...item, sessionEpoch: "2" }));
  rerender();
  expect(view).not.toBeInTheDocument();
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("keeps the new waiter owned when the old sampling operation finishes late", async () => {
  sessions = [session("first")];
  const oldWait = gate();
  const newWait = gate();
  invoke
    .mockResolvedValueOnce(sample("first"))
    .mockResolvedValueOnce(sample("first", "2"));
  waitForOperation
    .mockImplementationOnce((accepted) => oldWait.promise.then(() => accepted))
    .mockImplementationOnce((accepted) => newWait.promise.then(() => accepted));
  const { user, open, rerender, unmount } = mountChart();
  await user.click(open());
  sessions = [{ ...session("first"), sessionEpoch: "2" }];
  rerender();
  expect(waitForOperation.mock.calls[0]?.[1].aborted).toBe(true);
  expect(open()).toBeDisabled();
  await user.click(screen.getByRole("combobox"));
  await user.click(screen.getByRole("option", { name: "device · first / 2" }));
  expect(open()).toBeEnabled();
  await user.click(open());
  await act(async () => oldWait.release());
  expect(open()).toHaveAttribute("aria-disabled", "true");
  await user.click(open());
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(
    screen.queryByRole("button", { name: "Close sampling-first-1" }),
  ).not.toBeInTheDocument();
  expect(waitForOperation.mock.calls[1]?.[1].aborted).toBe(false);
  unmount();
  expect(waitForOperation.mock.calls[1]?.[1].aborted).toBe(true);
  await act(async () => newWait.release());
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("reuses each open session's chart after switching and after transient view pressure", async () => {
  invoke.mockImplementation(({ target }: { target: { id: string } }) =>
    Promise.resolve(sample(target.id)),
  );
  checkAction.mockResolvedValue({ allowed: true });
  const { user, open, choose } = mountChart();
  await choose("first");
  await user.click(open());
  await user.click(
    await screen.findByRole("button", { name: "Close sampling-first-1" }),
  );
  await choose("second");
  await user.click(open());
  await user.click(
    await screen.findByRole("button", { name: "Close sampling-second-1" }),
  );
  await choose("first");

  checkAction.mockRejectedValueOnce(
    new HostRequestError({
      code: "HOST_BUSY",
      message: "No free view slot",
      retryable: true,
    }),
  );
  await user.click(open());
  await waitFor(() => expect(checkAction).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(open()).toBeEnabled());
  await user.click(open());
  await expect(
    screen.findByRole("button", { name: "Close sampling-first-1" }),
  ).resolves.toBeVisible();
  expect(invoke).toHaveBeenCalledTimes(2);
});

function mountExport() {
  samplingSchema = chartManifest.contributes.actions.find(
    (item) => item.actionId === exportCsv,
  )!.inputSchema;
  invoke.mockClear();
  invoke.mockResolvedValue({
    ...operation("exported-csv", "second"),
    state: "succeeded",
    dependencies: [{ id: packageId, version: "0.1.5", digest: archiveSha256 }],
  });
  saveChart.mockResolvedValue(true);
  const connection = {
    generation: "3",
    hostTarget: { kind: "host", hostId: "host", id: "host" },
  } satisfies Partial<HostConnection>;
  const user = userEvent.setup();
  render(
    <PluginViewLauncher
      generation="1"
      connection={connection as HostConnection}
      packageId={packageId}
      displayName="Reference Chart"
      archiveSha256={archiveSha256}
      views={[]}
    />,
  );
  return {
    save: () =>
      screen.getByRole("button", {
        name: /^plugins\.(exportChartCsv|stopWaiting|resumeWaiting)/,
      }),
    user,
  };
}

it("saves the settled CSV artifact from the selected session without opening a chart view", async () => {
  const { user, save } = mountExport();
  expect(save()).toBeDisabled();
  await user.click(screen.getByRole("combobox"));
  await user.click(screen.getByRole("option", { name: "device · second / 1" }));
  const start = screen.getByLabelText("plugins.chartStart");
  await user.clear(start);
  expect(save()).toBeDisabled();
  fireEvent.compositionStart(start);
  fireEvent.change(start, { target: { value: "22" } });
  expect(save()).toBeDisabled();
  fireEvent.click(save());
  expect(invoke).not.toHaveBeenCalled();
  expect(saveChart).not.toHaveBeenCalled();
  fireEvent.change(start, { target: { value: "11" } });
  fireEvent.compositionEnd(start, { data: "11" });
  expect(save()).toBeEnabled();
  await user.click(save());
  await expect(screen.findByRole("status")).resolves.toHaveTextContent(
    "plugins.chartSaved",
  );
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith(
    expect.objectContaining({
      actionId: exportCsv,
      params: { startEventSeq: "11", sampleCount: 3 },
      target: expect.objectContaining({
        sessionId: "second",
        sessionEpoch: "1",
      }),
      executionMode: "independent",
    }),
    expect.any(AbortSignal),
  );
  expect(saveChart).toHaveBeenCalledExactlyOnceWith("3", "exported-csv");
  expect(
    screen.queryByRole("button", { name: "plugins.exportChartSvg" }),
  ).not.toBeInTheDocument();
});

it("does not restore a withdrawn view when its action returns to the same session", async () => {
  sessions = [session("first")];
  invoke
    .mockResolvedValueOnce(sample("first"))
    .mockResolvedValueOnce({ ...sample("first"), operationId: "reopened" });
  checkAction.mockResolvedValue({ allowed: true });
  const { user, open, rerender } = mountChart();
  await user.click(open());
  const view = await screen.findByRole("button", {
    name: "Close sampling-first-1",
  });
  withdrawn = exportCsv;
  rerender();
  expect(view).toBeVisible();
  withdrawn = actionId;
  rerender();
  expect(view).not.toBeInTheDocument();
  withdrawn = undefined;
  rerender();
  expect(
    screen.queryByRole("button", { name: "Close sampling-first-1" }),
  ).toBeNull();
  await user.click(screen.getByRole("button", { name: "plugins.openView" }));
  await screen.findByRole("button", { name: "Close reopened" });
  expect(checkAction).not.toHaveBeenCalled();
});

it("discards an in-flight launch when its action leaves and returns to the catalog", async () => {
  sessions = [session("first")];
  invoke.mockResolvedValue(sample("first"));
  const pending = gate();
  waitForOperation.mockImplementationOnce((accepted) =>
    pending.promise.then(() => accepted),
  );
  const { user, open, rerender } = mountChart();
  await user.click(open());
  withdrawn = actionId;
  rerender();
  withdrawn = undefined;
  rerender();
  await act(async () => pending.release());
  expect(waitForOperation.mock.calls[0]?.[1].aborted).toBe(true);
  expect(
    screen.queryByRole("button", { name: "Close sampling-first-1" }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: "plugins.openView" }),
  ).toBeEnabled();
});

it("starts fresh after the same chart archive restarts in a new generation", async () => {
  sessions = [session("first")];
  invoke
    .mockResolvedValueOnce(sample("first"))
    .mockResolvedValueOnce({ ...sample("first"), operationId: "new-run" });
  checkAction.mockResolvedValue({ allowed: true });
  const { user, open, rerender } = mountChart();
  await user.click(open());
  await user.click(
    await screen.findByRole("button", { name: "Close sampling-first-1" }),
  );
  rerender("2");
  await user.click(screen.getByRole("button", { name: "plugins.openView" }));
  expect(invoke).toHaveBeenCalledTimes(2);
  await screen.findByRole("button", { name: "Close new-run" });
});

it("resumes a queued view by its original receipt without losing the selected session", async () => {
  sessions = [session("first")];
  const queued = { ...sample("first"), state: "queued" };
  const slow = gate();
  invoke.mockResolvedValue(queued);
  waitForOperation
    .mockImplementationOnce(() => slow.promise.then(() => sample("first")))
    .mockResolvedValueOnce(sample("first"));
  const { user, open, rerender } = mountChart();
  await user.click(open());
  expect(open()).toHaveTextContent("plugins.stopWaiting");
  sessions = [session("second"), session("first")];
  rerender();
  await user.click(open());
  expect(waitForOperation.mock.calls[0]![1].aborted).toBe(true);
  expect(open()).toHaveTextContent("plugins.resumeWaiting");
  expect(screen.getByRole("combobox")).toHaveTextContent("device · first / 1");
  await act(async () => slow.release());
  expect(screen.queryByText("Close sampling-first-1")).toBeNull();
  await user.click(open());
  expect(invoke).toHaveBeenCalledOnce();
  expect(waitForOperation.mock.calls[1]![0]).toBe(queued);
  expect(waitForOperation.mock.calls[1]![1].aborted).toBe(false);
  expect(await screen.findByText("Close sampling-first-1")).toBeVisible();
});

it("does not export again when a held stop button returns to CSV export", async () => {
  const { user, save } = mountExport();
  const accepted = { ...sample("second"), actionId: exportCsv };
  const slow = gate();
  invoke.mockResolvedValue(accepted);
  waitForOperation.mockImplementationOnce(() =>
    slow.promise.then(() => ({ ...accepted, state: "succeeded" })),
  );
  await user.click(screen.getByRole("combobox"));
  await user.click(screen.getByRole("option", { name: "device · second / 1" }));
  await user.click(save());
  const stop = save();
  expect(stop).toHaveTextContent("plugins.stopWaiting");
  await user.pointer({ target: stop, keys: "[MouseLeft>]" });
  await act(async () => slow.release());
  expect(save()).toHaveTextContent("plugins.exportChartCsv");
  expect(save()).toHaveFocus();
  await user.pointer({ target: save(), keys: "[/MouseLeft]" });
  expect(invoke).toHaveBeenCalledOnce();
  expect(saveChart).toHaveBeenCalledExactlyOnceWith("3", accepted.operationId);
});

it("never saves after stopping until the matching export is explicitly resumed", async () => {
  const { user, save } = mountExport();
  const accepted = { ...sample("second"), actionId: exportCsv };
  const slow = gate();
  invoke.mockResolvedValue(accepted);
  const done = { ...accepted, state: "succeeded" };
  waitForOperation
    .mockImplementationOnce(() => slow.promise.then(() => done))
    .mockResolvedValueOnce(done);
  await user.click(screen.getByRole("combobox"));
  await user.click(screen.getByRole("option", { name: "device · second / 1" }));
  await user.click(save());
  expect(save()).toHaveTextContent("plugins.stopWaiting");
  await user.click(save());
  await act(async () => slow.release());
  expect(saveChart).not.toHaveBeenCalled();
  expect(save()).toHaveTextContent("plugins.resumeWaiting");
  const count = screen.getByLabelText("plugins.chartCount");
  fireEvent.compositionStart(count);
  fireEvent.change(count, { target: { value: "8" } });
  expect(save()).toHaveTextContent("plugins.resumeWaiting");
  expect(save()).toBeDisabled();
  fireEvent.click(save());
  expect(invoke).toHaveBeenCalledOnce();
  expect(waitForOperation).toHaveBeenCalledOnce();
  fireEvent.change(count, { target: { value: "3" } });
  fireEvent.compositionEnd(count, { data: "3" });
  expect(save()).toBeEnabled();
  expect(save()).toHaveTextContent("plugins.resumeWaiting");
  await user.clear(count);
  await user.type(count, "4");
  expect(save()).toHaveTextContent("plugins.exportChartCsv");
  await user.clear(count);
  await user.type(count, "3");
  expect(save()).toHaveTextContent("plugins.resumeWaiting");
  await user.click(save());
  expect(invoke).toHaveBeenCalledOnce();
  expect(saveChart).toHaveBeenCalledExactlyOnceWith("3", accepted.operationId);
});

it("forgets a stopped receipt when its action is withdrawn and restored", async () => {
  sessions = [session("first")];
  const queued = { ...sample("first"), state: "queued" };
  const slow = gate();
  invoke.mockResolvedValueOnce(queued).mockResolvedValueOnce(sample("first"));
  waitForOperation.mockImplementationOnce(() =>
    slow.promise.then(() => sample("first")),
  );
  const { user, open, rerender } = mountChart();
  await user.click(open());
  await user.click(open());
  expect(open()).toHaveTextContent("plugins.resumeWaiting");
  withdrawn = actionId;
  rerender();
  withdrawn = undefined;
  rerender();
  await act(async () => slow.release());
  await user.click(screen.getByRole("button", { name: "plugins.openView" }));
  expect(invoke).toHaveBeenCalledTimes(2);
});

it.each(["generation", "epoch", "permission", "failed"])(
  "retires the receipt after a %s change without reopening the view",
  async (change) => {
    sessions = [session("first")];
    const queued = { ...sample("first"), state: "queued" };
    const slow = gate();
    invoke.mockResolvedValue(queued);
    waitForOperation.mockImplementationOnce(() =>
      slow.promise.then(() => sample("first")),
    );
    const { user, open, rerender } = mountChart();
    await user.click(open());
    await user.click(open());
    expect(open()).toHaveTextContent("plugins.resumeWaiting");
    if (change === "generation") rerender("2");
    else if (change === "epoch") {
      sessions = [{ ...session("first"), sessionEpoch: "2" }];
      rerender();
    } else {
      waitForOperation.mockRejectedValueOnce(
        change === "failed"
          ? { operationState: "failed" }
          : { code: "PERMISSION_DENIED" },
      );
      await user.click(open());
    }
    await act(async () => slow.release());
    expect(
      screen.getByRole("button", { name: "plugins.openView" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Close sampling-first-1")).toBeNull();
    expect(invoke).toHaveBeenCalledOnce();
  },
);

it("rechecks the same queued operation after a transient read failure", async () => {
  sessions = [session("first")];
  const queued = { ...sample("first"), state: "queued" };
  invoke.mockResolvedValueOnce(queued);
  waitForOperation
    .mockRejectedValueOnce({ code: "HOST_BUSY" })
    .mockResolvedValueOnce(sample("first"));
  const { user, open } = mountChart();
  await user.click(open());
  expect(open()).toHaveTextContent("plugins.resumeWaiting");
  await user.click(open());
  expect(await screen.findByText("Close sampling-first-1")).toBeVisible();
  expect(waitForOperation.mock.calls[1]![0]).toBe(queued);
  expect(invoke).toHaveBeenCalledOnce();
});
