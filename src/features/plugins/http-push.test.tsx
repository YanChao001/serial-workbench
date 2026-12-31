import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { operation, session, txItem } from "@/features/workbench/test-fixtures";
import type { HostContextValue } from "@/providers/host-context";
import HttpPush from "./http-push";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { readAnalysisReport } from "./analysis-report";
import { sha256Hex } from "@/lib/sha256";

import {
  httpPushAction,
  httpPreviewAction,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";

vi.mock("./analysis-report", () => ({ readAnalysisReport: vi.fn() }));
vi.mock("@/lib/sha256", () => ({ sha256Hex: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ isTauri: vi.fn(), saveTextExport: vi.fn() }));
let sessions = [session("first")];
const rawRequest = vi.fn();
let instanceEpoch = "1";
const invoke = vi.fn();
const waitForOperation = vi.fn();
function mockConnection() {
  return {
    attachment: {
      hostId: "host",
      get instanceEpoch() {
        return instanceEpoch;
      },
      limits: { maxBatchBytes: "65536" },
    },
    buildQuery: vi.fn(),
    transport: { rawRequest },
  };
}
let connection = mockConnection();
let watchActions: HostContextValue["watchActions"] | undefined;
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("@/providers/host-context", () => ({
  useHost: () => ({
    watchActions,
    connection,
    invoke,
    waitForOperation,
    state: {
      sessions,
      devices: [],
      catalog: [httpPushAction, httpPreviewAction].map((actionId) => ({
        actionId,
        targetKinds: ["session"],
      })),
    },
  }),
}));
afterEach(() => {
  cleanup();
  instanceEpoch = "1";
  connection = mockConnection();
  watchActions = undefined;
  vi.resetAllMocks();
  sessions = [session("first")];
});
it("checks only the selected event and clears pending recovery on Host or package replacement", async () => {
  const panel = (digest = "a") => (
    <HttpPush generation="1" hostId="host" archiveSha256={digest.repeat(64)} />
  );
  const { rerender } = render(panel());
  const check = screen.getByRole("button", { name: "httpPush.checkStart" });
  const item = txItem("tx_intent");
  if (item.kind !== "source") throw new Error("missing event");
  const read = (sessionId: string) => ({
    ok: true,
    result: {
      kind: "stream_read",
      value: {
        events: [{ ...item.event, sessionId }],
        nextEventSeq: "2",
        hasMore: false,
      },
    },
  });
  rawRequest
    .mockResolvedValueOnce(read("first"))
    .mockResolvedValueOnce(read("another"));
  fireEvent.click(check);
  expect(await screen.findByText("httpPush.available")).toBeVisible();
  fireEvent.click(check);
  expect(await screen.findByText("httpPush.cursorError")).toBeVisible();
  function expire() {
    const scopeId = "raw:first:1";
    rawRequest.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "CURSOR_EXPIRED",
        message: "Expired",
        retryable: false,
        details: {
          scopeId,
          oldestCursor: {
            hostId: "host",
            instanceEpoch,
            scopeId,
            position: "7",
          },
          snapshotRequired: true,
        },
      },
    });
    fireEvent.click(screen.getByText("httpPush.checkStart"));
    return screen.findByText("httpPush.useStart");
  }
  await expire();
  instanceEpoch = "2";
  rerender(panel());
  expect(screen.queryByText("httpPush.useStart")).toBeNull();
  await expire();
  rerender(panel("b"));
  expect(screen.queryByText("httpPush.useStart")).toBeNull();
});

