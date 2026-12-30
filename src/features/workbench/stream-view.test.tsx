import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster, toast } from "sonner";
import type { StreamItem } from "@serial-workbench/contracts";
import { defaults } from "@serial-workbench/contracts";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as base64 from "@/lib/base64";
import { ReceiveHistoryBuffer } from "@/lib/receive-history";
import { en } from "@/i18n/en";
import { prepareTextEncoding } from "@/lib/text-encoding";
import { zhCN } from "@/i18n/zh-CN";
import { captureProvenanceLabels } from "./capture-provenance-labels";
import { createTranslator } from "@/i18n/translate";
import * as tauri from "@/lib/tauri";
import * as streamSearch from "./stream-search-client";
import { StreamView } from "./stream-view";
import { renderStreamHighlights } from "./stream-highlight-text";
import { workbenchLayoutLabels } from "./layout-labels";
import { labels, txItem } from "./test-fixtures";
import { compactStreamTime } from "./stream-presentation";

it("keeps rule colors on both sides of a search hit without duplicating text", () => {
  const { container } = render(
    <span>
      {renderStreamHighlights(
        "123456789",
        [
          { start: 1, end: 4, rule: 0 },
          { start: 5, end: 8, rule: 0 },
        ],
        [
          {
            id: "code",
            mode: "keyword",
            enabled: true,
            bold: true,
            pattern: "code",
          },
        ],
        { start: 2, end: 7 },
      )}
    </span>,
  );
  expect(container.textContent).toBe("123456789");
  expect(container.querySelector("mark")?.textContent).toBe("34567");
  expect(
    Array.from(
      container.querySelectorAll("[data-stream-highlight]"),
      (el) => el.textContent,
    ),
  ).toEqual(["2", "8"]);
});

it.each(["text", "hex"] as const)(
  "keeps empty messages distinct at the same byte offset during %s replay",
  (mode) => {
    const source = txItem("tx");
    if (source.kind !== "source") throw new Error("Expected source fixture");
    const items: StreamItem[] = ["a", "", "", "b"].map((value, index) => ({
      kind: "source",
      event: {
        ...source.event,
        kind: "rx",
        eventSeq: String(index + 1),
        payload: {
          byteStart: index === 0 ? "0" : "1",
          byteEnd: index === 3 ? "2" : "1",
          bytesBase64: btoa(value),
          message: {
            messageId: `message-${index}`,
            messageType: "binary",
            messageLength: String(value.length),
            fragmentOffset: "0",
          },
        },
      },
    }));
    render(<StreamView items={items} labels={labels} replay mode={mode} />);
    const log = screen.getByRole("log");
    const rows = log.querySelectorAll('[data-direction="rx"]');
    expect(rows).toHaveLength(4);
    for (const row of [rows[1]!, rows[2]!]) {
      expect(row).toHaveTextContent("Empty message · 0 B");
      expect(row.querySelector(".workbench-payload")).toBeNull();
      expect(row.querySelector("[data-hex-source]")).toBeNull();
    }
    expect(rows[0]).toHaveTextContent(mode === "text" ? "a" : "61");
    expect(rows[3]).toHaveTextContent(mode === "text" ? "b" : "62");
  },
);

it("only reads other session usage while display options are open", () => {
  const read = vi.fn(() => []);
  const view = (items: StreamItem[]) => (
    <StreamView
      items={items}
      labels={labels}
      otherHistoryUsage={read}
      onHistoryLimitsChange={vi.fn()}
    />
  );
  const { rerender } = render(view([]));
  rerender(view([txItem("tx")]));
  expect(read).not.toHaveBeenCalled();
  const options = screen.getByRole("button", { name: labels.encodingHelp });
  fireEvent.click(options);
  expect(read).toHaveBeenCalled();
  fireEvent.click(options);
  read.mockClear();
  rerender(view([]));
  expect(read).not.toHaveBeenCalled();
});

it("notifies live configuration changes without adding rows to received data", async () => {
  const source = txItem("tx");
  if (source.kind !== "source") throw new Error("Missing source");
  const items: StreamItem[] = [
    {
      kind: "source",
      event: {
        ...source.event,
        eventSeq: "6387",
        kind: "configuration_boundary",
        payload: {
          revision: "2",
          certainty: "confirmed",
          receiptRef: { hostId: "host", kind: "operation", id: "configure" },
        },
      },
    },
    {
      kind: "source",
      event: {
        ...source.event,
        kind: "lifecycle",
        payload: { state: "closed" },
      },
    },
  ];
  const view = render(<StreamView items={items} labels={labels} />);
  const log = screen.getByRole("log");
  expect(log).not.toHaveTextContent("Connection parameters applied");
  expect(
    await screen.findByText("Connection parameters applied"),
  ).toBeVisible();
  expect(screen.getByText(labels.closed)).toBeVisible();
  expect(log).not.toHaveTextContent("CONFIGURATION_BOUNDARY");
  expect(log).not.toHaveTextContent("LIFECYCLE");
  expect(screen.queryByText("6387")).not.toBeInTheDocument();
  view.rerender(<StreamView items={[...items]} labels={{ ...labels }} />);
  const duplicate = render(<StreamView items={items} labels={labels} />);
  expect(screen.getAllByText("Connection parameters applied")).toHaveLength(1);
  view.unmount();
  duplicate.unmount();
  render(<StreamView items={items} labels={labels} />);
  expect(screen.getAllByText("Connection parameters applied")).toHaveLength(1);
});

it("keeps configuration boundaries readable in replay without replaying notifications", () => {
  const source = txItem("tx");
  if (source.kind !== "source") throw new Error("Missing source");
  const item: StreamItem = {
    kind: "source",
    event: {
      ...source.event,
      sessionId: "configuration-replay",
      kind: "configuration_boundary",
      payload: {
        revision: "2",
        certainty: "uncertain",
        receiptRef: { hostId: "host", kind: "operation", id: "configure" },
      },
    },
  };
  render(<StreamView items={[item]} labels={labels} replay />);
  expect(screen.getByRole("log")).toHaveTextContent(
    labels.configurationUncertain,
  );
  expect(document.querySelector("[data-sonner-toast]")).not.toBeInTheDocument();
});

