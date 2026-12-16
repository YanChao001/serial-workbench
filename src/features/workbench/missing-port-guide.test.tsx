import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { MissingPortGuide } from "./missing-port-guide";
import type { ComponentProps } from "react";

afterEach(cleanup);
const t = createTranslator(en);
function guide(props: Partial<ComponentProps<typeof MissingPortGuide>>) {
  return (
    <I18nContext.Provider value={{ language: "en", t }}>
      <MissingPortGuide
        disabled={false}
        stale={false}
        ports={0}
        onRefresh={async () => {}}
        {...props}
      />
    </I18nContext.Provider>
  );
}
function expand() {
  fireEvent.click(screen.getByText(t("workbench.tools.missingPort")));
}
it.each([
  ["win32", "Windows"],
  ["darwin", "macOS"],
  ["linux", "Linux"],
] as const)(
  "starts with the attached %s Host, without enumerating",
  (platform, name) => {
    const onRefresh = vi.fn();
    render(guide({ platform, onRefresh }));
    expand();
    expect(screen.getByRole("combobox")).toHaveTextContent(name);
    expect(onRefresh).not.toHaveBeenCalled();
  },
);
it("deduplicates pending refresh, avoids stale counts and reports the updated directory", async () => {
  let finish!: () => void;
  const onRefresh = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(guide({ onRefresh, stale: true, ports: 3 }));
  expand();
  const check = screen.getByRole("button", {
    name: t("workbench.tools.recheckPorts"),
  });
  fireEvent.click(check);
  fireEvent.click(check);
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(check).toHaveAttribute("aria-disabled", "true");
  expect(check).toHaveAttribute("aria-busy", "true");
  finish();
  await screen.findByText(t("workbench.tools.deviceListStale"));
  view.rerender(guide({ onRefresh, ports: 1 }));
  expect(screen.getByRole("status")).toHaveTextContent(
    t("workbench.tools.serialFound", { count: 1 }),
  );
});
it("lets the user retry after refresh fails", async () => {
  const onRefresh = vi
    .fn()
    .mockRejectedValueOnce({ code: "DEVICE_BUSY" })
    .mockResolvedValueOnce(undefined);
  render(guide({ onRefresh }));
  expand();
  const check = screen.getByRole("button", {
    name: t("workbench.tools.recheckPorts"),
  });
  fireEvent.click(check);
  await screen.findByRole("alert");
  fireEvent.click(check);
  await screen.findByText(t("workbench.tools.noSerialFound"));
  expect(screen.queryByRole("alert")).toBeNull();
});
