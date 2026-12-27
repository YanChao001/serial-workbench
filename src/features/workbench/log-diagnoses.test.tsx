import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamItem, Target } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { LogDiagnoses } from "./log-diagnoses";
import { txItem } from "./test-fixtures";

afterEach(cleanup);

const target = {
  hostId: "host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "1",
} satisfies Target;
const note = {
  actorId: "peer",
  eventSeq: "2",
  text: 'SWB-DIAG/1 {"cause":"Late reply","steps":["Check RX"]}',
};
function mount(items: StreamItem[]) {
  const read = vi.fn().mockResolvedValue([note]);
  const view = (entries: StreamItem[]) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <LogDiagnoses
        target={target}
        instanceEpoch="1"
        read={read}
        items={entries}
      />
    </I18nContext.Provider>
  );
  const { rerender, unmount } = render(view(items));
  const load = screen.getByRole("button", {
    name: en["workbench.diagnosisLoad"],
  });
  return {
    load,
    read,
    update: (next: StreamItem[]) => rerender(view(next)),
    unmount,
  };
}

it("tracks the inspected event through eviction without following its slot or a new epoch", async () => {
  const sample = txItem("tx");
  if (sample.kind !== "source") throw Error("Expected source");
  const { read, load, update } = mount([txItem("tx_intent"), sample]);
  fireEvent.click(load);
  fireEvent.click(await screen.findByText("Late reply"));
  const inspect = screen.getByText(en["workbench.diagnosisSample"]);
  fireEvent.click(inspect);
  const preview = "TX [0, 5) · 48 65 6C 6C 6F";
  expect(screen.getByText(preview)).toBeTruthy();
  update([sample]);
  expect(screen.getByText(preview)).toBeTruthy();
  update([{ ...sample, event: { ...sample.event, sessionEpoch: "2" } }]);
  expect(screen.queryByText(preview)).toBeNull();
  expect(screen.getByText(en["workbench.locationUnavailable"])).toBeTruthy();
  update([sample]);
  expect(screen.queryByText(preview)).toBeNull();
  fireEvent.click(inspect);
  expect(screen.getByText(preview)).toBeTruthy();
  expect(read).toHaveBeenCalledTimes(1);
});

it("removes denied content, retries manually and cancels the pending read on close", async () => {
  const { load, read, unmount } = mount([]);
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(load);
  await screen.findByText("Late reply");
  read.mockRejectedValueOnce({ code: "PERMISSION_DENIED" });
  fireEvent.click(load);
  expect(screen.queryByText("Late reply")).toBeNull();
  await screen.findByText(en["workbench.annotationDenied"]);
  let pending: AbortSignal | undefined;
  read.mockImplementationOnce((_: Target, signal: AbortSignal) => {
    pending = signal;
    return new Promise<never>(() => {});
  });
  fireEvent.click(load);
  expect(pending?.aborted).toBe(false);
  unmount();
  expect(pending?.aborted).toBe(true);
});
