import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { copyText } from "@/lib/clipboard";
import { SampleProject } from "./sample-project";
import SessionTemplateTool, {
  type SessionTemplateConnection,
} from "./session-template-tool";
import { session } from "./test-fixtures";

vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn() }));
afterEach(cleanup);

it("keeps one clipboard write in flight and discards feedback for an old port", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(copyText)
    .mockReturnValueOnce(pending)
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce();
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <SampleProject project="arduino" beforeReplace={vi.fn()} />
    </I18nContext.Provider>,
  );
  const command = screen.getByRole("button", {
    name: en["sessionProject.copyCommand"],
  });
  const request = screen.getByRole("button", {
    name: en["sessionProject.copyRequest"],
  });
  fireEvent.click(command);
  fireEvent.click(request);
  expect(copyText).toHaveBeenCalledExactlyOnceWith(
    "node swb-example-peer.mjs arduino",
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: en["sessionProject.port"] }),
    { target: { value: "7654" } },
  );
  await act(async () => finish());
  expect(screen.queryByText(en["common.copied"])).toBeNull();
  fireEvent.click(request);
  await screen.findByText(en["workbench.copyFailed"]);
  fireEvent.click(command);
  await screen.findByText(en["common.copied"]);
  expect(screen.queryByText(en["workbench.copyFailed"])).toBeNull();
  expect(copyText).toHaveBeenLastCalledWith(
    "node swb-example-peer.mjs arduino 7654",
  );
});

it.each([
  "blocked",
  "waitChanged",
  "waitRestored",
  "lineOverridden",
  "doubleClick",
  "repeat",
  "composition",
  "different",
  "fingerprint",
  "unmount",
  "unchanged",
  "plugin-unmount",
  "plugin-found",
  "plugin-return",
])(
  "rechecks the template destination after a deferred confirmation (%s)",
  async (change) => {
    let resolve!: (allowed: boolean) => void;
    const promise = new Promise<boolean>((done) => {
      resolve = done;
    });
    const beforeReplace = vi.fn(() => promise);
    const open = vi.fn();
    const device = {
      hostId: "host",
      deviceId: "virtual:a",
      systemName: "A",
      fingerprint: { transport: "virtual", evidence: "unreliable" } as const,
      capabilities: session().capabilities,
    };
    const initial: SessionTemplateConnection = {
      device,
      eligible: true,
      canOpen: true,
      opening: false,
      open,
      close: vi.fn(),
    };
    const configuration = session().configuration;
    const leaving = change.startsWith("plugin-");
    const panel = (
      connection: SessionTemplateConnection,
      available = false,
      current = configuration,
    ) => (
      <MemoryRouter>
        <I18nContext.Provider
          value={{ language: "en", t: createTranslator(en) }}
        >
          <SessionTemplateTool
            connection={{ ...connection, resumeModbus: leaving }}
            configuration={current}
            modbusAvailable={available}
            beforeReplace={beforeReplace}
          />
        </I18nContext.Provider>
      </MemoryRouter>
    );
    const view = render(panel(initial));
    if (change === "repeat" || change === "composition") {
      const button = screen.getByRole("button", { name: "Open with template" });
      expect(
        fireEvent.keyDown(button, {
          key: "Enter",
          repeat: change === "repeat",
          isComposing: change === "composition",
        }),
      ).toBe(false);
      expect(beforeReplace).not.toHaveBeenCalled();
      return;
    }
    fireEvent.click(
      leaving
        ? screen.getByRole("link", { name: "Manage plugins" })
        : screen.getByRole("button", { name: "Open with template" }),
    );
    if (change === "doubleClick")
      fireEvent.click(
        screen.getByRole("button", { name: "Open with template" }),
      );
    expect(beforeReplace).toHaveBeenCalledOnce();
    if (change === "waitChanged" || change === "waitRestored") {
      view.rerender(
        panel(initial, false, { ...configuration, writeWaitMs: "900" }),
      );
      if (change === "waitRestored") view.rerender(panel(initial));
    }
    if (change === "lineOverridden")
      view.rerender(
        panel(initial, false, { ...configuration, baudRate: "57600" }),
      );
    if (change === "unmount" || change === "plugin-unmount") view.unmount();
    if (change === "plugin-found") view.rerender(panel(initial, true));
    if (change === "blocked") {
      view.rerender(panel({ ...initial, canOpen: false }));
      view.rerender(panel(initial));
    }
    if (change === "different")
      view.rerender(
        panel({
          ...initial,
          device: { ...device, deviceId: "virtual:b", systemName: "B" },
        }),
      );
    if (change === "fingerprint")
      view.rerender(
        panel({
          ...initial,
          device: {
            ...device,
            fingerprint: { ...device.fingerprint, serialNumber: "OTHER" },
          },
        }),
      );
    if (change === "unchanged") view.rerender(panel({ ...initial }));
    await act(async () => resolve(true));
    const accepted = ["unchanged", "doubleClick", "lineOverridden"].includes(
      change,
    );
    expect(open).toHaveBeenCalledTimes(accepted ? 1 : 0);
    if (accepted)
      expect(open).toHaveBeenCalledWith({
        ...configuration,
        baudRate: "115200",
      });
    expect(initial.close).toHaveBeenCalledTimes(
      change === "plugin-return" ? 1 : 0,
    );
  },
);

it.each(["port", "provider", "unmount", "unchanged"])(
  "applies only a current TCP example after confirmation (%s)",
  async (change) => {
    let resolve!: (value: boolean) => void;
    const pending = new Promise<boolean>((done) => {
      resolve = done;
    });
    const prepare = vi.fn();
    const project = (key: string) => (
      <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
        <SampleProject
          project="arduino"
          exampleTcp={{ key, prepare }}
          beforeReplace={() => pending}
        />
      </I18nContext.Provider>
    );
    const view = render(project("first"));
    const port = screen.getByRole("textbox", {
      name: en["sessionProject.port"],
    });
    fireEvent.change(port, { target: { value: "06543" } });
    fireEvent.click(
      screen.getByRole("button", { name: en["sessionProject.prepareTcp"] }),
    );
    if (change === "port") {
      fireEvent.change(port, { target: { value: "7000" } });
      fireEvent.change(port, { target: { value: "06543" } });
    }
    if (change === "provider") {
      view.rerender(project("other"));
      view.rerender(project("first"));
    }
    if (change === "unmount") view.unmount();
    await act(async () => resolve(true));
    if (change === "unchanged")
      expect(prepare).toHaveBeenCalledExactlyOnceWith(6543);
    else expect(prepare).not.toHaveBeenCalled();
  },
);