it("notifies the latest configuration state per batch and recognizes a new source epoch", async () => {
  const source = txItem("tx");
  if (source.kind !== "source") throw new Error("Missing source");
  const boundary = (
    seq: string,
    certainty: "confirmed" | "uncertain",
    epoch = "1",
  ): StreamItem => ({
    kind: "source",
    event: {
      ...source.event,
      sessionId: "configuration-epochs",
      sessionEpoch: epoch,
      eventSeq: seq,
      kind: "configuration_boundary",
      payload: {
        revision: seq,
        certainty,
        receiptRef: {
          hostId: "host",
          kind: "operation",
          id: `configure-${seq}`,
        },
      },
    },
  });
  const items = [boundary("1", "confirmed"), boundary("2", "uncertain")];
  const view = render(<StreamView items={items} labels={labels} />);
  expect(screen.getByRole("log")).not.toHaveTextContent(
    labels.configurationUncertain,
  );
  expect(await screen.findByText(labels.configurationUncertain)).toBeVisible();
  expect(
    screen.queryByText(labels.configurationApplied),
  ).not.toBeInTheDocument();
  view.rerender(
    <StreamView
      items={[...items, boundary("1", "confirmed", "2")]}
      labels={labels}
    />,
  );
  expect(await screen.findByText(labels.configurationApplied)).toBeVisible();
});
it("reinterprets original GBK bytes and keeps a character split across RX chunks", async () => {
  const source = txItem("tx");
  if (source.kind !== "source") throw new Error("Missing source");
  const rx = (bytes: number[], start: string): StreamItem => ({
    kind: "source",
    event: {
      ...source.event,
      kind: "rx",
      payload: {
        bytesBase64: btoa(String.fromCharCode(...bytes)),
        byteStart: start,
        byteEnd: String(Number(start) + bytes.length),
      },
    },
  });
  const items = [rx([0xc4], "0"), rx([0xe3, 0xba, 0xc3], "1")];
  const view = render(
    <StreamView items={items} labels={labels} encoding="gbk" />,
  );
  expect(await screen.findByText("你好")).toBeVisible();
  view.rerender(<StreamView items={items} labels={labels} encoding="utf-8" />);
  expect(screen.queryByText("你好")).not.toBeInTheDocument();
  expect(
    items[0]?.kind === "source" &&
      items[0].event.kind === "rx" &&
      items[0].event.payload.bytesBase64,
  ).toBe("xA==");
});
afterEach(() => {
  cleanup();
  toast.dismiss();
});
beforeEach(() => {
  render(
    <TooltipProvider>
      <Toaster />
    </TooltipProvider>,
  );
});
it("preserves the original TX intent byte range while a receipt is unavailable", () => {
  render(<StreamView items={[txItem("tx_intent", "12")]} labels={labels} />);
  expect(screen.queryByText(labels.awaitingReceipt)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: labels.receipt }));
  expect(screen.getByText(labels.awaitingReceipt)).toBeVisible();
  expect(screen.getByText("Requested bytes: [12, 17)")).toBeVisible();
  expect(screen.queryByText(labels.accepted)).not.toBeInTheDocument();
});
it("can hide outgoing bytes while a device echo and the TX receipt remain visible", () => {
  const tx = txItem("tx");
  if (tx.kind !== "source" || tx.event.kind !== "tx")
    throw new Error("Missing TX fixture");
  const rx: StreamItem = {
    kind: "source",
    event: {
      ...tx.event,
      kind: "rx",
      eventSeq: "8",
      payload: {
        byteStart: tx.event.payload.byteStart,
        byteEnd: tx.event.payload.byteEnd,
        bytesBase64: tx.event.payload.bytesBase64,
      },
    },
  };
  render(<StreamView items={[tx, rx]} labels={labels} />);
  const log = screen.getByRole("log");
  const outgoing = () =>
    log.querySelector('[data-direction="tx"] .workbench-payload');
  const received = log.querySelector(
    '[data-direction="rx"] .workbench-payload',
  );
  expect(outgoing()).toBeVisible();
  expect(received).toBeVisible();
  expect(received).toHaveTextContent("Hello");
  expect(screen.getByText(labels.transmitSource)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: labels.encodingHelp }));
  const echo = screen.getByRole("switch", { name: labels.showTransmitEcho });
  fireEvent.click(echo);
  expect(outgoing()).toBeNull();
  expect(screen.getByText(labels.transmitHidden)).toBeVisible();
  expect(screen.getAllByText("Hello")).toHaveLength(1);
  expect(received).toBeVisible();
  expect(screen.getByRole("button", { name: labels.receipt })).toBeVisible();
  fireEvent.click(echo);
  expect(outgoing()).toBeVisible();
  expect(screen.queryByText(labels.transmitHidden)).toBeNull();
});
it.each([
  [undefined, labels.streamStoppedHelp],
  ["BACKEND_DISCONNECTED", labels.disconnectHelp],
  ["CURSOR_EXPIRED", labels.streamCursorHelp],
] as const)(
  "keeps stopped stream bytes and offers recovery for %s before technical details",
  async (code, help) => {
    render(
      <StreamView
        items={[txItem("tx")]}
        labels={labels}
        error={Object.assign(new Error("Subscription source epoch ended"), {
          code,
        })}
      />,
    );
    expect(screen.getByText("Hello")).toBeVisible();
    const fault = await screen.findByRole("alert");
    expect(fault).toHaveTextContent(labels.streamUnavailable);
    expect(fault).toHaveTextContent(help);
    if (code !== "BACKEND_DISCONNECTED")
      expect(fault).not.toHaveTextContent(labels.disconnectHelp);
    expect(
      screen.queryByText("Subscription source epoch ended"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: labels.errorDetails }));
    expect(
      screen.getByRole("region", { name: labels.errorDetails }),
    ).toHaveTextContent("Subscription source epoch ended");
  },
);
it.each(["accepted", "partial", "unknown", "rejected"] as const)(
  "updates TX bytes in place with their %s receipt and preserves a gap",
  (outcome) => {
    const intent = txItem("tx_intent");
    const receipt = txItem("tx", "0", outcome);
    const gap: StreamItem = {
      kind: "reader_gap",
      gap: {
        hostId: "host",
        instanceEpoch: "1",
        sessionId: "session",
        sessionEpoch: "1",
        reason: "reader_overflow",
        missingEventRange: { start: "2", end: "3" },
      },
    };
    const view = render(<StreamView items={[intent]} labels={labels} />);
    expect(screen.getByText("Hello")).toBeInTheDocument();
    expect(screen.queryByText(labels.awaitingReceipt)).not.toBeInTheDocument();
    view.rerender(
      <StreamView items={[intent, gap, receipt]} labels={labels} />,
    );
    expect(screen.getAllByText("Hello")).toHaveLength(1);
    expect(screen.queryByText(labels.awaitingReceipt)).not.toBeInTheDocument();
    expect(screen.queryByText(labels[outcome])).not.toBeInTheDocument();
    expect(screen.queryByText(labels.peerUnconfirmed)).not.toBeInTheDocument();
    expect(
      screen.getByRole("log").querySelector('[data-direction="tx"]'),
    ).toHaveAttribute("data-outcome", outcome);
    fireEvent.click(screen.getByRole("button", { name: labels.receipt }));
    expect(screen.getByText(labels[outcome])).toBeVisible();
    expect(screen.getByText(labels.peerUnconfirmed)).toBeInTheDocument();
    expect(screen.getByText(/Reader queue overflow/)).toBeInTheDocument();
    if (outcome === "partial" || outcome === "unknown")
      expect(
        screen.getByText("Bytes accepted by backend: [0, 2)"),
      ).toBeInTheDocument();
    if (outcome === "unknown")
      expect(
        screen.getByText("Bytes with unknown outcome: [2, 5)"),
      ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "HEX" }));
    expect(screen.getByText("48 65 6C 6C 6F")).toBeInTheDocument();
  },
);
it("computes block intervals from visible TX rows rather than hidden receipts", () => {
  const timed = (item: StreamItem, sourceMonoNs: string): StreamItem => {
    if (item.kind !== "source") throw new Error("Expected source");
    return {
      ...item,
      event: { ...item.event, time: { ...item.event.time, sourceMonoNs } },
    };
  };
  render(
    <StreamView
      items={[
        timed(txItem("tx_intent"), "10"),
        timed(txItem("tx"), "20"),
        timed(txItem("tx_intent", "5"), "30"),
        timed(txItem("tx", "5"), "40"),
      ]}
      labels={labels}
      presentationLabels={presentationLabels}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.encodingHelp }));
  fireEvent.click(screen.getByRole("radio", { name: "Block interval" }));
  const summaries = screen
    .getByRole("log")
    .querySelectorAll("time.workbench-stream-time");
  expect(summaries).toHaveLength(2);
  expect(summaries[0]).toHaveTextContent("Unavailable");
  expect(summaries[1]).toHaveTextContent("20 ns");
});
it("applies shared typography to received text and HEX without changing terminal controls", () => {
  const view = render(<StreamView items={[first]} labels={labels} />);
  expect(
    screen.getByText("Hello").closest(".workbench-stream-content"),
  ).toHaveStyle({
    fontFamily: "var(--font-mono)",
    fontSize: `${defaults.terminalTypography.fontSize}px`,
    lineHeight: String(defaults.terminalTypography.lineHeightPercent / 100),
    fontVariantLigatures: defaults.terminalTypography.ligatures
      ? "normal"
      : "none",
  });
  view.rerender(
    <StreamView
      items={[first]}
      labels={labels}
      mode="hex"
      terminalSettings={{
        ...defaults.settings.terminal,
        typography: {
          fontFamily: "Consolas",
          fontSize: 18,
          lineHeightPercent: 190,
          ligatures: true,
        },
      }}
    />,
  );
  expect(
    screen.getByText("48 65 6C 6C 6F").closest(".workbench-stream-content"),
  ).toHaveStyle({
    fontFamily: "Consolas",
    fontSize: "18px",
    lineHeight: "1.9",
    fontVariantLigatures: "normal",
  });
  expect(screen.getByRole("button", { name: "Freeze" })).not.toHaveStyle({
    fontSize: "18px",
  });
});
it("uses shared receive defaults while keeping an uncontrolled display switch usable", () => {
  render(
    <StreamView
      items={[first]}
      labels={labels}
      terminalSettings={{
        receiveMode: "hex",
        sendMode: "text",
        lineEnding: { kind: "none" },
      }}
    />,
  );
  expect(screen.getByRole("radio", { name: "HEX" })).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: "Text" }));
  expect(screen.getByRole("radio", { name: "Text" })).toBeChecked();
});
const presentationLabels = {
  ...workbenchLayoutLabels(createTranslator(en)).presentation,
  intervalTime: "Block interval",
  missingTime: "Unavailable",
};
const first: StreamItem = {
  kind: "source",
  event: {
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
      precision: { source: "host_read", resolutionNs: "1", syncMethod: "none" },
    },
    kind: "rx",
    payload: { bytesBase64: "SGVsbG8=", byteStart: "0", byteEnd: "5" },
  },
};
it("shows contiguous UTF-8 receive fragments as one text stream without changing raw HEX blocks", () => {
  const bytes = new TextEncoder().encode("中文回环");
  const cuts = [0, 1, 4, 8, bytes.length];
  const fragments: StreamItem[] = cuts.slice(0, -1).map((start, index) => {
    const end = cuts[index + 1]!;
    return {
      kind: "source",
      event: {
        ...first.event!,
        kind: "rx",
        eventSeq: String(index + 1),
        payload: {
          bytesBase64: btoa(String.fromCharCode(...bytes.slice(start, end))),
          byteStart: String(start),
          byteEnd: String(end),
        },
      },
    };
  });
  const original = JSON.stringify(fragments);
  const view = render(
    <StreamView items={fragments} labels={labels} mode="text" />,
  );
  const received = screen
    .getByRole("log")
    .querySelectorAll('[data-direction="rx"]');
  expect(received).toHaveLength(1);
  expect(received[0]).toHaveTextContent("中文回环");
  expect(received[0]).not.toHaveTextContent("�");
  view.rerender(<StreamView items={fragments} labels={labels} mode="hex" />);
  expect(
    screen.getByRole("log").querySelectorAll('[data-direction="rx"]'),
  ).toHaveLength(4);
  expect(JSON.stringify(fragments)).toBe(original);
});

