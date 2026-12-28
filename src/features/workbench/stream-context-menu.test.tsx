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
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { labels } from "./test-fixtures";

afterEach(cleanup);

function renderMenu() {
  const viewport = createRef<HTMLDivElement>();
  const sender = {
    scope: "session:1",
    destination: {
      kind: "session",
      hostId: "test-host",
      id: "serial",
      sessionId: "serial",
      sessionEpoch: "1",
    },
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
  const read = vi.fn((): StreamContextPoint => ({ bytes: selection }));
  const retained = vi.fn(
    (): typeof selection.sample | undefined => selection.sample,
  );
  const menu = (available: boolean, destination = sender) => (
    <StreamContextMenu
      viewport={viewport}
      labels={labels}
      receiveEncoding="utf-8"
      sendEncoding="utf-8"
      sender={available ? destination : undefined}
      sourceAvailable={available}
      read={read}
      retained={() => (available ? retained() : undefined)}
      onBookmark={vi.fn()}
      onSplit={vi.fn()}
    >
      <div ref={viewport} tabIndex={0} />
    </StreamContextMenu>
  );
  const view = render(menu(true), {
    wrapper: ({ children }) => (
      <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
        {children}
      </I18nContext.Provider>
    ),
  });
  return { view, menu, read, sender, viewport, retained };
}

it("does not resume the copy menu on access recovery or copy a replaced sample", async () => {
  const { view, menu, viewport, sender, retained } = renderMenu();
  async function openHex() {
    fireEvent.contextMenu(viewport.current!);
    const trigger = await screen.findByRole("menuitem", {
      name: labels.contextCopyAs,
    });
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
    return screen.findByRole("menuitem", { name: "HEX" });
  }
  await openHex();
  view.rerender(menu(false));
  view.rerender(menu(true));
  expect(screen.queryAllByRole("menu")).toHaveLength(0);
  const hex = await openHex();
  const sample = retained()!;
  retained.mockReturnValue({ ...sample, bytes: new Uint8Array([0x41, 0x43]) });
  fireEvent.click(hex);
  const feedback = screen.getByText(labels.selectionUnavailable).parentElement!;
  expect(feedback).toHaveAttribute("aria-live", "polite");
  view.rerender(menu(false));
  view.rerender(menu(true));
  expect(feedback).toBeEmptyDOMElement();
  expect(sender.send).not.toHaveBeenCalled();
});

it("reserves held Shift+F10 but leaves Ctrl+Shift+F10 available", () => {
  const { viewport } = renderMenu();
  const element = viewport.current!;
  const menuKey = { key: "F10", shiftKey: true };
  expect(fireEvent.keyDown(element, { ...menuKey, ctrlKey: true })).toBe(true);
  expect(fireEvent.keyDown(element, { ...menuKey, repeat: true })).toBe(false);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("explains the missing HEX selection on the keyboard menu and send item", async () => {
  const { viewport, read } = renderMenu();
  read.mockReturnValueOnce({});
  fireEvent.keyDown(viewport.current!, { key: "F10", shiftKey: true });
  const menu = await screen.findByRole("menu", { name: labels.receiveContext });
  const send = within(menu).getByRole("menuitem", { name: labels.contextSend });
  expect(menu).toHaveAccessibleDescription(labels.contextHexHint);
  expect(send).toHaveAccessibleDescription(labels.contextHexHint);
  expect(send).toHaveAttribute("aria-disabled", "true");
});

it("keeps the target change hint after the original destination returns", async () => {
  const { view, menu, sender, viewport } = renderMenu();
  fireEvent.contextMenu(viewport.current!);
  const send = await screen.findByRole("menuitem", {
    name: labels.contextSend,
  });
  expect(send).not.toHaveAttribute("aria-describedby");
  view.rerender(menu(true, { ...sender, scope: "session:2" }));
  expect(send).toHaveAccessibleDescription(labels.contextSendUnavailable);
  view.rerender(menu(true));
  expect(send).toHaveAccessibleDescription(labels.contextSendUnavailable);
  expect(send).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(send);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("does not activate either preview action with repeated or composing Enter or Space", async () => {
  const { viewport } = renderMenu();
  fireEvent.contextMenu(viewport.current!);
  fireEvent.click(
    await screen.findByRole("menuitem", { name: labels.contextSend }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: labels.contextSend,
  });
  for (const name of [labels.closeView, labels.contextSendConfirm]) {
    for (const key of ["Enter", " "]) {
      const button = within(dialog).getByRole("button", { name });
      for (const modifiers of [
        { repeat: true },
        { isComposing: true },
        { keyCode: 229 },
      ])
        expect(fireEvent.keyDown(button, { key, ...modifiers })).toBe(false);
      expect(fireEvent.keyDown(button, { key })).toBe(true);
    }
  }
});

it("keeps the menu on a held key and removes an expired sample on confirmation", async () => {
  const { viewport, sender, retained } = renderMenu();
  fireEvent.contextMenu(viewport.current!);
  for (const name of [
    labels.contextSend,
    labels.contextBookmark,
    labels.contextSplit,
  ]) {
    const item = await screen.findByRole("menuitem", { name });
    expect(fireEvent.keyDown(item, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(item, { key: " ", isComposing: true })).toBe(
      false,
    );
  }
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: labels.contextSend }));
  const dialog = await screen.findByRole("dialog", {
    name: labels.contextSend,
  });
  expect(dialog).toHaveTextContent("Host test-host · Session serial · Epoch 1");
  retained.mockReturnValue(undefined);
  const button = within(dialog).getByRole("button", {
    name: labels.contextSendConfirm,
  });
  button.focus();
  fireEvent.click(button);
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    labels.selectionUnavailable,
  );
  expect(dialog).not.toHaveTextContent("41 42");
  expect(button).toBeDisabled();
  expect(
    within(dialog).getByRole("button", { name: labels.closeView }),
  ).toHaveFocus();
  expect(sender.send).not.toHaveBeenCalled();
});

it("requires a fresh selection after the same send target and source return", async () => {
  const { view, menu, read, sender, viewport } = renderMenu();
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
