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
import type {
  CaptureRecord,
  RawEvent,
  ReplayControlParams,
  ReplayReadParams,
  ReplayReadResult,
  ReplaySearchHit,
  ReplaySearchParams,
  ReplaySearchResult,
} from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { zhCN } from "@/i18n/zh-CN";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import type { HostContextValue } from "@/providers/host-context";
import {
  ReplayPanel,
  type ReplayController,
  type ReplayReader,
} from "./replay-panel";
import { workbenchLayoutLabels } from "./layout-labels";
import { compactStreamTime } from "./stream-presentation";
import { labels, operation, session, txItem } from "./test-fixtures";
import type { ReplayProtocolLearningAccess } from "./protocol-learning-model";
import { Toaster, toast } from "sonner";
import { clearUserLog, getUserLog } from "@/lib/user-log";
afterEach(() => {
  cleanup();
  toast.dismiss();
  clearUserLog();
  vi.restoreAllMocks();
});

it("uses the archive mode for gap-only pages and displays transformed text with original bounds", async () => {
  const source = {
    hostId: "host",
    instanceEpoch: "2",
    sessionId: "original",
    sessionEpoch: "3",
  };
  const first: ReplayReadResult = {
    mode: "redacted",
    readerGeneration: "1",
    nextRecord: "2",
    atEnd: false,
    playback: { rate: { kind: "fastest" }, paused: true, breakpointHit: false },
    records: [
      {
        kind: "inline",
        record: {
          recordOrdinal: "1",
          entry: {
            kind: "reader_gap",
            value: {
              ...source,
              reason: "capture_overflow",
              missingEventRange: { start: "1", end: "2" },
            },
          },
        },
      },
    ],
  };
  const read = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({
      ...first,
      atEnd: true,
      nextRecord: "4",
      records: [
        {
          kind: "inline",
          record: {
            recordOrdinal: "2",
            entry: {
              kind: "redacted",
              value: {
                ...source,
                timestamp: "2026-11-25T03:00:00Z",
                eventStart: "2",
                eventEnd: "4",
                byteRange: { direction: "tx", start: "10", end: "30" },
                result: {
                  kind: "text",
                  text: "status=ready token=[hidden]",
                  replacements: "1",
                },
              },
            },
          },
        },
        {
          kind: "inline",
          record: {
            recordOrdinal: "3",
            entry: {
              kind: "redacted",
              value: {
                ...source,
                timestamp: "2026-11-25T03:00:01Z",
                eventStart: "4",
                eventEnd: "5",
                result: { kind: "omitted", reason: "incomplete" },
              },
            },
          },
        },
      ],
    } satisfies ReplayReadResult);
  render(
    <ReplayPanel
      session={session()}
      read={read}
      readRecord={vi.fn()}
      control={vi.fn()}
      disabled={false}
      playbackSupported
      search={{
        run: vi.fn(),
        t: searchLabels,
        hostId: "host",
        watchActions: allowSearch,
      }}
      labels={labels}
    />,
  );
  const load = screen.getByRole("button", { name: labels.readReplay });
  expect(
    screen.getByRole("button", { name: "Search recording" }),
  ).toBeVisible();
  fireEvent.click(load);
  const firstPage = await screen.findByRole("list", {
    name: labels.captureRedacted,
  });
  expect(within(firstPage).getByText(labels.captureRedactedGap)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Search recording" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: labels.replayFieldChart }),
  ).not.toBeInTheDocument();
  fireEvent.click(load);
  expect(await screen.findByText("status=ready token=[hidden]")).toBeVisible();
  expect(
    screen.getByText(`${labels.captureRedactionTxAttempt} [10, 30)`),
  ).toBeVisible();
  expect(
    screen.getByText(labels.captureRedactionOmitted.incomplete),
  ).toBeVisible();
});

it("shows the selected replay record and its exact settlement without raw JSON", async () => {
  const read = vi.fn().mockResolvedValue({
    records: [
      {
        kind: "reference",
        recordOrdinal: "42",
        jsonBytes: "200",
        jsonSha256: "a".repeat(64),
        recordRef: {
          hostId: "host",
          kind: "capture_record",
          id: "large-record",
          revision: "1",
        },
      },
      {
        kind: "inline",
        record: {
          recordOrdinal: "43",
          entry: {
            kind: "tx_settlement",
            value: {
              hostId: "host",
              instanceEpoch: "1",
              receipt: {
                operationId: "private-operation-uuid",
                sessionId: "session",
                sessionEpoch: "1",
                outcome: "accepted",
                bytesBase64: "SEVMTE8=",
                byteStart: "9007199254740999",
                byteEnd: "9007199254741004",
                acceptedRanges: [{ start: "0", end: "5" }],
                unknownRanges: [],
                peerAcknowledged: false,
              },
            },
          },
        },
      },
    ],
    readerGeneration: "1",
    nextRecord: "44",
    atEnd: true,
  } satisfies ReplayReadResult);
  render(
    <ReplayPanel
      session={session()}
      read={read}
      readRecord={vi.fn()}
      control={vi.fn()}
      disabled={false}
      labels={labels}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.readReplay }));
  await screen.findByText(labels.atEnd);
  expect(
    screen.queryByRole("button", { name: labels.captureProvenance.load }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/private-operation-uuid/)).not.toBeInTheDocument();
  expect(screen.queryByText(/9007199254740999/)).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", {
      name: labels.captureProvenance.details,
    }),
  );
  const details = within(
    screen.getByRole("dialog", {
      name: labels.captureProvenance.details,
    }),
  );
  expect(
    details.getByRole("button", { name: labels.captureProvenance.load }),
  ).toBeVisible();
  expect(details.queryByText(/Requested bytes/)).not.toBeInTheDocument();
  fireEvent.keyDown(
    details.getByRole("combobox", { name: labels.captureProvenance.record }),
    { key: "ArrowDown" },
  );
  fireEvent.click(
    await screen.findByRole("option", {
      name: "#43 · " + labels.captureProvenance.settlement,
    }),
  );
  expect(details.getByText(labels.accepted)).toBeVisible();
  expect(details.getByText(/Requested bytes.*9007199254740999/)).toBeVisible();
  expect(
    details.getByText(
      labels.acceptedBytes + ": [9007199254740999, 9007199254741004)",
    ),
  ).toBeVisible();
  expect(details.queryByRole("textbox")).not.toBeInTheDocument();
  expect(details.queryByText(/private-operation-uuid/)).not.toBeInTheDocument();
});

