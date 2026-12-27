import { pasteLines } from "./automation-hex";
import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";

async function sharing(page: Page, language: "zh" | "en") {
  await page.setViewportSize({ width: 320, height: 420 });
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "zh" ? "light" : "dark",
    motion: "reduced",
    sharedSettings: { fontSize: "lg" },
  });
  await page.goto("./#/settings?focus=lanAccess");
  const t = language === "en" ? en : zhCN;
  const manage = page.getByRole("button", {
    name: t["lanAccess.manage"],
    exact: true,
  });
  await expect(manage).toBeEnabled();
  const panel = page.getByRole("dialog", {
    name: t["lanAccess.title"],
    exact: true,
  });
  const copy = panel.getByRole("button", {
    name: t["lanAccess.copy"],
    exact: true,
  });
  return { t, manage, panel, copy };
}

async function release(page: Page) {
  await page.evaluate(async () => {
    window.dispatchEvent(new Event("release-sharing"));
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
}

async function noWrites(page: Page) {
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.lanCommands.filter((c) => c.kind !== "status"),
    ),
  ).toEqual([]);
}

test("LAN sharing validates the full peer and listen address", async ({
  page,
}, info) => {
  const { t, manage, panel } = await sharing(page, "zh");
  await manage.click();
  const peer = panel.getByLabel(t["lanAccess.peer"]);
  const address = panel.getByLabel(t["lanAccess.address"]);
  const allow = panel.getByRole("button", {
    name: t["lanAccess.start"],
    exact: true,
  });
  const payload = { hostId: "shared-computer", fingerprint: "c".repeat(64) };
  await peer.focus();
  await page.keyboard.insertText(JSON.stringify(payload).padEnd(768) + "!");
  await expect(peer).toHaveAttribute("aria-invalid", "true");
  await expect(peer).toHaveAttribute("type", "password");
  await peer.fill(JSON.stringify(payload));
  await expect(panel.getByText(payload.hostId, { exact: true })).toBeVisible();
  await expect(panel).not.toContainText(payload.fingerprint);
  await peer.fill("");
  await pasteLines(address, "127.0.0.1:80\n22");
  await expect(address).toHaveValue("127.0.0.1:80 22");
  await expect(allow).toBeDisabled();
  await address.fill("[fe80::1]:0");
  await expect(address).toHaveAccessibleDescription(
    t["lanAccess.scopeRequired"],
  );
  await address.focus();
  await page.screenshot({ path: info.outputPath("lan-listen.png") });
  expect(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await address.fill("[::]:0");
  await expect(allow).toBeEnabled();
  await noWrites(page);
});

for (const language of ["en", "zh"] as const) {
  test(`LAN clipboard replies stay with their dialog in ${language}`, async ({
    page,
  }, info) => {
    const { manage, panel, t, copy } = await sharing(page, language);
    await manage.click();
    await expect(copy).toBeVisible();
    await page.screenshot({
      path: info.outputPath("invite-" + language + ".png"),
    });
    expect(
      await panel.evaluate((p) => p.scrollWidth - p.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.evaluate((fail) => {
      window.workbenchFixture.clipboardGate = new Promise<void>(
        (resolve, reject) => {
          window.addEventListener(
            "release-sharing",
            () => (fail ? reject({ code: "HOST_BUSY" }) : resolve()),
            { once: true },
          );
        },
      );
    }, language === "zh");
    await copy.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.copiedLanInfo.length),
      )
      .toBe(1);
    await expect(copy).toHaveAttribute("aria-busy", "true");
    await expect(copy).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(manage).toBeFocused();
    await manage.click();
    await expect(copy).toBeEnabled();
    await release(page);
    expect(await page.getByText(t["lanAccess.copied"]).count()).toBe(0);
    await expect(panel.getByRole("alert")).toHaveCount(0);
    expect(await page.locator("[data-sonner-toast]").count()).toBe(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.copiedLanInfo.length),
    ).toBe(1);
    await copy.click();
    await expect(panel.getByText(t["lanAccess.copied"])).toBeVisible();
    await noWrites(page);
  });
}

test("LAN initial read failure explains reload and restores keyboard focus", async ({
  page,
}, info) => {
  const { manage, panel, t } = await sharing(page, "en");
  await page.evaluate(() => window.workbenchFixture.setLanStatus());
  await manage.click();
  const reload = panel.getByRole("button", { name: t["lanAccess.retry"] });
  await expect(reload).toBeEnabled();
  await page.screenshot({ path: info.outputPath("read-error.png") });
  await expect(panel.getByRole("alert")).toBeVisible();
  await page.evaluate(() =>
    window.workbenchFixture.setLanStatus(window.workbenchFixture.lanStatus()),
  );
  await reload.press("Enter");
  await expect(panel.getByLabel(t["lanAccess.address"])).toBeFocused();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await noWrites(page);
});