const second: StreamItem = {
  ...first,
  event: {
    ...first.event!,
    eventSeq: "2",
    kind: "rx",
    payload: { bytesBase64: "V29ybGQ=", byteStart: "5", byteEnd: "10" },
  },
};
it("retains the selected prefix of plain receive text while appending", () => {
  const view = render(<StreamView items={[first]} labels={labels} />);
  const content = screen.getByText("Hello");
  const node = content.firstChild!;
  const range = document.createRange();
  range.setStart(node, 1);
  range.setEnd(node, 4);

  view.rerender(<StreamView items={[first, second]} labels={labels} />);

  expect(content.firstChild).toBe(node);
  expect(content).toHaveTextContent("HelloWorld");
  expect(range.toString()).toBe("ell");
});

it("measures intervals between merged row ends and preserves the initial time anchor", () => {
  const rx = (index: number, sourceMonoNs: string): StreamItem => ({
    kind: "source",
    event: {
      ...first.event,
      kind: "rx",
      eventSeq: String(index + 1),
      time: { ...first.event.time, sourceMonoNs },
      payload: {
        bytesBase64: "QQ==",
        byteStart: String(index),
        byteEnd: String(index + 1),
      },
    },
  });
  const view = render(
    <StreamView
      items={[rx(0, "10"), rx(1, "14"), rx(2, "21"), rx(3, "28")].map(
        (item, index) => ({
          ...item,
          displayRecord: index < 2 ? "first" : "second",
        }),
      )}
      labels={labels}
      presentationLabels={presentationLabels}
    />,
  );
  const timestamps = () =>
    Array.from(
      view.container.querySelectorAll("time.workbench-stream-time"),
      (node) => node.textContent,
    );
  fireEvent.click(screen.getByRole("button", { name: labels.encodingHelp }));
  fireEvent.click(screen.getByRole("radio", { name: "Block interval" }));
  expect(timestamps()).toEqual(["Unavailable", "14 ns"]);
  fireEvent.click(screen.getByRole("radio", { name: "Relative" }));
  expect(timestamps()).toEqual(["4 ns", "18 ns"]);
});

it("changes wall formats and elapsed units independently while retaining the original timestamp", async () => {
  const absolute = "2026-11-08T05:06:07.123456789Z";
  const item = {
    ...first,
    displayTime: { ...first.event.time, sourceWallTime: absolute },
  };
  const view = render(
    <StreamView
      items={[item]}
      labels={labels}
      presentationLabels={presentationLabels}
    />,
  );
  const stamp = view.container.querySelector("time.workbench-stream-time")!;
  expect(stamp).toHaveTextContent(compactStreamTime(absolute));
  fireEvent.click(screen.getByRole("button", { name: labels.encodingHelp }));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Time format" }), {
    key: "ArrowDown",
  });
  fireEvent.click(
    await screen.findByRole("option", { name: "UTC date and time" }),
  );
  fireEvent.click(screen.getByRole("radio", { name: "µs" }));
  expect(stamp).toHaveTextContent("2026-11-08 05:06:07.123456Z");
  fireEvent.click(screen.getByRole("radio", { name: "Relative" }));
  expect(screen.queryByRole("combobox", { name: "Time format" })).toBeNull();
  expect(stamp).toHaveTextContent("0 ns");
  fireEvent.click(screen.getByRole("radio", { name: "ms" }));
  expect(stamp).toHaveTextContent("0 ms");
  fireEvent.click(screen.getByRole("radio", { name: "Block interval" }));
  expect(screen.getByRole("radio", { name: "ms" })).toBeChecked();
  expect(stamp).toHaveTextContent("Unavailable");
  fireEvent.click(screen.getByRole("radio", { name: "Absolute" }));
  expect(stamp).toHaveTextContent("2026-11-08 05:06:07.123456Z");
  expect(stamp).toHaveAttribute("datetime", absolute);
});

it.each(["configuration", "epoch", "offset"] as const)(
  "keeps receive text separated across a changed %s boundary",
  (boundary) => {
    const next = structuredClone(second);
    if (next.kind !== "source" || next.event.kind !== "rx")
      throw new Error("Expected receive source");
    if (boundary === "configuration") next.event.configurationRevision = "2";
    if (boundary === "epoch") next.event.sessionEpoch = "2";
    if (boundary === "offset") {
      next.event.payload.byteStart = "6";
      next.event.payload.byteEnd = "11";
    }
    render(<StreamView items={[first, next]} labels={labels} mode="text" />);
    const received = screen
      .getByRole("log")
      .querySelectorAll('[data-direction="rx"]');
    expect(received).toHaveLength(2);
    expect(received[0]).toHaveTextContent("Hello");
    expect(received[1]).toHaveTextContent("World");
  },
);
it.each([
  {
    locale: "en",
    mode: "absolute",
    timeDetails: "Time details",
    missingTime: "Time unavailable",
    expected: [
      compactStreamTime("2026-11-08T00:00:00Z"),
      compactStreamTime("2026-11-08T00:00:00Z"),
      "Time unavailable",
    ],
  },
  {
    locale: "en",
    mode: "relative",
    timeDetails: "Time details",
    missingTime: "Time unavailable",
    expected: ["0 ns", "7 ns", "Time unavailable"],
  },
  {
    locale: "en",
    mode: "interval",
    timeDetails: "Time details",
    missingTime: "Time unavailable",
    expected: ["Time unavailable", "7 ns", "Time unavailable"],
  },
  {
    locale: "zh",
    mode: "absolute",
    timeDetails: "时间详情",
    missingTime: "时间未知",
    expected: [
      compactStreamTime("2026-11-08T00:00:00Z"),
      compactStreamTime("2026-11-08T00:00:00Z"),
      "时间未知",
    ],
  },
  {
    locale: "zh",
    mode: "relative",
    timeDetails: "时间详情",
    missingTime: "时间未知",
    expected: ["0 ns", "7 ns", "时间未知"],
  },
  {
    locale: "zh",
    mode: "interval",
    timeDetails: "时间详情",
    missingTime: "时间未知",
    expected: ["时间未知", "7 ns", "时间未知"],
  },
])(
  "renders compact $locale $mode time labels with source precision only on recorded events",
  ({ locale, mode, timeDetails, missingTime, expected }) => {
    const hostRead = locale === "zh" ? "主机收块" : "Host read";
    const later: StreamItem = {
      ...second,
      event: {
        ...second.event!,
        time: { ...second.event!.time, sourceMonoNs: "8" },
      },
    };
    const gap: StreamItem = {
      kind: "reader_gap",
      gap: {
        hostId: "host",
        instanceEpoch: "1",
        sessionId: "session",
        sessionEpoch: "1",
        reason: "reader_overflow",
        missingEventRange: { start: "3", end: "4" },
      },
    };
    render(
      <StreamView
        items={[first, later, gap]}
        labels={{ ...labels, receiveTimeHostRead: hostRead }}
        presentationLabels={{ ...presentationLabels, missingTime }}
        mode="hex"
      />,
    );
    if (mode !== "absolute") {
      fireEvent.click(
        screen.getByRole("button", { name: labels.encodingHelp }),
      );
      fireEvent.click(
        screen.getByRole("radio", {
          name: mode === "relative" ? "Relative" : "Block interval",
        }),
      );
    }
    const summaries = screen
      .getByRole("log")
      .querySelectorAll("time.workbench-stream-time");
    expect(summaries).toHaveLength(3);
    expect(screen.queryByTitle(timeDetails)).not.toBeInTheDocument();
    summaries.forEach((summary, index) => {
      expect(summary).toHaveTextContent(expected[index]!);
      if (index === 2) expect(summary).not.toHaveAttribute("title");
      else expect(summary).toHaveAttribute("title", hostRead + " · 1 ns");
    });
  },
);
it("keeps original time in semantic metadata, hides clock internals and computes exact relative time", () => {
  const later: StreamItem = {
    ...second,
    event: {
      ...second.event!,
      time: {
        ...second.event!.time,
        sourceMonoNs: "9007199254741000",
      },
    },
  };
  const earlier: StreamItem = {
    ...first,
    event: {
      ...first.event!,
      time: {
        ...first.event!.time,
        sourceMonoNs: "9007199254740993",
      },
    },
  };
  render(
    <StreamView
      items={[earlier, later]}
      labels={labels}
      presentationLabels={presentationLabels}
      replay
      mode="hex"
    />,
  );
  const timestamps = screen
    .getByRole("log")
    .querySelectorAll("time.workbench-stream-time");
  expect(timestamps).toHaveLength(2);
  for (const timestamp of timestamps)
    expect(timestamp).toHaveAttribute("datetime", "2026-11-08T00:00:00Z");
  expect(screen.queryByText(/host_read/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Resolution: 1 ns/)).not.toBeInTheDocument();
  expect(screen.getAllByText(/Replay/)[0]).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: labels.encodingHelp }));
  fireEvent.click(screen.getByRole("radio", { name: "Relative" }));
  expect(screen.getByText("7 ns")).toBeInTheDocument();
});