it("routes replay failures to safe notifications and capture logs without adding an inline error", async () => {
  const read = vi.fn().mockRejectedValue({
    code: "PERMISSION_DENIED",
    message: "private capture path and diagnostic input",
  });
  const notify = vi.spyOn(toast, "custom");
  const props = {
    session: session(),
    read,
    readRecord: vi.fn(),
    control: vi.fn(),
    disabled: false,
    labels,
  };
  const view = render(
    <>
      <Toaster />
      <ReplayPanel {...props} />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.readReplay }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    labels.operationText.failure("PERMISSION_DENIED"),
  );
  expect(
    screen.queryByText(/private capture path|\[object Object\]/),
  ).not.toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: labels.replay })).queryByRole(
      "alert",
    ),
  ).not.toBeInTheDocument();
  expect(getUserLog()).toMatchObject([
    { module: "capture", code: "PERMISSION_DENIED", count: 1 },
  ]);
  expect(notify).toHaveBeenCalledOnce();
  view.rerender(
    <>
      <Toaster />
      <ReplayPanel {...props} />
    </>,
  );
  expect(notify).toHaveBeenCalledOnce();
});
it("aborts an old replay read when its connection changes and ignores its late page", async () => {
  let oldSignal: AbortSignal | undefined;
  let resolve!: (value: ReplayReadResult) => void;
  const old = vi.fn((_params: unknown, signal?: AbortSignal) => {
    oldSignal = signal;
    return new Promise<ReplayReadResult>((done) => {
      resolve = done;
    });
  });
  const props = {
    session: session(),
    readRecord: vi.fn(),
    control: vi.fn(),
    disabled: false,
    labels,
  };
  const view = render(<ReplayPanel {...props} read={old} />);
  fireEvent.click(screen.getByRole("button", { name: "Read replay" }));
  const next = vi.fn().mockResolvedValue({
    records: [],
    readerGeneration: "2",
    nextRecord: "0",
    atEnd: false,
  });
  view.rerender(<ReplayPanel {...props} read={next} />);
  expect(oldSignal?.aborted).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Read replay" }));
  await waitFor(() => expect(next).toHaveBeenCalledOnce());
  await act(async () =>
    resolve({
      records: [],
      readerGeneration: "1",
      nextRecord: "1",
      atEnd: true,
    }),
  );
  expect(screen.queryByText("End reached")).not.toBeInTheDocument();
});
it("reads only on request, renders checked referenced records, and seeks with the exact session epoch", async () => {
  const record: CaptureRecord = {
    recordOrdinal: "42",
    entry: {
      kind: "event",
      value: {
        hostId: "host",
        instanceEpoch: "1",
        sessionId: "session",
        sessionEpoch: "1",
        eventSeq: "1",
        configurationRevision: "1",
        time: {
          clockId: "clock",
          sourceMonoNs: "1",
          receivedWallTime: "2026-11-08T00:00:00Z",
          precision: {
            source: "host_read",
            resolutionNs: "1",
            syncMethod: "none",
          },
        },
        kind: "rx",
        payload: {
          bytesBase64: "SEVMTE8=",
          byteStart: "9007199254740999",
          byteEnd: "9007199254741004",
        },
      },
    },
  };
  const page: ReplayReadResult = {
    records: [
      {
        kind: "reference",
        recordRef: {
          hostId: "host",
          kind: "capture_record",
          id: "record",
          revision: "1",
        },
        recordOrdinal: "42",
        jsonBytes: "200",
        jsonSha256: "a".repeat(64),
      },
    ],
    readerGeneration: "1",
    nextRecord: "43",
    atEnd: true,
  };
  const read = vi.fn(async (params: ReplayReadParams) => {
      const records = BigInt(params.maxRecords);
      const bytes = BigInt(params.maxBytes);
      // 与真实 ReplayReader::read_with_references 的预算拒绝条件一致。
      if (records === 0n || records > 100n || bytes === 0n || bytes > 1048576n)
        throw new Error("Invalid replay read budget");
      return page;
    }),
    readRecord = vi.fn().mockResolvedValue(record),
    control = vi.fn().mockResolvedValue({
      records: [],
      readerGeneration: "2",
      nextRecord: "9007199254740999",
      atEnd: false,
    } satisfies ReplayReadResult);
  const view = render(
    <ReplayPanel
      session={session()}
      read={read}
      readRecord={readRecord}
      control={control}
      disabled={false}
      labels={labels}
      terminalSettings={{
        receiveMode: "text",
        sendMode: "text",
        lineEnding: { kind: "none" },
        typography: {
          fontFamily: "Consolas",
          fontSize: 18,
          lineHeightPercent: 175,
          ligatures: true,
        },
      }}
      presentationLabels={
        workbenchLayoutLabels(createTranslator(zhCN)).presentation
      }
    />,
  );
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Read replay" }));
  await screen.findByText("End reached");
  expect(read).toHaveBeenCalledWith(
    {
      sessionId: "session",
      sessionEpoch: "1",
      maxRecords: "100",
      maxBytes: "65536",
    },
    expect.any(AbortSignal),
  );
  expect(readRecord).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", {
      name: labels.captureProvenance.details,
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: labels.captureProvenance.load }),
  );
  await screen.findByText("HELLO");
  fireEvent.keyDown(
    screen.getByRole("button", {
      name: labels.captureProvenance.details,
    }),
    { key: "Escape" },
  );
  expect(
    screen.getByText("HELLO").closest(".workbench-stream-content"),
  ).toHaveStyle({
    fontFamily: "Consolas",
    fontSize: "18px",
    lineHeight: "1.75",
    fontVariantLigatures: "normal",
  });
  const timestamp = screen.getByRole("log").querySelector("time");
  expect(timestamp).toHaveAttribute("datetime", "2026-11-08T00:00:00Z");
  expect(timestamp).toHaveTextContent(
    compactStreamTime("2026-11-08T00:00:00Z"),
  );
  expect(screen.queryByText("时钟: clock")).not.toBeInTheDocument();
  expect(readRecord).toHaveBeenCalledWith(
    page.records[0],
    expect.any(AbortSignal),
  );
  const seek = screen.getByRole("textbox", { name: "Seek to record" });
  const jump = screen.getByRole("button", { name: "Seek to record" });
  fireEvent.change(seek, { target: { value: "18446744073709551616" } });
  expect(seek).toHaveAttribute("aria-invalid", "true");
  expect(jump).toBeDisabled();
  fireEvent.change(seek, { target: { value: "9007199254740999" } });
  expect(seek).not.toHaveAttribute("aria-invalid", "true");
  for (const state of [
    { repeat: true },
    { keyCode: 229 },
    { isComposing: true },
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
  ]) {
    fireEvent.keyDown(seek, { key: "Enter", ...state });
  }
  expect(control).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Seek to record" }));
  await waitFor(() =>
    expect(control).toHaveBeenCalledWith(
      {
        sessionId: "session",
        sessionEpoch: "1",
        paused: true,
        seekRecord: "9007199254740999",
      },
      expect.any(AbortSignal),
    ),
  );
  view.rerender(
    <ReplayPanel
      session={session()}
      read={read}
      readRecord={readRecord}
      control={control}
      disabled={true}
      labels={labels}
    />,
  );
  expect(screen.getByRole("button", { name: "Pause replay" })).toBeDisabled();
});

function byteStep(
  ordinal: number,
  start: number,
  bytes: number[],
  direction: "rx" | "tx" = "rx",
): ReplayReadResult {
  const item = txItem("tx_intent");
  if (item.kind !== "source" || item.event.kind !== "tx_intent")
    throw new Error("Missing TX fixture");
  const event = item.event;
  const payload = {
    bytesBase64: btoa(String.fromCharCode(...bytes)),
    byteStart: String(start),
    byteEnd: String(start + bytes.length),
  };
  const value =
    direction === "rx"
      ? { ...event, kind: "rx" as const, payload }
      : { ...event, payload: { ...event.payload, ...payload } };
  return eventStep(ordinal, value);
}

function eventStep(ordinal: number, event: RawEvent): ReplayReadResult {
  const value = { ...event, eventSeq: String(ordinal) };
  return {
    readerGeneration: "1",
    nextRecord: String(ordinal + 1),
    atEnd: false,
    playback: { rate: { kind: "fastest" }, paused: true, breakpointHit: false },
    records: [
      {
        kind: "inline",
        record: {
          recordOrdinal: String(ordinal),
          entry: { kind: "event", value },
        },
      },
    ],
  };
}

function renderSteps(read: ReplayReader, control: ReplayController = vi.fn()) {
  const props = {
    session: session(),
    read,
    readRecord: vi.fn(),
    control,
    playbackSupported: true,
    disabled: false,
    labels,
    presentationLabels: workbenchLayoutLabels(createTranslator(en))
      .presentation,
  };
  return { props, ...render(<ReplayPanel {...props} />) };
}

