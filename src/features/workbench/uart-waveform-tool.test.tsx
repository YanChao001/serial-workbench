import { createHash, webcrypto } from "node:crypto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  FileReadResult,
  ObjectRef,
  Target,
} from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { saveTextExport } from "@/lib/tauri";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { operation, txItem } from "./test-fixtures";
import { UartWaveformTool } from "./uart-waveform-tool";
import {
  maxWaveformBaud,
  waveformActions,
  type WaveformAccess,
} from "./uart-waveform-model";

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  saveTextExport: vi.fn(),
  isTauri: () => true,
}));

const target: Target = { hostId: "host", id: "host", kind: "host" };
const actions = waveformActions[0]!;
const source: ObjectRef = {
  hostId: "host",
  id: "file",
  kind: "file",
  revision: "1",
};
const startTick = "9007199254740998";
const endTick = "9007199254741158";
const clock = {
  startTick,
  endTick: "9007199254745000",
  tickFs: "1000000000000000",
  tickDivisor: "1843200",
  channels: ["top.rx", "top.tx"],
};
const decoded = {
  clock,
  rx: {
    events: [
      {
        kind: "frame",
        startTick,
        endTick,
        value: 83,
        errors: [],
        bits: [..."0110010101"].map((level, i) => ({
          level,
          tick: String(BigInt(startTick) + 8n + BigInt(i) * 16n),
        })),
      },
    ],
  },
  tx: {
    events: [
      {
        kind: "break",
        startTick: endTick,
        endTick: "9007199254741350",
        startObserved: true,
        endObserved: true,
      },
    ],
  },
};

function file(fileRef: ObjectRef, text: string): FileReadResult {
  const bytes = Buffer.from(text, "utf-8");
  return {
    fileRef,
    offset: "0",
    nextOffset: String(bytes.length),
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
    atEnd: true,
  };
}

const measureAction = "swb.market.baud-sync.measure";

function fixture(
  measurement?: "detected" | "insufficient" | "ambiguous",
  channels = clock.channels,
  captureResult = decoded,
) {
  const capture = file(source, "Sample,top.rx,top.tx\n9007199254740998,0,1");
  const reference = (id: string): ObjectRef => ({
    ...source,
    id,
    kind: "plugin_result",
  });
  const access = {
    pickFile: vi.fn<WaveformAccess["pickFile"]>().mockResolvedValue({
      name: "logic.csv",
      reference: source,
      length: capture.totalBytes,
      mime: "text/csv",
    }),
    fileMetadata: vi.fn<WaveformAccess["fileMetadata"]>().mockResolvedValue({
      fileRef: source,
      purpose: "read_file",
      length: capture.totalBytes,
      fingerprint: capture.fingerprint,
    }),
    invoke: vi
      .fn<WaveformAccess["invoke"]>()
      .mockImplementation(async (request) => ({
        ...operation(request.actionId),
        target: request.target,
        actionId: request.actionId,
        state: "queued",
      })),
    waitForOperation: vi
      .fn<WaveformAccess["waitForOperation"]>()
      .mockImplementation(async (accepted) => ({
        ...accepted,
        state: "succeeded",
        result: {
          kind: "reference",
          value: { resultRef: reference(accepted.operationId) },
        },
      })),
    readFile: vi
      .fn<WaveformAccess["readFile"]>()
      .mockImplementation(async ({ fileRef }) => {
        if (fileRef.id === source.id) return capture;
        if (fileRef.id === measureAction)
          return file(
            fileRef,
            JSON.stringify(
              measurement === "detected"
                ? {
                    status: measurement,
                    baud: "9600",
                    frames: 2,
                    startTick,
                    endTick: String(BigInt(startTick) + 3648n),
                  }
                : { status: measurement },
            ),
          );

        return file(
          fileRef,
          JSON.stringify(
            fileRef.id === actions.inspect
              ? { ...clock, channels }
              : captureResult,
          ),
        );
      }),
  } satisfies WaveformAccess;

  const tx = txItem("tx");
  if (!tx.event) throw Error("Missing TX");
  const event = tx.event;
  const panel = (
    sessionEpoch: string,
    times = ["9007199254740993"],
    eventEpoch = "1",
  ) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <UartWaveformTool
        markerSource={{
          target: {
            hostId: "host",
            kind: "session",
            id: "session",
            sessionId: "session",
            sessionEpoch,
          },
          instanceEpoch: "1",
          items: [
            {
              kind: "source" as const,
              event: { ...event, sessionEpoch: eventEpoch },
            },
            ...times.map((sourceMonoNs, index) => ({
              kind: "source" as const,
              event: {
                ...event,
                sessionEpoch: eventEpoch,
                eventSeq: String(index + 3),
                time: { ...event.time, sourceMonoNs },
              },
            })),
          ],
        }}
        access={access}
        target={target}
        actions={actions}
        measureAction={measurement ? measureAction : undefined}
      />
    </I18nContext.Provider>
  );
  const view = render(panel("1"));
  return { access, capture, view, panel };
}

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the capture picker focusable while rejecting a duplicate request and an invalid file", async () => {
  const { access } = fixture();
  access.pickFile.mockResolvedValueOnce({
    name: "logic.txt",
    reference: source,
    length: "32",
    mime: "text/plain",
  });
  const choose = screen.getByRole("button", { name: "Choose capture" });
  choose.focus();
  fireEvent.click(choose);
  expect(choose).not.toBeDisabled();
  expect(choose).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(choose);
  expect(access.pickFile).toHaveBeenCalledOnce();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Choose a .vcd or .csv capture.",
  );
  expect(choose).not.toHaveAttribute("aria-disabled");
  expect(choose).toHaveFocus();
  expect(access.fileMetadata).not.toHaveBeenCalled();
});

