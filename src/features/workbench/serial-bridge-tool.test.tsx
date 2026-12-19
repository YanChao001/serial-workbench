import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type {
  SerialBridgeParams,
  SerialBridgeState,
  Target,
} from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import SerialBridgeTool from "./serial-bridge-tool";
import { operation, session } from "./test-fixtures";

const target: Target = {
  hostId: "host",
  id: "serial",
  kind: "session",
  sessionId: "serial",
  sessionEpoch: "1",
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("requires explicit consent and never follows a reopened peer automatically", async () => {
  const stream = session("serial");
  const peer = session("mqtt");
  peer.capabilities.semantics = "message";
  const readOnly = { ...peer, sessionId: "observer", readOnly: true };
  let serialBridge: SerialBridgeState = { kind: "stopped" };
  const manage = vi.fn(async (params: SerialBridgeParams) => {
    if (params.kind === "link")
      serialBridge = { kind: "linked", peer: params.peer, stopping: false };
    if (params.kind === "stop") serialBridge = { kind: "stopped" };
    return { target, serialBridge };
  });
  const view = (epoch: string, writable = true) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <SerialBridgeTool
        target={{ ...target }}
        sessions={[
          stream,
          readOnly,
          session("other"),
          {
            ...peer,
            sessionEpoch: epoch,
            txGate: writable ? "ready" : "configuration_pending",
          },
        ]}
        manage={manage}
      />
    </I18nContext.Provider>
  );
  const { rerender } = render(view("2"));
  async function choose() {
    const select = await screen.findByRole("combobox", { name: "Destination" });
    fireEvent.keyDown(select, { key: "ArrowDown" });
    const choice = await screen.findByRole("option", { name: /mqtt/ });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.click(choice);
  }
  await choose();
  const start = () => screen.getByRole("button", { name: "Start bridge" });
  const confirm = () => screen.getByRole("checkbox", { name: /I confirm/ });
  expect(start()).toBeDisabled();
  fireEvent.click(confirm());
  expect(start()).toBeEnabled();
  rerender(view("2", false));
  expect(start()).toBeDisabled();
  rerender(view("2"));
  expect(confirm()).not.toBeChecked();
  expect(start()).toBeDisabled();
  fireEvent.click(confirm());
  stream.revision = "2";
  rerender(view("2"));
  expect(confirm()).toBeChecked();
  stream.configurationRevision = "2";
  stream.configuration.baudRate = "9600";
  rerender(view("2"));
  expect(confirm()).not.toBeChecked();
  expect(start()).toBeDisabled();
  expect(screen.getByText(/9600 \/ 8N1/)).toBeVisible();
  fireEvent.click(confirm());
  peer.deviceId = "another-broker";
  rerender(view("2"));
  expect(start()).toBeDisabled();
  peer.deviceId = "device";
  rerender(view("2"));
  expect(confirm()).not.toBeChecked();
  fireEvent.click(confirm());
  peer.configurationRevision = "2";
  rerender(view("2"));
  expect(confirm()).not.toBeChecked();
  expect(start()).toBeDisabled();
  fireEvent.click(confirm());
  manage.mockRejectedValueOnce({ code: "HOST_BUSY" });
  rerender(view("2"));
  await screen.findByText("Status unknown");
  expect(confirm()).toBeDisabled();
  rerender(view("2"));
  await screen.findByText("Stopped");
  expect(confirm()).not.toBeChecked();
  expect(start()).toBeDisabled();
  expect(manage.mock.calls.every(([params]) => params.kind === "status")).toBe(
    true,
  );
  fireEvent.click(confirm());
  rerender(view("3"));
  expect(start()).toBeDisabled();
  await choose();
  expect(confirm()).not.toBeChecked();
  fireEvent.click(confirm());
  fireEvent.click(start());
  await screen.findByText("Forwarding both ways");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(manage).toHaveBeenCalledWith(
    {
      kind: "link",
      target,
      peer: { ...target, id: "mqtt", sessionId: "mqtt", sessionEpoch: "3" },
    },
    expect.any(AbortSignal),
  );
  fireEvent.click(screen.getByRole("button", { name: "Stop bridge" }));
  await screen.findByText("Stopped");
  expect(confirm()).not.toBeChecked();
});