it.each([undefined, "host_bearer"] as const)(
  "observes the exact POST without posting and invalidates consent on revocation (%s)",
  async (authMode) => {
    let publish!: (allowed: boolean) => void;
    const stop = vi.fn();
    const url = "https://receiver.example/rx";
    const batch = { endEventSeq: "3", sha256: "b".repeat(64), byteCount: 3 };
    watchActions = ([input], listen) => {
      if (!input) throw new Error("missing input");
      expect(input).toMatchObject({
        actionId: httpPushAction,
        target: { kind: "session", sessionId: "first" },
      });
      expect(input.params).toEqual({
        url,
        startEventSeq: "1",
        retries: 0,
        batch,
        ...(authMode && { authMode }),
      });
      publish = (allowed) =>
        listen([
          {
            input,
            error: null,
            result: { actionId: input.actionId, target: input.target, allowed },
          },
        ]);
      return stop;
    };
    render(
      <HttpPush generation="1" hostId="host" archiveSha256={"a".repeat(64)} />,
    );
    const endpoint = screen.getByLabelText("httpPush.url");
    fireEvent.change(endpoint, { target: { value: url } });
    vi.mocked(readAnalysisReport).mockResolvedValueOnce({
      outcome: "preview",
      ...(authMode && { authMode }),
      attempts: 0,
      rxCount: 1,
      nextEventSeq: "1",
      hasMore: false,
      status: 0,
      batch,
    });
    fireEvent.click(screen.getByText("httpPush.preview"));
    await screen.findByText("httpPush.checking");
    // 检查中的提示可先于订阅生效。只向已安装的监听器投递授权结果。
    await waitFor(() => expect(publish).toBeTypeOf("function"));
    act(() => publish(true));
    const consent = screen.getByRole("checkbox");
    fireEvent.click(consent);
    const send = screen.getByText("httpPush.send");
    expect(send).toBeEnabled();
    send.focus();
    act(() => publish(false));
    expect(screen.getByText("httpPush.checkDenied")).toBeVisible();
    expect(consent).not.toBeChecked();
    expect(consent).toBeDisabled();
    expect(send).not.toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "httpPush.summary" }),
    ).toHaveFocus();
    expect(screen.getByText("httpPush.send")).toBeDisabled();
    act(() => publish(true));
    expect(screen.getByText("httpPush.allowed")).toBeVisible();
    expect(screen.getByText("httpPush.send")).toBeDisabled();
    fireEvent.change(endpoint, { target: { value: url + "/another" } });
    expect(stop).toHaveBeenCalledOnce();
    act(() => publish(true));
    expect(screen.queryByText("httpPush.allowed")).toBeNull();
    expect(readAnalysisReport).toHaveBeenCalledTimes(1);
  },
);

it.each(["before", "after", "after reconfirming", "after filling history"])(
  "isolates a detached submission across sessions and rechecks consent (admission %s)",
  async (timing) => {
    const user = userEvent.setup();
    const panel = (generation = "1", archive = "a") => (
      <HttpPush
        generation={generation}
        hostId="host"
        archiveSha256={archive.repeat(64)}
      />
    );
    const { rerender } = render(panel());
    const fill = () =>
      fireEvent.change(screen.getByLabelText("httpPush.url"), {
        target: { value: "https://receiver.example/rx" },
      });
    fill();
    const { readAnalysisReport: actual } =
      await vi.importActual<typeof import("./analysis-report")>(
        "./analysis-report",
      );
    vi.mocked(sha256Hex).mockResolvedValue("c".repeat(64));
    const sample = {
      rxCount: 1,
      nextEventSeq: "1",
      hasMore: false,
      status: 0,
      outcome: "preview",
      attempts: 0,
      batch: { endEventSeq: "3", sha256: "b".repeat(64), byteCount: 3 },
    };
    vi.mocked(readAnalysisReport)
      .mockResolvedValueOnce(sample)
      .mockImplementationOnce(actual);
    fireEvent.click(screen.getByText("httpPush.preview"));
    await screen.findByText("httpPush.range");
    let admit!: (op: ReturnType<typeof operation>) => void;
    invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        admit = resolve;
      }),
    );
    waitForOperation.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByText("httpPush.send"));
    expect(screen.getByText("httpPush.submitting")).toBeVisible();
    const post = vi.mocked(readAnalysisReport).mock.calls[1]!;
    const accept = () =>
      act(async () => {
        admit({
          ...operation("pending", "first"),
          actionId: httpPushAction,
          target: post[1],
          state: "running",
          executionMode: "independent",
        });
      });
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({ actionId: httpPushAction }),
      undefined,
    );
    if (timing === "before") {
      await accept();
      expect(screen.getByText("httpPush.stopWaiting")).toBeVisible();
    }
    sessions = [session("first"), session("second")];
    rerender(panel());
    async function select(id: string) {
      await user.click(
        screen.getByRole("combobox", { name: "plugins.viewSession" }),
      );
      await user.click(
        screen.getByRole("option", { name: "device · " + id + " / 1" }),
      );
    }
    await select("second");
    expect(post[5].aborted).toBe(true);
    if (timing === "after") await accept();
    expect(waitForOperation).toHaveBeenCalledTimes(timing === "before" ? 1 : 0);
    expect(screen.getByLabelText("httpPush.url")).toHaveValue("");
    expect(screen.queryByText("httpPush.recoverHint")).toBeNull();
    fill();
    await select("first");
    if (timing === "after reconfirming" || timing === "after filling history") {
      fill();
      const previewAt = async (start: string, report: typeof sample) => {
        fireEvent.change(screen.getByLabelText("httpPush.first"), {
          target: { value: start },
        });
        vi.mocked(readAnalysisReport).mockResolvedValueOnce(report);
        fireEvent.click(screen.getByText("httpPush.preview"));
        await screen.findByRole("group", { name: "httpPush.summary" });
      };
      if (timing === "after filling history") {
        await previewAt("4", {
          ...sample,
          nextEventSeq: "4",
          batch: { ...sample.batch, endEventSeq: "6", sha256: "d".repeat(64) },
        });
        for (let i = 0; i < 8; i++) {
          vi.mocked(readAnalysisReport).mockResolvedValueOnce({
            rxCount: 1,
            nextEventSeq: "4",
            hasMore: false,
            status: 0,
            outcome: "failed",
            attempts: 1,
          });
          fireEvent.click(screen.getByRole("checkbox"));
          fireEvent.click(screen.getByText("httpPush.send"));
          await screen.findByText("httpPush.noResponse");
        }
      }
      await previewAt("1", sample);
      fireEvent.click(screen.getByRole("checkbox"));
      expect(screen.getByText("httpPush.send")).toBeEnabled();
      await accept();
      expect(await screen.findByText("httpPush.unconfirmed")).toBeVisible();
      expect(screen.getByRole("checkbox")).not.toBeChecked();
      expect(screen.getByText("httpPush.send")).toBeDisabled();
      expect(invoke).toHaveBeenCalledTimes(1);
      return;
    }
    expect(await screen.findByText("httpPush.recoverHint")).toBeVisible();
    fill();
    fireEvent.click(await screen.findByText("httpPush.recover"));
    expect(screen.getByText("httpPush.check")).toHaveFocus();
    expect(invoke).toHaveBeenCalledTimes(1);
    rerender(panel("2"));
    expect(screen.queryByText("httpPush.recoverHint")).toBeNull();
    expect(screen.queryByText("httpPush.check")).toBeNull();
    rerender(panel("1", "d"));
    expect(screen.queryByText("httpPush.recoverHint")).toBeNull();
    instanceEpoch = "2";
    rerender(panel());
    expect(screen.queryByText("httpPush.recoverHint")).toBeNull();
    instanceEpoch = "1";
    connection = mockConnection();
    rerender(panel());
    expect(screen.queryByText("httpPush.recoverHint")).toBeNull();
  },
);