it("reflects controlled mode changes and reports user receive mode selection", () => {
  let selected: string | undefined;
  const view = render(
    <StreamView
      items={[first]}
      labels={labels}
      mode="text"
      onReceiveModeChange={(mode) => {
        selected = mode;
      }}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: "HEX" }));
  expect(selected).toBe("hex");
  view.rerender(<StreamView items={[first]} labels={labels} mode="hex" />);
  expect(screen.getByText("48 65 6C 6C 6F")).toBeInTheDocument();
});
it("opens metrics from the live footer without changing displayed byte counts", () => {
  const onInspectMetrics = vi.fn();
  const view = render(
    <StreamView
      items={[first]}
      labels={labels}
      onInspectMetrics={onInspectMetrics}
    />,
  );
  const button = screen.getByRole("button", { name: labels.metrics });
  expect(button).toHaveAttribute("aria-haspopup", "dialog");
  expect(onInspectMetrics).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(onInspectMetrics).toHaveBeenCalledWith(button);
  expect(
    screen.getByRole("group", { name: labels.displayedRxBytes }),
  ).toHaveTextContent("5 B");
  expect(
    screen.getByRole("group", { name: labels.displayedTxBytes }),
  ).toHaveTextContent("0 B");
  view.rerender(<StreamView items={[first]} labels={labels} replay />);
  expect(
    screen.queryByRole("button", { name: labels.metrics }),
  ).not.toBeInTheDocument();
});
it("freezes and resumes an unchanged snapshot without decoding RX bytes again", () => {
  const decode = vi.spyOn(base64, "base64ToBytes");
  try {
    render(<StreamView items={[first]} labels={labels} encoding="utf-8" />);
    expect(decode).toHaveBeenCalled();
    decode.mockClear();

    fireEvent.click(screen.getByRole("button", { name: labels.freeze }));
    expect(screen.getByRole("log")).toHaveTextContent("Hello");
    fireEvent.click(screen.getByRole("button", { name: labels.resume }));
    expect(screen.getByRole("log")).toHaveTextContent("Hello");
    expect(decode).not.toHaveBeenCalled();
  } finally {
    decode.mockRestore();
  }
});

it("freezes rendering while new Host items continue arriving, then resumes latest bytes", () => {
  const view = render(<StreamView items={[first]} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: "Freeze" }));
  view.rerender(<StreamView items={[first, second]} labels={labels} />);
  expect(screen.queryByText("World")).not.toBeInTheDocument();
  const rx = screen.getByRole("group", { name: labels.displayedRxBytes });
  expect(rx).toHaveTextContent("5 B");
  const totals = rx.parentElement;
  expect(totals).toHaveTextContent("Display paused");
  expect(totals).toHaveTextContent("Pending updates: 1");
  expect(screen.queryByText("+1")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(totals).not.toHaveTextContent("Display paused");
  expect(rx).toHaveTextContent("10 B");
  expect(screen.getByText("HelloWorld")).toBeInTheDocument();
});
it("uses the first retained RX time when a frozen row is shortened", () => {
  const history = new ReceiveHistoryBuffer(undefined, { preserveSource: true });
  history.append(
    ["A", "B", "C"].map((letter, index): StreamItem => ({
      kind: "source",
      event: {
        ...first.event!,
        kind: "rx",
        eventSeq: String(index + 1),
        time: { ...first.event!.time, sourceMonoNs: String(10 + 7 * index) },
        payload: {
          bytesBase64: btoa(letter),
          byteStart: String(index),
          byteEnd: String(index + 1),
        },
      },
    })),
  );
  const display = (maxBytes: number) => (
    <StreamView
      items={history.items()}
      chartSourceItems={history.sourceItems()}
      labels={labels}
      presentationLabels={presentationLabels}
      historyLimits={{ maxRecords: 10, maxBytes }}
    />
  );
  const view = render(display(3));
  fireEvent.click(screen.getByRole("button", { name: labels.encodingHelp }));
  fireEvent.click(screen.getByRole("radio", { name: "Relative" }));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: labels.freeze }));
  expect(screen.getByText("14 ns")).toBeVisible();
  view.rerender(display(2));
  expect(screen.getByText("BC")).toBeVisible();
  expect(screen.getByText("7 ns")).toBeVisible();
});

it("distinguishes source eviction from display eviction and transport gaps", () => {
  const view = render(
    <StreamView items={[first, second]} labels={labels} sourceTrimmed />,
  );
  expect(screen.getByText("HelloWorld")).toBeVisible();
  expect(screen.getByText(labels.sourceTrimmed)).toBeVisible();
  expect(screen.queryByText(labels.historyTrimmed)).not.toBeInTheDocument();
  expect(screen.queryByText(labels.gapHelp)).not.toBeInTheDocument();
  view.rerender(<StreamView items={[]} labels={labels} />);
  expect(screen.queryByText(labels.sourceTrimmed)).not.toBeInTheDocument();
});

it.each([false, true])(
  "applies the selected byte policy when shrinking a frozen view (whole=%s)",
  (preferWholeRecords) => {
    const items = [
      first,
      {
        ...second,
        event: {
          ...second.event,
          time: { ...second.event.time, sourceMonoNs: "500000000" },
        },
      },
    ];
    const display = (maxBytes: number) => (
      <StreamView
        items={items}
        labels={labels}
        historyLimits={{ maxRecords: 2, maxBytes, preferWholeRecords }}
      />
    );
    const view = render(display(10));
    fireEvent.click(screen.getByRole("button", { name: labels.freeze }));
    view.rerender(display(7));
    expect(
      screen.getByRole("group", { name: labels.displayedRxBytes }),
    ).toHaveTextContent(preferWholeRecords ? "5 B" : "7 B");
    expect(screen.getByText("World")).toBeVisible();
  },
);

it("applies a reduced retention limit to a paused view and explains normal display eviction", async () => {
  const separated: StreamItem = {
    ...second,
    event: {
      ...second.event,
      time: { ...second.event.time, sourceMonoNs: "500000000" },
    },
  };
  const view = render(
    <StreamView
      items={[first, separated]}
      labels={labels}
      historyLimits={{ maxRecords: 2, maxBytes: 1024 * 1024 }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.freeze }));
  view.rerender(
    <StreamView
      items={[second]}
      labels={labels}
      trimmed
      historyLimits={{ maxRecords: 1, maxBytes: 1024 * 1024 }}
    />,
  );
  expect(await screen.findByText("World")).toBeVisible();
  expect(screen.queryByText("HelloWorld")).not.toBeInTheDocument();
  expect(screen.getByText(labels.historyTrimmed)).toBeVisible();
  expect(screen.queryByText(labels.gapHelp)).not.toBeInTheDocument();
});
it("locates HEX matches by original byte offset and displays a real reader gap", async () => {
  const gap: StreamItem = {
    kind: "reader_gap",
    gap: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      reason: "reader_overflow",
      missingEventRange: { start: "3", end: "7" },
    },
  };
  const items = [first, second, gap];
  const view = render(<StreamView items={items} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: "Search bytes" }));
  fireEvent.click(screen.getByRole("radio", { name: "HEX Search bytes" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search bytes" }), {
    target: { value: "57 6f" },
  });
  screen.getByRole("textbox", { name: "Search bytes" }).focus();
  fireEvent.click(screen.getByRole("button", { name: "Find" }));
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Offset 5"),
  );
  expect(screen.getByText(/Reader queue overflow/)).toHaveTextContent("[3, 7)");
  view.rerender(
    <StreamView
      items={items}
      labels={{
        ...labels,
        captureProvenance: captureProvenanceLabels(createTranslator(zhCN)),
      }}
    />,
  );
  expect(screen.getByText("读取队列溢出 [3, 7)")).toBeVisible();
  expect(screen.queryByText(/Reader queue overflow/)).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Search bytes" })).toHaveFocus();
  expect(document.querySelector('[data-offset="0"]')).toHaveTextContent(
    "HelloWorld",
  );
});

