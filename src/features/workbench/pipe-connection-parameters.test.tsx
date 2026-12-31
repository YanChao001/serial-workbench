import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Dialog } from "@/components/ui/dialog";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { PipeConnectionParameters } from "./pipe-connection-parameters";

afterEach(cleanup);

it("revalidates the same pipe draft when the Host platform changes", () => {
  const submit = vi.fn();
  const setup = (platform?: "darwin" | "linux" | "win32") => (
    <I18nContext value={{ language: "en", t: createTranslator(en) }}>
      <Dialog open>
        <PipeConnectionParameters
          localHostPlatform={platform}
          opening={false}
          onSubmit={submit}
          error={en["nativeError.deviceBusy"]}
        />
      </Dialog>
    </I18nContext>
  );
  const view = render(setup());
  const path = "/" + "界".repeat(34) + "a";
  const input = screen.getByRole("textbox");
  const open = () => screen.getByRole("button", { name: en["workbench.open"] });
  fireEvent.change(input, { target: { value: path } });
  expect(input).not.toHaveAttribute("aria-invalid");
  expect(open()).toHaveAccessibleDescription(path);
  view.rerender(setup("darwin"));
  expect(input).toHaveValue(path);
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription(/104 UTF-8/);
  expect(open()).not.toHaveAttribute("aria-describedby");
  fireEvent.click(open());
  expect(input).toHaveFocus();
  expect(submit).not.toHaveBeenCalled();
  view.rerender(setup("linux"));
  expect(open()).toHaveAccessibleDescription(path);
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(open());
  expect(submit).toHaveBeenCalledExactlyOnceWith({ endpoint: path });
  expect(screen.getByRole("alert")).toHaveTextContent(
    en["nativeError.deviceBusy"],
  );
  view.rerender(setup("win32"));
  expect(input).toHaveAccessibleDescription(/Windows/);
  expect(open()).not.toHaveAttribute("aria-describedby");
  fireEvent.click(open());
  expect(submit).toHaveBeenCalledTimes(1);
  view.rerender(setup("linux"));
  expect(screen.queryByRole("alert")).toBeNull();
});
