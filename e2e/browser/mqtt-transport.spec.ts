import { expect, test, type Page } from "@playwright/test";
import { device, networkCapabilities } from "./transport.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";

const topics = {
  subscribeTopic: "line/1/telemetry",
  publishTopic: "line/1/command",
};

async function openMqtt(page: Page) {
  await seedWorkbenchFixture(page, {
    device: {
      ...device,
      driver: "swb.market.mqtt",
      systemName: "swb.market.mqtt.connect",
      capabilities: networkCapabilities,
    },
    openedCapabilities: { ...networkCapabilities, semantics: "message" },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open MQTT", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "MQTT", exact: true });
  const field = (name: string) =>
    dialog.getByRole("textbox", { name, exact: true });
  const subscribe = field("Subscribe topic");
  const publish = field("Publish topic");
  await subscribe.fill(topics.subscribeTopic);
  await publish.fill(topics.publishTopic);
  return {
    dialog,
    url: field("Broker URL"),
    subscribe,
    publish,
    willTopic: field("Will topic"),
    willMessage: field("Will message"),
    qos: dialog.getByRole("combobox", { name: "QoS", exact: true }),
    connect: dialog.getByRole("button", { name: "Connect", exact: true }),
    requests: () =>
      page.evaluate(() => window.workbenchFixture.connectRequests),
  };
}

test("MQTT accepts loopback plaintext and omits an unused will", async ({
  page,
}) => {
  const form = await openMqtt(page);
  const url = "mqtt://127.0.0.1:1883";
  await form.url.fill(url);
  await expect(form.qos).toHaveText("0");
  await form.connect.click();
  await expect(form.dialog).toBeHidden();
  expect(await form.requests()).toEqual([
    {
      deviceId: device.deviceId,
      params: expect.objectContaining({
        transportParams: { url, ...topics, qos: 0 },
      }),
    },
  ]);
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
  await form.qos.click();
  await page.getByRole("option", { name: "2", exact: true }).click();
  const will = { willTopic: "line/1/status", willMessage: "offline" };
  await form.willTopic.fill(will.willTopic);
  await form.connect.click();
  await expect(alert).toContainText(
    "Enter both a will topic and a will message",
  );
  expect(await form.requests()).toEqual([]);
  await form.willMessage.fill(will.willMessage);
  expect(
    await form.dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await form.dialog.screenshot({ path: info.outputPath("mqtt-narrow.png") });
  await form.connect.click();
  await expect(form.dialog).toBeHidden();
  expect(await form.requests()).toEqual([
    {
      deviceId: device.deviceId,
      params: expect.objectContaining({
        transportParams: { url, ...topics, qos: 2, ...will },
      }),
    },
  ]);
});