it.each(["stopped", "linked"] as const)(
  "reports an unverified bridge and handles a later %s status",
  async (recovery) => {
    vi.useFakeTimers();
    const linked: SerialBridgeState = {
      kind: "linked",
      peer: { ...target, id: "mqtt", sessionId: "mqtt" },
      stopping: false,
    };
    let fail = false;
    let serialBridge: SerialBridgeState = linked;
    const manage = vi.fn(async (params: SerialBridgeParams) => {
      if (params.kind !== "status") throw new Error("Unexpected bridge action");
      if (fail)
        throw { code: "EPOCH_MISMATCH", message: "bridge endpoint changed" };
      return { target, serialBridge };
    });
    render(
      <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
        <SerialBridgeTool target={target} manage={manage} />
      </I18nContext.Provider>,
    );
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Forwarding both ways",
    );
    fail = true;
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    expect(screen.getByRole("status")).toHaveTextContent("Status unknown");
    expect(screen.getByRole("button", { name: "Stop bridge" })).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "bridge endpoint changed",
    );
    fail = false;
    if (recovery === "stopped") serialBridge = { kind: "stopped" };
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    if (recovery === "stopped") {
      expect(screen.getByRole("status")).toHaveTextContent("Stopped");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Earlier status check failed",
      );
      expect(screen.getByRole("alert")).toHaveTextContent(
        "bridge endpoint changed",
      );
      fireEvent.click(screen.getByRole("button", { name: "Dismiss notice" }));
    } else {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Forwarding both ways",
      );
    }
    expect(screen.queryByRole("alert")).toBeNull();
    expect(manage.mock.calls.map(([params]) => params.kind)).toEqual([
      "status",
      "status",
      "status",
      "status",
    ]);
  },
);

it("lets the message endpoint stop forwarding even if the peer disappeared", async () => {
  const current = session("mqtt");
  current.capabilities.semantics = "message";
  const message = { ...target, id: "mqtt", sessionId: "mqtt" };
  let serialBridge: SerialBridgeState = {
    kind: "linked",
    peer: target,
    stopping: false,
  };
  const manage = vi.fn(async (params: SerialBridgeParams) => {
    if (params.kind === "stop") serialBridge = { kind: "stopped" };
    return { target: message, serialBridge };
  });
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <SerialBridgeTool target={message} sessions={[current]} manage={manage} />
    </I18nContext.Provider>,
  );
  await screen.findByText("Forwarding both ways");
  fireEvent.click(screen.getByRole("button", { name: "Stop bridge" }));
  await screen.findByText("Stopped");
  expect(manage).toHaveBeenCalledWith(
    { kind: "stop", target: message },
    expect.any(AbortSignal),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByLabelText("Listen address")).toBeNull();
  expect(screen.getByRole("button", { name: "Start bridge" })).toBeDisabled();
});

it("starts a read-only bridge by default and displays the actual listening address", async () => {
  let serialBridge: SerialBridgeState = { kind: "stopped" };
  const manage = vi.fn(async (params: SerialBridgeParams) => {
    if (params.kind === "start") {
      serialBridge = {
        kind: "listening",
        address: "127.0.0.1:7100",
        allowedPeers: [],
        allowWrite: false,
        peers: [],
      };
    }
    if (params.kind === "stop") serialBridge = { kind: "stopped" };
    return { target, serialBridge };
  });
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <SerialBridgeTool target={target} port="COM5" manage={manage} />
    </I18nContext.Provider>,
  );
  const start = await screen.findByRole("button", { name: "Start bridge" });
  await waitFor(() => expect(start).toBeEnabled());
  expect(
    screen.getByRole("checkbox", { name: "Allow clients to send" }),
  ).not.toBeChecked();
  fireEvent.change(screen.getByLabelText("Listen address"), {
    target: { value: "127.0.0.1:0" },
  });
  fireEvent.click(start);
  await screen.findByText("Listening");
  expect(manage).toHaveBeenCalledWith(
    {
      kind: "start",
      target,
      address: "127.0.0.1:0",
      allowedPeers: [],
      allowWrite: false,
    },
    expect.any(AbortSignal),
  );
  expect(screen.getByLabelText("Listen address")).toHaveValue("127.0.0.1:7100");
  expect(screen.getByText("COM5")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Stop bridge" }));
  await screen.findByText("Stopped");
  expect(manage).toHaveBeenCalledWith(
    { kind: "stop", target },
    expect.any(AbortSignal),
  );
});

it("revokes only the selected client's write access and keeps both address rows", async () => {
  let firstCanWrite = true;
  const manage = vi.fn(async () => ({
    target,
    serialBridge: {
      kind: "listening" as const,
      address: "127.0.0.1:7100",
      allowedPeers: ["127.0.0.1"],
      allowWrite: true,
      peers: [
        {
          actorId: "internal-1",
          address: "127.0.0.1:6011",
          canWrite: firstCanWrite,
        },
        { actorId: "internal-2", address: "127.0.0.1:6012", canWrite: true },
      ],
    },
  }));
  const takeover = vi.fn(async () => {
    firstCanWrite = false;
    return { ...operation("takeover-1"), state: "succeeded" as const };
  });
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <SerialBridgeTool target={target} manage={manage} takeover={takeover} />
    </I18nContext.Provider>,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Revoke write access for 127.0.0.1:6011",
    }),
  );
  await screen.findByText("Read-only");
  expect(takeover).toHaveBeenCalledWith(
    target,
    "internal-1",
    expect.any(AbortSignal),
  );
  expect(screen.getByText("127.0.0.1:6011")).toBeInTheDocument();
  expect(
    screen.getByRole("button", {
      name: "Revoke write access for 127.0.0.1:6012",
    }),
  ).toBeEnabled();
  expect(screen.queryByText("internal-1")).not.toBeInTheDocument();
});
