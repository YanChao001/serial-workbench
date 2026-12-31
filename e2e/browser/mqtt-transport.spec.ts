import { expect, test, type Page } from "@playwright/test";
import type { HostError } from "@serial-workbench/contracts";
import { auditAccessibility } from "./accessibility";
import {
  device,
  networkCapabilities,
  editWhilePressed,
} from "./transport.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

const topics = {
  subscribeTopic: "line/1/telemetry",
  publishTopic: "line/1/command",
};

async function openMqtt(
  page: Page,
  language: "en" | "zh" = "en",
  connectFailure?: HostError,
) {
  const t = language === "zh" ? zhCN : en;
  await seedWorkbenchFixture(page, {
    language,
    connectFailure,
    device: {
      ...device,
      driver: "swb.market.mqtt",
      systemName: "swb.market.mqtt.connect",
      capabilities: networkCapabilities,
    },
    openedCapabilities: { ...networkCapabilities, semantics: "message" },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: `${t["workbench.open"]} MQTT`, exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "MQTT", exact: true });
  const field = (name: string) =>
    dialog.getByRole("textbox", { name, exact: true });
  const subscribe = field(t["mqttConnection.subscribeTopic"]);
  const publish = field(t["mqttConnection.publishTopic"]);
  const hostAuth = dialog.getByRole("checkbox", {
    name: t["mqttConnection.hostAuth"],
    exact: true,
  });
  await expect(hostAuth).not.toBeChecked();
  await expect(hostAuth).toBeDisabled();
  const ignoreRetained = dialog.getByRole("checkbox", {
    name: t["mqttConnection.ignoreRetained"],
    exact: true,
  });
  const originTag = dialog.getByRole("checkbox", {
    name: t["mqttConnection.originTag"],
    exact: true,
  });
  await expect(originTag).not.toBeChecked();
  await expect(ignoreRetained).not.toBeChecked();
  await subscribe.fill(topics.subscribeTopic);
  await publish.fill(topics.publishTopic);
  return {
    dialog,
    url: field(t["mqttConnection.url"]),
    subscribe,
    publish,
    hostAuth,
    ignoreRetained,
    originTag,
    willTopic: field(t["mqttConnection.willTopic"]),
    willMessage: field(t["mqttConnection.willMessage"]),
    qos: dialog.getByRole("combobox", {
      name: t["mqttConnection.qos"],
      exact: true,
    }),
    connect: dialog.getByRole("button", {
      name: t["tcpConnection.connect"],
      exact: true,
    }),
    requests: () =>
      page.evaluate(() => window.workbenchFixture.connectRequests),
  };
}

async function verifyConnection(
  form: Awaited<ReturnType<typeof openMqtt>>,
  transportParams: Record<string, unknown>,
  screenshot?: string,
) {
  await expect(form.ignoreRetained).toBeChecked({
    checked: transportParams.ignoreRetained === true,
  });
  await expect(form.connect).toHaveAccessibleDescription(
    String(transportParams.url) + " · QoS " + String(transportParams.qos),
  );
  await expect(form.connect).toBeInViewport({ ratio: 1 });
  if (screenshot) {
    expect(
      await form.dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await form.dialog.screenshot({ path: screenshot });
  }
  await form.connect.click();
  await expect(form.dialog).toBeHidden();
  expect(await form.requests()).toEqual([
    {
      deviceId: device.deviceId,
      params: expect.objectContaining({ transportParams }),
    },
  ]);
}

test("MQTT accepts loopback plaintext and omits an unused will", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  const form = await openMqtt(page);
  const url = "mqtt://127.0.0.1:1883";
  await form.url.fill("mqtts://broker.example:8883");
  await form.hostAuth.check();
  await form.url.fill(url);
  await form.hostAuth.uncheck();
  await expect(form.hostAuth).toBeDisabled();
  await expect(form.dialog.getByRole("alert")).toBeHidden();
  await expect(form.qos).toHaveText("0");
  await form.ignoreRetained.check();
  await form.ignoreRetained.uncheck();
  await form.originTag.check();
  await expect(form.originTag).toHaveAccessibleDescription(/20 bytes/);
  await form.originTag.uncheck();
  const [receive, send] = await Promise.all([
    form.subscribe.boundingBox(),
    form.publish.boundingBox(),
  ]);
  expect(receive!.y).toBe(send!.y);
  expect(receive!.x + receive!.width).toBeLessThan(send!.x);
  await expect(form.dialog.getByText(/0\/256 UTF-16/)).toBeInViewport({
    ratio: 1,
  });
  await form.publish.fill("line/2/command");
  await editWhilePressed(form.connect, form.publish, topics.publishTopic);
  await form.dialog.screenshot({ path: info.outputPath("mqtt-wide.png") });
  await verifyConnection(form, { url, ...topics, qos: 0 });
});

test("MQTT keeps the Host account selected and blocks a plaintext downgrade", async ({
  page,
}) => {
  const form = await openMqtt(page);
  const url = "mqtts://broker.example:8883";
  await form.url.fill(url);
  await expect(form.hostAuth).toHaveAccessibleDescription(/0\.4\.0\+.*TLS/);
  await form.hostAuth.press("Space");
  await form.url.fill("mqtt://127.0.0.1:1883");
  await expect(form.connect).not.toHaveAccessibleDescription(/broker.example/);
  await form.connect.click();
  await expect(form.url).toBeFocused();
  await expect(form.url).toHaveAccessibleDescription(
    en["mqttConnection.authRequiresTls"],
  );
  await expect(form.hostAuth).toBeChecked();
  await expect(form.hostAuth).toBeEnabled();
  expect(await form.requests()).toEqual([]);
  await form.url.fill(url);
  await expect(form.dialog.getByRole("alert")).toBeHidden();
  await verifyConnection(form, { url, ...topics, qos: 0, hostAuth: true });
});

