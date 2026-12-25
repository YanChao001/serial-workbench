import { createHash, webcrypto } from "node:crypto";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "sonner";
import type {
  FileReadParams,
  FileReadResult,
  Operation,
  StreamItem,
  Target,
} from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import type { HostContextValue } from "@/providers/host-context";
import { FramingTool } from "./framing-tool";
import {
  framingAction,
  validateFramingDraft,
  initialFramingDraft,
  parseFramingPage,
} from "./framing-model";
import { operation } from "./test-fixtures";
import type { ChartSourceReveal } from "./stream-chart-selection";

const target: Target = {
  hostId: "host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "1",
};
const reference = {
  hostId: "host",
  kind: "plugin_result",
  id: "operation",
  revision: "1",
};
const accepted: Operation = {
  ...operation(),
  actionId: framingAction,
  state: "queued",
  target,
};
const terminal: Operation = {
  ...accepted,
  state: "succeeded",
  result: { kind: "reference", value: { resultRef: reference } },
};

function frame(offset: number) {
  return {
    bytesBase64: "qg==",
    source: {
      hostId: target.hostId,
      sessionId: target.sessionId,
      sessionEpoch: target.sessionEpoch,
      direction: "rx",
      byteStart: String(offset),
      byteEnd: String(offset + 1),
      eventStart: "1",
      eventEnd: "2",
    },
  };
}

function filePage(value: unknown): FileReadResult {
  const bytes = Buffer.from(JSON.stringify(value), "utf-8");
  return {
    fileRef: reference,
    offset: "0",
    nextOffset: String(bytes.length),
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
    atEnd: true,
  };
}

function firstPage() {
  return filePage({
    frames: Array.from({ length: 128 }, (_, index) => frame(index)),
    incompleteBytes: 0,
    nextCursor: { eventSeq: "1", byteStart: "128" },
  });
}

function mount(options: {
  invoke?: HostContextValue["invoke"];
  waitForOperation?: HostContextValue["waitForOperation"];
  readFile?: HostContextValue["readFile"];
  rawSourceKey?: string;
  items?: StreamItem[];
  onRevealSource?: ChartSourceReveal;
  onReport?: () => void;
}) {
  const panel = (
    rawSourceKey?: string,
    items = options.items ?? [],
    id = framingAction,
  ) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <Toaster />
      <FramingTool
        scanner={{
          id,
          ids: [framingAction, "lab.demo.frames.scan"],
          select: vi.fn(),
        }}
        target={target}
        items={items}
        onRevealSource={options.onRevealSource}
        rawSourceKey={rawSourceKey}
        onReport={options.onReport}
        invoke={options.invoke ?? (async () => accepted)}
        waitForOperation={options.waitForOperation ?? (async () => terminal)}
        readFile={
          options.readFile ??
          (async () => filePage({ frames: [], incompleteBytes: 0 }))
        }
      />
    </I18nContext.Provider>
  );
  const view = render(panel(options.rawSourceKey));
  fireEvent.change(screen.getByLabelText("Stop before event"), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByLabelText("Frame length (bytes)"), {
    target: { value: "1" },
  });
  return {
    ...view,
    changeScanner: (id: string) =>
      view.rerender(panel(options.rawSourceKey, options.items, id)),
    switchSource: (key?: string, items?: StreamItem[]) =>
      view.rerender(panel(key, items)),
  };
}

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("waits for the terminal receipt and uses the exact byte cursor for the next page", async () => {
  let settle: (operation: Operation) => void = () => {};
  const waitForOperation = vi
    .fn<HostContextValue["waitForOperation"]>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    )
    .mockResolvedValue(terminal);
  const invoke = vi
    .fn<HostContextValue["invoke"]>()
    .mockResolvedValue(accepted);
  const readFile = vi
    .fn<
      (params: FileReadParams, signal?: AbortSignal) => Promise<FileReadResult>
    >()
    .mockResolvedValueOnce(firstPage())
    .mockResolvedValueOnce(
      filePage({ frames: [frame(128)], incompleteBytes: 0 }),
    );

  mount({ invoke, waitForOperation, readFile });
  fireEvent.click(screen.getByRole("button", { name: "Scan frames" }));
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
  expect(readFile).not.toHaveBeenCalled();
  expect(invoke.mock.calls[0]?.[0]).toEqual({
    actionId: framingAction,
    target,
    executionMode: "independent",
    params: {
      startEventSeq: "1",
      endEventSeq: "2",
      maxFrameLength: 4096,
      fixedLength: 1,
    },
  });

  await act(async () => settle(terminal));
  const results = within(
    await screen.findByRole("region", {
      name: en["workbench.framing.results"],
    }),
  );
  expect(results.getByRole("status")).toHaveTextContent("Frames 128");
  const next = screen.getByRole("button", { name: "Next frames" });
  const length = screen.getByLabelText("Frame length (bytes)");
  expect(results.getByText("Requested events [1, 2)")).toBeInTheDocument();
  fireEvent.change(length, { target: { value: "2" } });
  expect(next).toBeDisabled();
  expect(results.getByRole("status")).toHaveTextContent(
    en["workbench.framing.previous"],
  );
  expect(results.getByRole("status")).toHaveTextContent("Frames 128");
  fireEvent.change(length, { target: { value: "1" } });
  expect(results.queryByText(en["workbench.framing.previous"])).toBeNull();
  expect(next).toBeEnabled();
  fireEvent.click(next);
  await waitFor(() =>
    expect(results.getByRole("status")).toHaveTextContent(/^Frames 1 ·/),
  );
  expect(readFile).toHaveBeenCalledTimes(2);
  expect(invoke.mock.calls[1]?.[0].params).toEqual({
    startEventSeq: "1",
    startByte: "128",
    endEventSeq: "2",
    maxFrameLength: 4096,
    fixedLength: 1,
  });
  expect(results.getByText("AA", { selector: "code" })).toBeInTheDocument();
  expect(screen.getByText(/Bytes 128 to 129/)).toBeInTheDocument();
  expect(
    results.getByText("Requested events [1, 2) · From byte 128"),
  ).toBeInTheDocument();
});