it.each([
  [labels.readReplay, "read"],
  [labels.pauseReplay, "control"],
  [labels.resumeReplay, "control"],
  [labels.stepReplay, "read"],
] as const)(
  "preserves focus on %s and ignores held Enter across a failed request",
  async (label, action) => {
    let fail!: () => void;
    const pending = new Promise<never>((_, reject) => {
      fail = () => reject(new Error("read interrupted"));
    });
    const read = vi.fn<ReplayReader>().mockReturnValue(pending);
    const control = vi.fn<ReplayController>().mockReturnValue(pending);
    renderSteps(read, control);
    const button = screen.getByRole("button", { name: label });
    const request = action === "read" ? read : control;
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => fail());
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-disabled", "true");
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(
      false,
    );
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: false })).toBe(
      true,
    );
    expect(request).toHaveBeenCalledTimes(1);
  },
);

async function stepReplay() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: labels.stepReplay }));
  });
}

it("shows a stepped configuration boundary without a live notice or serial log", async () => {
  const item = txItem("tx");
  if (item.kind !== "source") throw new Error("Missing source");
  const boundary = eventStep(1, {
    ...item.event,
    sessionId: "replayed-configuration",
    kind: "configuration_boundary",
    payload: {
      revision: "2",
      certainty: "uncertain",
      receiptRef: { hostId: "host", kind: "operation", id: "configure" },
    },
  });
  const notify = vi.spyOn(toast, "custom");
  renderSteps(vi.fn().mockResolvedValueOnce(boundary));
  await stepReplay();
  expect(screen.getByRole("log")).toHaveTextContent(
    labels.configurationUncertain,
  );
  expect(notify).not.toHaveBeenCalled();
  expect(getUserLog()).toEqual([]);
});

it("identifies identical TX and RX bytes by their direction and replay source", async () => {
  const bytes = [0x4f, 0x4b];
  const read = vi
    .fn()
    .mockResolvedValueOnce(byteStep(1, 0, bytes, "tx"))
    .mockResolvedValueOnce(byteStep(2, 0, bytes, "rx"));
  renderSteps(read);
  for (const [direction, label] of [
    ["tx", labels.transmitSource],
    ["rx", labels.terminal],
  ] as const) {
    await stepReplay();
    const log = screen.getByRole("log");
    expect(log).not.toHaveAttribute("data-fixed-page");
    const row = log.querySelector(`[data-direction="${direction}"]`);
    expect(row?.querySelector(".workbench-direction")).toHaveTextContent(label);
    expect(row).toHaveTextContent(labels.replay);
    expect(row?.querySelector(".workbench-payload")).toHaveTextContent("OK");
  }
});

it("continues replay text across steps without carrying previous rows, HEX or counters", async () => {
  const first = byteStep(1, 0, [65, 0xf0, 0x9f]);
  const position = { ...first, records: [] };
  const read = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(position)
    .mockResolvedValueOnce(byteStep(2, 3, [0x9a, 0x80]));
  renderSteps(read, vi.fn().mockResolvedValue(position));
  await stepReplay();
  expect(screen.getByText("A")).toBeVisible();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: labels.pauseReplay }));
  });
  await stepReplay();
  expect(screen.getByText("🚀")).toBeVisible();
  expect(screen.queryByText("A")).not.toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: labels.displayedRxBytes }),
  ).toHaveTextContent("2 B");
  fireEvent.click(screen.getByRole("radio", { name: labels.hex }));
  expect(screen.getByText("9A 80")).toBeVisible();
  expect(screen.getByRole("log")).not.toHaveTextContent("F0 9F");
  fireEvent.click(screen.getByRole("radio", { name: labels.text }));
  expect(screen.getByText("🚀")).toBeVisible();
});

it("keeps decoded text frozen when replay steps to an unexpanded reference", async () => {
  const tail = byteStep(2, 2, [0x9a, 0x80, 66]);
  const read = vi
    .fn()
    .mockResolvedValueOnce(byteStep(1, 0, [0xf0, 0x9f]))
    .mockResolvedValueOnce(tail)
    .mockResolvedValueOnce({
      ...tail,
      nextRecord: "4",
      atEnd: true,
      records: [
        {
          kind: "reference",
          recordRef: {
            hostId: "host",
            kind: "capture_record",
            id: "record",
            revision: "1",
          },
          recordOrdinal: "3",
          jsonBytes: "70000",
          jsonSha256: "a".repeat(64),
        },
      ],
    } satisfies ReplayReadResult);
  const { props } = renderSteps(read);
  await stepReplay();
  await stepReplay();
  expect(screen.getByText("🚀B")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: labels.freeze }));
  await stepReplay();
  expect(
    screen.getByRole("button", { name: labels.stepReplay }),
  ).toBeDisabled();
  expect(props.readRecord).not.toHaveBeenCalled();
  expect(screen.getByText("🚀B")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: labels.resume }));
  expect(screen.queryByText("🚀B")).not.toBeInTheDocument();
});

it("resumes a complete character split across two steps while frozen", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(byteStep(1, 0, [65]))
    .mockResolvedValueOnce(byteStep(2, 1, [0xf0, 0x9f]))
    .mockResolvedValueOnce(byteStep(3, 3, [0x9a, 0x80, 66]));
  renderSteps(read);
  await stepReplay();
  fireEvent.click(screen.getByRole("button", { name: labels.freeze }));
  await stepReplay();
  expect(screen.getByText("A")).toBeVisible();
  await stepReplay();
  expect(screen.getByText("A")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: labels.resume }));
  expect(screen.getByText("🚀B")).toBeVisible();
  expect(screen.queryByText("A")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: labels.hex }));
  expect(screen.getByText("9A 80 42")).toBeVisible();
  expect(screen.getByRole("log")).not.toHaveTextContent("F0 9F");
});

it("keeps independent RX and TX decoder state while stepping through interleaved records", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(byteStep(1, 0, [0xf0, 0x9f]))
    .mockResolvedValueOnce(byteStep(2, 0, [0xe4, 0xb8], "tx"))
    .mockResolvedValueOnce(byteStep(3, 2, [0x9a, 0x80]))
    .mockResolvedValueOnce(byteStep(4, 2, [0xad], "tx"));
  renderSteps(read);
  await stepReplay();
  await stepReplay();
  await stepReplay();
  expect(screen.getByText("🚀")).toBeVisible();
  await stepReplay();
  expect(screen.getByText("中")).toBeVisible();
});

it.each(["seek", "gap", "skipped page", "epoch", "codec"])(
  "drops incomplete replay characters across a %s change",
  async (boundary) => {
    const first = byteStep(1, 0, [0xf0, 0x9f]);
    const tail = byteStep(
      boundary === "gap" || boundary === "skipped page" ? 3 : 2,
      2,
      [0x9a, 0x80],
    );
    const read = vi.fn().mockResolvedValueOnce(first);
    const control = vi.fn();
    if (boundary === "epoch") {
      const entry = tail.records[0]?.record?.entry;
      if (entry?.kind !== "event") throw new Error("Missing RX fixture");
      entry.value.sessionEpoch = "2";
    }
    if (boundary === "seek") {
      tail.readerGeneration = "2";
      const position = { ...tail, records: [], nextRecord: "2" };
      control.mockResolvedValueOnce(position);
      read.mockResolvedValueOnce(position);
    }
    if (boundary === "gap") {
      read.mockResolvedValueOnce({
        ...first,
        nextRecord: "3",
        records: [
          {
            kind: "inline",
            record: {
              recordOrdinal: "2",
              entry: {
                kind: "reader_gap",
                value: {
                  hostId: "host",
                  instanceEpoch: "1",
                  sessionId: "session",
                  sessionEpoch: "1",
                  reason: "capture_overflow",
                  missingEventRange: { start: "2", end: "3" },
                },
              },
            },
          },
        ],
      } satisfies ReplayReadResult);
    }
    read.mockResolvedValueOnce(tail);
    const { props, rerender } = renderSteps(read, control);
    await stepReplay();
    if (boundary === "seek") {
      const name = labels.seekRecord;
      fireEvent.change(screen.getByRole("textbox", { name }), {
        target: { value: "2" },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
      });
      expect(control).toHaveBeenCalledOnce();
    } else if (boundary === "gap") await stepReplay();
    else if (boundary === "codec")
      rerender(
        <ReplayPanel
          {...props}
          terminalSettings={{
            receiveMode: "text",
            receiveEncoding: "ascii",
            sendMode: "text",
            lineEnding: { kind: "none" },
          }}
        />,
      );
    await stepReplay();
    expect(screen.getByText("��")).toBeVisible();
    expect(screen.queryByText("🚀")).not.toBeInTheDocument();
  },
);

