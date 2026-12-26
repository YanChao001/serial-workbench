/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { session } from "../../src/features/workbench/test-fixtures";
import {
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import { zhCN } from "../../src/i18n/zh-CN";
import { en } from "../../src/i18n/en";

test("online edits keep the new session values available for a local reset", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    watchSessionChanges: true,
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const tool = page.getByRole("button", {
    name: en["workbench.tools.parameters"],
    exact: true,
  });
  await tool.click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.parameters"],
    exact: true,
  });
  const baud = dialog.getByRole("combobox", { name: "Baud rate" });
  const reset = dialog.getByRole("button", { name: "Reset configuration" });
  const apply = dialog.getByRole("button", { name: "Apply configuration" });
  await expect(baud).toHaveValue("115200");
  await baud.fill("57600");
  await expect(apply).toBeEnabled();
  await publishSessionChange(page, 2, {
    configurationRevision: "2",
    configuration: {
      ...session().configuration,
      baudRate: "38400",
      readWaitMs: "33",
    },
  });
  await expect(
    dialog.getByLabel("Read wait (ms)", { exact: true }),
  ).toHaveValue("33");
  await expect(baud).toHaveValue("57600");
  await dialog.screenshot({ path: info.outputPath("parameters-updated.png") });
  await expect(dialog).toContainText("Virtual serial");
  await expect(apply).toHaveAccessibleDescription(/Baud rate.*38400/);
  await page.setViewportSize({ width: 380, height: 425 });
  await baud.fill("0");
  await expect(apply).toBeDisabled();
  await expect(baud).toHaveAccessibleDescription(/positive|leading zeros/);
  await expect(reset).toBeInViewport({ ratio: 1 });
  await expect(apply).toBeInViewport({ ratio: 1 });
  expect((await reset.boundingBox())!.y).toBeCloseTo(
    (await apply.boundingBox())!.y,
    0,
  );
  await dialog.screenshot({ path: info.outputPath("parameters-invalid.png") });
  await reset.focus();
  await page.keyboard.press("Enter");
  await expect(baud).toHaveValue("38400");
  await expect(baud).toBeFocused();
  await expect(reset).toBeDisabled();
  await expect(apply).toBeDisabled();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) =>
          actionId === "session.configure" || actionId === "session.tx",
      ),
    ),
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(tool).toBeFocused();
});

test("slow configuration observations keep the click usable and recheck its exact input", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: `${zhCN["workbench.open"]} Virtual serial`,
      exact: true,
    })
    .click();
  await page.evaluate(() => {
    window.workbenchFixture.configureCheckDelayMs = 1200;
  });
  await page
    .getByRole("button", {
      name: zhCN["workbench.tools.parameters"],
      exact: true,
    })
    .click();
  await page
    .getByRole("combobox", { name: zhCN["workbench.tools.baudRate"] })
    .fill("57600");
  const apply = page.getByRole("button", {
    name: zhCN["workbench.tools.applyConfiguration"],
    exact: true,
  });
  await expect(apply).toBeEnabled();
  const dialog = page.getByRole("dialog", {
    name: zhCN["workbench.tools.parameters"],
    exact: true,
  });
  await dialog.screenshot({
    path: test.info().outputPath("parameters-zh.png"),
  });
  await page.evaluate(() => {
    window.workbenchFixture.configureAllowed = false;
  });
  const count = await page.evaluate(
    () => window.workbenchFixture.queryInputs.length,
  );
  await apply.click();
  await expect(apply).toBeDisabled();
  await expect(
    dialog.getByRole("combobox", { name: zhCN["workbench.tools.baudRate"] }),
  ).toHaveValue("57600");
  await expect(page.getByRole("alert")).toContainText(
    zhCN["nativeError.permissionDenied"],
  );
  expect(
    await page.evaluate((start) => {
      const fixture = window.workbenchFixture;
      return {
        checked: fixture.queryInputs
          .slice(start)
          .some(
            (query) =>
              query.actionId === "action.check" &&
              query.params.actionId === "session.configure" &&
              typeof query.params.params === "object" &&
              query.params.params !== null &&
              "requested" in query.params.params &&
              typeof query.params.params.requested === "object" &&
              query.params.params.requested !== null &&
              "baudRate" in query.params.params.requested &&
              query.params.params.requested.baudRate === "57600",
          ),
        invoked: fixture.invocations.some(
          (call) => call.actionId === "session.configure",
        ),
      };
    }, count),
  ).toEqual({ checked: true, invoked: false });
});

