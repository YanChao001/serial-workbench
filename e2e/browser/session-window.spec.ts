import { expect, test, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";

const target = {
  hostId: "workbench-gui-host",
  instanceEpoch: "1",
  sessionId: "session",
  sessionEpoch: "1",
};

async function assertNoTransmissionOrClose(page: Page) {
  expect(
    await page.evaluate(() => {
      const fixture = window.workbenchFixture;
      return {
        sent: fixture.sentBytes,
        mutations: fixture.invocations.filter(({ actionId }) =>
          ["session.tx", "session.close", "session.disconnect"].includes(
            actionId,
          ),
        ),
      };
    }),
  ).toEqual({ sent: [], mutations: [] });
}

for (const stale of [false, true]) {
  test(
    stale
      ? "a replaced session rejects the offer and leaves the original draft intact"
      : "the other window reveals the specified session from settings without moving the draft",
    async ({ page, context }) => {
      const other = await context.newPage();
      await seedWorkbenchFixture(page, {});
      await seedWorkbenchFixture(other, {
        currentPage: "settings",
        existingSessionEpoch: stale ? "2" : "1",
      });
      const requestId = "42";
      const requests: unknown[] = [];
      const confirmations: unknown[] = [];
      let settle: ((accepted: boolean) => void) | undefined;
      await page.exposeBinding(
        "sessionWindowCommand",
        async (_source, command: string, args: Record<string, unknown>) => {
          requests.push({ command, args });
          const accepted = new Promise<boolean>((resolve) => {
            settle = resolve;
          });
          const listeners = await other.evaluate(
            (offer) => window.workbenchFixture.offerSessionWindow(offer),
            { requestId, target: args.target },
          );
          if (listeners !== 1) throw new Error("Missing or duplicate receiver");
          if (!(await accepted)) throw new Error("Session unavailable");
        },
      );
      await other.exposeBinding(
        "sessionWindowCommand",
        (_source, command: string, args: Record<string, unknown>) => {
          confirmations.push({ command, args });
          if (args.requestId === requestId) settle?.(args.accepted === true);
        },
      );
      await other.goto("./#/settings");
      await expect(other.locator("#settings-language")).toBeVisible();
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      const draft = page.getByRole("textbox", {
        name: "Send draft",
        exact: true,
      });
      await draft.fill("unsent sample");
      const tab = page.getByRole("tab", {
        name: "Virtual serial",
        exact: true,
      });
      await tab.click({ button: "right" });
      await page.getByText("Open in another window", { exact: true }).click();

      await expect
        .poll(() => requests)
        .toEqual([{ command: "open_session_window", args: { target } }]);
      await expect
        .poll(() => confirmations)
        .toEqual([
          {
            command: "confirm_session_window",
            args: { requestId, accepted: !stale },
          },
        ]);
      const destination = other.getByRole("tab", {
        name: "Virtual serial",
        exact: true,
      });
      const failure = page.getByText(
        "Could not open this session in the other window. The original tab is unchanged.",
      );
      if (stale) {
        await expect(failure).toBeVisible();
        await expect(destination).toHaveCount(0);
      } else {
        await expect(destination).toHaveAttribute("aria-selected", "true");
        await expect(
          other.getByRole("textbox", { name: "Send draft", exact: true }),
        ).toHaveValue("");
        await expect(failure).toHaveCount(0);
      }
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(draft).toHaveValue("unsent sample");
      expect(
        await other.evaluate(() => window.workbenchFixture.connectRequests),
      ).toEqual([]);
      await assertNoTransmissionOrClose(page);
      await assertNoTransmissionOrClose(other);
    },
  );
}