it("drops a previous reader's page and cursor without discarding edits", async () => {
  const view = mount({ rawSourceKey: "A", readFile: async () => firstPage() });
  fireEvent.click(screen.getByRole("button", { name: "Scan frames" }));
  const next = await screen.findByRole("button", { name: "Next frames" });
  const length = screen.getByLabelText("Frame length (bytes)");
  fireEvent.change(length, { target: { value: "2" } });
  view.switchSource("A");
  expect(next).toBeInTheDocument();
  view.switchSource("B");
  expect(next).not.toBeInTheDocument();
  expect(length).toHaveValue("2");
  view.switchSource("A");
  expect(screen.queryByText("Requested events [1, 2)")).toBeNull();
});

it("rejects a late scan even if the same reader key returns and a new scan finishes first", async () => {
  let settle!: (operation: Operation) => void;
  const waitForOperation = vi
    .fn<HostContextValue["waitForOperation"]>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    )
    .mockResolvedValue(terminal);
  const readFile = vi
    .fn<HostContextValue["readFile"]>()
    .mockResolvedValue(filePage({ frames: [frame(0)], incompleteBytes: 0 }));
  const onReport = vi.fn();
  const view = mount({
    rawSourceKey: "A",
    waitForOperation,
    readFile,
    onReport,
  });
  fireEvent.click(screen.getByRole("button", { name: "Scan frames" }));
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
  const signal = waitForOperation.mock.calls[0]?.[1];
  view.switchSource();
  expect(signal?.aborted).toBe(true);
  view.switchSource("A");
  const scan = await screen.findByRole("button", { name: "Scan frames" });
  fireEvent.change(screen.getByLabelText("Stop before event"), {
    target: { value: "4" },
  });
  fireEvent.click(scan);
  await screen.findByText("Requested events [1, 4)");
  await act(async () => settle(terminal));
  expect(readFile).toHaveBeenCalledOnce();
  expect(onReport).toHaveBeenCalledOnce();
  expect(onReport).toHaveBeenCalledWith(expect.objectContaining({ end: "4" }));
  expect(screen.getByText("Requested events [1, 4)")).toBeInTheDocument();
});

it("keeps the scanned range until the new request completes, including empty pages", async () => {
  mount({});
  const scan = screen.getByRole("button", { name: "Scan frames" });
  fireEvent.click(scan);
  const previous = await screen.findByText("Requested events [1, 2)");
  fireEvent.change(screen.getByLabelText("Stop before event"), {
    target: { value: "4" },
  });
  expect(previous).toBeInTheDocument();
  expect(
    screen.getByText(en["workbench.framing.previous"]),
  ).toBeInTheDocument();
  expect(screen.queryByText("Requested events [1, 4)")).toBeNull();
  fireEvent.click(scan);
  expect(
    await screen.findByText("Requested events [1, 4)"),
  ).toBeInTheDocument();
  expect(screen.queryByText(en["workbench.framing.previous"])).toBeNull();
  expect(screen.getByText(/Frames 0 · Unframed bytes 0/)).toBeInTheDocument();
});

it("does not read a late result when the session panel has closed", async () => {
  let settle: (operation: Operation) => void = () => {};
  const waitForOperation = vi.fn<HostContextValue["waitForOperation"]>(
    () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  );
  const readFile = vi.fn<HostContextValue["readFile"]>();
  const view = mount({ waitForOperation, readFile });
  fireEvent.click(screen.getByRole("button", { name: "Scan frames" }));
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
  const signal = waitForOperation.mock.calls[0]?.[1];
  view.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => settle(terminal));
  expect(readFile).not.toHaveBeenCalled();
});

