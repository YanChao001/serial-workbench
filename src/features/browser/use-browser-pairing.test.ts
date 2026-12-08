import { act, renderHook } from "@testing-library/react";
import { HostRequestError } from "@serial-workbench/host-client";
import { afterEach, expect, it, vi } from "vitest";
import { createBrowserHostConnection } from "@/lib/host-browser-transport";
import { useBrowserPairing } from "./use-browser-pairing";

vi.mock("@/lib/browser-host-page", () => ({
  browserHostClientId: () => "browser-fixture",
}));
vi.mock("@/lib/host-browser-transport", () => ({
  browserReconnectCredential: () => "replacement-credential",
  createBrowserHostConnection: vi.fn(),
}));

afterEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
});

it("retains a new pairing when a reconnect with the old credential rejects late", async () => {
  const key = "serial-workbench.browser-pairing.v1.browser-fixture";
  sessionStorage.setItem(
    key,
    JSON.stringify({ credential: "old-credential", hostId: "old-host" }),
  );
  const denied = new HostRequestError({
    code: "UNAUTHENTICATED",
    message: "The old credential expired",
    retryable: false,
  });
  let reject: (reason: Error) => void = () => {};
  const oldReconnect = new Promise<never>((_, fail) => (reject = fail));
  const attached = {
    browser: { closed: new AbortController().signal },
    attachment: { hostId: "replacement-host" },
  } as Awaited<ReturnType<typeof createBrowserHostConnection>>;
  vi.mocked(createBrowserHostConnection)
    .mockReturnValueOnce(oldReconnect)
    .mockRejectedValueOnce(denied)
    .mockResolvedValueOnce(attached);

  const { result } = renderHook(useBrowserPairing);
  const reconnect = result.current.connect;
  const late = reconnect();
  await act(async () => {
    await expect(reconnect()).rejects.toBe(denied);
  });
  expect(result.current.paired).toBe(false);
  await act(() => result.current.pair("replacement-code"));
  expect(result.current.paired).toBe(true);

  await act(async () => {
    reject(denied);
    await expect(late).rejects.toBe(denied);
  });
  expect(result.current.paired).toBe(true);
  expect(JSON.parse(sessionStorage.getItem(key) ?? "null")).toEqual({
    credential: "replacement-credential",
    hostId: "replacement-host",
  });
  await expect(result.current.connect()).resolves.toBe(attached);
});
