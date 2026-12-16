import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

afterEach(cleanup);

function SettingsExample({ delay = 0 }: { delay?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider delayDuration={delay}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button onClick={() => setOpen(true)}>Workspace settings</button>
        </TooltipTrigger>
        <TooltipContent>Workspace: Example</TooltipContent>
      </Tooltip>
      <button onClick={() => setOpen(true)}>Show help</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Workspace</DialogTitle>
          <input aria-label="Workspace name" />
          <Tooltip>
            <TooltipTrigger asChild>
              <button>Help inside dialog</button>
            </TooltipTrigger>
            <TooltipContent>Dialog hint</TooltipContent>
          </Tooltip>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}

it.each(["mouse", "Escape"])(
  "restores focus after %s closes settings without showing its tooltip",
  async (close) => {
    const user = userEvent.setup();
    render(<SettingsExample />);
    const trigger = screen.getByRole("button", { name: "Workspace settings" });
    await user.click(trigger);
    if (close === "mouse")
      await user.click(screen.getByRole("button", { name: "Close" }));
    else {
      await user.click(screen.getByRole("textbox", { name: "Workspace name" }));
      await user.keyboard("{Escape}");
    }
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  },
);

it("shows keyboard navigation hints but keeps restored focus quiet until navigating again", async () => {
  const user = userEvent.setup();
  render(<SettingsExample />);
  const trigger = screen.getByRole("button", { name: "Workspace settings" });
  await user.tab();
  expect(trigger).toHaveFocus();
  expect(await screen.findByRole("tooltip")).toBeInTheDocument();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  await user.tab();
  await user.tab({ shift: true });
  expect(trigger).toHaveFocus();
  expect(await screen.findByRole("tooltip")).toBeInTheDocument();
});

it.each([0, 500])(
  "retires background hover at modal open without losing the first Escape (delay %i)",
  async (delay) => {
    vi.useFakeTimers();
    try {
      render(<SettingsExample delay={delay} />);
      const trigger = screen.getByRole("button", {
        name: "Workspace settings",
      });
      fireEvent.pointerMove(trigger, { pointerType: "mouse" });
      await act(async () => vi.advanceTimersByTimeAsync(20));
      if (delay === 0)
        expect(screen.getByRole("tooltip")).toHaveTextContent(
          "Workspace: Example",
        );
      // 用快捷键打开的浮层不会触发原按钮的 pointerleave。
      fireEvent.click(screen.getByRole("button", { name: "Show help" }));
      await act(async () => vi.advanceTimersByTimeAsync(600));
      expect(
        document.querySelector('[data-slot="tooltip-content"]'),
      ).toBeNull();
      const search = screen.getByRole("textbox");
      expect(search).toHaveFocus();
      fireEvent.keyDown(search, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  },
);

it("allows hover hints inside the active dialog", async () => {
  const user = userEvent.setup();
  render(<SettingsExample />);
  await user.click(screen.getByRole("button", { name: "Show help" }));
  await user.hover(screen.getByRole("button", { name: "Help inside dialog" }));
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Dialog hint");
});