it("requests an atomic one-record step while preserving the explicit replay read budget", async () => {
  const result: ReplayReadResult = {
    records: [],
    readerGeneration: "1",
    nextRecord: "43",
    atEnd: false,
    playback: {
      rate: { kind: "timed", speedPercent: 100 },
      paused: true,
      breakpointRecord: "43",
      breakpointHit: false,
    },
  };
  const { playback, ...position } = result;
  const read = vi
    .fn()
    .mockResolvedValueOnce(result)
    .mockResolvedValueOnce({
      ...position,
      playback: { ...playback, paused: false },
    })
    .mockResolvedValueOnce({
      ...position,
      playback: { ...playback, breakpointHit: true },
    });
  const control = vi.fn().mockResolvedValue(position);
  render(
    <ReplayPanel
      session={session()}
      read={read}
      readRecord={vi.fn()}
      control={control}
      playbackSupported
      disabled={false}
      labels={labels}
    />,
  );
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Step one record" }));
  await screen.findByText("Paused");
  const raw = {
    sessionId: "session",
    sessionEpoch: "1",
    maxBytes: "65536",
  };
  expect(read).toHaveBeenNthCalledWith(
    1,
    { ...raw, maxRecords: "1", reportPlayback: true, singleStep: true },
    expect.any(AbortSignal),
  );
  expect(control).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Resume replay" }));
  await screen.findByText("Next record 43");
  expect(control).toHaveBeenCalledWith(
    { sessionId: "session", sessionEpoch: "1", paused: false },
    expect.any(AbortSignal),
  );
  expect(read).toHaveBeenNthCalledWith(
    2,
    { ...raw, maxRecords: "1", inspectPlayback: true },
    expect.any(AbortSignal),
  );
  fireEvent.click(screen.getByRole("button", { name: "Read replay" }));
  await screen.findByText("Breakpoint reached 43");
  expect(read).toHaveBeenNthCalledWith(
    3,
    { ...raw, maxRecords: "100", reportPlayback: true },
    expect.any(AbortSignal),
  );
});

it("sets and clears an exact breakpoint using snapshots requested after the control terminal", async () => {
  const record = "9007199254740999";
  const playback = {
    rate: { kind: "fastest" },
    paused: false,
    breakpointHit: false,
  } as const;
  const result: ReplayReadResult = {
    records: [],
    readerGeneration: "1",
    nextRecord: "1",
    atEnd: false,
  };
  let complete!: (reply: ReplayReadResult) => void;
  const control = vi
    .fn<
      (
        _params: ReplayControlParams,
        _signal?: AbortSignal,
      ) => Promise<ReplayReadResult>
    >()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    )
    .mockResolvedValueOnce(result);
  const read = vi
    .fn()
    .mockResolvedValueOnce({
      ...result,
      playback: { ...playback, breakpointRecord: record },
    })
    .mockResolvedValueOnce({ ...result, playback });
  render(
    <ReplayPanel
      session={session()}
      read={read}
      readRecord={vi.fn()}
      control={control}
      playbackSupported
      disabled={false}
      labels={labels}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Playback options" }));
  const input = screen.getByRole("textbox", { name: "Breakpoint record" });
  const set = screen.getByRole("button", { name: "Set breakpoint" });
  const clear = screen.getByRole("button", { name: "Clear breakpoint" });
  expect(set).toBeDisabled();
  expect(clear).toBeDisabled();
  fireEvent.change(input, { target: { value: "0" } });
  expect(set).toBeDisabled();
  expect(input).toHaveAccessibleDescription(/positive/);
  fireEvent.change(input, { target: { value: record } });
  fireEvent.click(set);
  const base = {
    sessionId: "session",
    sessionEpoch: "1",
    paused: false,
  };
  expect(control).toHaveBeenNthCalledWith(
    1,
    { ...base, playback: { kind: "set_breakpoint", record } },
    expect.any(AbortSignal),
  );
  expect(clear).toBeDisabled();
  expect(read).not.toHaveBeenCalled();
  await act(async () => complete(result));
  expect(clear).toBeEnabled();
  fireEvent.click(clear);
  await waitFor(() => expect(input).toHaveValue(""));
  expect(control).toHaveBeenNthCalledWith(
    2,
    { ...base, playback: { kind: "set_breakpoint" } },
    expect.any(AbortSignal),
  );
  expect(read).toHaveBeenCalledTimes(2);
  for (const call of [1, 2]) {
    expect(read).toHaveBeenNthCalledWith(
      call,
      {
        sessionId: "session",
        sessionEpoch: "1",
        maxRecords: "1",
        maxBytes: "65536",
        inspectPlayback: true,
      },
      expect.any(AbortSignal),
    );
  }
});

