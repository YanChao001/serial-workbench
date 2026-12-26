import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import type {
  ActionSpec,
  WorkspaceDocument,
} from "@serial-workbench/contracts";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

export async function openVerifiedFrame(
  page: Page,
  bytes = [0xaa, 24, 24],
  {
    script,
    prepareWorkspace,
    workspace,
    fixedOnly,
    watchSessionChanges,
    language = "en",
    theme,
    additionalActions = [],
    plugin,
  }: {
    script?: ActionSpec;
    prepareWorkspace?: () => Promise<void>;
    workspace?: WorkspaceDocument;
    fixedOnly?: boolean;
    watchSessionChanges?: boolean;
    language?: "en" | "zh";
    theme?: "dark" | "light";
    additionalActions?: ActionSpec[];
    plugin?: Parameters<typeof seedWorkbenchFixture>[1]["plugin"];
  } = {},
) {
  const messages = language === "zh" ? zhCN : en;
  const hex = bytes
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join(" ")
    .toUpperCase();
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-framing/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid framing manifest");
  const action = manifest.contributes.parsers[0];
  const sample = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (!action || sample?.kind !== "source")
    throw new Error("Missing framing and RX fixtures");
  const { hostId, sessionId, sessionEpoch } = sample.event;
  const fileRef = {
    hostId,
    kind: "plugin_result",
    id: "live-field-anchor",
    revision: "1",
  };
  function anchorPage(
    id: string,
    sequence: number,
    offset: number,
    bytes: number[],
  ) {
    const frames = [
      {
        bytesBase64: Buffer.from(bytes).toString("base64"),
        source: {
          hostId: fileRef.hostId,
          sessionId,
          sessionEpoch,
          direction: "rx",
          eventStart: String(sequence),
          eventEnd: String(sequence + 1),
          byteStart: String(offset),
          byteEnd: String(offset + bytes.length),
        },
      },
    ];
    const body = Buffer.from(JSON.stringify({ frames, incompleteBytes: 0 }));
    return {
      fileRef: { ...fileRef, id },
      offset: "0",
      nextOffset: String(body.length),
      totalBytes: String(body.length),
      bytesBase64: body.toString("base64"),
      fingerprint: createHash("sha256").update(body).digest("hex"),
      atEnd: true,
    };
  }
  await page.setViewportSize({ width: 420, height: 460 });
  await seedWorkbenchFixture(page, {
    watchSessionChanges,
    language,
    theme,
    workspace,
    plugin,
    framing: {
      action,
      page: anchorPage(fileRef.id, 3, 0, bytes),
      additionalActions: [
        ...(plugin?.installation.manifest.contributes.actions ?? []),
        ...additionalActions,
      ],
      dependencies: plugin && [
        {
          id: plugin.installation.manifest.id,
          version: plugin.installation.manifest.version,
          digest: plugin.installation.archiveSha256,
        },
      ],
    },
    automation: script ? { action: script, state: "ready" } : undefined,
  });
  await page.goto("./#/");
  await prepareWorkspace?.();
  await page
    .getByRole("button", {
      name: language === "zh" ? "打开 Virtual serial" : "Open Virtual serial",
      exact: true,
    })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const rx = (sequence: number, offset: number, data: number[]) => ({
    kind: "source",
    event: {
      ...sample.event,
      kind: "rx",
      eventSeq: String(sequence),
      time: { ...sample.event.time, sourceMonoNs: String(sequence * 1000000) },
      payload: {
        bytesBase64: Buffer.from(data).toString("base64"),
        byteStart: String(offset),
        byteEnd: String(offset + data.length),
      },
    },
  });
  const emit = async (items: unknown[]) => {
    expect(
      await page.evaluate(
        (batch) => window.workbenchFixture.emitRaw(batch),
        items,
      ),
    ).toBe(1);
  };
  await emit([rx(3, 0, bytes)]);
  await page
    .getByRole("region", { name: messages["workbench.terminal"], exact: true })
    .getByRole("radio", { name: "HEX", exact: true })
    .click();
  await expect(page.getByRole("log")).toContainText(hex);
  await page
    .getByRole("button", { name: messages["workbench.tools.more"] })
    .click();
  await page
    .getByRole("menuitem", { name: messages["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: messages["workbench.tools.framing"],
  });
  await expect(
    dialog.getByLabel(messages["workbench.framing.start"]),
  ).toHaveValue("3");
  await dialog
    .getByLabel(messages["workbench.framing.fixedLength"], { exact: true })
    .fill(String(bytes.length));
  if (!fixedOnly)
    await dialog
      .getByLabel(messages["workbench.framing.header"], { exact: true })
      .fill(hex.slice(0, 2));
  await dialog
    .getByRole("button", { name: messages["workbench.framing.scan"] })
    .click();
  await expect(
    dialog.getByRole("region", { name: messages["workbench.framing.results"] }),
  ).toContainText(hex);
  return { dialog, emit, rx, fileRef, sample, action, anchorPage };
}
