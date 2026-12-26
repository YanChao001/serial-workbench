/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { register } from "../../packages/plugin-sdk/examples/reference-at-state/main";
import { session } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { runReadOnlyHandler } from "./read-only-handler";
import { seedWorkbenchFixture } from "./workbench.fixture";

for (const failed of [false, true])
  test(
    failed
      ? "distinguish an ambiguous AT event from a final error without showing details"
      : "replay a recorded AT exchange by line without sending or repeating the query",
    async ({ page }, info) => {
      const manifest: unknown = JSON.parse(
        readFileSync(
          new URL(
            "../../packages/plugin-sdk/examples/reference-at-state/manifest.json",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      if (!validateNodePackageManifest(manifest))
        throw new Error("Invalid AT state manifest");
      const actionId = "swb.market.at-state.inspect";
      const action = manifest.contributes.actions.find(
        (spec) => spec.actionId === actionId,
      );
      if (!action) throw new Error("Missing AT replay action");
      const hostId = "workbench-gui-host";
      const { sessionId, sessionEpoch, configurationRevision } = session();
      const target = {
        hostId,
        kind: "session",
        id: sessionId,
        sessionId,
        sessionEpoch,
      } as const;
      const params = { startEventSeq: "1", configurationRevision };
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
      const command = bytes("AT+CREG?\r\n");
      const prefix = failed ? "NO CARRIER\r\n+CRE" : "RING\r\n+CRE";
      const final = failed ? "+CME ERROR: private detail" : "OK";
      const tx = {
        ...source,
        eventSeq: "1",
        kind: "tx" as const,
        payload: {
          ...command,
          sessionId,
          sessionEpoch,
          operationId: "at-query",
          outcome: "accepted" as const,
          acceptedRanges: [{ start: "0", end: command.byteEnd }],
          unknownRanges: [],
          peerAcknowledged: false as const,
        },
      };
      const report = await runReadOnlyHandler(
        register,
        "actions",
        {
          actionId,
          instanceEpoch: "1",
          target,
          params,
          revealTarget: { pageId: "workbench" },
        },
        async ({ startEventSeq }) => {
          expect(startEventSeq).toBe("1");
          return {
            events: [
              tx,
              { ...source, eventSeq: "2", kind: "rx", payload: bytes(prefix) },
              {
                ...source,
                eventSeq: "3",
                kind: "rx",
                payload: bytes(`G: 2,1\r\n${final}\r\n`, prefix.length),
              },
            ],
            nextEventSeq: "4",
            hasMore: false,
          };
        },
      );
      expect(report).toMatchObject({
        outcome: "trace",
        steps: [
          failed
            ? { line: 1, kind: "ambiguous", state: "uncertain" }
            : { line: 1, kind: "urc", state: "waiting" },
          {
            line: 2,
            kind: "response",
            firstRxSeq: "2",
            lastRxSeq: "3",
            state: "waiting",
          },
          { line: 3, kind: "result", state: failed ? "error" : "complete" },
        ],
      });
      const body = Buffer.from(JSON.stringify(report));
      await page.setViewportSize({ width: 440, height: 720 });
      await seedWorkbenchFixture(page, {
        language: "en",
        theme: failed ? "dark" : "light",
        sidebarCollapsed: true,
        framing: {
          action,
          page: {
            fileRef: {
              hostId,
              kind: "plugin_result",
              id: "at-reply",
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
      const summary = dialog.getByText("AT state replay", { exact: true });
      await summary.click();
      const query = dialog.getByRole("textbox", { name: "Query TX event" });
      const read = dialog.getByRole("button", { name: "Read reply" });
      const latest = dialog.getByRole("button", { name: "Latest accepted TX" });
      await query.fill("99");
      await latest.click();
      await expect(
        dialog.getByText(en["workbench.scpi.missing"]),
      ).toBeVisible();
      await summary
        .locator("..")
        .screenshot({ path: info.outputPath("at-missing.png") });
      await expect(query).toHaveValue("");
      await expect(query).toHaveAccessibleDescription(
        en["workbench.scpi.missing"],
      );
      await expect(read).toBeDisabled();
      await page.evaluate(
        (event) => window.workbenchFixture.emitRaw([{ kind: "source", event }]),
        tx,
      );
      await expect(async () => {
        await latest.click();
        await expect(query).toHaveValue("1", { timeout: 500 });
      }).toPass({ timeout: 5000 });
      await expect(query).not.toHaveAttribute("aria-describedby");
      await read.click();
      const trace = dialog.getByRole("region", {
        name: "AT state transitions",
      });
      const previous = trace.getByRole("button", { name: "Previous event" });
      const next = trace.getByRole("button", { name: "Next event" });
      const current = trace.locator('button[aria-current="step"]');
      await expect(current).toContainText("Line 3");
      await expect(trace.getByRole("status").locator("strong")).toHaveText(
        failed ? "Error" : "Complete",
      );
      await expect(trace).not.toContainText("private detail");
      await expect(next).toBeDisabled();
      await previous.press("Enter");
      await expect(current).toContainText("Line 2");
      await expect(trace.getByRole("status").locator("strong")).toHaveText(
        "Waiting",
      );
      await expect(trace.locator('[aria-current="step"]')).toHaveCount(1);
      await page.mouse.move(1, 1);
      const inactive = trace.locator("li button:not([aria-current])");
      await expect(inactive).toHaveCount(2);
      await expect
        .poll(() =>
          inactive.evaluateAll((rows) =>
            rows.every(
              (row) =>
                getComputedStyle(row).backgroundColor === "rgba(0, 0, 0, 0)",
            ),
          ),
        )
        .toBe(true);
      await expect(current).not.toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
      await trace.screenshot({ path: info.outputPath("at-state-replay.png") });
      for (const box of [trace, dialog])
        expect(
          await box.evaluate(
            (element) => element.scrollWidth - element.clientWidth,
          ),
        ).toBeLessThanOrEqual(1);
      await trace.getByRole("button", { name: /Line 1/ }).click();
      await expect(previous).toBeDisabled();
      await expect(trace.getByRole("status").locator("strong")).toHaveText(
        failed ? "Uncertain" : "Waiting",
      );
      await next.click();
      await expect(current).toContainText("Line 2");
      await expect(current).toHaveAttribute("tabindex", "0");
      await next.press("Tab");
      await expect(current).toBeFocused();
      await current.press("End");
      await expect(current).toContainText("Line 3");
      await expect(current).toBeFocused();
      await current.press("Home");
      await expect(current).toContainText("Line 1");
      await current.press("ArrowDown");
      await expect(current).toContainText("Line 2");
      await current.press("ArrowUp");
      await expect(current).toContainText("Line 1");
      await expect(current).toBeFocused();
      await summary
        .locator("..")
        .evaluate((node) => node.scrollIntoView({ block: "center" }));
      await summary
        .locator("..")
        .screenshot({ path: info.outputPath("at-navigation.png") });
      await query.fill("0");
      await expect(query).toHaveAccessibleDescription(
        en["workbench.eventInvalid"],
      );
      await expect(read).toBeDisabled();
      await expect(trace).toHaveCount(0);
      await query.fill("4");
      await expect(trace).toHaveCount(0);
      expect(
        await page.evaluate(
          (id) => ({
            calls: window.workbenchFixture.invocations
              .filter((entry) => entry.actionId === id)
              .map(({ target, params }) => ({ target, params })),
            sent: window.workbenchFixture.sentBytes,
          }),
          actionId,
        ),
      ).toEqual({ calls: [{ target, params }], sent: [] });
      await query.fill("1");
      await read.click();
      await expect(trace).toBeVisible();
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
      await expect(trace).toHaveCount(0);
      await expect(summary).toHaveCount(0);
    },
  );