it("preserves the confirmed control position when inspecting playback fails", async () => {
  const control = vi.fn().mockResolvedValue({
    records: [],
    readerGeneration: "2",
    nextRecord: "5",
    atEnd: false,
  } satisfies ReplayReadResult);
  const read = vi
    .fn()
    .mockRejectedValue(new Error("Playback inspection failed"));
  render(
    <ReplayPanel
      session={session()}
      read={read}
      readRecord={vi.fn()}
      control={control}
      playbackSupported
      disabled={false}
      labels={labels}
    />,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Seek to record" }), {
    target: { value: "5" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Seek to record" }));
  await screen.findByText("Next record 5");
  expect(control).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
});

const recordingName = "south-line-replay-with-long-recording-filename.swbc";
const match: ReplaySearchHit = {
  firstRecord: "43",
  lastRecord: "44",
  byteStart: "9007199254740993",
  byteEnd: "9007199254740997",
  direction: "rx",
};
const searchLabels = createTranslator(en);
const allowSearch: HostContextValue["watchActions"] = (inputs, publish) => {
  publish(
    inputs.map((input) => ({
      input,
      result: { actionId: input.actionId, target: input.target, allowed: true },
      error: null,
    })),
  );
  return () => {};
};

it("checks replay authority before submitting samples and discards a late learning receipt after revocation", async () => {
  let publishAccess = (_allowed: boolean) => {};
  const watchActions: HostContextValue["watchActions"] = (inputs, publish) => {
    publishAccess = (allowed) =>
      publish(
        inputs.map((input) => ({
          input,
          result: { actionId: input.actionId, target: input.target, allowed },
          error: null,
        })),
      );
    publishAccess(true);
    return () => {};
  };
  let allowed = false;
  const checkAction = vi.fn<ReplayProtocolLearningAccess["checkAction"]>(
    async ({ actionId, target }) => ({ actionId, target, allowed }),
  );
  const target = { hostId: "host", kind: "host", id: "host" };
  const actionId = "swb.builtin.protocol-learning.infer";
  const replaySession = session("replay");
  const replayTarget = {
    hostId: "host",
    kind: "session",
    id: replaySession.sessionId,
    sessionId: replaySession.sessionId,
    sessionEpoch: replaySession.sessionEpoch,
  };
  const accepted = {
    ...operation("replay-learn"),
    target: replayTarget,
    actionId,
  };
  let complete = () => {};
  const waitForOperation = vi.fn<
    ReplayProtocolLearningAccess["waitForOperation"]
  >(
    () =>
      new Promise((resolve) => {
        complete = () =>
          resolve({
            ...accepted,
            result: {
              kind: "reference",
              value: {
                resultRef: {
                  hostId: "host",
                  kind: "plugin_result",
                  id: accepted.operationId,
                  revision: "1",
                },
              },
            },
          });
      }),
  );
  const invoke = vi.fn(async () => accepted);
  const readFile = vi.fn();
  const read = vi.fn(async (): Promise<ReplayReadResult> => ({
    mode: "raw",
    atEnd: false,
    nextRecord: "2",
    readerGeneration: "1",
    records: [
      {
        kind: "inline",
        record: {
          recordOrdinal: "1",
          entry: {
            kind: "event",
            value: {
              kind: "rx",
              hostId: "recording-host",
              instanceEpoch: "2",
              sessionId: "recorded-line",
              sessionEpoch: "3",
              configurationRevision: "1",
              eventSeq: "11",
              time: {
                sourceMonoNs: "10",
                clockId: "capture-clock",
                receivedWallTime: "2026-11-24T00:00:00Z",
                precision: {
                  source: "host_read",
                  resolutionNs: "1",
                  syncMethod: "none",
                },
              },
              payload: {
                byteStart: "9007199254740997",
                byteEnd: "9007199254741005",
                bytesBase64: "pQEBAqUCAwQ=",
              },
            },
          },
        },
      },
    ],
  }));
  render(
    <I18nContext.Provider value={{ language: "en", t: searchLabels }}>
      <ReplayPanel
        session={session("replay")}
        labels={labels}
        disabled={false}
        read={read}
        readRecord={vi.fn()}
        control={vi.fn()}
        learning={{
          target,
          actionId,
          watchActions,
          checkAction,
          invoke,
          waitForOperation,
          readFile,
        }}
      />
    </I18nContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.readReplay }));
  const trigger = screen.getByRole("button", { name: labels.replayFieldChart });
  await waitFor(() => expect(trigger).toBeEnabled());
  await act(async () => {
    fireEvent.click(trigger);
    await import("./replay-field-chart");
  });
  const dialog = within(
    screen.getByRole("dialog", { name: labels.replayFieldChart }),
  );
  fireEvent.change(
    await dialog.findByLabelText(en["workbench.fieldChart.replayOffset"]),
    {
      target: { value: "9007199254740997" },
    },
  );
  fireEvent.change(dialog.getByLabelText(en["workbench.framing.fixedLength"]), {
    target: { value: "4" },
  });
  fireEvent.click(
    dialog.getByRole("button", {
      name: en["workbench.learning.addReplaySample"],
    }),
  );
  const group = within(
    await dialog.findByRole("group", {
      name: en["workbench.learning.samples"],
    }),
  );
  fireEvent.click(group.getByRole("checkbox"));
  const analyze = group.getByRole("button", {
    name: en["workbench.learning.analyze"],
  });
  fireEvent.click(analyze);
  await dialog.findByRole("alert");
  expect(invoke).not.toHaveBeenCalled();
  expect(checkAction.mock.calls[0]?.[0]).toMatchObject({
    actionId: "replay.read",
    target: { hostId: "host", kind: "session", id: "replay" },
  });
  allowed = true;
  fireEvent.click(analyze);
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
  expect(invoke).toHaveBeenCalledWith(
    expect.objectContaining({ target: replayTarget }),
    expect.any(AbortSignal),
  );
  allowed = false;
  await act(async () => complete());
  await dialog.findByRole("alert");
  expect(readFile).not.toHaveBeenCalled();

  allowed = true;
  fireEvent.click(analyze);
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledTimes(2));
  await act(async () => publishAccess(false));
  expect(
    dialog.queryByText(en["workbench.learning.title"]),
  ).not.toBeInTheDocument();
  await act(async () => complete());
  expect(readFile).not.toHaveBeenCalled();
  await act(async () => publishAccess(true));
  expect(dialog.queryByRole("checkbox")).not.toBeInTheDocument();
});

