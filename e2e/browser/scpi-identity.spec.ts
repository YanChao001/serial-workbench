/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { pasteLines } from "./automation-hex";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { register } from "../../packages/plugin-sdk/examples/reference-scpi-identity/main";
import { runReadOnlyHandler } from "./read-only-handler";
import { session } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { seedWorkbenchFixture } from "./workbench.fixture";

for (const { command, prefix, suffix, labels, expected } of [
  {
    command: "*IDN?\n",
    prefix: "Acme,DMM,SN-",
    suffix: "007,V2\r\n",
    labels: ["Acme", "DMM", "V2"],
    expected: "SN-007",
  },
  {
    command: "MEAS:VOLT:DC?\r\n",
    prefix: "+5.000",
    suffix: "12E+00\r\n",
    labels: ["DC voltage"],
    expected: "+5.00012E+00 V",
  },
  {
    command: ":MEASure:CURRent:DC?\n",
    prefix: "-3.32E",
    suffix: "-03\n",
    labels: ["DC current"],
    expected: "-3.32E-03 A",
  },
])
  test(
    "SCPI diagnostics inspect recorded " +
      command.trim() +
      " without transmitting",
    async ({ page }, info) => {
      const manifest: unknown = JSON.parse(
        readFileSync(
          new URL(
            "../../packages/plugin-sdk/examples/reference-scpi-identity/manifest.json",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      if (!validateNodePackageManifest(manifest))
        throw new Error("Invalid SCPI identity manifest");
      const identity = command === "*IDN?\n";
      const title = identity ? "SCPI identification" : "SCPI DC measurement";
      const actionId = identity
        ? "swb.market.scpi-identity.inspect"
        : "swb.market.scpi-identity.measure";
      const action = manifest.contributes.actions.find(
        (spec) => spec.actionId === actionId,
      );
      if (!action) throw new Error("Missing SCPI action");

      const hostId = "workbench-gui-host";
      const { sessionId, sessionEpoch, configurationRevision } = session();
      const source = {
        hostId,
        instanceEpoch: "1",
        sessionId,
        sessionEpoch,
        configurationRevision,
        time: {
          clockId: "clock",
          sourceMonoNs: "1",
          receivedWallTime: "2026-11-09T00:00:00Z",
          precision: {
            source: "host_read",
            resolutionNs: "1",
            syncMethod: "none",
          },
        },
      } as const;
      function bytes(text: string, offset = 0) {
        return {
          byteStart: String(offset),
          byteEnd: String(offset + text.length),
          bytesBase64: Buffer.from(text).toString("base64"),
        };
      }
      const tx = bytes(command);
      const exchange = [
        {
          ...source,
          eventSeq: "8",
          kind: "tx" as const,
          payload: {
            ...tx,
            sessionId,
            sessionEpoch,
            operationId: "query",
            outcome: "accepted" as const,
            acceptedRanges: [{ start: "0", end: tx.byteEnd }],
            unknownRanges: [],
            peerAcknowledged: false as const,
          },
        },
        {
          ...source,
          eventSeq: "9",
          kind: "rx" as const,
          payload: bytes(prefix),
        },
        {
          ...source,
          eventSeq: "10",
          kind: "rx" as const,
          payload: bytes(suffix, prefix.length),
        },
      ];
      const report = await runReadOnlyHandler(
        register,
        "actions",
        {
          actionId,
          instanceEpoch: "1",
          target: {
            hostId,
            kind: "session",
            id: sessionId,
            sessionId,
            sessionEpoch,
          },
          params: { startEventSeq: "8", configurationRevision },
          revealTarget: { pageId: "workbench" },
        },
        async ({ startEventSeq }) => {
          expect(startEventSeq).toBe("8");
          return {
            events: [...exchange],
            nextEventSeq: "11",
            hasMore: false,
          };
        },
      );
      expect(report).toMatchObject({ firstRxSeq: "9", lastRxSeq: "10" });
      const body = Buffer.from(JSON.stringify(report));
      await page.setViewportSize({ width: identity ? 880 : 440, height: 600 });
      await seedWorkbenchFixture(page, {
        language: "en",
        sidebarCollapsed: !identity,
        framing: {
          action,
          page: {
            fileRef: {
              hostId,
              kind: "plugin_result",
              id: "scpi-reply",
              revision: "1",
            },
            offset: "0",
            nextOffset: String(body.length),
            totalBytes: String(body.length),
            bytesBase64: body.toString("base64"),
            fingerprint: createHash("sha256").update(body).digest("hex"),
            atEnd: true,
          },
        },
      });
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBe(1);
      const name = en["workbench.tools.diagnostics"];
      await page
        .getByRole("button", { name: en["workbench.tools.more"], exact: true })
        .press("Enter");
      await page.getByRole("menuitem", { name, exact: true }).press("Enter");
      const dialog = page.getByRole("dialog", { name, exact: true });
      await dialog.getByText(title, { exact: true }).click();
      const query = dialog.getByRole("textbox", { name: "Query TX event" });
      const latest = dialog.getByRole("button", {
        name: "Latest matching query",
      });
      const tooLong = "184467440737095516151";
      const read = dialog.getByRole("button", { name: "Read reply" });
      await query.focus();
      await page.keyboard.insertText(tooLong);
      await dialog
        .getByText(title, { exact: true })
        .locator("..")
        .screenshot({ path: info.outputPath("query-limit.png") });
      await expect(query).toHaveValue(tooLong);
      await expect(query).toHaveAccessibleDescription(
        en["workbench.eventInvalid"],
      );
      await expect(read).toBeDisabled();
      await pasteLines(query, "1\n8");
      await expect(query).toHaveValue("1 8");
      await expect(read).toBeDisabled();
      await query.fill("08");
      await expect(read).toBeDisabled();
      await query.fill("99");
      await latest.click();
      await expect(query).toHaveValue("");
      await expect(
        dialog.getByText(en["workbench.scpi.noQuery"]),
      ).toBeVisible();
      const events = [
        ...exchange.map((event) => ({ kind: "source", event })),
        ...[identity ? "MEAS:VOLT:DC?\n" : "*IDN?\n", "STATUS?\n"].map(
          (text, index) => ({
            kind: "source",
            event: {
              ...source,
              eventSeq: String(11 + index),
              kind: "tx",
              payload: {
                ...bytes(text),
                sessionId,
                sessionEpoch,
                operationId: "query-" + index,
                outcome: "accepted",
                acceptedRanges: [{ start: "0", end: String(text.length) }],
                unknownRanges: [],
                peerAcknowledged: false,
              },
            },
          }),
        ),
      ];
      await page.evaluate(
        (items: unknown[]) => window.workbenchFixture.emitRaw(items),
        events,
      );
      await expect(async () => {
        await latest.click();
        await expect(query).toHaveValue("8", { timeout: 500 });
      }).toPass({ timeout: 5000 });
      await expect(read).toBeEnabled();
      await query.dispatchEvent("compositionstart", { data: "" });
      await query.press("Enter");
      await query.dispatchEvent("compositionend", { data: "" });
      await page.keyboard.down("Enter");
      try {
        await expect(dialog.getByText(expected, { exact: true })).toBeVisible();
        await page.keyboard.down("Enter");
      } finally {
        await page.keyboard.up("Enter");
      }
      for (const value of [...labels, expected])
        await expect(dialog.getByText(value, { exact: true })).toBeVisible();
      await expect(dialog.getByText(/RX #9\u2013#10/)).toBeVisible();
      expect(
        await dialog.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await dialog
        .getByText(title, { exact: true })
        .locator("..")
        .screenshot({ path: info.outputPath("scpi-reply.png") });
      await query.fill("11");
      await expect(dialog.getByText(expected, { exact: true })).toHaveCount(0);
      const result = await page.evaluate(
        (id) => ({
          calls: window.workbenchFixture.invocations
            .filter((entry) => entry.actionId === id)
            .map(({ target, params }) => ({ target, params })),
          sent: window.workbenchFixture.sentBytes,
        }),
        actionId,
      );
      expect(result).toEqual({
        calls: [
          {
            target: {
              hostId,
              kind: "session",
              id: sessionId,
              sessionId,
              sessionEpoch,
            },
            params: { startEventSeq: "8", configurationRevision },
          },
        ],
        sent: [],
      });
      await query.fill("8");
      await dialog.getByRole("button", { name: "Read reply" }).click();
      await expect(dialog.getByText(expected, { exact: true })).toBeVisible();
      expect(
        await page.evaluate(() => {
          const host = window.workbenchFixture;
          host.deniedRawSessions.push("session");
          return host.endRaw(
            {
              code: "PERMISSION_DENIED",
              message: "Read access revoked",
              retryable: false,
            },
            "session",
          );
        }),
      ).toBe(1);
      await expect(dialog.getByText(expected, { exact: true })).toHaveCount(0);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
      await expect(dialog.getByText(title, { exact: true })).toHaveCount(0);
    },
  );
