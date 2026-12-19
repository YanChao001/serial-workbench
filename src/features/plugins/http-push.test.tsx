import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { session, txItem } from "@/features/workbench/test-fixtures";
import HttpPush from "./http-push";
import {
  httpPushAction,
  httpPreviewAction,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";

let sessions = [session("first")];
const rawRequest = vi.fn();
let instanceEpoch = "1";
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("@/providers/host-context", () => ({
  useHost: () => ({
    connection: {
      attachment: {
        hostId: "host",
        instanceEpoch,
        limits: { maxBatchBytes: "65536" },
      },
      buildQuery: vi.fn(),
      transport: { rawRequest },
    },
    state: {
      sessions,
      devices: [],
      catalog: [httpPushAction, httpPreviewAction].map((actionId) => ({
        actionId,
        targetKinds: ["session"],
      })),
    },
  }),
}));
afterEach(() => {
  cleanup();
  instanceEpoch = "1";
  rawRequest.mockReset();
  sessions = [session("first")];
});
it("checks only the selected event and clears pending recovery on Host or package replacement", async () => {
  const panel = (digest = "a") => (
    <HttpPush hostId="host" archiveSha256={digest.repeat(64)} />
  );
  const { rerender } = render(panel());
  const check = screen.getByRole("button", { name: "httpPush.checkStart" });
  const item = txItem("tx_intent");
  if (item.kind !== "source") throw new Error("missing event");
  const read = (sessionId: string) => ({
    ok: true,
    result: {
      kind: "stream_read",
      value: {
        events: [{ ...item.event, sessionId }],
        nextEventSeq: "2",
        hasMore: false,
      },
    },
  });
  rawRequest
    .mockResolvedValueOnce(read("first"))
    .mockResolvedValueOnce(read("another"));
  fireEvent.click(check);
  expect(await screen.findByText("httpPush.available")).toBeVisible();
  fireEvent.click(check);
  expect(await screen.findByText("httpPush.cursorError")).toBeVisible();
  function expire() {
    const scopeId = "raw:first:1";
    rawRequest.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "CURSOR_EXPIRED",
        message: "Expired",
        retryable: false,
        details: {
          scopeId,
          oldestCursor: {
            hostId: "host",
            instanceEpoch,
            scopeId,
            position: "7",
          },
          snapshotRequired: true,
        },
      },
    });
    fireEvent.click(screen.getByText("httpPush.checkStart"));
    return screen.findByText("httpPush.useStart");
  }
  await expire();
  instanceEpoch = "2";
  rerender(panel());
  expect(screen.queryByText("httpPush.useStart")).toBeNull();
  await expire();
  rerender(panel("b"));
  expect(screen.queryByText("httpPush.useStart")).toBeNull();
});

it("keeps the initial source when another device opens and never follows a replacement", () => {
  const panel = () => <HttpPush hostId="host" archiveSha256={"a".repeat(64)} />;
  const { rerender } = render(panel());
  const endpoint = screen.getByLabelText("httpPush.url");
  fireEvent.change(endpoint, {
    target: { value: "https://receiver.example/rx" },
  });
  sessions = [session("second"), session("first")];
  rerender(panel());
  expect(screen.getByLabelText("httpPush.url")).toHaveValue(
    "https://receiver.example/rx",
  );
  sessions = [session("second")];
  rerender(panel());
  expect(screen.queryByLabelText("httpPush.url")).toBeNull();
  sessions = [{ ...session("first"), sessionEpoch: "2" }];
  rerender(panel());
  expect(screen.queryByLabelText("httpPush.url")).toBeNull();
});
