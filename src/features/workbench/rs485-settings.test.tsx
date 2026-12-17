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
