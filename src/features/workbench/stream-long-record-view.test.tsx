import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { zhCN } from "@/i18n/zh-CN";
import {
  LONG_RECORD_PAGE_BYTES,
  visibleLongRecordPages,
  type LongStreamRecord,
} from "./stream-long-record";
import {
  LongStreamRecordView,
  type LongRecordReading,
} from "./stream-long-record-view";
import { defaultHexFormat } from "./stream-hex";
import { labels } from "./test-fixtures";

afterEach(cleanup);

function longRecord(): LongStreamRecord {
  const bytes = "A".repeat(2 * LONG_RECORD_PAGE_BYTES + 1);
  return {
    key: "record",
    offset: 0n,
    end: BigInt(bytes.length),
    parts: [
      {
        itemIndex: 0,
        bytesBase64: btoa(bytes),
        offset: 0n,
        end: BigInt(bytes.length),
      },
    ],
  };
}

it.each([
  ["text", "文本"],
  ["binary", "二进制"],
  ["sensor-frame", "sensor-frame"],
])(
  "localizes the %s message label while preserving extension names",
  (messageType, expected) => {
    const record = longRecord();
    record.message = {
      messageId: "message",
      messageLength: record.end.toString(),
      fragmentOffset: "0",
      messageType,
    };
    render(
      <LongStreamRecordView
        record={record}
        remembered={new Map()}
        labels={{
          ...labels,
          longRecord: zhCN["workbench.longRecord"],
          text: zhCN["workbench.text"],
          binary: zhCN["websocketConnection.binary"],
        }}
        mode="hex"
        encoding="utf-8"
        hexFormat={defaultHexFormat}
      />,
    );
    expect(screen.getByRole("button")).toHaveAccessibleName(
      `长记录 · ${record.end} B · ${expected}`,
    );
  },
);

it("remembers the page after locating a byte and reopens a new location request", () => {
  const record = longRecord();
  const remembered = new Map<string, LongRecordReading>();
  const request = {};
  const show = (revealRequest: object) => (
    <LongStreamRecordView
      record={record}
      remembered={remembered}
      revealRequest={revealRequest}
      initialOffset={BigInt(LONG_RECORD_PAGE_BYTES)}
      labels={labels}
      mode="hex"
      hexSource="record"
      encoding="utf-8"
      hexFormat={defaultHexFormat}
    />
  );
  const first = render(show(request));
  expect(screen.getByRole("status")).toHaveTextContent("2/3");
  fireEvent.click(screen.getByRole("button", { name: labels.longRecordNext }));
  expect(screen.getByRole("status")).toHaveTextContent("3/3");
  const summary = screen.getByRole("button", { name: /^Long record/ });
  fireEvent.click(summary);
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.click(summary);
  expect(screen.getByRole("status")).toHaveTextContent("3/3");
  first.unmount();
  const returned = render(show(request));
  expect(screen.getByRole("status")).toHaveTextContent("3/3");
  returned.rerender(show({}));
  expect(screen.getByRole("status")).toHaveTextContent("2/3");

  const rows = [{ longRecord: record, hexSource: "record" }];
  expect(visibleLongRecordPages(rows, returned.container)).toMatchObject([
    {
      offset: String(LONG_RECORD_PAGE_BYTES),
      byteEnd: String(2 * LONG_RECORD_PAGE_BYTES),
    },
  ]);
  const toggle = screen.getByRole("button", { name: /^Long record/ });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(visibleLongRecordPages(rows, returned.container)).toBe(rows);
});