test("LAN initial read can be dismissed without letting an old reply replace a new visit", async ({
  page,
}) => {
  const { manage, panel, copy, t } = await sharing(page, "zh");
  await page.evaluate(() => {
    window.workbenchFixture.lanStatusGate = new Promise<void>((resolve) =>
      window.addEventListener("release-sharing", () => resolve(), {
        once: true,
      }),
    );
  });
  await manage.click();
  await expect(panel.getByText(t["lanAccess.loading"])).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(manage).toBeFocused();
  await page.evaluate(() =>
    window.workbenchFixture.setLanStatus({
      ...window.workbenchFixture.lanStatus(),
      listener: { kind: "listening", address: "127.0.0.1:8022" },
    }),
  );
  await manage.click();
  await expect(copy).toBeEnabled();
  await release(page);
  await expect(panel.getByText(/127\.0\.0\.1:8022/)).toBeVisible();
  await noWrites(page);
});

for (const language of ["zh", "en"] as const) {
  test(`LAN unpair reviews a saved computer without an open port in ${language}`, async ({
    page,
  }, info) => {
    const { t, panel, manage } = await sharing(page, language);
    const peer = {
      hostId: "bench-" + "M".repeat(104) + "-A",
      fingerprint: "e".repeat(64),
    };
    const other = {
      hostId: peer.hostId.slice(0, -1) + "B",
      fingerprint: "f".repeat(64),
    };
    const version = { pairingId: "owner-a", revision: "5" };
    await page.evaluate(
      ({ peer, other, version }) => {
        const state = window.workbenchFixture.lanStatus();
        window.workbenchFixture.setLanStatus({
          ...state,
          peers: [
            {
              peer,
              version,
              shares: [
                {
                  target: {
                    hostId: state.localPeer.hostId,
                    kind: "capture",
                    id: "capture-01",
                  },
                  access: "readOnly",
                  captureRevision: "1",
                },
              ],
            },
            {
              peer: other,
              version: { pairingId: "owner-b", revision: "1" },
              shares: [],
            },
          ],
        });
      },
      { peer, other, version },
    );
    await manage.click();
    const paste = panel.getByLabel(t["lanAccess.peer"]);
    await expect(paste).toBeVisible();
    const edit = (name: string) =>
      panel.getByRole("button", {
        name: t["lanAccess.managePeer"].replace("{name}", name),
        exact: true,
      });
    await edit(other.hostId).scrollIntoViewIfNeeded();
    await expect(edit(other.hostId)).toBeInViewport({ ratio: 1 });
    await expect(panel).not.toContainText(peer.fingerprint);
    await expect(panel).not.toContainText(other.fingerprint);
    expect(
      await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: info.outputPath("computers-" + language + ".png"),
    });
    await expect(edit(other.hostId)).toHaveCount(1);
    await edit(peer.hostId).click();
    const unpair = panel.getByRole("button", {
      name: t["lanAccess.unpair"],
      exact: true,
    });
    await unpair.focus();
    await page.keyboard.down("Enter");
    const review = page.getByRole("dialog", {
      name: t["lanAccess.unpairTitle"],
    });
    const cancel = review.getByRole("button", { name: t["common.cancel"] });
    const confirm = review.getByRole("button", {
      name: t["lanAccess.confirmUnpair"],
    });
    await expect(cancel).toBeFocused();
    await expect(review.getByText(peer.hostId, { exact: true })).toBeInViewport(
      { ratio: 1 },
    );
    await expect(review.getByText(t["lanAccess.unpairImpact"])).toBeInViewport({
      ratio: 1,
    });
    await expect(review).not.toContainText(other.hostId);
    await expect(review).not.toContainText(peer.fingerprint);
    await expect(confirm).toBeInViewport({ ratio: 1 });
    expect(
      await review.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: info.outputPath("review-" + language + ".png"),
    });
    await confirm.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(review).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(unpair).toBeFocused();
    await noWrites(page);
    await unpair.click();
    await confirm.press("Enter");
    await expect(paste).toBeFocused();
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.lanCommands.filter((c) => c.kind !== "status"),
      ),
    ).toEqual([{ kind: "unpair", peer, expected: version }]);
    await expect(edit(other.hostId)).toBeVisible();
    await expect(edit(peer.hostId)).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("LAN unpair cannot discard a pairing with the first press", async ({
  page,
}) => {
  const { manage, t, panel } = await sharing(page, "en");
  const peer = { hostId: "no-open-port", fingerprint: "e".repeat(64) };
  await page.evaluate((peer) => {
    const state = window.workbenchFixture.lanStatus();
    window.workbenchFixture.setLanStatus({
      ...state,
      peers: [
        { peer, version: { pairingId: "paired", revision: "1" }, shares: [] },
      ],
    });
  }, peer);
  await manage.click();
  await panel.getByLabel(t["lanAccess.peer"]).fill(JSON.stringify(peer));
  const remove = panel.getByRole("button", {
    name: t["lanAccess.unpair"],
    exact: true,
  });
  await remove.click();
  await noWrites(page);
  await page
    .getByRole("button", { name: t["common.cancel"], exact: true })
    .click();
  await expect(remove).toBeFocused();
  await noWrites(page);
});