it("announces only the label and focused error, never the query", async () => {
  const speak = vi.spyOn(tauri, "announceAccessibility").mockResolvedValue();
  try {
    render(<StreamView items={[first]} labels={labels} />);
    fireEvent.click(screen.getByRole("button", { name: labels.search }));
    const input = screen.getByRole("textbox", { name: labels.search });
    const regex = screen.getByRole("button", { name: labels.searchRegex });
    fireEvent.click(regex);
    input.focus();
    const search = async (value: string, blur: boolean) => {
      fireEvent.change(input, { target: { value } });
      await act(async () => {
        fireEvent.keyDown(input, { key: "Enter" });
        if (blur) regex.focus();
      });
      expect(input).toHaveAccessibleDescription(labels.searchInvalid);
    };
    await search("[private", true);
    expect(speak).not.toHaveBeenCalled();
    input.focus();
    expect(speak).toHaveBeenCalledExactlyOnceWith(labels.search);
    speak.mockClear();
    await search("[draft", false);
    expect(speak).toHaveBeenCalledExactlyOnceWith(labels.searchInvalid);
  } finally {
    speak.mockRestore();
  }
});

it("describes invalid regex and HEX on the search input until the query changes", async () => {
  render(<StreamView items={[first]} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: labels.search }));
  const input = screen.getByRole("textbox", { name: labels.search });
  const status = screen.getByRole("status");
  expect(status).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole("button", { name: labels.searchRegex }));
  const search = async (value: string) => {
    fireEvent.change(input, { target: { value } });
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
    expect(status).toBeEmptyDOMElement();
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
  };
  await search("[");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription(labels.searchInvalid);
  expect(status).toHaveTextContent(labels.searchInvalid);
  await search("unmatched");
  expect(status).toHaveTextContent(labels.noMatches);
  expect(input).not.toHaveAttribute("aria-invalid");
  fireEvent.click(screen.getByRole("radio", { name: "HEX Search bytes" }));
  const regex = screen.getByRole("button", { name: labels.searchRegex });
  expect(regex).toBeDisabled();
  expect(regex).toHaveAttribute("aria-pressed", "false");
  await search("4");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription(labels.invalidHex);
  await search("48");
  expect(screen.getByRole("status")).toBe(status);
  expect(status).toHaveTextContent("1/1");
  expect(input).not.toHaveAttribute("aria-invalid");
  expect(input).not.toHaveAttribute("aria-describedby");
  fireEvent.click(
    screen.getByRole("radio", { name: labels.text + " " + labels.search }),
  );
  expect(regex).toBeEnabled();
  expect(regex).toHaveAttribute("aria-pressed", "true");
});

it("reports search failures and partial matches without rejecting a valid query", async () => {
  render(<StreamView items={[first]} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: labels.search }));
  const input = screen.getByRole("textbox", { name: labels.search });
  const status = screen.getByRole("status");
  const request = vi
    .spyOn(streamSearch, "requestStreamSearch")
    .mockRejectedValueOnce(new Error("SEARCH_TIMEOUT"))
    .mockRejectedValueOnce(new Error("SEARCH_FAILED"))
    .mockResolvedValueOnce({ matches: [], error: "encoding" })
    .mockResolvedValueOnce({ matches: [], error: "limit" })
    .mockResolvedValueOnce({
      matches: [{ itemIndex: 0, offset: "0", end: "1" }],
      partial: true,
    });
  try {
    fireEvent.change(input, { target: { value: "H" } });
    for (const message of [
      labels.searchTimeout,
      labels.searchFailed,
      labels.searchEncoding,
      labels.searchLimit,
      labels.searchPartial,
    ]) {
      await act(async () => {
        fireEvent.keyDown(input, { key: "Enter" });
      });
      expect(status).toHaveTextContent(message);
      expect(input).not.toHaveAttribute("aria-invalid");
      expect(input).not.toHaveAttribute("aria-describedby");
    }
  } finally {
    request.mockRestore();
  }
});

it.each(["Clear view", "Resume"])(
  "keeps following after %s interrupts a delayed byte search",
  async (action) => {
    vi.useFakeTimers();
    try {
      const props = {
        labels,
        onClearView: vi.fn(),
        displayLabels: {
          displayOptions: "Display options",
          clearView: "Clear view",
        },
      };
      const content = (items: StreamItem[]) => (
        <StreamView {...props} encoding="utf-8" items={items} />
      );
      const view = render(content([first]));
      const button = (name: string) => screen.getByRole("button", { name });
      if (action === "Resume") fireEvent.click(button(labels.freeze));
      fireEvent.click(button("Search bytes"));
      const field = screen.getByRole("textbox", { name: "Search bytes" });
      fireEvent.change(field, { target: { value: "World" } });
      fireEvent.click(button(action));
      if (action === "Clear view") view.rerender(content([]));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      view.rerender(content(action === "Resume" ? [first, second] : [second]));
      const log = screen.getByRole("log");
      expect(log).toHaveAttribute("data-following", "true");
      expect(log).toHaveTextContent("World");
      expect(button(labels.freeze)).toBeEnabled();
      expect(field).toHaveValue("World");
      await act(async () => {
        fireEvent.keyDown(field, { key: "Enter" });
      });
      expect(screen.getByRole("status")).toHaveTextContent("1/1");
      expect(log).toHaveAttribute("data-following", "false");
    } finally {
      vi.useRealTimers();
    }
  },
);