it("removes a visible search page on source revocation and starts clean after regrant", async () => {
  let publishAccess = (_allowed: boolean) => {};
  const watchActions: HostContextValue["watchActions"] = (inputs, publish) => {
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.actionId).toBe("replay.read");
    publishAccess = (allowed) =>
      publish(
        inputs.map((input) => ({
          input,
          result: { actionId: input.actionId, target: input.target, allowed },
          error: null,
        })),
      );
    publishAccess(true);
    return () => {};
  };
  const run = vi.fn(
    async ({ command }: ReplaySearchParams): Promise<ReplaySearchResult> =>
      command.kind === "stop"
        ? { kind: "stopped", searchId: command.searchId, stopped: true }
        : searchPage(command.searchId, "1", [match]),
  );
  render(
    <ReplayPanel
      session={session()}
      labels={labels}
      disabled={false}
      playbackSupported
      read={vi.fn()}
      readRecord={vi.fn()}
      control={vi.fn()}
      search={{ run, t: searchLabels, hostId: "host", watchActions }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search recording" }));
  const dialog = screen.getByRole("dialog", { name: "Search recording" });
  fireEvent.change(
    within(dialog).getByRole("textbox", { name: "Search content" }),
    {
      target: { value: "PING" },
    },
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Start search" }));
  expect(
    await within(dialog).findByRole("button", { name: "Continue search" }),
  ).toBeVisible();
  await act(async () => publishAccess(false));
  expect(
    screen.queryByRole("dialog", { name: "Search recording" }),
  ).not.toBeInTheDocument();
  expect(run.mock.calls.map(([request]) => request.command.kind)).toEqual([
    "start",
    "stop",
  ]);
  await act(async () => publishAccess(true));
  fireEvent.click(screen.getByRole("button", { name: "Search recording" }));
  const nextDialog = screen.getByRole("dialog", { name: "Search recording" });
  expect(
    within(nextDialog).getByRole("textbox", { name: "Search content" }),
  ).toHaveValue("");
  expect(
    within(nextDialog).queryByRole("button", { name: "Continue search" }),
  ).not.toBeInTheDocument();
});

function searchPage(
  searchId: string,
  page: string,
  hits: ReplaySearchHit[],
  complete = false,
): ReplaySearchResult {
  return {
    kind: "page",
    searchId,
    page,
    result: { hits, scannedRecords: page, totalRecords: "100", complete },
  };
}

it("browses and restores exact archive ordinals without moving playback", async () => {
  const play: ReplayReadResult = {
    records: [],
    readerGeneration: "3",
    nextRecord: "17",
    atEnd: false,
    playback: {
      rate: { kind: "fastest" },
      paused: false,
      breakpointHit: false,
    },
  };
  const byteBase = BigInt(match.byteStart) - 42n * 4n;
  const captureRx = (ordinal: string): CaptureRecord => ({
    recordOrdinal: ordinal,
    entry: {
      kind: "event",
      value: {
        hostId: "host",
        instanceEpoch: "1",
        sessionId: "session",
        sessionEpoch: "1",
        eventSeq: ordinal,
        configurationRevision: "1",
        time: {
          clockId: "clock",
          sourceMonoNs: ordinal,
          receivedWallTime: "2026-11-08T00:00:00Z",
          precision: {
            source: "host_read",
            resolutionNs: "1",
            syncMethod: "none",
          },
        },
        kind: "rx",
        payload: {
          bytesBase64: ordinal === "43" ? "UElORw==" : "TkVYVA==",
          byteStart: String(byteBase + (BigInt(ordinal) - 1n) * 4n),
          byteEnd: String(byteBase + BigInt(ordinal) * 4n),
        },
      },
    },
  });
  const readRecord = vi.fn(
    async ({ recordOrdinal }: { recordOrdinal: string }) =>
      captureRx(recordOrdinal),
  );
  const read = vi.fn(
    async (
      params: ReplayReadParams,
      _signal?: AbortSignal,
    ): Promise<ReplayReadResult> => {
      if (!params.archive) return play;
      const first =
        BigInt(params.archive.record) -
        (params.archive.kind === "before" ? 1n : 0n);
      const records: ReplayReadResult["records"] =
        first === 43n
          ? [
              {
                kind: "reference",
                recordOrdinal: "43",
                jsonBytes: "200",
                jsonSha256: "a".repeat(64),
                recordRef: {
                  hostId: "host",
                  kind: "capture_record",
                  id: "archive-record",
                  revision: "1",
                },
              },
              { kind: "inline", record: captureRx("44") },
            ]
          : [{ kind: "inline", record: captureRx(String(first)) }];
      return {
        records,
        readerGeneration: "3",
        nextRecord: String(first + BigInt(records.length)),
        atEnd: first === 1000000n,
        archiveTotalRecords: "1000000",
      };
    },
  );
  const control = vi.fn();
  const run = vi.fn(
    async ({ command }: ReplaySearchParams): Promise<ReplaySearchResult> =>
      command.kind === "stop"
        ? { kind: "stopped", searchId: command.searchId, stopped: true }
        : searchPage(
            command.searchId,
            "1",
            [{ ...match, lastRecord: "43" }],
            true,
          ),
  );
  let publishAccess = (_allowed?: boolean, _renewing?: boolean) => {};
  const watchActions: HostContextValue["watchActions"] = (inputs, publish) => {
    publishAccess = (allowed, renewing) =>
      publish(
        inputs.map((input) => ({
          input,
          result: allowed === undefined ? null : { ...input, allowed },
          error: null,
          ...(renewing ? { renewing: true as const } : {}),
        })),
      );
    publishAccess(true);
    return () => {};
  };
  const archiveAccess = { hostId: "host", watchActions };
  render(
    <ReplayPanel
      session={session()}
      labels={labels}
      disabled={false}
      playbackSupported
      archiveAccess={archiveAccess}
      presentationLabels={
        workbenchLayoutLabels(createTranslator(en)).presentation
      }
      read={read}
      readRecord={readRecord}
      control={control}
      search={{ ...archiveAccess, run, t: searchLabels }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.readReplay }));
  expect(
    await screen.findByText(labels.replayNextRecord + " 17"),
  ).toBeVisible();
  const toggle = screen.getByRole("button", { name: labels.browseReplay });
  fireEvent.click(toggle);
  expect(await screen.findByText("1–1 / 1000000")).toBeVisible();
  expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(
    screen.getByRole("button", { name: labels.previousReplayPage }),
  ).toHaveAttribute("aria-disabled", "true");
  const seek = screen.getByRole("textbox", { name: labels.seekRecord });
  fireEvent.change(seek, { target: { value: "1000000" } });
  fireEvent.keyDown(seek, { key: "Enter" });
  expect(await screen.findByText("1000000–1000000 / 1000000")).toBeVisible();
  expect(
    screen.getByRole("button", { name: labels.nextReplayPage }),
  ).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(
    screen.getByRole("button", { name: labels.previousReplayPage }),
  );
  expect(await screen.findByText("999999–999999 / 1000000")).toBeVisible();
  expect(read.mock.lastCall?.[0].archive).toEqual({
    kind: "before",
    record: "1000000",
  });
  fireEvent.click(screen.getByRole("button", { name: labels.nextReplayPage }));
  expect(await screen.findByText("1000000–1000000 / 1000000")).toBeVisible();
  const readsBeforeRecheck = read.mock.calls.length;
  await act(async () => publishAccess(undefined, true));
  expect(
    screen.queryByText("1000000–1000000 / 1000000"),
  ).not.toBeInTheDocument();
  const terminal = screen.getByRole("log", { name: labels.terminal });
  expect(terminal).toHaveAttribute("data-fixed-page", "true");
  expect(terminal).toHaveAttribute("data-following", "false");
  expect(terminal.querySelector("[data-stream-row-index]")).toBeNull();
  expect(toggle).toHaveAttribute("aria-disabled", "true");
  await act(async () => publishAccess(true));
  expect(await screen.findByText("1000000–1000000 / 1000000")).toBeVisible();
  expect(read).toHaveBeenCalledTimes(readsBeforeRecheck);

  await act(async () => publishAccess());
  expect(
    screen.queryByText("1000000–1000000 / 1000000"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText(labels.replayNextRecord + " 17"),
  ).not.toBeInTheDocument();
  expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(toggle).toHaveAttribute("aria-disabled", "true");
  expect(read).toHaveBeenCalledTimes(readsBeforeRecheck);

  let finishRestore: ((page: ReplayReadResult) => void) | undefined;
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRestore = resolve;
      }),
  );
  await act(async () => publishAccess(true));
  expect(read).toHaveBeenCalledTimes(readsBeforeRecheck + 1);
  const restoreSignal = read.mock.lastCall?.[1];
  await act(async () => publishAccess());
  expect(restoreSignal?.aborted).toBe(false);
  await act(async () =>
    finishRestore?.({
      readerGeneration: "3",
      records: [{ kind: "inline", record: captureRx("1000000") }],
      nextRecord: "1000001",
      archiveTotalRecords: "1000000",
      atEnd: true,
    }),
  );
  expect(
    screen.queryByText("1000000–1000000 / 1000000"),
  ).not.toBeInTheDocument();
  await act(async () => publishAccess(true));
  expect(await screen.findByText("1000000–1000000 / 1000000")).toBeVisible();
  expect(read).toHaveBeenCalledTimes(readsBeforeRecheck + 1);
  expect(read.mock.lastCall?.[0].archive).toEqual({
    kind: "from",
    record: "1000000",
  });

  fireEvent.click(screen.getByRole("button", { name: "Search recording" }));
  const dialog = screen.getByRole("dialog", { name: "Search recording" });
  fireEvent.change(
    within(dialog).getByRole("textbox", { name: "Search content" }),
    {
      target: { value: "PING" },
    },
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Start search" }));
  fireEvent.click(
    await within(dialog).findByRole("button", { name: "Go to record" }),
  );
  expect(
    await screen.findByText(/43–44 \/ 1000000.*Located record 43/),
  ).toBeVisible();
  expect(readRecord).toHaveBeenCalledWith(
    expect.objectContaining({ recordOrdinal: "43" }),
    expect.any(AbortSignal),
  );
  const log = screen.getByRole("log", { name: "Receive" });
  expect(log).toHaveTextContent(/PING.*NEXT/s);
  expect(log).toHaveAttribute("data-fixed-page", "true");
  expect(log).toHaveTextContent(labels.replay);
  expect(log).toHaveTextContent(labels.terminal);
  expect(read.mock.lastCall?.[0].archive).toEqual({
    kind: "from",
    record: "43",
  });
  expect(control).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(screen.getByText(labels.replayNextRecord + " 17")).toBeVisible();
  expect(toggle).toHaveAttribute("aria-pressed", "false");
});

