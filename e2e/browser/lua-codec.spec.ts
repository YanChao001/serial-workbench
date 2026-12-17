import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { MessageChannel, Worker } from "node:worker_threads";
import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { openVerifiedFrame } from "./verified-frame.fixture";

for (const [language, extension, sensor] of [
  ["Lua", "lua", false],
  ["Python", "py", false],
  ["Lua", "lua", true],
  ["Python", "py", true],
] as const) {
  test(
    language +
      (sensor
        ? " decodes a sensor reading without transmitting"
        : " converts an explicitly selected RX frame in both directions without transmitting"),
    async ({ page }, info) => {
      const slug = language.toLowerCase();
      const id = slug + "-codec";
      const path = info.outputPath(id + ".zip");
      execFileSync(process.execPath, [
        "scripts/build-" + id + ".mjs",
        "packages/plugin-sdk/examples/reference-" +
          id +
          (sensor ? "/sensor." : "/codec.") +
          extension,
        path,
      ]);
      const archive = readFileSync(path);
      const archiveSha256 = createHash("sha256").update(archive).digest("hex");
      const zip = await JSZip.loadAsync(archive);
      const manifest: unknown = JSON.parse(
        await zip.file("manifest.json")!.async("string"),
      );
      if (!validateNodePackageManifest(manifest))
        throw new Error("Invalid " + language + " codec manifest");
      expect(manifest.id).toBe("swb.market." + id);
      expect(manifest.main).toBe("dist/main.mjs");
      const entry = info.outputPath("main.mjs");
      writeFileSync(entry, await zip.file(manifest.main)!.async("nodebuffer"));
      if (language === "Python")
        writeFileSync(
          info.outputPath("micropython.wasm"),
          await zip.file("dist/micropython.wasm")!.async("nodebuffer"),
        );
      const other = language === "Python" ? "Lua" : "Python";
      const otherManifest: unknown = JSON.parse(
        readFileSync(
          "packages/plugin-sdk/examples/reference-" +
            other.toLowerCase() +
            "-codec/manifest.json",
          "utf8",
        ),
      );
      if (!validateNodePackageManifest(otherManifest))
        throw new Error("Invalid second codec manifest");
      const hostId = "workbench-gui-host";
      const bytes = sensor
        ? Buffer.from("a5011efbe40ca9", "hex")
        : Buffer.from([0xaa, 0, 255, 128]);
      const { dialog, fileRef } = await openVerifiedFrame(page, [...bytes], {
        fixedOnly: true,
        additionalActions: otherManifest.contributes.actions,
        plugin: {
          initiallyInstalled: true,
          archive: {
            reference: { kind: "file", id, hostId },
            name: id + ".zip",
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
      const name = language + " codec";
      const toggle = dialog.getByRole("button", { name, exact: true });
      await toggle.click();
      const group = dialog.getByRole("group", { name, exact: true });
      if (language === "Python")
        await expect(group).toContainText("MicroPython");
      await expect(
        group.getByRole("button", { name: "Encode", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => window.workbenchFixture.hostQueries),
      ).not.toContain("node.packages.runtime");
      const cases = sensor
        ? ([["decode", "Decode", "2D 31 32 35 30 2C 33 33 30 30"]] as const)
        : ([
            ["decode", "Decode", "00 FF 80"],
            ["encode", "Encode", "AA AA 00 FF 80"],
          ] as const);
      for (const [direction, label, expected] of cases) {
        const { port1, port2 } = new MessageChannel();
        const worker = new Worker(entry, {
          workerData: { port: port2 },
          transferList: [port2],
        });
        try {
          port1.postMessage({ direction, bytes });
          const [report] = await once(port1, "message");
          expect(report).toEqual({
            status: "ok",
            bytesBase64: Buffer.from(
              expected.replaceAll(" ", ""),
              "hex",
            ).toString("base64"),
          });
          const body = Buffer.from(JSON.stringify(report));
          await page.evaluate(
            (result) => window.workbenchFixture.setFramingResult(result),
            {
              fileRef: { ...fileRef, id: "fixture-" + slug + "-" + direction },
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
        if (sensor)
          await expect(group.getByRole("status")).toContainText(
            "ASCII · -1250,3300",
          );
        else await expect(group.getByRole("status")).not.toContainText("ASCII");
        if (direction === "decode")
          await group.screenshot({
            path: info.outputPath(slug + "-decoded.png"),
          });
        await group.getByRole("button", { name: "Copy HEX" }).click();
        await expect
          .poll(() =>
            page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
          )
          .toBe(expected);
      }
      // Changing selection must not run the other codec or retain a copyable result.
      const otherName = other + " codec";
      await dialog
        .getByRole("button", { name: otherName, exact: true })
        .click();
      await expect(group).toHaveCount(0);
      const second = dialog.getByRole("group", {
        name: otherName,
        exact: true,
      });
      await expect(second).toBeVisible();
      await expect(second.getByRole("status")).toBeEmpty();
      await expect(
        second.getByRole("button", { name: "Copy HEX" }),
      ).toHaveCount(0);
      await toggle.click();
      await expect(second).toHaveCount(0);
      await expect(group.getByRole("status")).toBeEmpty();
      await expect(group.getByRole("button", { name: "Copy HEX" })).toHaveCount(
        0,
      );
      expect(
        await page.evaluate(
          (id) =>
            window.workbenchFixture.invocations.some(
              (call) => call.actionId === id,
            ),
          otherManifest.id + ".convert",
        ),
      ).toBe(false);
      const actionId = manifest.id + ".convert";
      const observed = await page.evaluate((id) => {
        const { invocations, sentBytes, hostQueries } = window.workbenchFixture;
        return {
          calls: invocations.filter((call) => call.actionId === id),
          sentBytes,
          hostQueries,
        };
      }, actionId);
      expect(observed.calls.map((call) => call.params.direction)).toEqual(
        cases.map(([direction]) => direction),
      );
      for (const call of observed.calls)
        expect(call.params.bytesBase64).toBe(bytes.toString("base64"));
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
      await toggle.click();
      await expect(group).toHaveCount(0);
    },
  );
}
