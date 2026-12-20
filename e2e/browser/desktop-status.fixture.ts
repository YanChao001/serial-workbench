import type { DesktopStatus } from "../../src/lib/generated/bindings";

export function desktopStatusFixture(): DesktopStatus {
  return {
    trayAvailable: true,
    notificationSound: "Default",
    secondaryOpen: false,
    autostartSupported: true,
    runInBackground: false,
  };
}
