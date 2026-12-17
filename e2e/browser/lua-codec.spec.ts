import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { MessageChannel, Worker } from "node:worker_threads";
import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { openVerifiedFrame } from "./verified-frame.fixture";

test("Lua converts an explicitly selected RX frame in both directions without transmitting", async ({
  page,
}, info) => {
  const path = info.outputPath("lua-codec.zip");
  execFileSync(process.execPath, [
    "scripts/build-lua-codec.mjs",
    "packages/plugin-sdk/examples/reference-lua-codec/codec.lua",
    path,
  ]);
  const archive = readFileSync(path);
  const archiveSha256 = createHash("sha256").update(archive).digest("hex");
  const zip = await JSZip.loadAsync(archive);
  const manifest: unknown = JSON.parse(
    await zip.file("manifest.json")!.async("string"),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid Lua codec manifest");
  const entry = await zip.file(manifest.main)!.async("base64");
  const hostId = "workbench-gui-host";
  const bytes = Buffer.from([0xaa, 0, 255, 128]);
  const { dialog, fileRef } = await openVerifiedFrame(page, [...bytes], {
    fixedOnly: true,
    plugin: {
      initiallyInstalled: true,
      archive: {
        reference: { kind: "file", id: "lua-codec", hostId },
        name: "lua-codec.zip",
        length: String(archive.length),
        mime: "application/zip",
      },
      installation: {
        manifest,
        archiveSha256,
        enabled: true,
        verifiedSource: null,
        executionTrust: {
          archiveSha256,
          permissions: manifest.permissions,
          verifiedSource: null,
        },
      },
    },
  });
  await dialog.getByRole("button", { name: "Lua codec", exact: true }).click();
  const group = dialog.getByRole("group", { name: "Lua codec" });
  await expect(
    group.getByRole("button", { name: "Encode", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.hostQueries),
  ).not.toContain("node.packages.runtime");
  for (const [direction, label, expected] of [
    ["decode", "Decode", "00 FF 80"],
    ["encode", "Encode", "AA AA 00 FF 80"],
  ] as const) {
    const { port1, port2 } = new MessageChannel();
    const worker = new Worker(new URL("data:text/javascript;base64," + entry), {
      workerData: { port: port2 },
      transferList: [port2],
    });
    try {
      port1.postMessage({ direction, bytes });
      const [report] = await once(port1, "message");
      expect(report).toEqual({
        status: "ok",
        bytesBase64: Buffer.from(expected.replaceAll(" ", ""), "hex").toString(
          "base64",
        ),
      });
      const body = Buffer.from(JSON.stringify(report));
      await page.evaluate(
        (result) => window.workbenchFixture.setFramingResult(result),
        {
          fileRef: { ...fileRef, id: "fixture-lua-" + direction },
          offset: "0",
          nextOffset: String(body.length),
          totalBytes: String(body.length),
          bytesBase64: body.toString("base64"),
          fingerprint: createHash("sha256").update(body).digest("hex"),
          atEnd: true,
        },
      );
    } finally {
      port1.close();
      await worker.terminate();
    }
    await group.getByRole("button", { name: label, exact: true }).click();
    await expect(group.getByRole("status").locator("code")).toHaveText(
      expected,
    );
    await group.getByRole("button", { name: "Copy HEX" }).click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
      )
      .toBe(expected);
    if (direction === "decode")
      await group.screenshot({ path: info.outputPath("lua-decoded.png") });
  }
  const actionId = "swb.market.lua-codec.convert";
  const observed = await page.evaluate((id) => {
    const { invocations, sentBytes, hostQueries } = window.workbenchFixture;
    return {
      calls: invocations.filter((call) => call.actionId === id),
      sentBytes,
      hostQueries,
    };
  }, actionId);
  expect(observed.calls.map((call) => call.params.direction)).toEqual([
    "decode",
    "encode",
  ]);
  expect(observed.calls[1]?.params.bytesBase64).toBe(bytes.toString("base64"));
  expect(observed.calls[0]).toMatchObject({
    target: { kind: "host", hostId },
    params: { direction: "decode", bytesBase64: bytes.toString("base64") },
  });
  expect(observed.hostQueries).toContain("node.packages.runtime");
  expect(observed.sentBytes).toEqual([]);
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await dialog.getByRole("button", { name: "Lua codec", exact: true }).click();
  await expect(group).toHaveCount(0);
});