it("limits decoding to four samples per bit for both timestamped CSV and fractional VCD clocks", () => {
  const femtoseconds = { ...clock, tickFs: "1", tickDivisor: "1" };
  expect(maxWaveformBaud(femtoseconds, 153603n)).toBe(38400n);
  expect(maxWaveformBaud(clock, 1_000_000_000_000n)).toBe(460800n);
  expect(
    maxWaveformBaud({ ...clock, tickFs: "3000000000", tickDivisor: "2" }),
  ).toBe(166666n);
  expect(maxWaveformBaud(femtoseconds, 3n)).toBe(0n);
});

it("keeps held or composing Enter from inspecting or decoding a waveform", async () => {
  const { access } = fixture();
  fireEvent.click(screen.getByRole("button", { name: "Choose capture" }));
  const rate = await screen.findByLabelText("Sample rate (Hz)");
  fireEvent.change(rate, { target: { value: "1843200" } });
  function ignored(field: HTMLElement) {
    for (const key of [
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
    ])
      fireEvent.keyDown(field, { key: "Enter", ...key });
  }
  ignored(rate);
  expect(access.invoke).not.toHaveBeenCalled();
  fireEvent.keyDown(rate, { key: "Enter" });
  const baud = await screen.findByLabelText(en["workbench.uart.baud"]);
  await waitFor(() => expect(baud).toBeEnabled());
  ignored(baud);
  fireEvent.keyDown(rate, { key: "Enter" });
  expect(access.invoke).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(baud, { key: "Enter" });
  await screen.findByRole("heading", { name: "Source tick timeline" });
  expect(access.invoke).toHaveBeenCalledTimes(2);
});

it("uses explicit CSV timing, preserves a cancelled selection, and displays exact RX and TX source locations", async () => {
  const { access, capture } = fixture(undefined, clock.channels, {
    ...decoded,
    tx: {
      events: decoded.tx.events.map((event) => ({
        ...event,
        startObserved: false,
      })),
    },
  });
  const choose = screen.getByRole("button", { name: "Choose capture" });
  fireEvent.click(choose);
  const filename = screen.getByRole("textbox", { name: "Capture file" });
  await waitFor(() => expect(filename).toHaveValue("logic.csv"));
  const inspect = screen.getByRole("button", { name: "Read channels" });
  expect(inspect).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Sample rate (Hz)"), {
    target: { value: "1843200" },
  });
  fireEvent.click(inspect);
  const decode = await screen.findByRole("button", { name: "Decode" });
  await waitFor(() => expect(decode).toBeEnabled());
  expect(
    screen.queryByRole("button", { name: en["workbench.uart.measure"] }),
  ).toBeNull();
  access.pickFile.mockResolvedValueOnce(null);
  fireEvent.click(choose);
  await waitFor(() => expect(decode).toBeEnabled());
  expect(filename).toHaveValue("logic.csv");
  fireEvent.click(decode);
  await screen.findByRole("heading", { name: "Source tick timeline" });
  expect(access.invoke).toHaveBeenCalledWith(
    expect.objectContaining({
      actionId: actions.decode,
      target: { hostId: source.hostId, kind: source.kind, id: source.id },
      params: expect.objectContaining({
        captureBase64: capture.bytesBase64,
        sourceRef: source,
        sampleRateHz: "1843200",
        rx: "top.rx",
        tx: "top.tx",
      }),
    }),
    expect.any(AbortSignal),
  );
  expect(screen.getByText(`${startTick}–${endTick}`)).toBeInTheDocument();
  expect(screen.getByText("0x53")).toBeInTheDocument();
  expect(screen.getByText("BREAK")).toBeInTheDocument();
  fireEvent.click(screen.getByText("BREAK"));
  expect(screen.getByText(en["workbench.uart.breakClipped"])).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /Set start as [AB], TX tick/ }),
  ).toBeNull();
  expect(screen.getByText("Start bit")).toBeInTheDocument();
  expect(screen.getByText("Stop bit 1")).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("switch", { name: "List only anomalies in this segment" }),
  );
  expect(screen.getByText("BREAK")).toBeInTheDocument();
  expect(screen.queryByText("0x53")).toBeNull();
});

