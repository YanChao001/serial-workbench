import { createHash, webcrypto } from "node:crypto";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { loopbackAction, LoopbackTool } from "./loopback-tool";
import { operation } from "./test-fixtures";

const queued: Operation = {
  ...operation(),
  target: {
    hostId: "host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  },
  actionId: loopbackAction,
  state: "queued",
};
const fileRef = {
  hostId: "host",
  kind: "plugin_result",
  id: queued.operationId,
  revision: "1",
};
const completed: Operation = {
  ...queued,
  state: "succeeded",
  revision: "2",
  result: { kind: "reference", value: { resultRef: fileRef } },
};

function setup(includeMeasurements = true) {
  vi.stubGlobal("crypto", webcrypto);
  const bytes = Buffer.from(
    JSON.stringify({
      outcome: "completed",
      source: "virtual_echo",
      seed: 1,
      runTag: "ab1234567890cdef",
      frameBytes: 64,
      sentBytes: 64,
      comparedBits: 384,
      bitErrors: 4,
      bitErrorRate: 4 / 384,
      throughputBytesPerSecond: 12800,
      latencyNs: { mean: 5000000 },
      frames: [
        {
          sequence: 1,
          outcome: "compared",
          operationId: "tx",
          receivedBytes: 64,
          ...(includeMeasurements
            ? { bitErrors: 4, comparedBits: 384, latencyNs: 5000000 }
            : {}),
        },
      ],
    }),
  );
  const access = {
    target: queued.target,
    instanceEpoch: "1",
    source: "virtual_echo" as const,
    port: "echo",
    prepare: async () => ({
      actionId: loopbackAction,
      target: queued.target,
      executionMode: "independent" as const,
      params: {},
    }),
    invoke: vi.fn(async () => queued),
    cancel: vi.fn(async () => {}),
    waitForOperation: vi.fn(async () => completed),
    readFile: vi.fn(async () => ({
      fileRef,
      offset: "0",
      nextOffset: String(bytes.length),
      totalBytes: String(bytes.length),
      atEnd: true,
      bytesBase64: bytes.toString("base64"),
      fingerprint: createHash("sha256").update(bytes).digest("hex"),
    })),
  };
  const view = (operations: Operation[]) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <LoopbackTool access={access} operations={operations} />
    </I18nContext.Provider>
  );
  return { access, view };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const start = () => screen.getByRole("button", { name: en["loopback.start"] });

it("keeps the original run settings and attributes bit flips to the compared frame", async () => {
  const { view } = setup();
  render(view([completed]));
  await screen.findByText(en["loopback.outcome.completed"]);
  fireEvent.change(screen.getByLabelText(en["loopback.field.seed"]), {
    target: { value: "42" },
  });
  expect(
    screen.getByText("Run ab1234567890cdef · Seed 1 · 64 B per frame"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByText(en["loopback.details"]));
  expect(
    screen.getByText("Errors / compared bits 4 / 384 · Round-trip 5 ms"),
  ).toBeVisible();
});

it("keeps the summary without inferring per-frame measurements from it", async () => {
  const { view } = setup(false);
  render(view([completed]));
  await screen.findByText(en["loopback.outcome.completed"]);
  fireEvent.click(screen.getByText(en["loopback.details"]));
  expect(screen.getByText("4 / 384")).toBeVisible();
  expect(screen.queryByText(/Round-trip .* ms/)).not.toBeInTheDocument();
});

it("retains the last report when a new test is refused before admission", async () => {
  const { access, view } = setup();
  access.invoke.mockRejectedValueOnce({ code: "PERMISSION_DENIED" });
  render(view([completed]));
  await screen.findByText(en["loopback.outcome.completed"]);
  fireEvent.click(start());
  await screen.findByText(en["nativeError.permissionDenied"]);
  expect(
    screen.getByText(en["loopback.outcome.completed"]),
  ).toBeInTheDocument();
  expect(access.readFile).toHaveBeenCalledTimes(1);
});

it("does not revert to queued when the completed operation leaves the activity list", async () => {
  const { view } = setup();
  const { rerender } = render(view([]));
  fireEvent.click(start());
  await screen.findByText(en["loopback.outcome.completed"]);
  rerender(view([completed]));
  rerender(view([]));
  expect(start()).toBeEnabled();
  expect(
    screen.getByRole("button", { name: en["loopback.stop"] }),
  ).toBeDisabled();
  expect(
    screen.getByText(en["loopback.outcome.completed"]),
  ).toBeInTheDocument();
});

it("settles a cancelled test without reading a report", async () => {
  const { access, view } = setup();
  access.waitForOperation.mockResolvedValueOnce({
    ...queued,
    state: "cancelled",
  });
  render(view([]));
  fireEvent.click(start());
  await screen.findByText(en["loopback.cancelled"]);
  expect(access.readFile).not.toHaveBeenCalled();
  expect(start()).toBeEnabled();
});