it("aborts a pending archive page on source revocation and discards the late result", async () => {
  let publishAccess = (_allowed: boolean) => {};
  const watchActions: HostContextValue["watchActions"] = (inputs, publish) => {
    publishAccess = (allowed) =>
      publish(
        inputs.map((input) => ({
          input,
          result: { actionId: input.actionId, target: input.target, allowed },
          error: null,
        })),
      );
    publishAccess(true);
    return () => {};
  };
  let finish: ((value: ReplayReadResult) => void) | undefined;
  const read = vi.fn((params: ReplayReadParams, _signal?: AbortSignal) => {
    if (params.archive) {
      return new Promise<ReplayReadResult>((resolve) => {
        finish = resolve;
      });
    }
    return Promise.resolve<ReplayReadResult>({
      readerGeneration: "1",
      nextRecord: "17",
      atEnd: false,
      records: [],
      playback: {
        rate: { kind: "fastest" },
        paused: false,
        breakpointHit: false,
      },
    });
  });
  render(
    <ReplayPanel
      session={session()}
      labels={labels}
      disabled={false}
      playbackSupported
      archiveAccess={{ hostId: "host", watchActions }}
      read={read}
      readRecord={vi.fn()}
      control={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.readReplay }));
  expect(
    await screen.findByText(labels.replayNextRecord + " 17"),
  ).toBeVisible();
  const toggle = screen.getByRole("button", { name: labels.browseReplay });
  fireEvent.click(toggle);
  const signal = read.mock.lastCall?.[1];
  expect(signal?.aborted).toBe(false);
  await act(async () => publishAccess(false));
  expect(signal?.aborted).toBe(true);
  expect(
    screen.queryByText(labels.replayNextRecord + " 17"),
  ).not.toBeInTheDocument();
  await act(async () =>
    finish?.({
      readerGeneration: "1",
      nextRecord: "1",
      archiveTotalRecords: "0",
      atEnd: true,
      records: [],
    }),
  );
  await act(async () => publishAccess(true));
  expect(
    screen.getByRole("button", { name: labels.browseReplay }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(
    screen.queryByRole("button", { name: labels.nextReplayPage }),
  ).not.toBeInTheDocument();
});

it("retracts a visible archive immediately when a read detects a changed source", async () => {
  const gap: CaptureRecord = {
    recordOrdinal: "1",
    entry: {
      kind: "reader_gap",
      value: {
        hostId: "host",
        instanceEpoch: "1",
        sessionId: "original",
        sessionEpoch: "1",
        reason: "capture_overflow",
        missingEventRange: { start: "1", end: "2" },
      },
    },
  };
  const first: ReplayReadResult = {
    mode: "redacted",
    records: [{ kind: "inline", record: gap }],
    readerGeneration: "1",
    nextRecord: "2",
    atEnd: false,
    archiveTotalRecords: "3",
  };
  const second: ReplayReadResult = {
    ...first,
    nextRecord: "3",
    records: [
      {
        kind: "inline",
        record: { ...gap, recordOrdinal: "2" },
      },
    ],
  };
  const read = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockRejectedValueOnce({ code: "SOURCE_CHANGED" });
  render(
    <ReplayPanel
      session={session()}
      labels={labels}
      disabled={false}
      archiveAccess={{ hostId: "host", watchActions: allowSearch }}
      read={read}
      readRecord={vi.fn()}
      control={vi.fn()}
    />,
  );
  const toggle = screen.getByRole("button", { name: labels.browseReplay });
  fireEvent.click(toggle);
  const original = await screen.findByRole("list", {
    name: labels.captureRedacted,
  });
  original.scrollTop = 50;
  const next = screen.getByRole("button", { name: labels.nextReplayPage });
  fireEvent.click(next);
  const updated = await screen.findByText("#2");
  const list = screen.getByRole("list", { name: labels.captureRedacted });
  expect(list).toContainElement(updated);
  expect(list.scrollTop).toBe(0);
  expect(list).not.toBe(original);

  next.focus();
  fireEvent.click(next);
  await waitFor(() => {
    expect(list).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).toHaveFocus();
  });
  expect(toggle).toHaveAttribute("aria-disabled", "false");
});

it.each(["scan", "locate", "revoke", "capability"] as const)(
  "clears the archive and keeps a focus target when search loses source access during %s",
  async (phase) => {
    const initial: ReplayReadResult = {
      archiveTotalRecords: "1",
      readerGeneration: "1",
      nextRecord: "2",
      atEnd: true,
      records: [
        {
          kind: "inline",
          record: {
            recordOrdinal: "1",
            entry: {
              kind: "reader_gap",
              value: {
                hostId: "host",
                instanceEpoch: "1",
                sessionId: "prior",
                sessionEpoch: "1",
                reason: "capture_overflow",
                missingEventRange: { start: "1", end: "2" },
              },
            },
          },
        },
      ],
    };
    const read = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockRejectedValue({ code: "SOURCE_CHANGED" });
    const run = vi.fn(
      async ({ command }: ReplaySearchParams): Promise<ReplaySearchResult> => {
        if (command.kind === "stop")
          return { kind: "stopped", searchId: command.searchId, stopped: true };
        if (phase === "scan") throw { code: "SOURCE_CHANGED" };
        return searchPage(command.searchId, "1", [match], true);
      },
    );
    let publishAccess = (_allowed: boolean) => {};
    const watchActions: HostContextValue["watchActions"] = (
      inputs,
      publish,
    ) => {
      publishAccess = (allowed) =>
        publish(
          inputs.map((input) => ({
            input,
            result: { actionId: input.actionId, target: input.target, allowed },
            error: null,
          })),
        );
      publishAccess(true);
      return () => {};
    };
    const archiveAccess = { hostId: "host", watchActions };
    const props = {
      session: session(),
      labels,
      disabled: false,
      playbackSupported: true,
      archiveAccess,
      read,
      readRecord: vi.fn(),
      control: vi.fn(),
      search: { ...archiveAccess, run, t: searchLabels },
    };
    const { rerender } = render(<ReplayPanel {...props} />);
    const seek = screen.getByRole("textbox", { name: labels.seekRecord });
    const toggle = screen.getByRole("button", { name: labels.browseReplay });
    fireEvent.click(toggle);
    expect(await screen.findByText("1–1 / 1")).toBeVisible();
    const trigger = screen.getByRole("button", { name: "Search recording" });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Search recording" });
    if (phase === "revoke") {
      await act(async () => publishAccess(false));
    } else if (phase === "capability") {
      rerender(
        <ReplayPanel {...props} archiveAccess={undefined} search={undefined} />,
      );
    } else {
      fireEvent.change(
        within(dialog).getByRole("textbox", { name: "Search content" }),
        {
          target: { value: "PING" },
        },
      );
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Start search" }),
      );
      if (phase === "locate") {
        fireEvent.click(
          await within(dialog).findByRole("button", { name: "Go to record" }),
        );
      } else {
        await within(dialog).findByText(
          en["workbench.replaySearchUnavailable"],
        );
        fireEvent.keyDown(
          within(dialog).getByRole("textbox", { name: "Search content" }),
          {
            key: "Escape",
          },
        );
      }
    }
    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument();
      expect(screen.queryByText("1–1 / 1")).not.toBeInTheDocument();
      const focus =
        phase === "scan" ? trigger : phase === "capability" ? seek : toggle;
      expect(focus).toHaveFocus();
    });
  },
);