it("rechecks the exact frame while leaving the tool and refuses reused offsets", async () => {
  const sample = (sessionEpoch: string, bytesBase64 = "qg=="): StreamItem => ({
    kind: "source",
    event: {
      kind: "rx",
      hostId: target.hostId,
      sessionId: target.id,
      sessionEpoch,
      instanceEpoch: "1",
      configurationRevision: "1",
      eventSeq: "1",
      time: {
        clockId: "clock",
        sourceMonoNs: "1",
        receivedWallTime: "2026-11-09T00:00:00Z",
        precision: {
          source: "host_read",
          resolutionNs: "1",
          syncMethod: "none",
        },
      },
      payload: { byteStart: "0", byteEnd: "1", bytesBase64 },
    },
  });
  const reveal = vi.fn<ChartSourceReveal>();
  const view = mount({
    items: [sample("1")],
    rawSourceKey: "A",
    onRevealSource: reveal,
    readFile: async () => filePage({ frames: [frame(0)], incompleteBytes: 0 }),
  });
  fireEvent.click(screen.getByRole("button", { name: "Scan frames" }));
  const button = await screen.findByRole("button", {
    name: /Show bytes in receive view/,
  });
  fireEvent.click(button);
  const [selection, stillCurrent] = reveal.mock.calls[0]!;
  expect(selection.hex).toBe("AA");
  expect(stillCurrent?.()).toBe(true);
  view.switchSource("A", [sample("1", "uw==")]);
  expect(stillCurrent?.()).toBe(false);
  fireEvent.click(button);
  expect(
    await screen.findByText(en["workbench.framing.sourceUnavailable"]),
  ).toBeVisible();
  view.switchSource("A", [sample("2")]);
  expect(stillCurrent?.()).toBe(false);
  fireEvent.click(button);
  expect(reveal).toHaveBeenCalledOnce();
  view.switchSource("B", [sample("1")]);
  expect(stillCurrent?.()).toBe(false);
  expect(button).not.toBeInTheDocument();
});

it("does not read a parser receipt from another execution host", async () => {
  const readFile = vi.fn<HostContextValue["readFile"]>();
  const waitForOperation = vi
    .fn<HostContextValue["waitForOperation"]>()
    .mockResolvedValue({ ...terminal, executionHostId: "other" });
  mount({ readFile, waitForOperation });
  const button = screen.getByRole("button", { name: "Scan frames" });
  fireEvent.click(button);
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
  await waitFor(() => expect(button).toBeEnabled());
  expect(readFile).not.toHaveBeenCalled();
  expect(screen.queryByRole("region", { name: "Frame results" })).toBeNull();
});

it("lets Host deny the scan without reading or presenting a result", async () => {
  const invoke = vi
    .fn<HostContextValue["invoke"]>()
    .mockRejectedValue({ code: "PERMISSION_DENIED" });
  const readFile = vi.fn<HostContextValue["readFile"]>();
  mount({ invoke, readFile });
  fireEvent.click(screen.getByRole("button", { name: "Scan frames" }));
  expect(
    await screen.findByText(en["nativeError.permissionDenied"]),
  ).toBeInTheDocument();
  expect(readFile).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("region", { name: "Frame results" }),
  ).not.toBeInTheDocument();
});

it("validates framing boundaries without parsing disabled fields or accepting clipped input", () => {
  const base = initialFramingDraft({ startEventSeq: "1", endEventSeq: "1025" });
  const validate = (patch: Partial<typeof base>) =>
    validateFramingDraft({ ...base, ...patch });
  for (const [patch, field] of [
    [{ startEventSeq: "0" }, "startEventSeq"],
    [{ endEventSeq: "1026" }, "endEventSeq"],
    [{ endEventSeq: "18446744073709551616" }, "endEventSeq"],
    [{ fixedLength: "1 2" }, "fixedLength"],
    [{ fixedLength: "1", header: "47", footer: "48" }, "fixedLength"],
    [{ limit: "4097" }, "limit"],
    [{ header: "A B" }, "header"],
    [{ header: "FF".repeat(17) }, "header"],
    [{ header: "AB".padEnd(128) + "G" }, "header"],
    [{ escape: "01 02" }, "escape"],
    [{ mode: "markers", footer: "" }, "footer"],
    [{ mode: "delimiter", delimiter: "" }, "delimiter"],
    [{ mode: "delimiter", escape: "0A" }, "escape"],
    [{ mode: "delimiter", limit: "2", footer: "FF" }, "limit"],
    [{ mode: "length", limit: "3", width: "4" }, "limit"],
    [
      { mode: "length", limit: "4", width: "2", offset: "2", footer: "AA" },
      "offset",
    ],
    [{ mode: "length", adjustment: "-4097" }, "adjustment"],
    [{ mode: "silence", idle: "60001" }, "idle"],
  ] as const) {
    const result = validate(patch);
    expect(result.params).toBeUndefined();
    expect(result.issue?.field).toBe(field);
  }
  expect(
    validate({
      mode: "delimiter",
      footer: "0d0a",
      limit: "2",
      fixedLength: "bad",
    }).params,
  ).toMatchObject({ footerBase64: "DQo=", delimiterBase64: "DQo=" });
  expect(
    validate({
      mode: "length",
      limit: "4",
      width: "2",
      offset: "1",
      adjustment: "-4",
      footer: "AA",
      delimiter: "G",
    }).params,
  ).toMatchObject({
    lengthField: { width: 2, offset: 1, adjustment: -4, byteOrder: "be" },
  });
  expect(
    validate({ mode: "silence", idle: "60000", footer: "GG" }).params,
  ).toMatchObject({ idleTimeoutMs: 60000 });
});

