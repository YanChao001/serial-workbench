import {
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
import { operation } from "./test-fixtures";

const target: Target = {
  hostId: "host",
  id: "serial",
  kind: "session",
  sessionId: "serial",
  sessionEpoch: "1",
};

afterEach(cleanup);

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
