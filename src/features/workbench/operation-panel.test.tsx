import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { zhCN } from "@/i18n/zh-CN";
import { OperationPanel } from "./operation-panel";
import { operationStateText } from "./operation-text";
import { labels, operation } from "./test-fixtures";

afterEach(cleanup);

it.each([
  ["en", en, "Stop requested", "Stopped"],
  ["zh-CN", zhCN, "已请求停止", "已停止"],
] as const)(
  "distinguishes a stop request from a stopped operation in %s",
  (_locale, messages, requested, stopped) => {
    const states = operationStateText(createTranslator(messages));
    const panel = (state: "cancel_requested" | "cancelled") => (
      <OperationPanel
        labels={{
          ...labels,
          operationText: { ...labels.operationText, states },
        }}
        operations={[{ ...operation(), actionId: "capture.verify", state }]}
      />
    );
    const view = render(panel("cancel_requested"));
    expect(screen.getByText(requested)).toBeVisible();
    expect(screen.queryByText(stopped)).not.toBeInTheDocument();
    view.rerender(panel("cancelled"));
    expect(screen.getByText(stopped)).toBeVisible();
    expect(screen.queryByText(requested)).not.toBeInTheDocument();
  },
);

it("retains accepted and unknown file bytes after cancellation without claiming a device acknowledgement", () => {
  render(
    <OperationPanel
      labels={labels}
      operations={[
        {
          ...operation(),
          actionId: "transfer.file",
          state: "cancelled",
          result: {
            kind: "file_transfer",
            value: {
              requested: "100",
              accepted: "40",
              unknown: "3",
              peerAcknowledged: false,
              receiptsRef: {
                hostId: "host",
                kind: "file",
                id: "receipts",
                revision: "1",
              },
            },
          },
        },
      ]}
    />,
  );
  expect(screen.getByLabelText(labels.requestedBytes)).toHaveTextContent("100");
  expect(screen.getByLabelText(labels.acceptedBytes)).toHaveTextContent("40");
  expect(screen.getByLabelText(labels.unknownBytes)).toHaveTextContent("3");
  expect(screen.getByText(labels.peerUnconfirmed)).toBeInTheDocument();
});