it("rejects a result from another Host before reading its file", async () => {
  const { access } = fixture();
  fireEvent.click(screen.getByRole("button", { name: "Choose capture" }));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Capture file" })).toHaveValue(
      "logic.csv",
    ),
  );
  fireEvent.change(screen.getByLabelText("Sample rate (Hz)"), {
    target: { value: "1843200" },
  });
  access.waitForOperation.mockImplementationOnce(async (accepted) => ({
    ...accepted,
    state: "succeeded",
    executionHostId: "different",
    result: {
      kind: "reference",
      value: {
        resultRef: {
          ...source,
          kind: "plugin_result",
          id: accepted.operationId,
        },
      },
    },
  }));
  fireEvent.click(screen.getByRole("button", { name: "Read channels" }));
  await screen.findByRole("alert");
  expect(access.readFile).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole("button", { name: "Decode" }),
  ).not.toBeInTheDocument();
});

async function inspectForMeasurement() {
  fireEvent.click(screen.getByRole("button", { name: "Choose capture" }));
  const rate = await screen.findByLabelText("Sample rate (Hz)");
  fireEvent.change(rate, { target: { value: "1843200" } });
  fireEvent.click(screen.getByRole("button", { name: "Read channels" }));
  const measure = await screen.findByRole("button", {
    name: en["workbench.uart.measure"],
  });
  await waitFor(() => expect(measure).toBeEnabled());
  return measure;
}

it("measures the selected RX only on request and applies the candidate without decoding", async () => {
  const { access, capture } = fixture("detected");
  const measure = await inspectForMeasurement();
  expect(access.invoke).toHaveBeenCalledTimes(1);
  const baud = screen.getByLabelText(en["workbench.uart.baud"]);
  const apply = { name: en["workbench.uart.applyBaud"] };
  fireEvent.click(measure);
  await screen.findByRole("button", apply);
  expect(access.invoke).toHaveBeenLastCalledWith(
    expect.objectContaining({
      actionId: measureAction,
      target: { hostId: source.hostId, kind: source.kind, id: source.id },
      params: {
        format: "csv",
        captureBase64: capture.bytesBase64,
        sourceRef: source,
        sampleRateHz: "1843200",
        channel: "top.rx",
        inverted: false,
      },
    }),
    expect.any(AbortSignal),
  );
  expect(baud).toHaveValue("115200");
  fireEvent.click(screen.getByLabelText(en["workbench.uart.inverted"]));
  expect(screen.queryByRole("button", apply)).toBeNull();
  fireEvent.click(measure);
  fireEvent.click(await screen.findByRole("button", apply));
  expect(baud).toHaveValue("9600");
  expect(access.invoke).toHaveBeenCalledTimes(3);
  expect(access.invoke.mock.calls[2]?.[0].params).toMatchObject({
    channel: "top.rx",
    inverted: true,
  });
});

it.each(["insufficient", "ambiguous"] as const)(
  "uses TX when RX is absent and offers no candidate for %s evidence",
  async (status) => {
    const { access } = fixture(status, ["top.tx"]);
    const measure = await inspectForMeasurement();
    fireEvent.click(measure);
    expect(
      await screen.findByText(en[`workbench.uart.${status}`]),
    ).toBeInTheDocument();
    expect(access.invoke.mock.calls[1]?.[0].params).toMatchObject({
      channel: "top.tx",
      inverted: false,
    });
    expect(
      screen.queryByRole("button", { name: en["workbench.uart.applyBaud"] }),
    ).toBeNull();
    expect(screen.getByLabelText(en["workbench.uart.baud"])).toHaveValue(
      "115200",
    );
  },
);

