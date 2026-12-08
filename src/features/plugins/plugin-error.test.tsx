import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { toast } from "sonner";
import { PluginNotice } from "./plugin-error";

const locale = vi.hoisted(() => ({ name: "en" }));
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({ t: (key: string) => locale.name + ":" + key }),
}));
vi.mock("sonner", () => ({
  toast: { custom: vi.fn(), dismiss: vi.fn() },
}));

it("updates one scoped notice during language changes and dismisses it when the error clears", () => {
  const error = { code: "NODE_RUNTIME_MISSING" };
  const view = render(<PluginNotice error={error} />);
  const [content, options] = vi.mocked(toast.custom).mock.calls[0]!;
  render(content(options?.id ?? "missing"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "en:plugins.runtimeMissing",
  );
  locale.name = "zh";
  view.rerender(<PluginNotice error={error} />);
  expect(toast.custom).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "zh:plugins.runtimeMissing",
  );
  view.rerender(<PluginNotice error={null} />);
  expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(options?.id);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
