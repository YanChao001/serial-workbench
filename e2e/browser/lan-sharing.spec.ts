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

async function delaySharing(
  page: Page,
  mode: "change" | "failure" | "status" = "change",
) {
  await page.evaluate((mode) => {
    const key = mode === "status" ? "lanStatusGate" : "lanChangeGate";
    window.workbenchFixture[key] = new Promise<void>((resolve, reject) =>
      window.addEventListener(
        "release-sharing",
        () => (mode === "failure" ? reject({ code: "HOST_BUSY" }) : resolve()),
        { once: true },
      ),
    );
  }, mode);
}

async function leaveSharing(page: Page, name: string) {
  await page.evaluate(() => {
    location.hash = "#/";
  });
  const draft = page.getByRole("textbox", { name, exact: true });
  await draft.fill("keep local");
  return draft;
}

async function returnToSharing(page: Page) {
  await page.evaluate(() => {
    location.hash = "#/settings?focus=lanAccess";
  });
  await expect(page.locator("#settings-lan-access")).toBeVisible();
}

const peerForReview = { hostId: "office-pc", fingerprint: "b".repeat(64) };
const lanChanges = (page: Page) =>
  page.evaluate(() =>
    window.workbenchFixture.lanCommands
      .filter((c) => c.kind !== "status")
      .map((c) => c.kind),
  );