async function submissionHistory() {
  render(
    <HttpPush generation="1" hostId="host" archiveSha256={"a".repeat(64)} />,
  );
  const endpoint = screen.getByLabelText("httpPush.url");
  fireEvent.change(endpoint, {
    target: { value: "https://receiver.example/rx" },
  });
  const batch = { endEventSeq: "3", sha256: "b".repeat(64), byteCount: 3 };
  const counts = { rxCount: 1, nextEventSeq: "1", hasMore: false, status: 0 };
  vi.mocked(readAnalysisReport)
    .mockResolvedValueOnce({
      ...counts,
      outcome: "preview",
      attempts: 0,
      batch,
    })
    .mockResolvedValue({ ...counts, outcome: "failed", attempts: 1 });
  vi.mocked(sha256Hex).mockResolvedValue("c".repeat(64));
  fireEvent.click(screen.getByText("httpPush.preview"));
  await screen.findByText("httpPush.range");
  const submit = async () => {
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByText("httpPush.send"));
    await screen.findByText("httpPush.noResponse");
  };
  await submit();
  fireEvent.click(screen.getByText("httpPush.receipts"));
  return { endpoint, submit, save: screen.getByText("httpPush.export") };
}

it("detaches only after acceptance and ignores late delivery during a new preview", async () => {
  await submissionHistory();
  let deliver!: (result: unknown) => void;
  let finishPreview!: (result: unknown) => void;
  vi.mocked(readAnalysisReport)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        deliver = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishPreview = resolve;
      }),
    );
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("httpPush.send"));
  const post = vi.mocked(readAnalysisReport).mock.calls.at(-1)!;
  expect(post[3]).toBe(httpPushAction);
  expect(screen.queryByText("httpPush.stopWaiting")).toBeNull();
  act(() => post[7]?.(operation("original", "first")));
  fireEvent.click(screen.getByText("httpPush.stopWaiting"));
  expect(post[5].aborted).toBe(true);
  expect(screen.getByText("httpPush.waitStopped")).toHaveFocus();
  expect(screen.getByText("httpPush.unknown")).toBeVisible();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(screen.getByText("httpPush.send")).toBeDisabled();

  fireEvent.click(screen.getByText("httpPush.preview"));
  const check = vi.mocked(readAnalysisReport).mock.calls.at(-1)!;
  expect(check[3]).toBe(httpPreviewAction);
  expect(check[4]).toMatchObject({ startEventSeq: "1" });
  await act(async () =>
    deliver({
      outcome: "delivered",
      attempts: 1,
      status: 204,
      rxCount: 1,
      nextEventSeq: "3",
      hasMore: false,
    }),
  );
  expect(screen.getByText("httpPush.scanning")).toBeVisible();
  expect(screen.queryByText("httpPush.delivered")).toBeNull();
  expect(screen.getAllByText("httpPush.unknown")).toHaveLength(1);
  fireEvent.click(screen.getByText("httpPush.stop"));
  expect(check[5].aborted).toBe(true);
  await act(async () => finishPreview(null));
  expect(screen.getByText("httpPush.stopped")).toBeVisible();
});

