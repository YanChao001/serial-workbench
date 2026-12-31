import { expect, type Locator, type Page } from "@playwright/test";
import type {
  DeviceDescriptor,
  SessionSnapshot,
} from "@serial-workbench/contracts";
import { session } from "../../src/features/workbench/test-fixtures";

// 按下后改稿，再回到当前操作的位置松手，防止因指针碰巧移出而漏掉误触发。
export async function editWhilePressed(
  button: Locator,
  field: Locator,
  value: string,
) {
  const page = button.page();
  await button.hover();
  await page.mouse.down();
  try {
    await field.fill(value);
    await button.hover();
  } finally {
    await page.mouse.up();
  }
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(value);
}

export const device = {
  deviceId: "device",
  hostId: "workbench-gui-host",
  systemName: "reference.transport.tcp",
  driver: "reference.transport",
  fingerprint: { transport: "plugin", evidence: "unreliable" },
  capabilities: session().capabilities,
} satisfies DeviceDescriptor;

export const networkCapabilities = {
  semantics: "stream",
  configuration: false,
  dtr: false,
  rts: false,
  finiteBreak: false,
  queueStatus: false,
  drain: false,
  purgeRx: false,
  purgeTx: false,
} satisfies DeviceDescriptor["capabilities"];

export const builtinTcp = {
  ...device,
  systemName: "swb.builtin.tcp.transport",
  driver: "swb.builtin.tcp",
  capabilities: networkCapabilities,
} satisfies DeviceDescriptor;

export async function changeSession(page: Page, snapshot: SessionSnapshot) {
  expect(
    await page.evaluate(
      (value) =>
        window.workbenchFixture.publishSession(
          JSON.parse(value) as SessionSnapshot,
        ),
      JSON.stringify(snapshot),
    ),
  ).toBe(1);
}

export function writes(page: Page) {
  return page.evaluate(() =>
    window.workbenchFixture.invocations
      .filter((entry) => entry.actionId === "session.tx")
      .map(({ target, params }) => [
        target.sessionId,
        target.sessionEpoch,
        params.bytesBase64,
      ]),
  );
}