it("keeps an entered range when there is nothing to use and prevents invalid form submissions", () => {
  const invoke = vi.fn<HostContextValue["invoke"]>();
  mount({ invoke });
  const end = screen.getByLabelText("Stop before event");
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.framing.useReceived"] }),
  );
  expect(end).toHaveValue("2");
  expect(screen.getByText(en["workbench.framing.noRange"])).toBeInTheDocument();
  fireEvent.change(end, { target: { value: "1" } });
  expect(end).toHaveAccessibleDescription(en["workbench.framing.eventRange"]);
  fireEvent.submit(end.closest("form")!);
  expect(invoke).not.toHaveBeenCalled();
});

it("keeps the saved footer local when switching the rule to silence", () => {
  const draft = {
    ...initialFramingDraft({ startEventSeq: "1", endEventSeq: "2" }),
    footer: "0D",
    idle: "10",
  };
  expect(
    validateFramingDraft({ ...draft, mode: "markers" }).params,
  ).toMatchObject({
    idleTimeoutMs: 10,
    footerBase64: "DQ==",
  });
  const silence = validateFramingDraft({ ...draft, mode: "silence" }).params;
  expect(silence?.idleTimeoutMs).toBe(10);
  expect(silence?.footerBase64).toBeUndefined();
});

it("rejects overlapping frames and a cursor before the last frame end", () => {
  const params = { startEventSeq: "1", endEventSeq: "2", startByte: "1" };
  const original = { frames: [frame(1), frame(2)], incompleteBytes: 0 };
  expect(parseFramingPage(original, target, params).frames).toHaveLength(2);
  expect(() =>
    parseFramingPage(
      { ...original, frames: [frame(1), frame(1)] },
      target,
      params,
    ),
  ).toThrow("Invalid framing result");
  expect(() =>
    parseFramingPage(
      {
        frames: Array.from({ length: 128 }, (_, index) => frame(index + 1)),
        incompleteBytes: 0,
        nextCursor: { eventSeq: "1", byteStart: "128" },
      },
      target,
      params,
    ),
  ).toThrow("Invalid framing result");
});

it("drops the revoked parser page and refuses a result from another scanner", async () => {
  const readFile = vi
    .fn<HostContextValue["readFile"]>()
    .mockResolvedValue(firstPage());
  const invoke = vi
    .fn<HostContextValue["invoke"]>()
    .mockImplementation(async (request) => ({
      ...accepted,
      actionId: request.actionId,
    }));
  const view = mount({ readFile, invoke });
  const scan = screen.getByRole("button", { name: "Scan frames" });
  fireEvent.click(scan);
  await screen.findByRole("button", { name: "Next frames" });
  view.changeScanner("");
  expect(scan).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Next frames" })).toBeNull();
  view.changeScanner("lab.demo.frames.scan");
  fireEvent.click(scan);
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(scan).toBeEnabled());
  expect(screen.queryByRole("region", { name: "Frame results" })).toBeNull();
  expect(invoke.mock.calls.at(-1)?.[0].actionId).toBe("lab.demo.frames.scan");
  expect(readFile).toHaveBeenCalledOnce();
});

it("rejects admission for the reference action when a custom scanner was selected", async () => {
  const waitForOperation = vi.fn<HostContextValue["waitForOperation"]>();
  const invoke = vi
    .fn<HostContextValue["invoke"]>()
    .mockResolvedValue(accepted);
  const view = mount({ waitForOperation, invoke });
  view.changeScanner("lab.demo.frames.scan");
  const scan = screen.getByRole("button", { name: "Scan frames" });
  fireEvent.click(scan);
  await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
  await waitFor(() => expect(scan).toBeEnabled());
  expect(waitForOperation).not.toHaveBeenCalled();
});