test("a cached LAN permission review never commits after leaving and returning", async ({
  page,
}) => {
  const { manage, panel, t } = await sharing(page, "zh");
  await manage.click();
  const invitation = panel.getByLabel(t["lanAccess.peer"]);
  await invitation.fill(JSON.stringify(peerForReview));
  const pair = panel.getByRole("button", {
    name: t["lanAccess.pair"],
    exact: true,
  });
  await delaySharing(page, "status");
  await pair.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.lanCommands.length))
    .toBe(2);
  await leaveSharing(page, t["workbench.draft"]);
  await returnToSharing(page);
  await expect(panel.getByText(t["lanAccess.notSubmitted"])).toBeVisible();
  await expect(pair).toBeEnabled();
  await release(page);
  expect(await lanChanges(page)).toEqual([]);
  await expect(pair).toBeEnabled();
  await expect(invitation).toHaveValue(JSON.stringify(peerForReview));
  await pair.click();
  await expect(
    panel.getByText(t["lanAccess.paired"], { exact: true }),
  ).toBeVisible();
  expect(await lanChanges(page)).toEqual(["setShares"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const outcome of ["pair", "unpair", "failure", "conflict"] as const) {
  test(`cached LAN permission results apply to the original computer (${outcome})`, async ({
    page,
  }, info) => {
    const { manage, panel, t } = await sharing(
      page,
      outcome === "pair" ? "en" : "zh",
    );
    const unpair = outcome === "unpair";
    if (unpair)
      await page.evaluate((peer) => {
        const f = window.workbenchFixture;
        f.setLanStatus({
          ...f.lanStatus(),
          peers: [
            {
              peer,
              version: { pairingId: "owner", revision: "1" },
              shares: [],
            },
          ],
        });
      }, peerForReview);
    await manage.click();
    const invitation = panel.getByLabel(t["lanAccess.peer"]);
    await invitation.fill(JSON.stringify(peerForReview));
    const pair = panel.getByRole("button", {
      name: t["lanAccess.pair"],
      exact: true,
    });
    const paired = panel.getByText(t["lanAccess.paired"], { exact: true });
    await delaySharing(page, outcome === "failure" ? "failure" : "change");
    if (unpair) {
      await panel
        .getByRole("button", { name: t["lanAccess.unpair"], exact: true })
        .click();
      await page
        .getByRole("button", {
          name: t["lanAccess.confirmUnpair"],
          exact: true,
        })
        .click();
    } else await pair.click();
    const expected = [unpair ? "unpair" : "setShares"];
    await expect.poll(() => lanChanges(page)).toEqual(expected);
    const draft = await leaveSharing(page, t["workbench.draft"]);
    const conflict = outcome === "conflict";
    if (conflict)
      await page.evaluate((peer) => {
        const f = window.workbenchFixture;
        f.setLanStatus({
          ...f.lanStatus(),
          peers: [
            {
              peer,
              version: { pairingId: "another-window", revision: "3" },
              shares: [],
            },
          ],
        });
      }, peerForReview);
    await release(page);
    await expect(draft).toBeFocused();
    expect(
      await page.evaluate(
        () => window.workbenchFixture.lanStatus().peers.length,
      ),
    ).toBe(outcome === "pair" || conflict ? 1 : 0);
    await returnToSharing(page);
    await expect(panel).toBeVisible();
    if (conflict) {
      await expect(
        page.getByText(t["lanAccess.pairingChanged"], { exact: true }),
      ).toHaveCount(1);
      await panel.getByRole("button", { name: t["lanAccess.retry"] }).click();
      await expect(invitation).toHaveValue("");
      await expect(
        panel.getByRole("button", {
          name: t["lanAccess.managePeer"].replace(
            "{name}",
            peerForReview.hostId,
          ),
        }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => window.workbenchFixture.lanStatus().peers[0]?.version,
        ),
      ).toEqual({ pairingId: "another-window", revision: "3" });
    } else if (unpair) {
      await expect(panel.getByText(t["lanAccess.unpaired"])).toBeFocused();
      await expect(invitation).toHaveValue("", { timeout: 2000 });
      await expect(paired).toHaveCount(0);
      await expect(panel).not.toContainText(peerForReview.hostId);
    } else if (outcome === "failure") {
      await expect(pair).toBeEnabled();
      const message = panel
        .getByRole("alert")
        .filter({ hasText: t["nativeError.hostBusy"] });
      await expect(message).toBeFocused({ timeout: 2000 });
      await expect(pair).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Tab");
      await expect(pair).toBeFocused();
      await expect(message).toBeInViewport({ ratio: 1 });
      await expect(invitation).toHaveValue(JSON.stringify(peerForReview));
    } else {
      await expect(paired).toBeVisible({ timeout: 2000 });
      await expect(
        panel.getByRole("button", { name: t["lanAccess.changePeer"] }),
      ).toBeFocused();
      await expect(pair).toHaveCount(0);
    }
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("receipt-" + outcome + ".png"),
    });
    expect(await lanChanges(page)).toEqual(expected);
    if (outcome === "failure") {
      await page.keyboard.press("Enter");
      await expect(paired).toBeVisible();
      await expect(panel.getByRole("alert")).toHaveCount(0);
      expect(await lanChanges(page)).toEqual(["setShares", "setShares"]);
    }
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      location.hash = "#/";
    });
    await expect(draft).toHaveValue("keep local");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const language of ["zh", "en"] as const) {
  test(`LAN listener rechecks the actual port on return (${language})`, async ({
    page,
  }, info) => {
    const { manage, panel, t, copy } = await sharing(page, language);
    const start = language === "zh";
    const original = "127.0.0.1:8022";
    const replacement = "127.0.0.1:9137";
    if (!start) {
      await page.setViewportSize({ width: 940, height: 680 });
      await page.evaluate((address) => {
        const f = window.workbenchFixture;
        f.setLanStatus({
          ...f.lanStatus(),
          listener: { kind: "listening", address },
        });
      }, original);
    }
    await manage.click();
    if (start) await panel.getByLabel(t["lanAccess.address"]).fill(original);
    await delaySharing(page);
    const changes = [start ? "enable" : "disable"];
    await panel
      .getByRole("button", {
        name: start ? t["lanAccess.start"] : t["lanAccess.stop"],
        exact: true,
      })
      .press("Enter");
    await expect.poll(() => lanChanges(page)).toEqual(changes);
    const draft = await leaveSharing(page, t["workbench.draft"]);
    await release(page);
    await page.evaluate((address) => {
      const f = window.workbenchFixture;
      f.setLanStatus({
        ...f.lanStatus(),
        listener: { kind: "listening", address },
      });
    }, replacement);
    await delaySharing(page, "status");
    await returnToSharing(page);
    await expect(panel).toBeVisible();
    await page.screenshot({
      path: info.outputPath("return-" + language + ".png"),
    });
    await expect(panel.getByText(t["lanAccess.loading"])).toBeVisible({
      timeout: 1800,
    });
    await expect(copy).toHaveCount(0);
    await expect(panel).not.toContainText(original);
    await page.keyboard.press("Enter");
    await release(page);
    await expect(panel.getByText(new RegExp("9137"))).toBeVisible();
    await expect(
      panel.getByRole("button", { name: t["lanAccess.stop"], exact: true }),
    ).toBeEnabled();
    await page.screenshot({
      path: info.outputPath("current-" + language + ".png"),
    });
    await copy.click();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
      .toEqual([expect.stringContaining(replacement)]);
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      location.hash = "#/";
    });
    await expect(draft).toHaveValue("keep local");
    expect(await lanChanges(page)).toEqual(changes);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("LAN listener hides obsolete actions after a lost reply and failed status", async ({
  page,
}, info) => {
  const { manage, panel, t, copy } = await sharing(page, "zh");
  await manage.click();
  const address = panel.getByLabel(t["lanAccess.address"]);
  await address.fill("127.0.0.1:8022");
  await delaySharing(page, "failure");
  const start = panel.getByRole("button", {
    name: t["lanAccess.start"],
    exact: true,
  });
  await start.press("Enter");
  await expect.poll(() => lanChanges(page)).toEqual(["enable"]);
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.setLanStatus({
      ...f.lanStatus(),
      listener: { kind: "listening", address: "127.0.0.1:8022" },
    });
    f.setLanStatus();
  });
  await release(page);
  const retry = panel.getByRole("button", { name: t["lanAccess.retry"] });
  await expect(retry).toBeFocused({ timeout: 1800 });
  await expect(panel.getByRole("alert")).toHaveText(t["lanAccess.readFailed"]);
  await page.screenshot({ path: info.outputPath("unknown.png") });
  await expect(start).toHaveCount(0);
  await expect(copy).toHaveCount(0);
  await page.evaluate(() =>
    window.workbenchFixture.setLanStatus(window.workbenchFixture.lanStatus()),
  );
  await retry.press("Enter");
  await expect(panel.getByText(/127\.0\.0\.1:8022/)).toBeFocused();
  expect(await lanChanges(page)).toEqual(["enable"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("accepted LAN listener changes settle while settings are cached", async ({
  page,
}) => {
  const { manage, panel, t } = await sharing(page, "zh");
  const address = panel.getByLabel(t["lanAccess.address"]);
  const stop = panel.getByRole("button", {
    name: t["lanAccess.stop"],
    exact: true,
  });
  await manage.click();
  await address.fill("127.0.0.1:8022");
  await delaySharing(page);
  await panel
    .getByRole("button", { name: t["lanAccess.start"], exact: true })
    .press("Enter");
  await expect(panel.getByText(t["lanAccess.starting"])).toBeVisible();
  const draft = await leaveSharing(page, t["workbench.draft"]);
  await release(page);
  await returnToSharing(page);
  await expect(stop).toBeEnabled();
  await expect(panel.getByText(/127\.0\.0\.1:8022/)).toBeVisible();
  await stop.press("Enter");
  await expect(address).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expect(draft).toHaveValue("keep local");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.lanCommands.map((c) => c.kind),
    ),
  ).toEqual(["status", "enable", "status", "disable"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("leaving during the first LAN read discards the old display and refreshes on reopen", async ({
  page,
}) => {
  const { manage, panel, t } = await sharing(page, "en");
  await delaySharing(page, "status");
  await manage.click();
  await expect(panel.getByText(t["lanAccess.loading"])).toBeVisible();
  await leaveSharing(page, t["workbench.draft"]);
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.setLanStatus({
      ...f.lanStatus(),
      listener: { kind: "listening", address: "127.0.0.1:8022" },
    });
  });
  await release(page);
  await returnToSharing(page);
  await expect(panel).toBeHidden({ timeout: 1800 });
  await manage.click();
  await expect(panel.getByText(/127\.0\.0\.1:8022/)).toBeVisible();
  await noWrites(page);
});

for (const language of ["zh", "en"] as const) {
  test(`LAN listener focus follows only the current action (${language})`, async ({
    page,
  }, info) => {
    const { manage, panel, t } = await sharing(page, language);
    if (language === "en")
      await page.setViewportSize({ width: 960, height: 730 });
    await manage.click();
    const address = panel.getByLabel(t["lanAccess.address"]);
    const start = panel.getByRole("button", {
      name: t["lanAccess.start"],
      exact: true,
    });
    const stop = panel.getByRole("button", {
      name: t["lanAccess.stop"],
      exact: true,
    });
    const close = panel.getByRole("button", {
      name: t["common.close"],
      exact: true,
    });
    const starting = panel.getByRole("button", {
      name: t["lanAccess.starting"],
      exact: true,
    });
    const stopping = panel.getByRole("button", {
      name: t["lanAccess.stopping"],
      exact: true,
    });
    const listening = panel.getByText(/127\.0\.0\.1:8022/);
    const calls = () =>
      page.evaluate(() =>
        window.workbenchFixture.lanCommands
          .filter((c) => c.kind !== "status")
          .map((c) => c.kind),
      );
    await address.fill("127.0.0.1:8022");
    await delaySharing(page);
    await start.press("Enter");
    await expect.poll(calls).toEqual(["enable"]);
    await expect(starting).toBeFocused({ timeout: 1600 });
    await expect(starting).toHaveAttribute("aria-busy", "true");
    await expect(starting).toBeDisabled();
    await expect(starting).toHaveCSS("opacity", "1");
    await page.screenshot({
      path: info.outputPath("starting-" + language + ".png"),
    });
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await release(page);
    await expect(listening).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(stop).toBeFocused();
    await delaySharing(page, "failure");
    await stop.press("Enter");
    await expect.poll(calls).toEqual(["enable", "disable"]);
    await expect(stopping).toHaveAttribute("aria-busy", "true");
    await expect(stopping).toBeDisabled();
    await expect(stopping).toBeFocused();
    await expect(stopping).toHaveCSS("opacity", "1");
    await release(page);
    await expect(stop).toBeEnabled();
    await expect(stop).toBeFocused();
    await expect(listening).toBeVisible();
    await delaySharing(page);
    await stop.press("Space");
    await expect.poll(calls).toEqual(["enable", "disable", "disable"]);
    if (language === "en") await close.focus();
    await release(page);
    await expect(address).toBeEnabled();
    await expect(language === "en" ? close : address).toBeFocused();
    await expect(address).toHaveValue("127.0.0.1:8022");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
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
  await expect(panel.getByRole("alert")).toHaveText(t["lanAccess.readFailed"]);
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
  await delaySharing(page, "status");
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
