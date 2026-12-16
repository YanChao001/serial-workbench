import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { seedWorkbenchFixture } from "./workbench.fixture";

const hostId = "workbench-gui-host";
const actionId = "swb.market.http-push.post";

function receipt(outcome: "delivered" | "failed") {
  const delivered = outcome === "delivered";
  const bytes = Buffer.from(
    JSON.stringify({
      outcome,
      attempts: delivered ? 1 : 2,
      status: delivered ? 204 : 503,
      rxCount: 1,
      nextEventSeq: "3",
      hasMore: true,
    }),
  );
  return {
    fileRef: { kind: "plugin_result", id: "http-push-" + outcome, hostId },
    offset: "0",
    nextOffset: String(bytes.length),
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    atEnd: true,
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function openPush(page: Page, language: "zh" | "en") {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-http-push/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid HTTP push manifest");
  const action = manifest.contributes.actions.find(
    (entry) => entry.actionId === actionId,
  );
  if (!action) throw new Error("Missing HTTP push action");
  const archiveSha256 = "e".repeat(64);
  const verifiedSource = {
    source: "Workbench",
    keyId: "http-push-signing",
    publicKeySha256: "f".repeat(64),
  };
  await seedWorkbenchFixture(page, {
    language,
    existingSessionEpoch: "1",
    sidebarCollapsed: true,
    plugin: {
      initiallyInstalled: true,
      source: {
        ...verifiedSource,
        publicKey: [
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
          21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
        ],
        approved: true,
      },
      archive: {
        reference: { kind: "file", id: "http-push", hostId },
        name: "http-push.zip",
        length: "4096",
        mime: "application/zip",
      },
      installation: {
        manifest,
        archiveSha256,
        verifiedSource,
        enabled: true,
        executionTrust: {
          archiveSha256,
          permissions: manifest.permissions,
          verifiedSource,
        },
      },
    },
    framing: {
      action,
      dependencies: [
        { id: manifest.id, version: manifest.version, digest: archiveSha256 },
      ],
      page: receipt("delivered"),
    },
  });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: /HTTP Push/i }).click();
  return page.getByRole("region", {
    name: language === "en" ? "HTTP push" : "HTTP 推送",
  });
}

test("narrow Chinese push panel rejects an unapproved URL form before dispatch", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const panel = await openPush(page, "zh");
  const endpoint = panel.getByLabel("HTTP 接收地址");
  await endpoint.fill("http://127.0.0.1:8765/rx?debug=true");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByRole("checkbox")).toBeDisabled();
  await endpoint.fill("http://127.0.0.1:8765/rx");
  await expect(panel.getByRole("checkbox")).toBeEnabled();
  await expect(
    panel.getByRole("button", { name: "发送本批接收数据" }),
  ).toBeDisabled();
  expect(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
});

test("HTTP push requires consent per batch and advances only after delivery", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const first = panel.getByLabel("First event");
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  const pushes = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations
          .filter((call) => call.actionId === id)
          .map(({ target, params }) => ({ target, params: params as unknown })),
      actionId,
    );
  const url = "http://127.0.0.1:8765/rx";
  await panel.getByLabel("HTTP endpoint").fill(url);
  await first.fill("1");
  await panel.getByLabel("Retries").fill("1");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(await pushes()).toHaveLength(0);
  await consent.check();
  await first.fill("2");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await first.fill("1");
  await consent.check();
  await send.click();
  await expect(panel).toContainText("Next event 3");
  await expect(first).toHaveValue("3");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  const target = {
    kind: "session",
    hostId,
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  };
  expect(await pushes()).toEqual([
    { target, params: { url, startEventSeq: "1", retries: 1 } },
  ]);

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("failed"),
  );
  await consent.check();
  await send.click();
  await expect(panel).toContainText("HTTP 503");
  await expect(first).toHaveValue("3");
  await expect(send).toBeDisabled();
  expect(await pushes()).toEqual([
    { target, params: { url, startEventSeq: "1", retries: 1 } },
    { target, params: { url, startEventSeq: "3", retries: 1 } },
  ]);
});
