/// <reference lib="dom" />
import { expect, type Locator, type Page } from "@playwright/test";

export async function mockNotifications(
  page: Page,
  permission: boolean | "delayed",
  failures = 0,
) {
  await page.addInitScript(
    ({ allowed, failures }) => {
      class TestNotification {
        // "default" would route the permission check through the native plugin.
        static permission = allowed === true ? "granted" : "denied";
        static requests = 0;
        static sent: unknown[] = [];

        static requestPermission() {
          TestNotification.requests++;
          if (allowed !== "delayed")
            return Promise.resolve(TestNotification.permission);
          return new Promise<string>((resolve) => {
            window.addEventListener(
              "grant-test-notification",
              () => {
                TestNotification.permission = "granted";
                resolve("granted");
              },
              { once: true },
            );
          });
        }

        constructor(
          title: string,
          options: NotificationOptions & { sound?: string },
        ) {
          if (failures > 0) {
            failures--;
            throw new Error("private test detail");
          }
          TestNotification.sent.push({
            title,
            body: options.body,
            sound: options.sound,
          });
        }
      }
      Object.defineProperty(window, "Notification", {
        value: TestNotification,
      });
    },
    { allowed: permission, failures },
  );
  return () =>
    page.evaluate(() => {
      const { requests, sent } = window.Notification as typeof Notification & {
        requests: number;
        sent: unknown[];
      };
      return { requests, sent };
    });
}

export async function expectNoticeColors(notices: Locator) {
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
      const bounds = card.getBoundingClientRect();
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
        margin: Math.min(bounds.left, window.innerWidth - bounds.right),
        overflow: card.scrollWidth - card.clientWidth,
      };
    });
  });
  const [error, warning, success] = colors;
  if (!error || !warning || !success) throw new Error("Missing notice colors");
  expect(error.channels[0]).toBeGreaterThan(error.channels[1]);
  expect(warning.channels[0]).toBeGreaterThan(warning.channels[1]);
  expect(warning.channels[1]).toBeGreaterThan(warning.channels[2]);
  expect(success.channels[1]).toBeGreaterThan(success.channels[0]);
  expect(success.channels[1]).toBeGreaterThan(success.channels[2]);
  expect(new Set(colors.map(({ channels }) => channels.join(","))).size).toBe(
    3,
  );
  for (const color of colors) {
    expect(color.margin).toBeGreaterThan(0);
    expect(color.overflow).toBeLessThanOrEqual(1);
    expect(color.textChannels).toEqual(error.textChannels);
    expect(color.minimumContrast).toBeGreaterThanOrEqual(4.5);
  }
  await expect(
    notices.locator("[data-icon], [data-close-button], [data-button]"),
  ).toHaveCount(0);
}
