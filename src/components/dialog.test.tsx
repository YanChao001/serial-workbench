import { useRef, useState, type ComponentProps } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { I18nContext } from "@/providers/i18n-context";
import { createTranslator } from "@/i18n/translate";
import { zhCN } from "@/i18n/zh-CN";

afterEach(cleanup);

function Example({
  trigger = false,
  modal = true,
  onCloseAutoFocus,
  preferredFocus,
}: {
  trigger?: boolean;
  modal?: boolean;
  preferredFocus?: "enabled" | "disabled";
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>["onCloseAutoFocus"];
}) {
  const [open, setOpen] = useState(false);
  const [showOpener, setShowOpener] = useState(true);
  const cancel = useRef<HTMLButtonElement>(null);
  const other = useRef<HTMLButtonElement>(null);
  const disabled = preferredFocus === "disabled";
  const opener = <button onClick={() => setOpen(true)}>Open editor</button>;
  return (
    <main tabIndex={0} aria-label="Workspace">
      <button id="other-target" ref={other} disabled={disabled}>
        Other action
      </button>
      <Dialog open={open} onOpenChange={setOpen} modal={modal}>
        {showOpener &&
          (trigger ? <DialogTrigger asChild>{opener}</DialogTrigger> : opener)}
        <DialogContent
          initialFocusRef={preferredFocus ? cancel : undefined}
          returnFocusRef={preferredFocus ? other : undefined}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <DialogTitle>Edit item</DialogTitle>
          <DialogDescription>Change the selected item.</DialogDescription>
          <input aria-label="Item name" />
          {preferredFocus && (
            <DialogCancel ref={cancel} disabled={disabled}>
              Cancel
            </DialogCancel>
          )}
          <button
            onClick={() => {
              setShowOpener(false);
              setOpen(false);
            }}
          >
            Delete item
          </button>
        </DialogContent>
      </Dialog>
    </main>
  );
}

describe("dialog focus recovery", () => {
  it.each([false, true])(
    "returns to the opener on repeated controlled opens (DialogTrigger: %s)",
    async (trigger) => {
      const user = userEvent.setup();
      render(<Example trigger={trigger} />);
      const opener = screen.getByRole("button", { name: "Open editor" });
      for (let index = 0; index < 2; index += 1) {
        await user.click(opener);
        expect(
          screen.getByRole("textbox", { name: "Item name" }),
        ).toHaveFocus();
        await user.keyboard("{Escape}");
        await waitFor(() => expect(opener).toHaveFocus());
      }
    },
  );

  it.each([true, false])(
    "preserves the active editor through repeat and IME Escape (modal: %s)",
    async (modal) => {
      const user = userEvent.setup();
      render(<Example modal={modal} />);
      const opener = screen.getByRole("button", { name: "Open editor" });
      await user.click(opener);
      const field = screen.getByRole("textbox", { name: "Item name" });
      await user.type(field, "draft");
      for (const key of [
        { repeat: true },
        { isComposing: true },
        { keyCode: 229 },
      ]) {
        fireEvent.keyDown(field, { key: "Escape", ...key });
        expect(field).toHaveFocus();
        expect(field).toHaveValue("draft");
      }
      await user.keyboard("{Escape}");
      await waitFor(() => expect(opener).toHaveFocus());
    },
  );

  it("focuses the requested cancel action and restores the requested destination", async () => {
    const user = userEvent.setup();
    render(<Example preferredFocus="enabled" />);
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    expect(cancel).toHaveAttribute("type", "button");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Other action" }),
      ).toHaveFocus(),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("uses ordinary focus handling when preferred destinations are disabled", async () => {
    const user = userEvent.setup();
    render(<Example preferredFocus="disabled" />);
    const opener = screen.getByRole("button", { name: "Open editor" });
    await user.click(opener);
    expect(screen.getByRole("textbox", { name: "Item name" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("returns to the workspace when the triggering item was removed", async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    await user.click(screen.getByRole("button", { name: "Delete item" }));
    await waitFor(() =>
      expect(screen.getByRole("main", { name: "Workspace" })).toHaveFocus(),
    );
  });

  it("preserves an explicit close-focus destination", async () => {
    const user = userEvent.setup();
    render(
      <Example
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById("other-target")?.focus();
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Other action" }),
      ).toHaveFocus(),
    );
  });

  it.each([true, false])(
    "exposes modal semantics only for a modal dialog (%s)",
    async (modal) => {
      const user = userEvent.setup();
      render(<Example modal={modal} />);
      await user.click(screen.getByRole("button", { name: "Open editor" }));
      expect(screen.getByRole("dialog").getAttribute("aria-modal")).toBe(
        modal ? "true" : null,
      );
    },
  );

  it("keeps the outside click destination for a nonmodal dialog", async () => {
    const user = userEvent.setup();
    render(<Example modal={false} />);
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    await user.click(screen.getByRole("button", { name: "Other action" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Other action" })).toHaveFocus();
  });

  it("returns to the controlled nonmodal opener when Escape closes it", async () => {
    const user = userEvent.setup();
    render(<Example modal={false} />);
    const opener = screen.getByRole("button", { name: "Open editor" });
    await user.click(opener);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("keeps the outer opener when nested dialogs close together", async () => {
    function Nested() {
      const [outer, setOuter] = useState(false);
      const [inner, setInner] = useState(false);
      return (
        <main tabIndex={0}>
          <button onClick={() => setOuter(true)}>Outer opener</button>
          <Dialog open={outer} onOpenChange={setOuter}>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Outer dialog</DialogTitle>
              <button onClick={() => setInner(true)}>Inner opener</button>
              <Dialog open={inner} onOpenChange={setInner}>
                <DialogContent aria-describedby={undefined}>
                  <DialogTitle>Inner dialog</DialogTitle>
                  <button
                    onClick={() => {
                      setInner(false);
                      setOuter(false);
                    }}
                  >
                    Close both
                  </button>
                </DialogContent>
              </Dialog>
            </DialogContent>
          </Dialog>
        </main>
      );
    }
    const user = userEvent.setup();
    render(<Nested />);
    const opener = screen.getByRole("button", { name: "Outer opener" });
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Inner opener" }));
    await user.click(screen.getByRole("button", { name: "Close both" }));
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("uses the active application language for the default close button", async () => {
    const user = userEvent.setup();
    render(
      <I18nContext.Provider
        value={{ language: "zh", t: createTranslator(zhCN) }}
      >
        <Example />
      </I18nContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    expect(screen.getByRole("button", { name: "关闭" })).toBeInTheDocument();
  });
});