test("Chinese MQTT form can ignore retained messages without a will", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const form = await openMqtt(page, "zh");
  const url = "mqtts://broker.example:8883";
  await form.url.fill(url);
  await form.hostAuth.check();
  await expect(form.hostAuth).toHaveAccessibleDescription(/TLS.*Host/);
  await form.ignoreRetained.check();
  await expect(form.ignoreRetained).toBeInViewport();
  await form.originTag.check();
  await expect(form.originTag).toHaveAccessibleDescription(/20 字节/);
  await expect(form.connect).toBeInViewport({ ratio: 1 });
  await verifyConnection(
    form,
    {
      url,
      ...topics,
      qos: 0,
      hostAuth: true,
      ignoreRetained: true,
      originTag: true,
    },
    info.outputPath("mqtt-narrow-zh.png"),
  );
});

test("narrow MQTT form blocks unsafe drafts and submits distinct TLS topics, QoS and will", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 680 });
  const form = await openMqtt(page);
  const alert = form.dialog.getByRole("alert");
  await form.url.fill("mqtt://broker.example:1883");
  await form.connect.click();
  await expect(alert).toContainText("Use mqtts://");
  const url = "mqtts://broker.example:8883";
  await form.url.fill(url);
  await form.publish.fill(topics.subscribeTopic);
  await form.connect.click();
  await expect(alert).toContainText("Use different topics");
  await form.publish.fill(topics.publishTopic);
  for (const topic of ["line/+/telemetry", "line/#"]) {
    await form.subscribe.fill(topic);
    await form.connect.click();
    await expect(alert).toContainText("Use different topics");
  }
  await form.subscribe.fill(topics.subscribeTopic);
  await form.ignoreRetained.check();
  await form.qos.click();
  await page.getByRole("option", { name: "2", exact: true }).click();
  const will = { willTopic: "line/1/status", willMessage: "offline" };
  await form.willTopic.fill(will.willTopic);
  await form.connect.click();
  await expect(alert).toContainText(
    "Enter both a will topic and a will message",
  );
  expect(await form.requests()).toEqual([]);
  await expect(form.willMessage).toBeFocused();
  await form.willMessage.fill(will.willMessage);
  await verifyConnection(
    form,
    { url, ...topics, qos: 2, ...will, ignoreRetained: true },
    info.outputPath("mqtt-narrow.png"),
  );
});

test("Enter in a will preserves lines and never opens MQTT before confirmation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const form = await openMqtt(page, "zh", {
    code: "DEVICE_BUSY",
    message: "Fixture device is busy",
    retryable: true,
  });
  const willTopic = "devices/status";
  await form.willTopic.fill(willTopic);
  const tooLong = "断".repeat(255) + "🔌";
  await form.willMessage.fill(tooLong);
  await form.connect.click();
  await expect(form.willMessage).toBeFocused();
  await expect(form.willMessage).toHaveValue(tooLong);
  await expect(form.dialog.getByRole("alert")).toContainText("256");
  await form.willMessage.fill("意外掉线");
  await form.willMessage.press("Enter");
  await form.willMessage.press("Enter");
  await form.willMessage.pressSequentially("  line=1");
  const willMessage = "意外掉线\n\n  line=1";
  await expect(form.willMessage).toHaveValue(willMessage);
  await expect(form.willMessage).toHaveAccessibleDescription(/14\/256/);
  expect(await form.requests()).toEqual([]);
  await expect(form.ignoreRetained).not.toBeChecked();
  await form.willMessage.press("Tab");
  const cancel = form.dialog.getByRole("button", {
    name: zhCN["common.cancel"],
    exact: true,
  });
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(form.connect).toBeFocused();
  try {
    await page.keyboard.down("Enter");
    await expect(form.dialog.getByRole("alert")).toHaveText(
      zhCN["nativeError.deviceBusy"],
    );
    await expect(form.connect).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(form.willMessage).toHaveValue(willMessage);
  const first = await form.requests();
  expect(first).toEqual([
    {
      deviceId: device.deviceId,
      params: expect.objectContaining({
        transportParams: {
          url: "mqtt://127.0.0.1:1883",
          ...topics,
          qos: 0,
          willTopic,
          willMessage,
        },
      }),
    },
  ]);
  expect(
    await form.dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await form.dialog.screenshot({ path: info.outputPath("mqtt-will-zh.png") });
  await expect(form.connect).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await expect(form.connect).toHaveAccessibleDescription(
    "mqtt://127.0.0.1:1883 · QoS 0",
  );
  await auditAccessibility(page, info, "mqtt-will-retry");
  await expect(form.dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 360, height: 300 });
  await expect(form.connect).toBeFocused();
  await expect(form.connect).toBeInViewport({ ratio: 1 });
  await expect(form.dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("mqtt-will-short.png") });
  await page.evaluate(() => window.workbenchFixture.clearConnectFailure());
  await page.keyboard.press("Enter");
  await expect(form.dialog).toBeHidden();
  expect(await form.requests()).toEqual([...first, ...first]);
});