for (const sample of [
  { language: "zh", theme: "dark", width: 1400 },
  { language: "en", theme: "light", width: 880 },
] as const) {
  test(`configuration changes use notifications and leave received data clear (${sample.language})`, async ({
    page,
  }, info) => {
    const messages = sample.language === "zh" ? zhCN : en;
    await page.setViewportSize({ width: sample.width, height: 925 });
    await seedWorkbenchFixture(page, sample);
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: `${messages["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBeGreaterThan(0);
    const item = workbenchStreamItems().find(
      (value) => value.kind === "source",
    );
    if (!item || item.kind !== "source")
      throw new Error("Missing source fixture");
    const events = [
      {
        kind: "source",
        event: {
          ...item.event,
          eventSeq: "6387",
          kind: "configuration_boundary",
          payload: {
            revision: "2",
            certainty: "confirmed",
            receiptRef: {
              hostId: item.event.hostId,
              kind: "operation",
              id: "configuration",
            },
          },
        },
      },
      {
        kind: "source",
        event: {
          ...item.event,
          eventSeq: "6388",
          kind: "configuration_boundary",
          payload: {
            revision: "3",
            certainty: "uncertain",
            receiptRef: {
              hostId: item.event.hostId,
              kind: "operation",
              id: "configuration-uncertain",
            },
          },
        },
      },
      {
        kind: "source",
        event: {
          ...item.event,
          eventSeq: "6389",
          kind: "control",
          payload: {},
        },
      },
    ];
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      events.slice(0, 1),
    );
    const log = page.getByRole("log", {
      name: messages["workbench.terminal"],
      exact: true,
    });
    await expect(
      page.getByText(messages["workbench.configurationApplied"], {
        exact: true,
      }),
    ).toBeVisible();
    await expect(log).not.toContainText(
      messages["workbench.configurationApplied"],
    );
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      events.slice(1),
    );
    await expect(
      page.getByText(messages["workbench.configurationUncertain"], {
        exact: true,
      }),
    ).toBeVisible();
    await expect(log).not.toContainText(
      messages["workbench.configurationUncertain"],
    );
    await expect(
      log.getByText(messages["workbench.controlEvent"], { exact: true }),
    ).toBeVisible();
    await expect(log).not.toContainText("CONFIGURATION_BOUNDARY");
    await expect(log).not.toContainText("6387");
    for (const row of await log.locator(".workbench-stream-row").all()) {
      const icon = await row.locator(".workbench-direction").boundingBox();
      const content = await row
        .locator(".workbench-stream-content")
        .boundingBox();
      expect(icon!.x + icon!.width).toBeLessThanOrEqual(content!.x);
    }
    await page.evaluate(() =>
      window.workbenchFixture.endRaw({
        code: "CURSOR_EXPIRED",
        message: "Subscription ended",
        retryable: false,
      }),
    );
    const notices = page.locator("[data-sonner-toast]");
    await expect(notices).toHaveCount(3);
    await page.keyboard.press("Alt+t");
    await expect(notices.first()).toHaveAttribute("data-expanded", "true");
    const colors = await notices.evaluateAll((cards) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d")!;
      const rgb = () => {
        const data = ctx.getImageData(0, 0, 1, 1).data;
        return [data[0]!, data[1]!, data[2]!] as const;
      };
      const linear = (value: number) => {
        const x = value / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      };
      const luminance = ([r, g, b]: ReturnType<typeof rgb>) =>
        0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
      return cards.map((card) => {
        const style = getComputedStyle(card);
        ctx.fillStyle = style.color;
        ctx.fillRect(0, 0, 1, 1);
        const textChannels = rgb();
        const foreground = luminance(textChannels);
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = style.backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        const channels = rgb();
        const contrast = ["black", "white"].map((backdrop) => {
          ctx.fillStyle = backdrop;
          ctx.fillRect(0, 0, 1, 1);
          ctx.fillStyle = style.backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
          const background = luminance(rgb());
          return (
            (Math.max(foreground, background) + 0.05) /
            (Math.min(foreground, background) + 0.05)
          );
        });
        return {
          channels,
          textChannels,
          minimumContrast: Math.min(...contrast),
        };
      });
    });
    const [error, warning, success] = colors;
    if (!error || !warning || !success)
      throw new Error("Missing notice colors");
    expect(error.channels[0]).toBeGreaterThan(error.channels[1]);
    expect(warning.channels[0]).toBeGreaterThan(warning.channels[1]);
    expect(warning.channels[1]).toBeGreaterThan(warning.channels[2]);
    expect(success.channels[1]).toBeGreaterThan(success.channels[0]);
    expect(success.channels[1]).toBeGreaterThan(success.channels[2]);
    expect(new Set(colors.map(({ channels }) => channels.join(","))).size).toBe(
      3,
    );
    for (const color of colors) {
      expect(color.textChannels).toEqual(error.textChannels);
      expect(color.minimumContrast).toBeGreaterThanOrEqual(4.5);
    }
    await expect(
      notices.locator("[data-icon], [data-close-button], [data-button]"),
    ).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("notification-colors.png"),
    });
  });
}