it("keeps following through auto-detection until an explicit codec selection", async () => {
  await prepareTextEncoding("utf-16le");
  vi.useFakeTimers();
  try {
    const bytes: StreamItem = {
      ...first,
      event: {
        ...first.event!,
        kind: "rx",
        payload: { bytesBase64: "//5BAA==", byteStart: "0", byteEnd: "4" },
      },
    };
    const view = render(
      <StreamView items={[]} labels={labels} encoding={null} />,
    );
    const button = (name: string) => screen.getByRole("button", { name });
    fireEvent.click(button(labels.freeze));
    fireEvent.click(button("Search bytes"));
    fireEvent.change(screen.getByRole("textbox", { name: "Search bytes" }), {
      target: { value: "A" },
    });
    fireEvent.click(button(labels.resume));
    view.rerender(
      <StreamView items={[bytes]} labels={labels} encoding={null} />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    const log = screen.getByRole("log");
    expect(log).toHaveAttribute("data-following", "true");
    expect(log).toHaveTextContent("A");
    view.rerender(
      <StreamView items={[bytes]} labels={labels} encoding="utf-16le" />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(log).toHaveAttribute("data-following", "false");
    expect(screen.getByRole("status")).toHaveTextContent("1/1");
  } finally {
    vi.useRealTimers();
  }
});

it("holds the old query during composition without advancing or freezing", async () => {
  vi.useFakeTimers();
  try {
    render(
      <StreamView items={[first, second]} labels={labels} encoding="utf-8" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search bytes" }));
    const input = screen.getByRole("textbox", { name: "Search bytes" });
    const log = screen.getByRole("log");
    fireEvent.change(input, { target: { value: "l" } });
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "li" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(log).toHaveAttribute("data-following", "true");
    fireEvent.compositionEnd(input, { target: { value: "l" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(log).toHaveAttribute("data-following", "true");
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    fireEvent.keyDown(input, { key: "Enter" });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("2/3");
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "li" } });
    fireEvent.compositionEnd(input, { target: { value: "l" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(status).toHaveTextContent("2/3");
  } finally {
    vi.useRealTimers();
  }
});

it("does not advance twice when a manual match beats the delayed search", async () => {
  vi.useFakeTimers();
  try {
    render(<StreamView items={[first, second]} labels={labels} />);
    fireEvent.click(screen.getByRole("button", { name: "Search bytes" }));
    const input = screen.getByRole("textbox", { name: "Search bytes" });
    fireEvent.change(input, { target: { value: "l" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Find" }));
    });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("1/3");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(status).toHaveTextContent("1/3");
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(status).toHaveTextContent("3/3");
    fireEvent.keyDown(input, { key: "Enter", repeat: true });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(status).toHaveTextContent("3/3");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(status).toHaveTextContent("1/3");
  } finally {
    vi.useRealTimers();
  }
});

it("opens search next to the stream and returns focus to its trigger on Escape", () => {
  render(<StreamView items={[first]} labels={labels} />);
  expect(
    screen.queryByRole("textbox", { name: "Search bytes" }),
  ).not.toBeInTheDocument();
  const search = screen.getByRole("button", { name: "Search bytes" });
  fireEvent.click(search);
  const input = screen.getByRole("textbox", { name: "Search bytes" });
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: "测试" } });
  for (const event of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
  ]) {
    fireEvent.keyDown(input, { key: "Escape", ...event });
    expect(input).toHaveFocus();
    expect(input).toHaveValue("测试");
  }
  fireEvent.keyDown(input, { key: "Escape" });
  expect(
    screen.queryByRole("textbox", { name: "Search bytes" }),
  ).not.toBeInTheDocument();
  expect(search).toHaveFocus();
});

it("exposes capture and activity as explicit nearby actions", () => {
  const capture = vi.fn();
  const activity = vi.fn();
  render(
    <StreamView
      items={[]}
      labels={labels}
      onOpenCapture={capture}
      onOpenActivity={activity}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Capture" }));
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  expect(capture).toHaveBeenCalledOnce();
  expect(activity).toHaveBeenCalledOnce();
});

it("ignores held and composing keys on receive actions but accepts a fresh press", () => {
  const clear = vi.fn();
  render(
    <StreamView
      labels={labels}
      items={[first]}
      onClearView={clear}
      displayLabels={{
        displayOptions: "Display options",
        clearView: "Clear view",
      }}
    />,
  );
  for (const name of [labels.freeze, "Clear view"]) {
    const button = screen.getByRole("button", { name });
    for (const key of ["Enter", " "]) {
      for (const native of [
        { repeat: true },
        { isComposing: true },
        { keyCode: 229 },
      ])
        expect(fireEvent.keyDown(button, { key, ...native })).toBe(false);
      expect(fireEvent.keyDown(button, { key })).toBe(true);
    }
    expect(fireEvent.keyDown(button, { key: "Tab" })).toBe(true);
  }
  expect(clear).not.toHaveBeenCalled();
});

it("clears a frozen view without keeping its old snapshot on screen", () => {
  const clear = vi.fn();
  const props = {
    labels,
    onClearView: clear,
    displayLabels: {
      displayOptions: "Display options",
      clearView: "Clear view",
    },
  };
  const view = render(<StreamView items={[first]} {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Freeze" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear view" }));
  expect(clear).toHaveBeenCalledOnce();
  view.rerender(<StreamView items={[]} {...props} />);
  expect(screen.queryByText("Hello")).not.toBeInTheDocument();
});

it("decodes split UTF-8 only within an uninterrupted source epoch", () => {
  const prefix: StreamItem = {
    ...first,
    event: {
      ...first.event!,
      kind: "rx",
      payload: { bytesBase64: "4g==", byteStart: "0", byteEnd: "1" },
    },
  };
  const suffix: StreamItem = {
    ...second,
    event: {
      ...second.event!,
      kind: "rx",
      payload: { bytesBase64: "gqw=", byteStart: "1", byteEnd: "3" },
    },
  };
  const view = render(<StreamView items={[prefix, suffix]} labels={labels} />);
  expect(screen.getByText("€")).toBeInTheDocument();
  const nextClock = {
    ...suffix,
    event: {
      ...suffix.event,
      time: { ...suffix.event.time, clockId: "other" },
    },
  };
  view.rerender(<StreamView items={[prefix, nextClock]} labels={labels} />);
  expect(screen.getByText("€")).toBeInTheDocument();
  const nextConfiguration = {
    ...suffix,
    event: { ...suffix.event, configurationRevision: "2" },
  };
  view.rerender(
    <StreamView items={[prefix, nextConfiguration]} labels={labels} />,
  );
  expect(screen.queryByText("€")).not.toBeInTheDocument();
  expect(screen.getByText("��")).toBeInTheDocument();
  const nextEpoch: StreamItem = {
    ...suffix,
    event: { ...suffix.event!, sessionEpoch: "2" },
  };
  view.rerender(<StreamView items={[prefix, nextEpoch]} labels={labels} />);
  expect(screen.queryByText("€")).not.toBeInTheDocument();
  expect(screen.getByText("��")).toBeInTheDocument();
  const gap: StreamItem = {
    kind: "reader_gap",
    gap: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      reason: "reader_overflow",
      missingEventRange: { start: "2", end: "3" },
    },
  };
  view.rerender(<StreamView items={[prefix, gap, suffix]} labels={labels} />);
  expect(screen.queryByText("€")).not.toBeInTheDocument();
  expect(screen.getByText("��")).toBeInTheDocument();
  const boundary: StreamItem = {
    ...first,
    event: {
      ...first.event!,
      kind: "configuration_boundary",
      payload: {
        revision: "2",
        certainty: "confirmed",
        receiptRef: { hostId: "host", kind: "operation", id: "configuration" },
      },
    },
  };
  view.rerender(
    <StreamView items={[prefix, boundary, suffix]} labels={labels} />,
  );
  expect(screen.queryByText("€")).not.toBeInTheDocument();
  expect(screen.getByText("��")).toBeInTheDocument();
});

it("preserves split text after a folded record only while its source stays continuous", () => {
  const length = 65_537;
  const folded: StreamItem = {
    kind: "source",
    event: {
      ...first.event!,
      kind: "rx",
      payload: {
        bytesBase64: btoa("A".repeat(length - 1) + "\xE2"),
        byteStart: "0",
        byteEnd: String(length),
      },
    },
  };
  const suffix: StreamItem = {
    kind: "source",
    event: {
      ...second.event!,
      kind: "rx",
      payload: {
        bytesBase64: "gqw=",
        byteStart: String(length),
        byteEnd: String(length + 2),
      },
    },
  };
  const view = render(<StreamView items={[folded, suffix]} labels={labels} />);
  expect(screen.getByText("€")).toBeInTheDocument();
  expect(
    screen.getByRole("log").querySelector(".workbench-long-record-page"),
  ).toBeNull();

  const afterGap: StreamItem = {
    ...suffix,
    event: {
      ...suffix.event!,
      sessionEpoch: "2",
    },
  };
  view.rerender(<StreamView items={[folded, afterGap]} labels={labels} />);
  expect(screen.queryByText("€")).not.toBeInTheDocument();
  expect(screen.getByText("��")).toBeInTheDocument();
});

it("discards a frozen snapshot and decoder state when the replay reader generation changes", () => {
  const view = render(
    <StreamView key="reader-1" items={[first]} labels={labels} replay />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Freeze" }));
  view.rerender(
    <StreamView key="reader-2" items={[second]} labels={labels} replay />,
  );
  expect(screen.queryByText("Hello")).not.toBeInTheDocument();
  expect(screen.getByText("World")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Freeze" })).toBeInTheDocument();
});
it.each([
  { key: "Home", expectedTop: 0 },
  { key: "End", expectedTop: 800 },
])(
  "restores $key pressed while the fixed replay page is hidden",
  ({ key, expectedTop }) => {
    const notifications = new Set<() => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly notify: () => void) {}
        observe() {
          notifications.add(this.notify);
        }
        disconnect() {
          notifications.delete(this.notify);
        }
      },
    );

    try {
      const items = [first, second];
      const page = (rows: StreamItem[]) => (
        <StreamView items={rows} labels={labels} replay fixedPageKey={1} />
      );
      const view = render(page(items));
      const log = screen.getByRole("log");
      let height = 1000;
      let top = 400;
      Object.defineProperties(log, {
        scrollHeight: { get: () => height },
        clientHeight: { value: 200 },
        scrollTop: {
          get: () => top,
          set: (value: number) => {
            top = Math.max(0, Math.min(value, height - 200));
          },
        },
      });
      fireEvent.scroll(log);

      height = 200;
      view.rerender(page([]));
      log.scrollTop = 0;
      expect(log).not.toHaveTextContent("Hello");
      fireEvent.keyDown(log, { key });

      height = 1000;
      view.rerender(page(items));
      fireEvent.scroll(log);
      act(() => {
        for (const notify of [...notifications]) notify();
      });
      expect(log.scrollTop).toBe(expectedTop);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("keeps receiving live while reviewing history and follows again after returning to latest", () => {
  const { view, log, size, append } = followViewport();
  view.rerender(<StreamView items={[first]} labels={labels} />);
  size.height = 1400;
  fireEvent.scroll(log);
  expect(screen.getByRole("button", { name: "Freeze" })).toBeInTheDocument();
  fireEvent.wheel(log, { deltaY: -40 });
  log.scrollTop = 760;
  fireEvent.scroll(log);
  append();
  expect(log).toHaveTextContent("World");
  expect(screen.getByRole("button", { name: "Freeze" })).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: labels.returnToLatest }),
  ).toBeVisible();
  expect(screen.getByText("Updates: 1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Return to latest" }));
  expect(
    screen.queryByRole("button", { name: labels.returnToLatest }),
  ).not.toBeInTheDocument();
  expect(log.scrollTop).toBe(1200);
});

