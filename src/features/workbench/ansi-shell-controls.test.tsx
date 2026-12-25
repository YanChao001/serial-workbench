import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AnsiShellControls } from "./ansi-shell-controls";
import { labels } from "./test-fixtures";

afterEach(cleanup);

function openShell() {
  const insert = vi.fn<(command: string) => boolean>().mockReturnValue(false);
  render(
    <AnsiShellControls
      labels={labels}
      disabled={false}
      destination="Virtual serial"
      size={{ rows: 24, cols: 80 }}
      live="polite"
      insert={insert}
    />,
  );
  fireEvent.click(screen.getByText(labels.ansiShell, { selector: "summary" }));
  return {
    insert,
    term: screen.getByRole("textbox", { name: "TERM" }),
    rows: screen.getByRole("spinbutton", { name: labels.ansiShellRows }),
    action: screen.getByRole("button", { name: labels.ansiShellInsert }),
    status: screen.getByRole("status"),
  };
}

it("distinguishes rejected and accepted commands, and drops stale feedback on edit", () => {
  const { insert, term, action, status } = openShell();
  fireEvent.click(action);
  expect(status.textContent).toContain(labels.ansiShellRetry);
  expect(status.textContent).not.toContain(labels.ansiShellQueued);
  insert.mockReturnValue(true);
  fireEvent.click(action);
  expect(insert).toHaveBeenCalledTimes(2);
  expect(insert).toHaveBeenLastCalledWith(
    "export TERM=xterm-256color COLORTERM= LINES=24 COLUMNS=80",
  );
  expect(status.textContent).toContain(labels.ansiShellQueued);
  fireEvent.change(term, { target: { value: "vt100" } });
  expect(status.textContent).toContain(labels.ansiShellPreview);
});

it("leaves composition keys alone and steps from the automatic screen size within bounds", () => {
  const { insert, rows, term } = openShell();
  expect(fireEvent.keyDown(term, { key: "Enter", isComposing: true })).toBe(
    true,
  );
  expect(fireEvent.keyDown(term, { key: "Escape", keyCode: 229 })).toBe(true);
  fireEvent.keyDown(rows, { key: "ArrowDown", isComposing: true });
  expect(rows.getAttribute("aria-valuenow")).toBe("24");
  fireEvent.keyDown(rows, { key: "ArrowDown" });
  expect(rows.getAttribute("aria-valuenow")).toBe("23");
  fireEvent.keyDown(rows, { key: "Home" });
  fireEvent.keyDown(rows, { key: "ArrowDown" });
  expect(rows.getAttribute("aria-valuenow")).toBe("1");
  fireEvent.keyDown(rows, { key: "End" });
  fireEvent.keyDown(rows, { key: "ArrowUp" });
  expect(rows.getAttribute("aria-valuenow")).toBe("65535");
  expect(insert).not.toHaveBeenCalled();
});
