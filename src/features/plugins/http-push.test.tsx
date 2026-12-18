import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { session } from "@/features/workbench/test-fixtures";
import HttpPush from "./http-push";
import {
  httpPushAction,
  httpPreviewAction,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";

let sessions = [session("first")];
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("@/providers/host-context", () => ({
  useHost: () => ({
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
  sessions = [session("first")];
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
