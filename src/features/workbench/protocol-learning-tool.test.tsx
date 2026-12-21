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
import type {
  FileReadResult,
  Operation,
  StreamItem,
  Target,
} from "@serial-workbench/contracts";
import { parseHex } from "@serial-workbench/host-client";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { saveTextExport } from "@/lib/tauri";
import { protocolLearningAction } from "../../../packages/plugin-sdk/examples/reference-protocol-learning/action-id";
import { inferProtocol } from "../../../packages/plugin-sdk/examples/reference-protocol-learning/infer-protocol";
import { FramingTool } from "./framing-tool";
import { framingAction } from "./framing-model";
import {
  parseProtocolLearningReport,
  type ProtocolLearningAccess,
} from "./protocol-learning-model";
import { streamHexEventSource } from "./stream-chart-selection";
import { operation } from "./test-fixtures";

vi.mock("@/lib/tauri", async (original) => ({
  ...(await original<typeof import("@/lib/tauri")>()),
  saveTextExport: vi.fn(),
}));

const target: Target = {
  hostId: "host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "1",
};
const host: Target = { hostId: "host", kind: "host", id: "host" };
const origin = 9_007_199_254_740_997n;
const frames = ["A5 F1 03 7E", "A5 F1 05 7E", "A5 F1 08 7E"].map(parseHex);
const asBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const items: StreamItem[] = frames.flatMap((bytes, index) =>
  [
    { bytes: bytes.subarray(0, 1), offset: 4 * index, event: 2 * index + 1 },
    { bytes: bytes.subarray(1), offset: 4 * index + 1, event: 2 * index + 2 },
  ].map(({ bytes, offset, event }): StreamItem => ({
    kind: "source",
    event: {
      kind: "rx",
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      eventSeq: String(event),
      configurationRevision: "1",
      time: {
        clockId: "serial-clock",
        sourceMonoNs: String(event),
        receivedWallTime: "2026-11-29T00:00:00Z",
        precision: {
          source: "host_read",
          resolutionNs: "1",
          syncMethod: "none",
        },
      },
      payload: {
        bytesBase64: asBase64(bytes),
        byteStart: String(origin + BigInt(offset)),
        byteEnd: String(origin + BigInt(offset + bytes.length)),
      },
    },
  })),
);

const framing = {
  incompleteBytes: 0,
  frames: frames.map((bytes, index) => ({
    bytesBase64: asBase64(bytes),
    source: {
      hostId: "host",
      sessionId: "session",
      sessionEpoch: "1",
      direction: "rx",
      byteStart: String(origin + BigInt(index * 4)),
      byteEnd: String(origin + BigInt(index * 4 + 4)),
      eventStart: String(index * 2 + 1),
      eventEnd: String(index * 2 + 3),
    },
  })),
};

function mount() {
  const results = new Map<string, { operation: Operation; bytes: Buffer }>();
  const invoke = vi.fn<ProtocolLearningAccess["invoke"]>(async (call) => {
    const output =
      call.actionId === framingAction
        ? framing
        : inferProtocol(frames, new AbortController().signal);
    const id = call.actionId === framingAction ? "scan" : "learning";
    const result: Operation = {
      ...operation(id),
      target: call.target,
      actionId: call.actionId,
      result: {
        kind: "reference",
        value: {
          resultRef: {
            hostId: "host",
            kind: "plugin_result",
            id,
            revision: "1",
          },
        },
      },
    };
    results.set(id, {
      operation: result,
      bytes: Buffer.from(JSON.stringify(output)),
    });
    return { ...result, state: "queued", result: undefined };
  });
  const waitForOperation = vi.fn<ProtocolLearningAccess["waitForOperation"]>(
    async (accepted) => results.get(accepted.operationId)!.operation,
  );
  const readFile = vi.fn<ProtocolLearningAccess["readFile"]>(
    async ({ fileRef }): Promise<FileReadResult> => {
      const { bytes } = results.get(fileRef.id)!;
      return {
        fileRef,
        offset: "0",
        nextOffset: String(bytes.length),
        totalBytes: String(bytes.length),
        bytesBase64: asBase64(bytes),
        fingerprint: createHash("sha256").update(bytes).digest("hex"),
        atEnd: true,
      };
    },
  );
  const reveal = vi.fn();
  const view = render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <FramingTool
        scanner={{ id: framingAction, ids: [framingAction], select: vi.fn() }}
        target={target}
        items={items}
        rawSourceKey="raw-session"
        invoke={invoke}
        waitForOperation={waitForOperation}
        readFile={readFile}
        learningAccess={{
          actionId: protocolLearningAction,
          target: host,
          invoke,
          waitForOperation,
          readFile,
        }}
        onRevealSource={reveal}
      />
    </I18nContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText("Frame length (bytes)"), {
    target: { value: "4" },
  });
  return { ...view, invoke, waitForOperation, readFile, reveal };
}

