import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectionForm } from "./connection-form";

afterEach(cleanup);

it("rejects button and implicit submissions while the connection is pending", () => {
  const submit = vi.fn();
  const form = (busy: boolean) => (
    <ConnectionForm className="test" busy={busy} onSubmit={submit}>
      <button type="submit" aria-disabled={busy}>
        Open
      </button>
    </ConnectionForm>
  );
  const view = render(form(false));
  const button = screen.getByRole("button");
  button.focus();
  fireEvent.click(button);
  expect(submit).toHaveBeenCalledTimes(1);
  view.rerender(form(true));
  fireEvent.click(button);
  fireEvent.submit(button.closest("form")!);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(button);
  view.rerender(form(false));
  fireEvent.click(button);
  expect(submit).toHaveBeenCalledTimes(2);
});

it("keeps repeated and composing activations out of connection choices", () => {
  const choose = vi.fn();
  render(
    <ConnectionForm className="test" busy={false} onSubmit={vi.fn()}>
      <button type="button" onKeyDown={choose}>
        Mode
      </button>
      <input aria-label="Name" />
    </ConnectionForm>,
  );
  const mode = screen.getByRole("button");
  for (const key of ["Enter", " "]) {
    for (const state of [
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
    ])
      expect(fireEvent.keyDown(mode, { key, ...state })).toBe(false);
  }
  expect(choose).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(mode, { key: "ArrowDown", repeat: true })).toBe(
    true,
  );
  expect(fireEvent.keyDown(mode, { key: "Enter" })).toBe(true);
  expect(choose).toHaveBeenCalledTimes(2);
  expect(
    fireEvent.keyDown(screen.getByLabelText("Name"), {
      key: " ",
      repeat: true,
    }),
  ).toBe(true);
});

it("blocks held Enter in single-line fields while keeping multiline editing", () => {
  render(
    <ConnectionForm className="test" busy={false} onSubmit={vi.fn()}>
      <input aria-label="Port" />
      <textarea aria-label="Payload" />
    </ConnectionForm>,
  );
  const port = screen.getByLabelText("Port");
  const repeat = { key: "Enter", repeat: true };
  expect(fireEvent.keyDown(port, { key: "Enter" })).toBe(true);
  expect(fireEvent.keyDown(port, repeat)).toBe(false);
  expect(fireEvent.keyDown(screen.getByLabelText("Payload"), repeat)).toBe(
    true,
  );
});