function followViewport(initial: StreamItem[] = [first]) {
  const view = render(<StreamView items={initial} labels={labels} />);
  const log = screen.getByRole("log");
  const size = { height: 1000, viewport: 200 };
  const readHeight = vi.fn(() => size.viewport);
  let top = 800;
  Object.defineProperties(log, {
    scrollHeight: { get: () => size.height },
    clientHeight: { get: readHeight },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, size.height - size.viewport));
      },
    },
  });
  const append = () =>
    view.rerender(<StreamView items={[first, second]} labels={labels} />);
  return { view, log, size, append, readHeight };
}

function observeFollowSizes() {
  const notifications = new Map<Element, () => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly notify: () => void) {}
      observe(target: Element) {
        notifications.set(target, this.notify);
      }
      unobserve(target: Element) {
        notifications.delete(target);
      }
      disconnect() {
        for (const [target, notify] of notifications)
          if (notify === this.notify) notifications.delete(target);
      }
    },
  );
  return notifications;
}

it.each(["content", "viewport"])(
  "follows the first overflow after a change to the %s size",
  async (change) => {
    const notifications = observeFollowSizes();
    try {
      const { log, size, append } = followViewport();
      size.height = 160;
      log.scrollTop = 0;
      append();
      expect(log.scrollTop).toBe(0);

      if (change === "content") {
        size.height = 260;
        act(notifications.get(log.firstElementChild!)!);
      } else {
        size.viewport = 100;
        act(notifications.get(log)!);
      }
      await waitFor(() => expect(log.scrollTop).toBe(60));
      expect(log).toHaveAttribute("data-following", "true");
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("shares one pending observation across RX commits before layout", () => {
  const notifications = observeFollowSizes();
  try {
    const { view, log, size, append, readHeight } = followViewport([]);
    const body = log.firstElementChild!;
    const observe = vi.spyOn(notifications, "set");
    view.rerender(<StreamView items={[first]} labels={labels} />);
    append();
    size.height = 1600;
    act(notifications.get(body)!);
    expect(log.scrollTop).toBe(1400);
    expect(readHeight).toHaveBeenCalledTimes(1);
    expect(
      observe.mock.calls.filter(([target]) => target === body),
    ).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("lets first RX layout supersede the empty view's queued frame", () => {
  const notifications = observeFollowSizes();
  try {
    const { view, log, size, append, readHeight } = followViewport([]);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) =>
      frames.push(fn),
    );
    act(notifications.get(log)!);
    expect(frames).toHaveLength(1);

    size.height = 1400;
    view.rerender(<StreamView items={[first]} labels={labels} />);
    append();
    act(() => frames[0]!(0));
    expect(readHeight).not.toHaveBeenCalled();
    expect(log.scrollTop).toBe(800);
    size.viewport = 150;
    act(notifications.get(log.firstElementChild!)!);
    expect(log.scrollTop).toBe(1250);

    size.height = 1600;
    append();
    expect(log.scrollTop).toBe(1450);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("does not defer text after a nonempty HEX view", () => {
  const notifications = observeFollowSizes();
  try {
    const { view, log, size, append } = followViewport([]);
    view.rerender(<StreamView items={[first]} labels={labels} mode="hex" />);
    size.height = 1400;
    append();
    expect(log.scrollTop).toBe(1200);
    expect(notifications.has(log)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("waits for layout on each staged binary append after a printable header", () => {
  const notifications = observeFollowSizes();
  try {
    const header = "Ready ".repeat(200);
    const payload = "A\x01B\r\n".repeat(2000);
    const item = (text: string): StreamItem => ({
      kind: "source",
      event: {
        ...first.event!,
        kind: "rx",
        payload: {
          bytesBase64: btoa(text),
          byteStart: "0",
          byteEnd: String(text.length),
        },
      },
    });
    const { view, log, size, readHeight } = followViewport([item(header)]);
    const body = log.firstElementChild!;
    const frames: FrameRequestCallback[] = [];
    const tasks: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) =>
      frames.push(fn),
    );
    vi.stubGlobal("scheduler", {
      async postTask(run: () => void) {
        tasks.push(run);
      },
    });
    view.rerender(
      <StreamView items={[item(header + payload)]} labels={labels} />,
    );
    const append = (run: () => void) => {
      notifications.delete(body);
      readHeight.mockClear();
      size.height += 200;
      act(run);
      expect(readHeight).not.toHaveBeenCalled();
      act(notifications.get(body)!);
      expect(log.scrollTop).toBe(size.height - size.viewport);
    };
    append(() => frames.splice(0).forEach((frame) => frame(0)));
    expect(tasks).toHaveLength(1);
    while (tasks.length) append(tasks.shift()!);
    expect(log.querySelector(".workbench-payload")?.textContent).toBe(
      header + payload,
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("follows costly text after layout without overriding a drag or freeze", () => {
  const notifications = observeFollowSizes();
  try {
    const { view, log, size } = followViewport();
    const body = log.firstElementChild!;
    const update = (letter: string) => {
      const text = (letter + "\x01B\r\n").repeat(2000);
      const item: StreamItem = {
        kind: "source",
        event: {
          ...first.event!,
          kind: "rx",
          payload: {
            bytesBase64: btoa(text),
            byteStart: "0",
            byteEnd: String(text.length),
          },
        },
      };
      view.rerender(<StreamView items={[item]} labels={labels} />);
    };

    size.height = 1400;
    update("A");
    expect(log.scrollTop).toBe(800);
    const initial = notifications.get(body)!;
    act(initial);
    expect(log.scrollTop).toBe(1200);

    // Simulate a delivered observation with no further size change.
    notifications.delete(body);
    log.scrollTop = 1000;
    update("C");
    expect(log.scrollTop).toBe(1000);
    act(notifications.get(body)!);
    expect(log.scrollTop).toBe(1200);

    fireEvent.pointerDown(log);
    log.scrollTop = 740;
    size.height = 1600;
    act(initial);
    fireEvent.pointerUp(window);
    expect(log).toHaveAttribute("data-following", "false");
    expect(log.scrollTop).toBe(740);

    fireEvent.click(
      screen.getByRole("button", { name: labels.returnToLatest }),
    );
    const resumed = notifications.get(body)!;
    act(initial);
    expect(log.scrollTop).toBe(740);
    act(resumed);
    expect(log.scrollTop).toBe(1400);

    fireEvent.click(screen.getByRole("button", { name: labels.freeze }));
    size.height = 1800;
    act(resumed);
    expect(log.scrollTop).toBe(1400);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(["append", "release"])(
  "preserves an upward drag when %s precedes the scroll event",
  (beforeScroll) => {
    const { log, size, append } = followViewport();
    fireEvent.pointerDown(log);
    log.scrollTop = 740;
    if (beforeScroll === "release") fireEvent.pointerUp(window);
    size.height = 1400;
    append();
    fireEvent.scroll(log);
    if (beforeScroll === "append") fireEvent.pointerUp(window);
    expect(log.scrollTop).toBe(740);
    expect(log).toHaveAttribute("data-following", "false");
    expect(screen.getByText("Updates: 1")).toBeVisible();
    expect(log).toHaveTextContent("HelloWorld");
    fireEvent.click(screen.getByRole("button", { name: labels.freeze }));
    fireEvent.click(screen.getByRole("button", { name: labels.resume }));
    expect(log).toHaveAttribute("data-following", "true");
    expect(log.scrollTop).toBe(1200);
  },
);

it("keeps following when a resize clamps the drag to the new bottom", () => {
  const { log, size, append } = followViewport();
  fireEvent.pointerDown(log);
  size.viewport = 260;
  log.scrollTop = 740;
  fireEvent.scroll(log);
  fireEvent.pointerUp(window);
  size.height = 1400;
  append();
  expect(log).toHaveAttribute("data-following", "true");
  expect(log.scrollTop).toBe(1140);
});

it("positions the log at both ends while new data arrives during review", () => {
  const { log, size, append } = followViewport();
  expect(fireEvent.keyDown(log, { key: "Home" })).toBe(false);
  expect(log.scrollTop).toBe(0);
  expect(log).toHaveAttribute("data-following", "false");
  size.height = 1400;
  append();
  expect(log.scrollTop).toBe(0);
  expect(fireEvent.keyDown(log, { key: "End" })).toBe(false);
  expect(log.scrollTop).toBe(1200);
  expect(log).toHaveAttribute("data-following", "true");
});

it("keeps Home across a Tab round trip before the scroll event arrives", () => {
  const { log, view } = followViewport();
  const options = screen.getByRole("button", { name: labels.encodingHelp });
  fireEvent.click(options);
  fireEvent.click(screen.getByRole("switch", { name: labels.wrapReceiveText }));
  fireEvent.click(options);
  const text = screen.getByText("Hello");
  const next = document.createElement("button");
  view.container.append(next);
  fireEvent.scroll(log);
  log.focus();
  fireEvent.keyDown(log, { key: "Home" });
  expect(log.scrollTop).toBe(0);
  fireEvent.keyDown(log, { key: "Tab" });
  next.focus();
  // Shift+Tab 在 focus 事件前把末条正文滚入视口，Home 的 scroll 事件还没送达。
  log.scrollTop = 800;
  text.focus();
  expect(log).toHaveFocus();
  expect(log.scrollTop).toBe(0);
});

it("pauses on PageUp from focused unwrapped text only for vertical log navigation", () => {
  const { log, size, append } = followViewport();
  const options = screen.getByRole("button", { name: labels.encodingHelp });
  fireEvent.click(options);
  fireEvent.click(screen.getByRole("switch", { name: labels.wrapReceiveText }));
  fireEvent.click(options);
  const text = screen.getByText("Hello");
  text.focus();
  expect(text).toHaveFocus();
  fireEvent.keyDown(text, { key: "ArrowLeft" });
  fireEvent.keyDown(text, { key: "Home" });
  expect(log).toHaveAttribute("data-following", "true");
  Object.defineProperty(text, "scrollHeight", { value: 20 });
  Object.defineProperty(text, "clientHeight", { value: 10, writable: true });
  fireEvent.keyDown(text, { key: "PageUp" });
  expect(log).toHaveAttribute("data-following", "true");
  Object.defineProperty(text, "clientHeight", { value: 20 });
  fireEvent.keyDown(text, { key: "PageUp" });
  log.scrollTop = 600;
  fireEvent.scroll(log);
  size.height = 1400;
  append();
  expect(log.scrollTop).toBe(600);
  expect(log).toHaveAttribute("data-following", "false");
  fireEvent.keyDown(text, { key: "PageDown" });
  log.scrollTop = 1200;
  fireEvent.scroll(log);
  expect(log).toHaveAttribute("data-following", "true");
});

it("does not freeze when clicking receive text is followed by layout growth", () => {
  render(<StreamView items={[first]} labels={labels} />);
  const log = screen.getByRole("log");
  let height = 1000;
  Object.defineProperties(log, {
    scrollHeight: { get: () => height },
    clientHeight: { value: 200 },
    scrollTop: { value: 800, writable: true },
  });
  fireEvent.pointerDown(screen.getByText("Hello"), { pointerType: "mouse" });
  height = 1400;
  fireEvent.scroll(log);
  fireEvent.pointerUp(window);
  expect(screen.getByRole("button", { name: "Freeze" })).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: labels.returnToLatest }),
  ).not.toBeInTheDocument();
});

it("keeps following when an automatic clamp removes scrolling during a pointer gesture", () => {
  const view = render(<StreamView items={[first, second]} labels={labels} />);
  const log = screen.getByRole("log");
  let height = 1000;
  Object.defineProperties(log, {
    scrollHeight: { get: () => height },
    clientHeight: { value: 200 },
    scrollTop: { value: 800, writable: true },
  });

  fireEvent.pointerDown(log, { pointerType: "mouse" });
  height = 160;
  log.scrollTop = 0;
  view.rerender(<StreamView items={[first]} labels={labels} />);
  fireEvent.scroll(log);

  expect(log).toHaveAttribute("data-following", "true");
  expect(
    screen.queryByRole("button", { name: labels.returnToLatest }),
  ).not.toBeInTheDocument();
});

it("keeps history review when layout changes reach the end without a downward user gesture", () => {
  const { log, size, append } = followViewport();
  fireEvent.wheel(log, { deltaY: -8 });
  log.scrollTop = 792;
  fireEvent.scroll(log);
  const latest = screen.getByRole("button", { name: labels.returnToLatest });
  expect(latest).toBeVisible();
  size.height = 992;
  append();
  fireEvent.scroll(log);
  expect(latest).toBeVisible();
  expect(latest).toHaveTextContent("Updates: 1");
  expect(log).toHaveTextContent("World");
  fireEvent.keyDown(log, { key: "End", ctrlKey: true });
  expect(latest).not.toBeInTheDocument();
});

it("enters history when a passive upward wheel arrives after the browser already reached the top", () => {
  render(<StreamView items={[first]} labels={labels} />);
  const log = screen.getByRole("log");
  Object.defineProperties(log, {
    scrollHeight: { value: 1000 },
    clientHeight: { value: 200 },
    scrollTop: { value: 0, writable: true },
  });
  fireEvent.wheel(log, { deltaY: -1000000 });
  expect(
    screen.getByRole("button", { name: labels.returnToLatest }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: labels.freeze })).toBeVisible();
});

it("does not carry a wheel event without scrolling into a later receive update", () => {
  const view = render(<StreamView items={[first]} labels={labels} />);
  const log = screen.getByRole("log");
  let height = 200;
  let top = 0;
  Object.defineProperties(log, {
    scrollHeight: { get: () => height },
    clientHeight: { value: 200 },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, height - 200));
      },
    },
  });
  fireEvent.wheel(log, { deltaY: -40 });
  height = 1000;
  view.rerender(<StreamView items={[first, second]} labels={labels} />);
  height = 1400;
  fireEvent.scroll(log);
  expect(screen.getByRole("button", { name: "Freeze" })).toBeInTheDocument();
  expect(log).toHaveTextContent("World");
  expect(
    screen.queryByRole("button", { name: labels.returnToLatest }),
  ).not.toBeInTheDocument();
});

it.each([false, true])(
  "enters history on the first small scrollbar movement only while dragging: released=%s",
  (released) => {
    render(<StreamView items={[first]} labels={labels} />);
    const log = screen.getByRole("log");
    Object.defineProperties(log, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 200 },
      scrollTop: { value: 800, writable: true },
    });
    fireEvent.pointerDown(log);
    if (released) fireEvent.pointerUp(window);
    log.scrollTop = 790;
    fireEvent.scroll(log);
    expect(screen.getByRole("button", { name: "Freeze" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: labels.returnToLatest }) !== null,
    ).toBe(!released);
    log.scrollTop = 700;
    fireEvent.scroll(log);
    expect(screen.getByRole("button", { name: "Freeze" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: labels.returnToLatest }) !== null,
    ).toBe(!released);
  },
);

it("keeps a long TX count and backend error visible before payload expansion", () => {
  const source = txItem("tx");
  if (source.kind !== "source" || source.event.kind !== "tx")
    throw new Error("Missing TX fixture");
  const item: StreamItem = {
    kind: "source",
    event: {
      ...source.event,
      payload: {
        ...source.event.payload,
        bytesBase64: btoa("A".repeat(65_537)),
        byteEnd: "65537",
        outcome: "partial",
        acceptedRanges: [{ start: "0", end: "123" }],
        backendError: {
          code: "IO_ERROR",
          message: "Fixture write failed",
          retryable: false,
        },
      },
    },
  };
  render(<StreamView items={[item]} labels={labels} />);
  const summary = screen
    .getByRole("log")
    .querySelector(".workbench-long-record-trigger");
  expect(summary).toHaveTextContent("65537 B");
  expect(summary).toHaveTextContent(labels.partial);
  expect(summary).toHaveTextContent("IO_ERROR");
  expect(
    screen.getByRole("log").querySelector(".workbench-long-record-page"),
  ).toBeNull();
});
