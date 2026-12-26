import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { getLocale } from "../../src/i18n/registry";
import { createTranslator } from "../../src/i18n/translate";
import { register } from "../../packages/plugin-sdk/examples/reference-esp-backtrace/main";
import { runReadOnlyHandler } from "./read-only-handler";
import { seedWorkbenchFixture } from "./workbench.fixture";

const image = Buffer.from(
  readFileSync("scripts/fixtures/symbol-demo.base64", "utf8"),
  "base64",
);
const elfSha256 = createHash("sha256").update(image).digest("hex");
const frames = [
  { pc: "0x00001014", sp: "0x3ffb5030" },
  { pc: "0x00001040", sp: "0x3ffb5050" },
];
const trace =
  "Backtrace: " + frames.map(({ pc, sp }) => pc + ":" + sp).join(" ");
const hostId = "workbench-gui-host";

async function resultPage(actionId: string) {
  const result = await runReadOnlyHandler(register, "actions", {
    instanceEpoch: "1",
    actionId,
    target: { hostId, kind: "host", id: hostId },
    params: { elfSha256, trace },
    revealTarget: { pageId: "plugins" },
  });
  const bytes = Buffer.from(JSON.stringify(result));
  return {
    fileRef: {
      kind: "plugin_result",
      id: "trace-" + elfSha256.slice(0, 8),
      hostId,
    },
    offset: "0",
    nextOffset: String(bytes.length),
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    atEnd: true,
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
  };
}

for (const language of ["en", "zh"] as const) {
  test(`ESP backtrace resolves symbols locally and exports only verified program counters in ${language}`, async ({
    page,
  }, info) => {
    const manifest: unknown = JSON.parse(
      readFileSync(
        new URL(
          "../../packages/plugin-sdk/examples/reference-esp-backtrace/manifest.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    if (!validateNodePackageManifest(manifest))
      throw new Error("Invalid ESP manifest");
    const action = manifest.contributes.actions.find(
      ({ actionId }) => actionId === "swb.market.esp-backtrace.convert",
    );
    if (!action) throw new Error("Missing ESP conversion action");
    const archiveSha256 = "e".repeat(64);
    const verifiedSource = {
      source: "Workbench",
      keyId: "esp-signing",
      publicKeySha256: "f".repeat(64),
    };
    const t = createTranslator(getLocale(language).messages);
    await page.setViewportSize(
      language === "zh"
        ? { width: 390, height: 720 }
        : { width: 1200, height: 840 },
    );
    await seedWorkbenchFixture(page, {
      language,
      sidebarCollapsed: true,
      plugin: {
        initiallyInstalled: true,
        source: {
          ...verifiedSource,
          publicKey: [
            1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
            20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
          ],
          approved: true,
        },
        archive: {
          reference: { kind: "file", id: "esp-trace", hostId },
          name: "esp-backtrace.zip",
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
        page: await resultPage(action.actionId),
      },
    });
    await page.goto("./#/plugins");
    await page.getByRole("button", { name: /ESP Backtrace/i }).click();
    const panel = page.getByRole("region", { name: t("espTrace.title") });
    const digest = panel.getByRole("textbox", { name: t("espTrace.digest") });
    const input = panel.getByRole("textbox", { name: t("espTrace.trace") });
    const convert = panel.getByRole("button", { name: t("espTrace.convert") });
    await digest.fill(elfSha256);
    await input.fill(trace + "\n" + trace);
    await convert.click();
    await expect(panel.getByRole("alert")).toContainText(t("espTrace.invalid"));
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.map(({ actionId }) => actionId),
      ),
    ).not.toContain(action.actionId);
    await input.fill(trace);
    await convert.click();
    const table = panel.getByRole("table", { name: t("espTrace.trace") });
    for (const { pc, sp } of frames) {
      const row = table.getByRole("row").filter({ hasText: pc });
      await expect(row).toContainText(sp);
    }
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.map(({ actionId, params }) => ({
          actionId,
          params: params as unknown,
        })),
      ),
    ).toContainEqual({
      actionId: action.actionId,
      params: { elfSha256, trace },
    });
    expect(
      await digest.evaluate(
        (element: HTMLTextAreaElement) =>
          element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const invocations = () =>
      page.evaluate(() => window.workbenchFixture.invocations.length);
    const beforeDecode = await invocations();
    const elf = panel.getByLabel(t("symbols.elf"), { exact: true });
    const decode = panel.getByRole("button", { name: t("symbols.decode") });
    const symbols = panel.getByRole("table", { name: t("symbols.decode") });
    const rows = symbols.getByRole("row");
    await expect(decode).toBeDisabled();
    await expect(panel.locator('input[type="file"]')).toHaveCount(1);
    await expect(
      panel.getByRole("button", { name: t("symbols.record"), exact: true }),
    ).toHaveCount(0);
    async function selectElf(buffer: Buffer) {
      await elf.setInputFiles({
        name: "sample.elf",
        mimeType: "application/octet-stream",
        buffer,
      });
    }
    async function decodeSample() {
      await selectElf(image);
      await decode.focus();
      await page.keyboard.down("Enter");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(rows).toHaveCount(3, { timeout: 3000 });
      await expect(decode).toBeFocused();
      await expect(rows.nth(1)).toContainText("increment +0x14");
      await expect(rows.nth(1)).toContainText("symbol-demo.c:2");
      await expect(rows.nth(2)).toContainText("sample +0x14");
      await expect(rows.nth(2)).toContainText("symbol-demo.c:6");
    }
    await decodeSample();
    for (const region of [panel, symbols]) {
      expect(
        await region.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
    }
    await page.screenshot({
      path: info.outputPath("esp-backtrace-window.png"),
    });
    await panel.screenshot({ path: info.outputPath("esp-backtrace.png") });
    await selectElf(Buffer.concat([image, Buffer.from([1])]));
    await expect(symbols).toHaveCount(0);
    await decode.click();
    await expect(panel.getByRole("alert")).toContainText(t("symbols.mismatch"));
    await expect(symbols).toHaveCount(0);
    await expect(table).toBeVisible();
    await decodeSample();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    expect(await invocations()).toBe(beforeDecode);
    expect(
      await page.evaluate(() => window.workbenchFixture.savedTextExports),
    ).toEqual([]);
    await panel.getByRole("button", { name: t("espTrace.save") }).click();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.savedTextExports))
      .toEqual([
        {
          name: "esp-backtrace.txt",
          content: elfSha256 + "\n0x00001014\n0x00001040\n",
        },
      ]);

    await digest.fill("0".repeat(64));
    await expect(table).toHaveCount(0);
    await expect(symbols).toHaveCount(0);
    await expect(decode).toHaveCount(0);
    await convert.click();
    await expect(panel.getByRole("alert")).toBeVisible();
    await expect(table).toHaveCount(0);
    await expect(symbols).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.savedTextExports),
    ).toHaveLength(1);
  });
}
