import type { Page } from "@playwright/test";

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