it("counts submissions arriving during export and preserves the previous range on cancellation", async () => {
  vi.mocked(isTauri).mockReturnValue(true);
  const { save, submit } = await submissionHistory();
  let finish!: (path: string) => void;
  vi.mocked(saveTextExport).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  fireEvent.click(save);
  await waitFor(() => expect(saveTextExport).toHaveBeenCalledOnce());
  await submit();
  expect(screen.queryByText(/httpPush.savedRange/)).toBeNull();
  await act(async () => finish("history.json"));
  expect(screen.getByText(/httpPush.savedRange/)).toHaveTextContent(
    "httpPush.sinceExport",
  );
  vi.mocked(saveTextExport).mockResolvedValueOnce(null);
  await act(async () => fireEvent.click(save));
  expect(saveTextExport).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/httpPush.savedRange/)).toHaveTextContent(
    "httpPush.sinceExport",
  );
});

it("reports only a requested browser download and drops a late digest on address change", async () => {
  vi.mocked(isTauri).mockReturnValue(false);
  const { endpoint, save } = await submissionHistory();
  vi.mocked(saveTextExport).mockResolvedValueOnce("history.json");
  fireEvent.click(save);
  await screen.findByText("httpPush.downloadRange");
  let finish!: (digest: string) => void;
  vi.mocked(sha256Hex).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  fireEvent.click(save);
  fireEvent.change(endpoint, {
    target: { value: "https://receiver.example/other" },
  });
  await act(async () => finish("c".repeat(64)));
  expect(saveTextExport).toHaveBeenCalledOnce();
  expect(screen.queryByText("httpPush.downloadRange")).toBeNull();
});

it.each(["edit", "close"])(
  "abandons permission export before saving after %s",
  async (change) => {
    const { unmount } = render(
      <HttpPush generation="1" hostId="host" archiveSha256={"a".repeat(64)} />,
    );
    const endpoint = screen.getByLabelText("httpPush.url");
    fireEvent.change(endpoint, {
      target: { value: "https://receiver.example/rx" },
    });
    let finish!: (value: string) => void;
    vi.mocked(sha256Hex).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(screen.getByText("httpPush.access"));
    fireEvent.click(screen.getByText("httpPush.grantFile"));
    expect(sha256Hex).toHaveBeenCalledOnce();
    if (change === "edit")
      fireEvent.change(endpoint, {
        target: { value: "https://receiver.example/next" },
      });
    else unmount();
    await act(async () => finish("b".repeat(64)));
    expect(saveTextExport).not.toHaveBeenCalled();
  },
);

it("keeps the initial source when another device opens and never follows a replacement", () => {
  const panel = () => (
    <HttpPush generation="1" hostId="host" archiveSha256={"a".repeat(64)} />
  );
  const { rerender } = render(panel());
  const endpoint = screen.getByLabelText("httpPush.url");
  fireEvent.change(endpoint, {
    target: { value: "https://receiver.example/rx" },
  });
  sessions = [session("second"), session("first")];
  rerender(panel());
  expect(screen.getByLabelText("httpPush.url")).toHaveValue(
    "https://receiver.example/rx",
  );
  sessions = [session("second")];
  rerender(panel());
  expect(screen.queryByLabelText("httpPush.url")).toBeNull();
  sessions = [{ ...session("first"), sessionEpoch: "2" }];
  rerender(panel());
  expect(screen.queryByLabelText("httpPush.url")).toBeNull();
});
