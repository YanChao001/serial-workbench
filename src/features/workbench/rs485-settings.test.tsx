import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionSnapshot } from "@serial-workbench/contracts";
import { createTranslator } from "@/i18n/translate";
import { en } from "@/i18n/en";
import { I18nContext } from "@/providers/i18n-context";
import { useRs485 } from "./rs485-settings";
import { SendPanel } from "./send-panel";
import { labels, operation, session } from "./test-fixtures";

afterEach(cleanup);

it.each(["epoch", "device"])("resets RS-485 on %s change", async (change) => {
  const user = userEvent.setup();
  function View({
    epoch,
    deviceId = "device",
  }: {
    epoch: string;
    deviceId?: string;
  }) {
    const turnaround = useRs485(
      { ...session(), sessionEpoch: epoch, deviceId },
      "host",
      true,
    );
    return (
      <>
        {turnaround.trigger}
        <output>{turnaround.collapseEcho ? "fold" : "show"}</output>
        <code>{JSON.stringify(turnaround.params)}</code>
      </>
    );
  }
  const { rerender, container } = render(<View epoch="1" />, {
    wrapper: ({ children }) => (
      <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
        {children}
      </I18nContext.Provider>
    ),
  });
  const enable = () =>
    screen.getByRole("checkbox", { name: en["rs485.enable"] });
  const echo = () =>
    screen.getByRole("checkbox", { name: "Collapse RS-485 echo" });
  await user.click(screen.getByRole("button", { name: "RS-485" }));
  expect(screen.queryByRole("checkbox", { name: en["rs485.echo"] })).toBeNull();
  await user.click(enable());
  expect(echo()).not.toBeChecked();
  expect(echo()).toHaveAccessibleDescription(en["rs485.echoHint"]);
  await user.click(echo());
  expect(screen.getByRole("status")).toHaveTextContent("fold");
  expect(container.querySelector("code")).toHaveTextContent(
    JSON.stringify({ txRts: true, beforeMs: "0", afterMs: "0" }),
  );
  await user.click(echo());
  expect(screen.getByRole("status")).toHaveTextContent("show");
  await user.click(echo());
  await user.click(enable());
  expect(screen.getByRole("status")).toHaveTextContent("show");
  await user.click(enable());
  expect(echo()).not.toBeChecked();
  await user.click(echo());
  rerender(
    change === "epoch" ? (
      <View epoch="2" />
    ) : (
      <View epoch="1" deviceId="peer" />
    ),
  );
  expect(screen.getByRole("status")).toHaveTextContent("show");
  expect(container.querySelector("code")).toBeEmptyDOMElement();
  expect(screen.getByRole("button", { name: "RS-485" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

it("uses the new epoch's driver snapshot and never carries manual direction across a reopen", async () => {
  const user = userEvent.setup();
  function View({ current }: { current: SessionSnapshot }) {
    const mode = useRs485(current, "host", true);
    return (
      <>
        {mode.trigger}
        <output>{mode.params ? "manual" : "ordinary"}</output>
      </>
    );
  }
  const first = session();
  const view = render(<View current={first} />, {
    wrapper: ({ children }) => (
      <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
        {children}
      </I18nContext.Provider>
    ),
  });
  await user.click(screen.getByRole("button", { name: "RS-485" }));
  await user.click(screen.getByRole("checkbox", { name: en["rs485.enable"] }));
  expect(screen.getByRole("status")).toHaveTextContent("manual");
  view.rerender(
    <View
      current={{
        ...first,
        sessionEpoch: "42",
        capabilities: {
          ...first.capabilities,
          rts: false,
          driverRs485: {
            rs422: false,
            txRts: false,
            afterRts: true,
            beforeMs: 0,
            afterMs: 5,
            rxDuringTx: false,
          },
        },
      }}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("ordinary");
  await user.click(
    screen.getByRole("button", { name: "RS-485 · Driver control" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "RTS low during TX, high after TX",
  );
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Receive during TX disabled",
  );
  view.rerender(<View current={{ ...first, sessionEpoch: "43" }} />);
  expect(screen.getByRole("button", { name: "RS-485" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

it("never falls back to ordinary TX for invalid delays or lost RTS ownership, and resets on epoch change", async () => {
  const user = userEvent.setup();
  const send = vi.fn().mockResolvedValue(operation());
  function Editor({ current }: { current: SessionSnapshot }) {
    const turnaround = useRs485(current, "host", true);
    return (
      <SendPanel
        session={current}
        draft="A"
        labels={labels}
        onDraftChange={() => {}}
        onSend={send}
        turnaround={turnaround}
        draftActions={turnaround.trigger}
      />
    );
  }
  const current = session();
  const { rerender } = render(<Editor current={current} />, {
    wrapper: ({ children }) => (
      <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
        {children}
      </I18nContext.Provider>
    ),
  });
  const tx = () => screen.getByRole("button", { name: labels.send });
  const trigger = () => screen.getByRole("button", { name: "RS-485" });
  expect(trigger()).toHaveAttribute("aria-pressed", "false");
  await user.click(trigger());
  await user.click(
    screen.getByRole("checkbox", { name: "Control RTS for single sends" }),
  );
  const high = screen.getByRole("checkbox", { name: "RTS high during TX" });
  expect(high).toBeChecked();
  await user.click(high);
  const before = screen.getByRole("textbox", { name: "Before TX (ms)" });
  const after = screen.getByRole("textbox", { name: "After drain (ms)" });
  expect(before).toHaveValue("0");
  for (const invalid of ["", "01", "1.5", "-1", "1001"]) {
    fireEvent.change(before, { target: { value: invalid } });
    expect(before).toHaveAttribute("aria-invalid", "true");
    expect(tx()).toBeDisabled();
  }
  fireEvent.change(before, { target: { value: "1000" } });
  fireEvent.change(after, { target: { value: "7" } });
  await user.keyboard("{Escape}");
  rerender(
    <Editor
      current={{
        ...current,
        configuration: { ...current.configuration, flowControl: "rtsCts" },
      }}
    />,
  );
  expect(tx()).toBeDisabled();
  expect(trigger()).toHaveAttribute("aria-pressed", "true");
  await user.click(trigger());
  const enable = screen.getByRole("checkbox", { name: en["rs485.enable"] });
  expect(enable).toHaveAccessibleDescription(en["rs485.unavailable"]);
  expect(enable).toBeEnabled();
  expect(enable).toBeChecked();
  await user.keyboard("{Escape}");
  rerender(
    <Editor
      current={{
        ...current,
        capabilities: { ...current.capabilities, drain: false },
      }}
    />,
  );
  expect(tx()).toBeDisabled();
  expect(send).not.toHaveBeenCalled();
  rerender(<Editor current={current} />);
  await user.click(tx());
  expect(send).toHaveBeenCalledWith(
    Uint8Array.of(65),
    expect.any(AbortSignal),
    undefined,
    current.revision,
    { txRts: false, beforeMs: "1000", afterMs: "7" },
  );
  rerender(<Editor current={{ ...current, sessionEpoch: "2" }} />);
  expect(trigger()).toHaveAttribute("aria-pressed", "false");
  rerender(<Editor current={{ ...current, readOnly: true }} />);
  expect(screen.queryByRole("button", { name: "RS-485" })).toBeNull();
});
