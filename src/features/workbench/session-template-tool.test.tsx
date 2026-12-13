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
import SessionTemplateTool, {
  type SessionTemplateConnection,
} from "./session-template-tool";
import { session } from "./test-fixtures";

afterEach(cleanup);

it.each(["blocked", "different", "fingerprint", "unmount", "unchanged"])(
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
    const panel = (connection: SessionTemplateConnection) => (
      <MemoryRouter>
        <I18nContext.Provider
          value={{ language: "en", t: createTranslator(en) }}
        >
          <SessionTemplateTool
            connection={connection}
            configuration={configuration}
            modbusAvailable={false}
            beforeReplace={beforeReplace}
          />
        </I18nContext.Provider>
      </MemoryRouter>
    );
    const view = render(panel(initial));
    fireEvent.click(screen.getByRole("button", { name: "Open with template" }));
    expect(beforeReplace).toHaveBeenCalledOnce();
    if (change === "unmount") view.unmount();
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
    expect(open).toHaveBeenCalledTimes(change === "unchanged" ? 1 : 0);
  },
);
