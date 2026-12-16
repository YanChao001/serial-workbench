import { createHash, webcrypto } from "node:crypto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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

function pendingReply<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

function configureSeries() {
  fireEvent.change(screen.getByLabelText(en["loopback.field.count"]), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText(en["loopback.rounds"]), {
    target: { value: "3" },
  });
}

it("stops before the next admission when the first result is still loading", async () => {
  const { access, view } = setup();
  const pending = pendingReply<void>();
  const read = access.readFile.getMockImplementation()!;
  access.readFile.mockImplementationOnce(async () => {
    await pending.promise;
    return read();
  });
  render(view([]));
  configureSeries();
  fireEvent.click(start());
  await waitFor(() => expect(access.readFile).toHaveBeenCalledOnce());
  expect(start()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: en["loopback.stop"] }));
  pending.resolve();
  await screen.findByText(en["loopback.seriesEnded"]);
  expect(screen.getByText("Rounds completed 1 / 3")).toBeVisible();
  expect(screen.getByText(/64 B sent · 4 \/ 384 bit errors/)).toBeVisible();
  expect(access.invoke).toHaveBeenCalledOnce();
  expect(access.cancel).not.toHaveBeenCalled();
});

it("cancels a late admission and never queues the next round", async () => {
  const { access, view } = setup();
  const admission = pendingReply<Operation>();
  access.invoke.mockReturnValueOnce(admission.promise);
  access.waitForOperation.mockResolvedValueOnce({
    ...queued,
    state: "cancelled",
  });
  render(view([]));
  configureSeries();
  fireEvent.click(start());
  await waitFor(() => expect(access.invoke).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: en["loopback.stop"] }));
  admission.resolve(queued);
  await screen.findByText(en["loopback.cancelled"]);
  expect(access.cancel).toHaveBeenCalledOnce();
  expect(access.invoke).toHaveBeenCalledOnce();
  expect(access.readFile).not.toHaveBeenCalled();
});

it("does not count a repeated operation as another independent round", async () => {
  const { access, view } = setup();
  render(view([]));
  configureSeries();
  fireEvent.click(start());
  await screen.findByText(en["loopback.seriesEnded"]);
  expect(screen.getByText("Rounds completed 1 / 3")).toBeVisible();
  expect(access.invoke).toHaveBeenCalledTimes(2);
  expect(access.readFile).toHaveBeenCalledOnce();
});

it("rejects fractional or oversized series before invoking the Host", () => {
  const { access, view } = setup();
  render(view([]));
  for (const value of ["0", "1.2", "101"]) {
    fireEvent.change(screen.getByLabelText(en["loopback.rounds"]), {
      target: { value },
    });
    expect(start()).toBeDisabled();
  }
  expect(access.invoke).not.toHaveBeenCalled();
});

it("does not submit a prepared next round after closing the panel", async () => {
  const { access, view } = setup();
  const gate = pendingReply<void>();
  const prepare = access.prepare;
  const next = vi
    .spyOn(access, "prepare")
    .mockImplementationOnce(prepare)
    .mockImplementationOnce(async () => {
      await gate.promise;
      return prepare();
    });
  const { unmount } = render(view([]));
  configureSeries();
  fireEvent.click(start());
  await waitFor(() => expect(next).toHaveBeenCalledTimes(2));
  unmount();
  gate.resolve();
  await next.mock.results[1]!.value;
  expect(access.invoke).toHaveBeenCalledOnce();
  expect(access.cancel).not.toHaveBeenCalled();
});
