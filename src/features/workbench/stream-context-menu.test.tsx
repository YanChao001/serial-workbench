import { createRef } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  StreamContextMenu,
  type StreamContextPoint,
  type StreamContextSend,
} from "./stream-context-menu";
import { labels } from "./test-fixtures";

afterEach(cleanup);

it("requires a fresh selection after the same send target and source return", async () => {
  const viewport = createRef<HTMLDivElement>();
  const sender = {
    scope: "session:1",
    port: "COM4",
    send: vi.fn(),
    wait: vi.fn(),
  } satisfies StreamContextSend;
  const selection = {
    range: {
      start: { source: "rx", offset: 0n, ascii: false },
      end: { source: "rx", offset: 2n, ascii: false },
      backwards: false,
    },
    sample: {
      bytes: new Uint8Array([0x41, 0x42]),
      offset: 0n,
      direction: "RX",
      parts: [],
      anchor: { reference: "rx:1", event: "1", time: "2026-11-24T01:00:01Z" },
    },
  } satisfies NonNullable<StreamContextPoint["bytes"]>;
  const read = vi.fn(() => ({ bytes: selection }));
  const menu = (available: boolean) => (
    <StreamContextMenu
      viewport={viewport}
      labels={labels}
      receiveEncoding="utf-8"
      sendEncoding="utf-8"
      sender={available ? sender : undefined}
      sourceAvailable={available}
      read={read}
      retained={() => (available ? selection.sample : undefined)}
      onCopyFeedback={vi.fn()}
      onBookmark={vi.fn()}
      onSplit={vi.fn()}
    >
      <div ref={viewport} tabIndex={0} />
    </StreamContextMenu>
  );
  const view = render(menu(true));
  const confirm = () =>
    screen.getByRole("button", { name: labels.contextSendConfirm });
  async function previewSelection() {
    fireEvent.contextMenu(viewport.current!);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: labels.contextSend }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: labels.contextSend,
    });
    expect(dialog).toHaveTextContent("41 42");
    expect(confirm()).toBeEnabled();
  }

  await previewSelection();
  for (const available of [false, true]) {
    view.rerender(menu(available));
    const dialog = screen.getByRole("dialog", { name: labels.contextSend });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      labels.contextSendUnavailable,
    );
    expect(dialog).not.toHaveTextContent("41 42");
    expect(confirm()).toBeDisabled();
  }
  fireEvent.click(confirm());
  fireEvent.click(screen.getByRole("button", { name: labels.closeView }));
  await previewSelection();
  expect(read).toHaveBeenCalledTimes(2);
  expect(sender.send).not.toHaveBeenCalled();
  expect(sender.wait).not.toHaveBeenCalled();
});
