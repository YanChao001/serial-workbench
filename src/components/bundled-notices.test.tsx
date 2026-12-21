import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { saveTextExport } from "@/lib/tauri";
import { BundledNotices } from "./bundled-notices";

vi.mock("@/lib/tauri", () => ({
  isTauri: () => true,
  saveTextExport: vi.fn(),
}));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return { useI18n: () => ({ t: createTranslator(en) }) };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
function open(fetchFile: typeof fetch) {
  vi.stubGlobal("__WEB_NOTICES__", [
    { path: "NOTICE", sha256: "0".repeat(64) },
  ]);
  vi.stubGlobal("fetch", fetchFile);
  const view = render(<BundledNotices />);
  fireEvent.click(screen.getByRole("button", { name: en["licenses.notices"] }));
  return view;
}
it("retains UTF-8 bytes and labels unverified text when hashing is unavailable", async () => {
  vi.stubGlobal("crypto", {});
  const content = "\ufeff项目归属\r\n";
  open(async () => new Response(content));
  await screen.findByText(en["licenses.unchecked"]);
  fireEvent.click(screen.getByText("NOTICE"));
  fireEvent.click(
    screen.getByRole("button", { name: en["licenses.exportNotice"] }),
  );
  expect(saveTextExport).toHaveBeenCalledWith("NOTICE.txt", content);
  await screen.findByText(en["licenses.cancelled"]);
});
it("aborts a pending check on close and ignores repeated activation", () => {
  const fetchFile = vi.fn<typeof fetch>(() => new Promise(() => {}));
  const view = open(fetchFile);
  const retry = screen.getByRole("button", { name: en["licenses.recheck"] });
  fireEvent.click(retry);
  expect(fetchFile).toHaveBeenCalledOnce();
  const request = fetchFile.mock.calls[0]?.[1];
  expect(request?.signal?.aborted).toBe(false);
  view.unmount();
  expect(request?.signal?.aborted).toBe(true);
});
