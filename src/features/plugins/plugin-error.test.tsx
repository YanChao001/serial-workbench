import { render, screen } from "@testing-library/react";
import { HostRequestError } from "@serial-workbench/host-client";
import { expect, it, vi } from "vitest";
import { toast } from "sonner";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { zhCN } from "@/i18n/zh-CN";
import { version as runtimeVersion } from "../../../resources/runtime/node-release.json";
import { PluginNotice, pluginErrorText } from "./plugin-error";

const locale = vi.hoisted(() => ({ name: "en" }));
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({ t: (key: string) => locale.name + ":" + key }),
}));
vi.mock("sonner", () => ({
  toast: { custom: vi.fn(), dismiss: vi.fn() },
}));

const nativePath = "C:\\Users\\private\\runtime\\node.exe";

it.each([
  ["NODE_RUNTIME_MISSING", "plugins.runtimeMissing"],
  ["NODE_RUNTIME_DEPENDENCY_MISSING", "plugins.runtimeDependencyMissing"],
  ["NODE_RUNTIME_TARGET_UNSUPPORTED", "plugins.runtimeTargetUnsupported"],
  ["NODE_RUNTIME_INTEGRITY_FAILED", "plugins.runtimeIntegrityFailed"],
  ["NODE_RUNTIME_INCOMPATIBLE", "plugins.runtimeIncompatible"],
  ["NODE_RUNTIME_START_FAILED", "plugins.runtimeStartFailed"],
  ["NODE_RUNTIME_START_TIMEOUT", "plugins.runtimeStartTimeout"],
  ["NODE_BACKEND_INTERRUPTED", "plugins.backendInterrupted"],
  ["NODE_OWNER_EXIT_UNCONFIRMED", "plugins.backendExitUnknown"],
] as const)("explains %s in both operation and runtime errors", (code, key) => {
  const error = { code, message: nativePath, retryable: false };
  const status = { ...error, details: { reason: nativePath } };
  for (const messages of [en, zhCN]) {
    const t = createTranslator(messages);
    const expected = t(key, { version: runtimeVersion }) + " (" + code + ")";
    expect(
      pluginErrorText(new HostRequestError(error), "plugins.actionError", t),
    ).toBe(expected);
    expect(pluginErrorText(status, "plugins.failed", t)).toBe(expected);
    if (code === "NODE_RUNTIME_INCOMPATIBLE")
      expect(expected).toContain(runtimeVersion);
  }
});

it.each(["NODE_RUNTIME_UNKNOWN", "constructor", nativePath])(
  "keeps unknown code %s and native paths out of recovery messages",
  (code) => {
    const t = createTranslator(en);
    const error = {
      code,
      message: nativePath,
      retryable: false,
      details: { reason: "releaseMismatch", path: nativePath },
    };
    expect(
      pluginErrorText(new HostRequestError(error), "plugins.actionError", t),
    ).toBe(t("plugins.actionError"));
    expect(pluginErrorText(error, "plugins.failed", t)).toBe(
      t("plugins.failed"),
    );
  },
);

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