async function pickSamples() {
  fireEvent.click(screen.getByRole("button", { name: "Scan frames" }));
  const header = screen.getByText("Protocol learning", { exact: true });
  fireEvent.click(header);
  const group = await screen.findByRole(
    "group",
    { name: "Capture samples" },
    { timeout: 5000 },
  );
  const checks = within(group).getAllByRole("checkbox");
  expect(checks).toHaveLength(3);
  checks.forEach((option) => fireEvent.click(option));
  return within(group).getByRole("button", { name: "Analyze selected frames" });
}

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("analyzes checked complete frames, reveals exact cross-event bytes, and saves only the edited valid draft", async () => {
  const { invoke, reveal } = mount();
  fireEvent.click(await pickSamples());
  const evidence = await screen.findByRole("region", {
    name: "Sample evidence",
  });
  expect(within(evidence).getByText("Sample 1 [0, 2)")).toBeInTheDocument();
  fireEvent.click(
    within(evidence).getAllByRole("button", { name: "View source bytes" })[0]!,
  );
  const first = items[0]!;
  const last = items[1]!;
  if (first.kind !== "source" || last.kind !== "source")
    throw new Error("Expected split source");
  expect(reveal).toHaveBeenCalledWith({
    hex: "A5 F1",
    range: {
      start: {
        source: streamHexEventSource(first.event),
        offset: origin,
        ascii: false,
      },
      end: {
        source: streamHexEventSource(last.event),
        offset: origin + 2n,
        ascii: false,
      },
      backwards: false,
    },
  });
  expect(invoke.mock.calls.at(-1)?.[0]).toEqual({
    actionId: protocolLearningAction,
    target: host,
    params: { samples: frames.map(asBase64) },
    executionMode: "independent",
  });
  expect(saveTextExport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Edit this draft" }));
  const editor = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "Protocol draft JSON",
  });
  const original = editor.value;
  fireEvent.change(editor, { target: { value: "" } });
  expect(editor).toBeVisible();
  expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  const edited = original.replace("constant_0", "serial_header");
  fireEvent.change(editor, { target: { value: edited } });
  vi.mocked(saveTextExport)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce("protocol-draft.json");
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await screen.findByText("Draft save cancelled.");
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await screen.findByText("Protocol draft saved.");
  expect(saveTextExport).toHaveBeenLastCalledWith(
    "protocol-draft.json",
    edited,
  );
  expect(
    screen.queryByRole("button", { name: "Discard changes" }),
  ).not.toBeInTheDocument();
});

it("drops a late report when the framing selection changes during the operation", async () => {
  const { waitForOperation, readFile } = mount();
  const analyze = await pickSamples();
  const settle = waitForOperation.getMockImplementation()!;
  let release: () => void = () => {};
  waitForOperation.mockImplementationOnce(
    (accepted) =>
      new Promise((resolve) => {
        release = () => void settle(accepted).then(resolve);
      }),
  );
  fireEvent.click(analyze);
  await screen.findByText("Analyzing selected frames…");
  fireEvent.change(screen.getByLabelText("Frame length (bytes)"), {
    target: { value: "8" },
  });
  await act(async () => release());
  await waitFor(() => expect(readFile).toHaveBeenCalledTimes(2));
  expect(
    screen.queryByRole("region", { name: "Sample evidence" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Edit this draft" }),
  ).not.toBeInTheDocument();
});

it("rejects an evidence receipt whose bytes differ from the submitted frame", () => {
  const report = inferProtocol(frames, new AbortController().signal);
  report.candidates[0]!.evidence[0]!.hex = "55ff";
  expect(() => parseProtocolLearningReport(report, frames)).toThrow(
    "Invalid protocol learning result",
  );
});