it("scans to a hit, reads its first record without resuming playback and restores focus", async () => {
  const run = vi.fn(
    async ({ command }: ReplaySearchParams): Promise<ReplaySearchResult> => {
      if (command.kind === "stop")
        return { kind: "stopped", searchId: command.searchId, stopped: true };
      return command.kind === "start"
        ? searchPage(command.searchId, "1", [])
        : searchPage(command.searchId, command.page, [match]);
    },
  );
  const control = vi.fn().mockResolvedValue({
    records: [],
    readerGeneration: "3",
    nextRecord: "43",
    atEnd: false,
  });
  const read = vi.fn().mockResolvedValue({
    records: [
      {
        kind: "reference",
        recordOrdinal: "43",
        jsonBytes: "200",
        jsonSha256: "a".repeat(64),
        recordRef: {
          hostId: "host",
          kind: "capture_record",
          id: "large-record",
          revision: "1",
        },
      },
    ],
    readerGeneration: "3",
    nextRecord: "44",
    atEnd: false,
    playback: { rate: { kind: "fastest" }, paused: true },
  });
  render(
    <ReplayPanel
      session={session()}
      labels={labels}
      disabled={false}
      playbackSupported
      read={read}
      readRecord={vi.fn()}
      control={control}
      search={{
        run,
        t: searchLabels,
        hostId: "host",
        watchActions: allowSearch,
      }}
      recordingName={recordingName}
    />,
  );
  const trigger = screen.getByRole("button", { name: "Search recording" });
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Search recording" });
  const input = within(dialog).getByRole("textbox", { name: "Search content" });
  expect(input).toHaveFocus();
  expect(within(dialog).getByText(recordingName)).toBeVisible();
  fireEvent.change(input, { target: { value: "x".repeat(257) } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Start search" }));
  await within(dialog).findByRole("alert");
  expect(input).toHaveAccessibleDescription(/256/);
  expect(run).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "PING" } });
  expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Start search" }));
  expect(
    await within(dialog).findByText(
      "Record 43–44 · bytes [9007199254740993, 9007199254740997)",
    ),
  ).toBeVisible();
  expect(run.mock.calls.map(([request]) => request.command.kind)).toEqual([
    "start",
    "next",
  ]);
  expect(run.mock.calls[0]?.[0].command).toMatchObject({
    kind: "start",
    bytesBase64: "UElORw==",
  });
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Go to record" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(trigger).toHaveFocus();
  expect(control).toHaveBeenCalledWith(
    expect.objectContaining({ paused: true, seekRecord: "43" }),
    expect.any(AbortSignal),
  );
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({ singleStep: true, maxRecords: "1" }),
    expect.any(AbortSignal),
  );
  expect(screen.getByText(/Located record 43.*9007199254740993/)).toBeVisible();
  await waitFor(() =>
    expect(run.mock.calls.at(-1)?.[0].command.kind).toBe("stop"),
  );
});

it("reconciles a stop acknowledged before the first search page arrives", async () => {
  let complete!: (page: ReplaySearchResult) => void;
  const pending = new Promise<ReplaySearchResult>((resolve) => {
    complete = resolve;
  });
  const run = vi.fn(
    ({ command }: ReplaySearchParams): Promise<ReplaySearchResult> => {
      if (command.kind === "stop")
        return Promise.resolve({
          kind: "stopped",
          searchId: command.searchId,
          stopped: false,
        });
      return pending;
    },
  );
  render(
    <ReplayPanel
      session={session()}
      labels={labels}
      disabled={false}
      playbackSupported
      read={vi.fn()}
      readRecord={vi.fn()}
      control={vi.fn()}
      search={{
        run,
        t: searchLabels,
        hostId: "host",
        watchActions: allowSearch,
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search recording" }));
  const dialog = screen.getByRole("dialog", { name: "Search recording" });
  fireEvent.change(
    within(dialog).getByRole("textbox", { name: "Search content" }),
    { target: { value: "PING" } },
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Start search" }));
  fireEvent.click(
    await within(dialog).findByRole("button", { name: "Stop search" }),
  );
  expect(
    await within(dialog).findByText("Waiting for search to stop…"),
  ).toBeVisible();
  expect(run.mock.calls.map(([request]) => request.command.kind)).toEqual([
    "start",
    "stop",
  ]);
  const id = run.mock.calls[0]![0].command.searchId;
  await act(async () => complete(searchPage(id, "1", [match])));
  expect(await within(dialog).findByText("Search stopped.")).toBeVisible();
  expect(run.mock.calls.map(([request]) => request.command)).toEqual([
    expect.objectContaining({ kind: "start", searchId: id }),
    { kind: "stop", searchId: id },
    { kind: "stop", searchId: id },
  ]);
  expect(
    within(dialog).queryByRole("list", { name: "Search matches" }),
  ).not.toBeInTheDocument();
});

it.each(["stop", "reopen", "unmount"] as const)(
  "discards a replacement waiting for a previous search to stop on %s",
  async (action) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn(
      async ({ command }: ReplaySearchParams): Promise<ReplaySearchResult> => {
        if (command.kind === "stop") {
          await held;
          return { kind: "stopped", searchId: command.searchId, stopped: true };
        }
        return searchPage(command.searchId, "1", [match]);
      },
    );
    const view = render(
      <ReplayPanel
        session={session()}
        labels={labels}
        disabled={false}
        playbackSupported
        read={vi.fn()}
        readRecord={vi.fn()}
        control={vi.fn()}
        search={{
          run,
          t: searchLabels,
          hostId: "host",
          watchActions: allowSearch,
        }}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Search recording" });
    const dialog = () =>
      within(screen.getByRole("dialog", { name: "Search recording" }));
    const submit = (value: string) => {
      fireEvent.change(
        dialog().getByRole("textbox", { name: "Search content" }),
        { target: { value } },
      );
      fireEvent.click(dialog().getByRole("button", { name: "Start search" }));
    };
    fireEvent.click(trigger);
    submit("PING");
    await dialog().findByRole("button", { name: "Continue search" });
    submit("OLD");
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1]![0].command).toEqual({
      kind: "stop",
      searchId: run.mock.calls[0]![0].command.searchId,
    });
    if (action === "unmount") {
      view.unmount();
    } else if (action === "reopen") {
      fireEvent.click(dialog().getByRole("button", { name: labels.closeView }));
      await waitFor(() => expect(trigger).toHaveFocus());
      fireEvent.click(trigger);
      submit("PONG");
    } else {
      fireEvent.click(dialog().getByRole("button", { name: "Stop search" }));
      expect(dialog().getByText("Waiting for search to stop…")).toBeVisible();
      expect(
        dialog().getByRole("button", { name: "Start search" }),
      ).toBeDisabled();
    }
    expect(run).toHaveBeenCalledTimes(2);
    await act(async () => release());
    if (action === "unmount") {
      expect(run).toHaveBeenCalledTimes(2);
      return;
    }
    if (action === "stop") {
      expect(dialog().getByText("Search stopped.")).toBeVisible();
      expect(run).toHaveBeenCalledTimes(2);
      submit("PONG");
    }
    await dialog().findByRole("list", { name: "Search matches" });
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[2]![0].command).toMatchObject({
      kind: "start",
      bytesBase64: "UE9ORw==",
    });
  },
);

it("keeps results scoped to the submitted input and clears them when the recording changes", async () => {
  const run = vi.fn(
    async ({ command }: ReplaySearchParams): Promise<ReplaySearchResult> => {
      if (command.kind === "start")
        return searchPage(command.searchId, "1", [match]);
      if (command.kind === "next") throw { code: "SOURCE_CHANGED" };
      return { kind: "stopped", searchId: command.searchId, stopped: true };
    },
  );
  render(
    <ReplayPanel
      session={session()}
      labels={labels}
      disabled={false}
      playbackSupported
      read={vi.fn()}
      readRecord={vi.fn()}
      control={vi.fn()}
      search={{
        run,
        t: searchLabels,
        hostId: "host",
        watchActions: allowSearch,
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search recording" }));
  const dialog = screen.getByRole("dialog", { name: "Search recording" });
  const input = within(dialog).getByRole("textbox", { name: "Search content" });
  fireEvent.change(input, { target: { value: "PING" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Start search" }));
  expect(
    await within(dialog).findByRole("list", { name: "Search matches" }),
  ).toBeVisible();
  fireEvent.change(input, { target: { value: "OTHER" } });
  expect(
    within(dialog).queryByRole("list", { name: "Search matches" }),
  ).not.toBeInTheDocument();
  expect(
    within(dialog).queryByRole("button", { name: "Continue search" }),
  ).not.toBeInTheDocument();

  fireEvent.change(input, { target: { value: "PING" } });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Continue search" }),
  );
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Recording access changed.",
  );
  expect(
    within(dialog).queryByRole("list", { name: "Search matches" }),
  ).not.toBeInTheDocument();
});
