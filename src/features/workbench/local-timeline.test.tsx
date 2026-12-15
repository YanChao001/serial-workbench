import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamItem } from "@serial-workbench/contracts";
import { LOCALES } from "@/i18n/registry";
import { createTranslator } from "@/i18n/translate";
import type { HostContextValue, HostState } from "@/providers/host-context";
import { I18nContext } from "@/providers/i18n-context";
import { device } from "./device-library.test-fixtures";
import type { TimelineLane } from "./device-timeline-model";
import { LocalTimeline } from "./local-timeline";
import { session } from "./test-fixtures";

afterEach(cleanup);

const t = createTranslator(LOCALES.en.messages);
const port = session();
const descriptor = device(port.deviceId);
const name = "Local · " + descriptor.systemName;
const toggle = () => screen.getByRole("button", { name });
const localGroup = () => screen.queryByRole("group", { name });

function lane(hostId: string): TimelineLane {
  const source = {
    hostId,
    instanceEpoch: "1",
    sessionId: port.sessionId,
    sessionEpoch: port.sessionEpoch,
  };
  return {
    identity: JSON.stringify([source, "sub"]),
    source,
    label: descriptor.systemName,
    unavailable: false,
    trimmed: false,
    items: [0, 1].map((index): StreamItem => ({
      kind: "source",
      event: {
        ...source,
        kind: "rx",
        eventSeq: String(index + 1),
        configurationRevision: "1",
        time: {
          clockId: "clock",
          sourceMonoNs: String(index * 1000),
          receivedWallTime: "2026-11-10T11:22:33Z",
          precision: {
            source: "host_read",
            resolutionNs: "1000",
            syncMethod: "none",
          },
        },
        payload: {
          byteStart: String(index),
          byteEnd: String(index + 1),
          bytesBase64: "AA==",
        },
      },
    })),
  };
}

function setup() {
  const release = vi.fn();
  const watchSession = vi.fn<HostContextValue["watchSession"]>(() => release);
  const attachment = { hostId: descriptor.hostId, instanceEpoch: "1" };
  const lanes = [lane("remote")];
  const state: HostState = {
    status: "ready",
    error: null,
    devices: [descriptor],
    devicesStale: false,
    catalog: [],
    sessions: [port],
    operations: [],
    operationSummaries: [],
    operationSummariesReady: true,
    streams: new Map([
      [
        port.sessionId,
        {
          sourceSubscriptionId: "sub",
          sourceItems: lane(attachment.hostId).items,
          items: [],
          error: null,
          trimmed: false,
        },
      ],
    ]),
  };
  const local = { attachment, state, watchSession, generation: "1" };
  const panel = (current?: typeof local) => (
    <I18nContext.Provider value={{ language: "en", t }}>
      <LocalTimeline local={current} lanes={lanes} />
    </I18nContext.Provider>
  );
  return { ...render(panel(local)), panel, local, watchSession, release };
}

it("watches local RX only by request and keeps identical device, session and clock names separate", () => {
  const { watchSession, release, unmount } = setup();
  expect(watchSession).not.toHaveBeenCalled();
  expect(toggle()).toHaveAttribute("aria-pressed", "false");
  expect(localGroup()).toBeNull();
  fireEvent.click(toggle());
  expect(toggle()).toHaveAttribute("aria-pressed", "true");
  expect(watchSession).toHaveBeenCalledWith(
    port.sessionId,
    expect.any(Function),
    port.sessionEpoch,
  );
  const remote = screen.getByRole("group", { name: descriptor.systemName });
  const cursor = within(remote).getByRole("slider");
  fireEvent.keyDown(cursor, { key: "Home" });
  expect(cursor).toHaveAttribute("aria-valuenow", "0");
  expect(
    within(screen.getByRole("group", { name })).getByText("No matching RX"),
  ).toBeVisible();
  fireEvent.click(toggle());
  expect(localGroup()).toBeNull();
  expect(release).toHaveBeenCalledTimes(1);
  fireEvent.click(toggle());
  expect(watchSession).toHaveBeenCalledTimes(2);
  unmount();
  expect(release).toHaveBeenCalledTimes(2);
});

it.each(["session", "connection", "disconnect"])(
  "drops the selection on %s change without resubscribing",
  (change) => {
    const { rerender, panel, local, release, watchSession } = setup();
    fireEvent.click(toggle());
    expect(localGroup()).toBeVisible();
    if (change === "disconnect") {
      rerender(panel());
      expect(localGroup()).toBeNull();
      rerender(panel(local));
    } else if (change === "connection") {
      rerender(panel({ ...local, generation: "2" }));
    } else {
      rerender(
        panel({
          ...local,
          state: { ...local.state, sessions: [{ ...port, sessionEpoch: "2" }] },
        }),
      );
    }
    expect(release).toHaveBeenCalledTimes(1);
    expect(localGroup()).toBeNull();
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(watchSession).toHaveBeenCalledTimes(1);
  },
);
