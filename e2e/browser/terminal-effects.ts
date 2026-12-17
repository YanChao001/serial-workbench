/// <reference lib="dom" />
import { expect, type Page } from "@playwright/test";

// A recording may include requests issued before the operator opened this view.
export const recordedRequests =
  "\x1b]52;c;Zml4dHVyZQ==\x07\x1b]52;c;?\x1b\\" +
  "\x1b]1337;File=inline=0:Zml4dHVyZQ==\x07\x1b[18t\x1b[6n";

export async function observeTerminalEffects(page: Page) {
  await page.evaluate(() => {
    window.workbenchFixture.terminalActions = [];
    const note = () =>
      window.workbenchFixture.copiedLanInfo.push("browser clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        read: async () => {
          note();
          return [];
        },
        readText: async () => {
          note();
          return "";
        },
        write: async () => {
          note();
        },
        writeText: async () => {
          note();
        },
      },
    });
  });
}
export async function expectNoTerminalEffects(page: Page) {
  const effects = await page.evaluate(() => ({
    native: window.workbenchFixture.terminalActions,
    clipboard: window.workbenchFixture.copiedLanInfo,
    exports: window.workbenchFixture.savedTextExports,
    links: window.workbenchFixture.openedExternalLinks,
    writes: window.workbenchFixture.sentBytes,
  }));
  expect(effects).toEqual({
    native: [],
    clipboard: [],
    exports: [],
    links: [],
    writes: [],
  });
}