async function openAlignment() {
  fireEvent.click(screen.getByRole("button", { name: "Choose capture" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Capture file")).toHaveValue("logic.csv"),
  );
  const fill = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  fill("Sample rate (Hz)", "1843200");
  fireEvent.click(screen.getByRole("button", { name: "Read channels" }));
  const decode = await screen.findByRole("button", { name: "Decode" });
  await waitFor(() => expect(decode).toBeEnabled());
  fireEvent.click(decode);
  fireEvent.click(await screen.findByText("Align with serial log"));
  return fill;
}

it("keeps completed lanes out of continuations and commits navigation only on success", async () => {
  const txAfter = "9007199254741450";
  const first = { ...decoded, tx: { ...decoded.tx, nextTick: txAfter } };
  const { access } = fixture(undefined, clock.channels, first);
  const fill = await openAlignment();
  fill("Clock ID", "host-1");
  const next = screen.getByRole("button", { name: "Next segment" });
  const previous = screen.getByRole("button", { name: "Previous segment" });
  const reply = (data: unknown) =>
    access.readFile.mockImplementationOnce(async ({ fileRef }) =>
      file(fileRef, JSON.stringify(data)),
    );
  const tail = {
    clock,
    tx: {
      events: [
        {
          ...decoded.tx.events[0],
          startTick: txAfter,
          endTick: "9007199254741650",
        },
      ],
    },
  };
  reply({ clock, tx: decoded.tx });
  fireEvent.click(next);
  await screen.findByRole("alert");
  expect(screen.getByText("Segment 1")).toBeVisible();
  expect(screen.getByText("0x53")).toBeVisible();

  reply(tail);
  fireEvent.click(next);
  await screen.findByText("Segment 2");
  const sent = access.invoke.mock.calls.at(-1)![0].params;
  expect(sent).toMatchObject({ tx: "top.tx", txAfter });
  expect(sent).not.toHaveProperty("rx");
  expect(screen.queryByText("0x53")).toBeNull();

  reply(tail);
  fireEvent.click(previous);
  await screen.findByRole("alert");
  expect(screen.getByText("Segment 2")).toBeVisible();
  expect(screen.getByLabelText("Clock ID")).toHaveValue("host-1");
  fireEvent.click(previous);
  await screen.findByText("Segment 1");
  expect(access.invoke.mock.calls.at(-1)![0].params).toEqual(
    access.invoke.mock.calls[1]![0].params,
  );
  expect(screen.getByText("0x53")).toBeVisible();
  expect(previous).toHaveAttribute("aria-disabled", "true");
});

function chooseEvent(name: string, option: RegExp) {
  const select = screen.getByRole("combobox", { name });
  select.focus();
  fireEvent.keyDown(select, { key: "ArrowDown" });
  const entry = screen.getByRole("option", { name: option });
  entry.focus();
  fireEvent.keyDown(entry, { key: "Enter" });
}

it("keeps a pre-import pair after rollover until the user takes a fresh snapshot", async () => {
  const { view, panel } = fixture();
  fireEvent.click(
    screen.getByRole("button", { name: "Snapshot session events" }),
  );
  view.rerender(
    panel(
      "1",
      Array.from({ length: 65 }, (_, i) =>
        String(9007199254740993n + BigInt(i)),
      ),
    ),
  );
  await openAlignment();
  chooseEvent("Serial ns A", /TX #2 /);
  chooseEvent("Serial ns B", /TX #3 /);
  fireEvent.click(
    screen.getByRole("button", { name: "Snapshot session events" }),
  );
  const a = screen.getByRole("combobox", { name: "Serial ns A" });
  a.focus();
  fireEvent.keyDown(a, { key: "ArrowDown" });
  expect(screen.queryByRole("option", { name: /TX #[23] / })).toBeNull();
  expect(screen.getByRole("option", { name: /TX #67 / })).toBeVisible();
});

it("drops pre-import events when a session is replaced, even if the old view returns", async () => {
  const { view, panel } = fixture();
  fireEvent.click(
    screen.getByRole("button", { name: "Snapshot session events" }),
  );
  view.rerender(panel("2", ["250"], "2"));
  view.rerender(panel("1"));
  await openAlignment();
  expect(screen.getByRole("textbox", { name: "Serial ns A" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Enter manually" })).toBeNull();
});

it("keeps a snapshot for the first capture only", async () => {
  fixture();
  const choose = screen.getByRole("button", { name: "Choose capture" });
  fireEvent.click(
    screen.getByRole("button", { name: "Snapshot session events" }),
  );
  fireEvent.click(choose);
  await waitFor(() =>
    expect(screen.getByLabelText("Capture file")).toHaveValue("logic.csv"),
  );
  expect(screen.getByRole("button", { name: "Clear snapshot" })).toBeVisible();
  fireEvent.click(choose);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Clear snapshot" })).toBeNull(),
  );
});

async function exportAlignment() {
  const button = screen.getByRole("button", {
    name: en["workbench.uart.exportAlignment"],
  });
  expect(button).toBeEnabled();
  const save = vi.mocked(saveTextExport).mockResolvedValueOnce(null);
  fireEvent.click(button);
  await waitFor(() => expect(button).toBeEnabled());
  return save.mock.lastCall![1];
}

it("locates snapshot events including both anchors without changing the calibration", async () => {
  const { view, panel } = fixture();
  view.rerender(panel("1", ["82", "162"]));
  const fill = await openAlignment();
  fill("Clock ID", "manual");
  fill("Tick A", startTick);
  fill("Serial ns A", "2");
  fill("Tick B", endTick);
  fill("Serial ns B", "162");
  function pairSnapshot() {
    fireEvent.click(
      screen.getByRole("button", { name: "Snapshot session events" }),
    );
    chooseEvent("Serial ns A", /TX #2/);
    chooseEvent("Serial ns B", /TX #4/);
    expect(screen.getByLabelText("Locate session event")).not.toHaveTextContent(
      "TX #",
    );
    expect(screen.queryByText(/Estimated tick/)).toBeNull();
  }
  function locate(event: RegExp, tick: string) {
    chooseEvent("Locate session event", event);
    const status = screen.getByText("Estimated tick " + tick, { exact: false });
    expect(status).toHaveAttribute("role", "status");
    expect(status).toBeVisible();
    return status;
  }
  pairSnapshot();
  const original = await exportAlignment();
  expect(locate(/TX #2/, startTick)).toHaveTextContent("RX · 0x53");
  const boundary = locate(/TX #4/, endTick);
  expect(boundary).toHaveTextContent("TX · BREAK");
  expect(boundary).not.toHaveTextContent("RX · 0x53");
  locate(/TX #3/, String(BigInt(startTick) + 80n));
  expect(screen.getByLabelText("Tick C")).toHaveValue("");
  expect(screen.getByLabelText("Serial ns C")).not.toHaveTextContent("TX #3");
  expect(await exportAlignment()).toEqual(original);

  pairSnapshot();
  locate(/TX #2/, startTick);
  fireEvent.click(screen.getByRole("button", { name: "Enter manually" }));
  const manual = "Locate serial time (ns)";
  expect(screen.getByLabelText(manual)).toHaveValue("");
  expect(screen.queryByText(/Estimated tick/)).toBeNull();
  fill(manual, "162");
  expect(
    screen.getByText("Estimated tick " + endTick, { exact: false }),
  ).toBeVisible();
  view.rerender(panel("2"));
  expect(screen.queryByText(/Estimated tick/)).toBeNull();
});

it("checks an independent event without carrying it across snapshots or into manual input", async () => {
  const { view, panel } = fixture();
  // A = 2 ns, B = 162 ns. The middle tick estimates 82 ns, C was observed at 83 ns.
  view.rerender(panel("1", ["83", "162"]));
  const fill = await openAlignment();
  fill("Tick A", startTick);
  fill("Tick B", endTick);
  const snapshot = screen.getByRole("button", {
    name: "Snapshot session events",
  });
  const check = "Check C · observed minus estimated: +1 ns";
  const middle = String(BigInt(startTick) + 80n);
  for (let attempt = 0; attempt < 2; attempt++) {
    fireEvent.click(snapshot);
    expect(screen.queryByLabelText("Tick C")).toBeNull();
    expect(screen.queryByText(check)).toBeNull();
    chooseEvent("Serial ns A", /TX #2/);
    chooseEvent("Serial ns B", /TX #4/);
    fill("Tick C", middle);
    expect(
      screen.getByRole("combobox", { name: "Serial ns C" }),
    ).not.toHaveTextContent("TX #3");
    expect(screen.queryByText(check)).toBeNull();
    chooseEvent("Serial ns C", /TX #3/);
    expect(screen.getByText(check)).toBeVisible();
  }
  fireEvent.click(screen.getByRole("button", { name: "Enter manually" }));
  fill("Clock ID", "manual");
  fill("Serial ns A", "2");
  fill("Serial ns B", "162");
  fill("Tick C", middle);
  expect(screen.getByLabelText("Serial ns C")).toHaveValue("");
  expect(screen.queryByText(check)).toBeNull();
  fill("Serial ns C", "2");
  expect(screen.getByText(en["workbench.uart.checkInvalid"])).toBeVisible();
  fill("Tick C", endTick);
  fill("Serial ns C", "83");
  expect(screen.getByText(en["workbench.uart.checkInvalid"])).toBeVisible();
  fill("Tick C", middle);
  fill("Serial ns C", "83");
  expect(screen.getByText(check)).toBeVisible();
});

it("keeps calibration and lookup independent of an invalid or empty marker search", async () => {
  fixture();
  const fill = await openAlignment();
  fill("Tick A", startTick);
  fill("Tick B", endTick);
  const snapshot = screen.getByRole("button", {
    name: "Snapshot session events",
  });
  fireEvent.click(snapshot);
  const prefix = screen.getByLabelText(en["workbench.uart.markerPrefix"]);
  fill(en["workbench.uart.markerPrefix"], "48 65 6c");
  chooseEvent("Serial ns A", /TX #2/);
  chooseEvent("Serial ns B", /TX #3/);
  fill(en["workbench.uart.markerPrefix"], "4");
  expect(prefix).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByText(en["workbench.uart.invalidPrefix"])).toBeVisible();
  expect(screen.getByLabelText("Serial ns A")).toBeDisabled();
  expect(screen.getByLabelText("Serial ns B")).toHaveTextContent("TX #3");
  chooseEvent(en["workbench.uart.locateEvent"], /TX #2/);
  expect(
    screen.getByLabelText(en["workbench.uart.locateEvent"]),
  ).toHaveTextContent("TX #2");
  fill(en["workbench.uart.markerPrefix"], "aa");
  expect(prefix).toHaveAttribute("aria-invalid", "false");
  fireEvent.click(screen.getByText("0x53"));
  fireEvent.click(
    screen.getByRole("button", {
      name: "Set start as A, RX tick " + startTick,
    }),
  );
  expect(prefix).toHaveFocus();
  expect(screen.getByLabelText("Serial ns A")).toHaveTextContent("TX #2");
  fireEvent.click(snapshot);
  expect(prefix).toHaveValue("");
  expect(screen.getByLabelText("Serial ns A")).toHaveTextContent(
    en["workbench.uart.pickEvent"],
  );
  expect(screen.queryByLabelText(en["workbench.uart.locateEvent"])).toBeNull();
});

it("exports only paired snapshot markers and never credits a late save to new inputs", async () => {
  const { view, panel, capture } = fixture();
  view.rerender(panel("1", ["83", "162"]));
  const fill = await openAlignment();
  fill("Tick A", startTick);
  fill("Tick B", endTick);
  fireEvent.click(
    screen.getByRole("button", { name: "Snapshot session events" }),
  );
  chooseEvent("Serial ns A", /TX #2/);
  chooseEvent("Serial ns B", /TX #4/);
  const button = () =>
    screen.getByRole("button", { name: en["workbench.uart.exportAlignment"] });
  const saved = en["workbench.uart.alignmentSaved"];
  let finish!: (result: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const save = vi.mocked(saveTextExport).mockReturnValueOnce(pending);
  fireEvent.click(button());
  expect(button()).toBeDisabled();
  const first = JSON.parse(save.mock.lastCall![1]);
  expect(first).toMatchObject({
    mode: "session",
    clockId: "clock",
    waveform: { sha256: capture.fingerprint },
    session: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
    },
    anchors: [
      { tick: startTick, sourceMonoNs: "2", eventSeq: "2", direction: "TX" },
      { tick: endTick, sourceMonoNs: "162", eventSeq: "4", direction: "TX" },
    ],
  });
  expect(first.check).toBeUndefined();
  const tick = String(BigInt(startTick) + 80n);
  fill("Tick C", tick);
  expect(button()).toBeDisabled();
  chooseEvent("Serial ns C", /TX #3/);
  finish("earlier.json");
  await pending;
  expect(screen.queryByText(saved)).toBeNull();
  save.mockResolvedValueOnce(null).mockResolvedValueOnce("updated.json");
  fireEvent.click(button());
  await waitFor(() => expect(button()).toBeEnabled());
  expect(screen.queryByText(saved)).toBeNull();
  fireEvent.click(button());
  await screen.findByText(saved);
  expect(JSON.parse(save.mock.lastCall![1]).check).toEqual({
    tick,
    sourceMonoNs: "83",
    eventSeq: "3",
    direction: "TX",
    estimatedNs: "82",
    residualNs: "+1",
  });
  view.rerender(panel("2"));
  expect(screen.queryByText(saved)).toBeNull();
  expect(
    screen.queryByRole("button", {
      name: en["workbench.uart.exportAlignment"],
    }),
  ).toBeNull();
});

it("keeps manual alignment inputs when the alignment picker is cancelled", async () => {
  const { access } = fixture();
  const fill = await openAlignment();
  fill("Clock ID", "manual");
  fill("Tick A", startTick);
  fill("Serial ns A", "42");
  access.pickFile.mockClear().mockResolvedValueOnce(null);
  access.fileMetadata.mockClear();
  access.readFile.mockClear();
  const button = screen.getByRole("button", {
    name: en["workbench.uart.importAlignment"],
  });
  fireEvent.click(button);
  await waitFor(() => {
    expect(access.pickFile.mock.lastCall?.[0]).toBe("source");
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-disabled", "true");
  });
  expect(access.fileMetadata).not.toHaveBeenCalled();
  expect(access.readFile).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Clock ID")).toHaveValue("manual");
  expect(screen.getByLabelText("Tick A")).toHaveValue(startTick);
  expect(screen.getByLabelText("Serial ns A")).toHaveValue("42");
});

it.each([
  { epoch: "1", checkNs: "83", matched: true },
  { epoch: "1", checkNs: "84", matched: false },
  { epoch: "2", checkNs: "83", matched: false },
])(
  "previews the exported snapshot against session epoch $epoch and check C at $checkNs ns",
  async ({ epoch, checkNs, matched }) => {
    const { access, panel, view } = fixture();
    view.rerender(panel("1", ["83", "162"]));
    const fill = await openAlignment();
    const middle = String(BigInt(startTick) + 80n);
    fill("Tick A", startTick);
    fill("Tick B", endTick);
    fireEvent.click(
      screen.getByRole("button", { name: "Snapshot session events" }),
    );
    chooseEvent("Serial ns A", /TX #2/);
    chooseEvent("Serial ns B", /TX #4/);
    fill("Tick C", middle);
    chooseEvent("Serial ns C", /TX #3/);
    const original = await exportAlignment();
    expect(JSON.parse(original).mode).toBe("session");
    fireEvent.click(screen.getByRole("button", { name: "Enter manually" }));
    view.rerender(panel(epoch, [checkNs, "162"], epoch));
    if (epoch !== "1")
      fireEvent.click(screen.getByText("Align with serial log"));
    fill("Clock ID", "draft");
    fill("Tick A", endTick);
    const reference = { ...source, id: "alignment" };
    const json = file(reference, original);
    access.pickFile.mockResolvedValueOnce({
      name: "alignment.json",
      reference,
      length: json.totalBytes,
      mime: "application/json",
    });
    access.fileMetadata.mockResolvedValueOnce({
      fileRef: reference,
      purpose: "read_file",
      length: json.totalBytes,
      fingerprint: json.fingerprint,
    });
    access.readFile.mockResolvedValueOnce(json);
    fireEvent.click(
      screen.getByRole("button", {
        name: en["workbench.uart.importAlignment"],
      }),
    );
    const apply = await screen.findByRole("button", {
      name: matched
        ? en["workbench.uart.applyAlignment"]
        : en["workbench.uart.applyManual"],
    });
    expect(access.pickFile.mock.lastCall?.[0]).toBe("source");
    expect(access.fileMetadata.mock.lastCall?.[0]).toEqual(reference);
    expect(access.readFile.mock.lastCall?.[0].fileRef).toEqual(reference);
    expect(screen.getByLabelText("Clock ID")).toHaveValue("draft");
    expect(screen.getByLabelText("Tick A")).toHaveValue(endTick);
    fireEvent.click(apply);
    expect(screen.getByLabelText("Tick A")).toHaveValue(startTick);
    expect(screen.getByLabelText("Tick B")).toHaveValue(endTick);
    expect(screen.getByLabelText("Tick C")).toHaveValue(middle);
    expect(
      screen.getByText("Check C · observed minus estimated: +1 ns"),
    ).toBeVisible();
    if (matched) {
      expect(screen.getByLabelText("Serial ns C")).toHaveTextContent("TX #3");
      expect(await exportAlignment()).toBe(original);
      return;
    }
    expect(screen.getByLabelText("Clock ID")).toHaveValue("clock");
    expect(screen.getByLabelText("Serial ns A")).toHaveValue("2");
    expect(screen.getByLabelText("Serial ns B")).toHaveValue("162");
    expect(screen.getByLabelText("Serial ns C")).toHaveValue("83");
    const manual = JSON.parse(await exportAlignment());
    expect(manual.mode).toBe("manual");
    expect(manual).not.toHaveProperty("session");
    expect(manual.anchors).toEqual([
      { tick: startTick, sourceMonoNs: "2" },
      { tick: endTick, sourceMonoNs: "162" },
    ]);
    expect(manual.check).toEqual({
      tick: middle,
      sourceMonoNs: "83",
      estimatedNs: "82",
      residualNs: "+1",
    });
  },
);

it("uses a frozen session pair, restores manual inputs and forgets old session markers", async () => {
  const { view, panel } = fixture();
  const fill = await openAlignment();
  fill("Clock ID", "manual");
  fireEvent.click(screen.getByText("0x53"));
  fireEvent.click(
    screen.getByRole("button", {
      name: "Set start as A, RX tick " + startTick,
    }),
  );
  expect(screen.getByLabelText("Tick A")).toHaveValue(startTick);
  fill("Serial ns A", "10");
  fill("Tick B", endTick);
  fill("Serial ns B", "20");
  fireEvent.click(
    screen.getByRole("button", { name: "Snapshot session events" }),
  );
  chooseEvent("Serial ns A", /TX #2/);
  chooseEvent("Serial ns B", /TX #3/);
  expect(screen.queryByLabelText("Tick C")).toBeNull();
  expect(screen.queryByLabelText("Serial ns C")).toBeNull();
  const estimate = "≈ 9007199254740993 ns · clock";
  expect(screen.getByText(estimate)).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Set start as A, RX tick " + startTick,
    }),
  );
  expect(screen.getByText(estimate)).toBeVisible();
  const tickB = screen.getByLabelText("Tick B");
  tickB.focus();
  fill("Tick B", "");
  fill("Tick B", endTick);
  expect(tickB).toHaveFocus();
  expect(
    screen.getByRole("combobox", { name: "Serial ns A" }),
  ).toHaveTextContent("TX #2");
  expect(
    screen.getByRole("combobox", { name: "Serial ns B" }),
  ).not.toHaveTextContent("TX #3");
  expect(screen.queryByText(estimate)).toBeNull();
  chooseEvent("Serial ns B", /TX #3/);
  expect(screen.getByText(estimate)).toBeVisible();
  fireEvent.click(screen.getByText("BREAK"));
  fireEvent.click(
    screen.getByRole("button", { name: "Set start as A, TX tick " + endTick }),
  );
  expect(screen.getByLabelText("Tick A")).toHaveValue(endTick);
  expect(screen.getByRole("combobox", { name: "Serial ns A" })).toHaveFocus();
  expect(
    screen.getByRole("combobox", { name: "Serial ns B" }),
  ).toHaveTextContent("TX #3");
  expect(screen.queryByText(/≈ 9007199254740993/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Enter manually" }));
  expect(screen.getByLabelText("Serial ns A")).toHaveValue("");
  expect(screen.getByLabelText("Serial ns B")).toHaveValue("");
  expect(screen.getByLabelText("Clock ID")).toHaveValue("manual");
  expect(screen.queryByText(/≈ 9007199254740993/)).toBeNull();
  view.rerender(panel("2"));
  fireEvent.click(screen.getByText("Align with serial log"));
  expect(screen.getByLabelText("Clock ID")).toHaveValue("");
  fireEvent.click(
    screen.getByRole("button", { name: "Snapshot session events" }),
  );
  expect(screen.getByText(en["workbench.uart.noPair"])).toBeVisible();
});
