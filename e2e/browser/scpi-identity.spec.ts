import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { register } from "../../packages/plugin-sdk/examples/reference-scpi-identity/main";
import { runReadOnlyHandler } from "./read-only-handler";
import { session } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("SCPI diagnostics inspect one recorded query without transmitting", async ({
  page,
}) => {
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
  const actionId = "swb.market.scpi-identity.inspect";
  const action = manifest.contributes.actions.find(
    (spec) => spec.actionId === actionId,
  );
  if (!action) throw new Error("Missing SCPI identity action");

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
      precision: { source: "host_read", resolutionNs: "1", syncMethod: "none" },
    },
  } as const;
  function bytes(text: string, offset = 0) {
    return {
      byteStart: String(offset),
      byteEnd: String(offset + text.length),
      bytesBase64: Buffer.from(text).toString("base64"),
    };
  }
  const prefix = "Acme,DMM,SN-";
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
        events: [
          {
            ...source,
            eventSeq: "8",
            kind: "tx",
            payload: {
              ...bytes("*IDN?\n"),
              sessionId,
              sessionEpoch,
              operationId: "identify",
              outcome: "accepted",
              acceptedRanges: [{ start: "0", end: "6" }],
              unknownRanges: [],
              peerAcknowledged: false,
            },
          },
          { ...source, eventSeq: "9", kind: "rx", payload: bytes(prefix) },
          {
            ...source,
            eventSeq: "10",
            kind: "rx",
            payload: bytes("007,V2\r\n", prefix.length),
          },
        ],
        nextEventSeq: "11",
        hasMore: false,
      };
    },
  );
  const body = Buffer.from(JSON.stringify(report));
  await page.setViewportSize({ width: 880, height: 600 });
  await seedWorkbenchFixture(page, {
    language: "en",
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
  await dialog.getByText("SCPI identification", { exact: true }).click();
  const query = dialog.getByRole("textbox", { name: "Query TX event" });
  await query.fill("8");
  await dialog.getByRole("button", { name: "Read reply" }).click();
  for (const value of ["Acme", "DMM", "SN-007", "V2"])
    await expect(dialog.getByText(value, { exact: true })).toBeVisible();
  await query.fill("11");
  await expect(dialog.getByText("SN-007", { exact: true })).toHaveCount(0);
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
  await expect(dialog.getByText("SN-007", { exact: true })).toBeVisible();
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
  await expect(dialog.getByText("SN-007", { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByText("SCPI identification", { exact: true }),
  ).toHaveCount(0);
});
