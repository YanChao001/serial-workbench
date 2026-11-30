import { createHash, webcrypto } from "node:crypto";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FileReadParams } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import type { HostInvocation } from "@/providers/host-context";
import { DeviceFilesTool } from "./device-files-tool";
import {
  deviceFilesList,
  deviceFilesRead,
  parseDeviceFilesReport,
} from "./device-files-model";
import { operationText } from "./operation-text";
import {
  observeControlActions,
  target,
} from "./session-controls.test-fixtures";
import { operation } from "./test-fixtures";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("uses the selected session and a fresh cursor for directory and binary reads", async () => {
  const t = createTranslator(en);
  const permissions = observeControlActions();
  const idFor = (actionId: string) =>
    actionId === deviceFilesList ? "dir-result" : "read-result";
  const referenceFor = (id: string) => ({
    id,
    hostId: target.hostId,
    kind: "plugin_result",
    revision: "1",
  });
  const invoke = vi.fn(async (call: HostInvocation) => ({
    ...operation(idFor(call.actionId)),
    target,
    actionId: call.actionId,
    state: "queued" as const,
  }));
  const readCursor = vi
    .fn()
    .mockResolvedValueOnce("22")
    .mockResolvedValueOnce("43");
  const fileRead = vi.fn(async ({ fileRef }: FileReadParams) => {
    const content = Buffer.from(
      JSON.stringify(
        fileRef.id === "dir-result"
          ? {
              outcome: "completed",
              console: "restored",
              path: "/flash",
              entries: [
                { name: "logs", kind: "directory" },
                { name: "wave.bin", kind: "file", size: "4" },
              ],
            }
          : {
              outcome: "completed",
              console: "restored",
              path: "/flash/wave.bin",
              offset: 0,
              bytesBase64: "AAT/Cg==",
              hasMore: false,
            },
      ),
    );
    return {
      fileRef,
      offset: "0",
      nextOffset: String(content.length),
      totalBytes: String(content.length),
      atEnd: true,
      bytesBase64: content.toString("base64"),
      fingerprint: createHash("sha256").update(content).digest("hex"),
    };
  });
  render(
    <DeviceFilesTool
      t={t}
      deviceName="COM7"
      operations={[]}
      target={target}
      disabled={false}
      revision="5"
      operationText={operationText(t, (error) => error ?? "Failed")}
      readCursor={readCursor}
      host={{
        invoke,
        pickFile: vi.fn(),
        watchActions: permissions.watchActions,
        waitForOperation: vi.fn(async (accepted) => ({
          ...accepted,
          state: "succeeded",
          result: {
            kind: "reference",
            value: { resultRef: referenceFor(accepted.operationId) },
          },
        })),
        readFile: fileRead,
      }}
    />,
  );
  const user = userEvent.setup();
  const listing = screen.getByRole("button", { name: "List directory" });
  const confirm = screen.getByRole("checkbox", { name: /blank MicroPython/ });
  expect(confirm).toBeDisabled();
  act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
  expect(listing).toBeDisabled();
  const path = screen.getByRole("textbox", { name: "Device path" });
  await user.clear(path);
  await user.type(path, "/flash");
  await user.click(confirm);
  expect(invoke).not.toHaveBeenCalled();
  await user.click(listing);
  expect(invoke).toHaveBeenNthCalledWith(
    1,
    {
      actionId: deviceFilesList,
      executionMode: "independent",
      target,
      expectedRevision: "5",
      params: {
        path: "/flash",
        ordinal: 0,
        limit: 64,
        idleConfirmed: true,
        startEventSeq: "22",
      },
    },
    expect.any(AbortSignal),
  );
  const file = await screen.findByRole("button", { name: "wave.bin" });
  expect(screen.getByRole("button", { name: "logs" })).toBeVisible();
  expect(confirm).toBeChecked();
  await user.click(file);
  expect(path).toHaveValue("/flash/wave.bin");
  expect(path).toHaveFocus();
  expect(invoke).toHaveBeenCalledTimes(1);
  const length = screen.getByRole("textbox", { name: "Bytes to read" });
  await user.clear(length);
  await user.type(length, "4");
  await user.click(screen.getByRole("button", { name: "Read file" }));
  expect(await screen.findByText("00 04 FF 0A")).toBeVisible();
  expect(invoke).toHaveBeenNthCalledWith(
    2,
    {
      actionId: deviceFilesRead,
      executionMode: "independent",
      target,
      expectedRevision: "5",
      params: {
        path: "/flash/wave.bin",
        offset: 0,
        length: 4,
        idleConfirmed: true,
        startEventSeq: "43",
      },
    },
    expect.any(AbortSignal),
  );
  act(() => permissions.publish(permissions.subscriptions[0]!, () => false));
  expect(screen.queryByText("00 04 FF 0A")).toBeNull();
  expect(screen.getByRole("button", { name: "Read file" })).toBeDisabled();
});

it("rejects results outside the request identity and requires an exact page continuation", () => {
  const request = {
    kind: "directory",
    path: "/flash",
    ordinal: 4,
    limit: 1,
  } as const;
  const result = {
    outcome: "completed",
    path: "/flash",
    console: "restored",
    entries: [{ name: "wave.bin", kind: "file", size: "7" }],
    nextOrdinal: 5,
  };
  expect(parseDeviceFilesReport(result, request)).toMatchObject({
    nextOrdinal: 5,
  });
  expect(() =>
    parseDeviceFilesReport({ ...result, nextOrdinal: 6 }, request),
  ).toThrow();
  expect(() =>
    parseDeviceFilesReport({ ...result, path: "/sd" }, request),
  ).toThrow();
  expect(() =>
    parseDeviceFilesReport(
      { ...result, entries: [{ kind: "file", name: "../bad" }] },
      request,
    ),
  ).toThrow();
});
