import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type {
  Operation,
  VirtualSerialPair,
  VirtualSerialPairs,
} from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { operation } from "./test-fixtures";
import {
  hostChangeVirtualSerialPair,
  hostListVirtualSerialPairs,
  writeSystemClipboard,
} from "@/lib/tauri";
import { VirtualSerialPairsPanel } from "./virtual-serial-pairs-panel";

vi.mock("@/lib/tauri", () => ({
  hostListVirtualSerialPairs: vi.fn(),
  hostChangeVirtualSerialPair: vi.fn(),
  writeSystemClipboard: vi.fn(),
}));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  return { useI18n: () => ({ t: createTranslator(en), language: "en" }) };
});

const pair: VirtualSerialPair = {
  pairId: "original",
  endpoints: ["/dev/pts/7", "/dev/pts/8"],
  active: true,
};
const change = vi.mocked(hostChangeVirtualSerialPair);
const running: Operation = {
  ...operation("create-pair"),
  requestId: "00000000-0000-0000-0000-000000000002",
  state: "running",
  actionId: "device.virtualPairCreate",
  target: { kind: "host", id: "host", hostId: "host" },
};
const list = vi.mocked(hostListVirtualSerialPairs);
const refreshDevices = vi.fn(async () => {});
const copy = () => screen.findByRole("button", { name: /Copy ports for/ });
const refresh = () =>
  screen.getByRole("button", { name: en["virtualPairs.refresh"] });

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function panel(refreshOperation = query(), generation = "11") {
  list.mockResolvedValueOnce({ canCreatePty: true, pairs: [pair] });
  return render(
    <VirtualSerialPairsPanel
      refreshDevices={refreshDevices}
      generation={generation}
      refreshOperation={refreshOperation}
    />,
  );
}

it.each<[string, VirtualSerialPair[]]>([
  ["released", []],
  ["reused paths", [{ ...pair, pairId: "replacement" }]],
  [
    "changed endpoint",
    [{ ...pair, endpoints: [pair.endpoints[0], "/dev/pts/9"] }],
  ],
  ["stopped", [{ ...pair, active: false }]],
])(
  "rejects a stale copy after %s and shows the current directory",
  async (_, pairs) => {
    panel();
    list.mockResolvedValueOnce({ canCreatePty: true, pairs });
    fireEvent.click(await copy());
    await screen.findByText(en["virtualPairs.changed"]);
    await waitFor(() => expect(refresh()).toHaveFocus());
    expect(writeSystemClipboard).not.toHaveBeenCalled();
    if (!pairs.length) expect(screen.queryByText(pair.endpoints[0])).toBeNull();
    else {
      expect(screen.getByText(pairs[0]!.endpoints[1])).toBeVisible();
      if (!pairs[0]!.active) expect(await copy()).toBeDisabled();
    }
  },
);

it("requires a fresh keypress for actions and describes both release endpoints", async () => {
  panel();
  const release = await screen.findByRole("button", {
    name: /Release the pair/,
  });
  expect(release).toHaveAccessibleDescription(pair.endpoints.join(" "));
  for (const button of [await create(), release, await copy(), refresh()]) {
    for (const key of ["Enter", " "]) {
      expect(fireEvent.keyDown(button, { key, isComposing: true })).toBe(false);
      expect(fireEvent.keyDown(button, { key, repeat: true })).toBe(false);
      expect(fireEvent.keyDown(button, { key, keyCode: 229 })).toBe(false);
      expect(fireEvent.keyDown(button, { key })).toBe(true);
    }
  }
  expect(change).not.toHaveBeenCalled();
  expect(writeSystemClipboard).not.toHaveBeenCalled();
});

it("checks both paths even when copying only the unchanged endpoint", async () => {
  panel();
  list.mockResolvedValueOnce({
    canCreatePty: true,
    pairs: [{ ...pair, endpoints: [pair.endpoints[0], "/dev/pts/19"] }],
  });
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Copy path " + pair.endpoints[0],
    }),
  );
  await screen.findByText(en["virtualPairs.changed"]);
  await waitFor(() => expect(refresh()).toHaveFocus());
  expect(writeSystemClipboard).not.toHaveBeenCalled();
});

it.each(["win32", "linux", undefined] as const)(
  "uses the Host platform %s for driver guidance",
  async (platform) => {
    list.mockResolvedValueOnce({ canCreatePty: false, pairs: [] });
    render(
      <VirtualSerialPairsPanel
        refreshDevices={refreshDevices}
        generation="11"
        refreshOperation={vi.fn()}
        platform={platform}
      />,
    );
    expect(
      await screen.findByText(
        platform === "win32"
          ? en["virtualPairs.windowsHelp"]
          : en["virtualPairs.unavailable"],
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: en["virtualPairs.create"] }),
    ).toBeNull();
  },
);

it("clears the old pair when rechecking fails", async () => {
  panel();
  list.mockRejectedValueOnce({ code: "INTERNAL" });
  fireEvent.click(await copy());
  await screen.findByRole("alert");
  await waitFor(() => expect(refresh()).toHaveFocus());
  expect(screen.queryByText(pair.endpoints[0])).toBeNull();
  expect(writeSystemClipboard).not.toHaveBeenCalled();
});

it("cancels selection on a declined leave or a late pair response", async () => {
  const onChoose = vi.fn(() => true);
  const beforeChoose = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  const directory = { canCreatePty: true, pairs: [pair] };
  list.mockResolvedValueOnce(directory);
  const view = render(
    <VirtualSerialPairsPanel
      refreshDevices={refreshDevices}
      generation="11"
      refreshOperation={vi.fn()}
      onChoose={onChoose}
      beforeChoose={beforeChoose}
    />,
  );
  const choose = await screen.findByRole("button", {
    name: en["virtualPairs.chooseEndpoint"].replace(
      "{port}",
      pair.endpoints[0],
    ),
  });
  await act(async () => {
    fireEvent.click(choose);
  });
  expect(list).toHaveBeenCalledTimes(1);
  expect(onChoose).not.toHaveBeenCalled();
  let finish!: (value: VirtualSerialPairs) => void;
  list.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => {
    fireEvent.click(choose);
    fireEvent.click(choose);
  });
  expect(list).toHaveBeenCalledTimes(2);
  view.unmount();
  await act(async () => finish(directory));
  expect(onChoose).not.toHaveBeenCalled();
  expect(writeSystemClipboard).not.toHaveBeenCalled();
});

it("does not copy on a late read after leaving the panel", async () => {
  const view = panel();
  let finish!: (value: VirtualSerialPairs) => void;
  list.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const button = await copy();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(list).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenLastCalledWith("11");
  view.unmount();
  await act(async () => finish({ canCreatePty: true, pairs: [pair] }));
  expect(writeSystemClipboard).not.toHaveBeenCalled();
});

const create = () =>
  screen.findByRole("button", { name: en["virtualPairs.create"] });
const pending = () => screen.findByText(en["virtualPairs.pending"]);
const query = () =>
  vi.fn<(receipt: Operation, signal?: AbortSignal) => Promise<Operation>>();

it("refreshes only the accepted create through query failure and a newer revision", async () => {
  const check = query();
  const next: Operation = {
    ...running,
    revision: "2",
    state: "cancel_requested",
  };
  change.mockResolvedValueOnce(running);
  check
    .mockRejectedValueOnce({ code: "INTERNAL" })
    .mockResolvedValueOnce(next)
    .mockResolvedValueOnce({
      ...running,
      revision: "3",
      state: "succeeded",
      result: { kind: "virtual_serial_pair", value: pair },
    });
  panel(check);
  fireEvent.click(await create());
  await pending();
  await waitFor(() => expect(refresh()).toHaveFocus());
  expect(await create()).toBeDisabled();
  fireEvent.click(await create());
  fireEvent.click(refresh());
  await screen.findByRole("alert");
  expect(await pending()).toBeVisible();
  expect(await create()).toBeDisabled();
  await act(async () => fireEvent.click(refresh()));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(await create()).toBeDisabled();
  expect(list).toHaveBeenCalledTimes(1);
  list.mockResolvedValueOnce({ canCreatePty: true, pairs: [pair] });
  fireEvent.click(refresh());
  await screen.findByText(en["virtualPairs.created"]);
  expect(refreshDevices).toHaveBeenCalledTimes(1);
  expect(check.mock.calls.map(([op]) => op.revision)).toEqual(["1", "1", "2"]);
  expect(await create()).toBeEnabled();
  expect(change).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledTimes(2);
});

it("keeps a release while the panel is closed and unlocks only after terminal failure", async () => {
  const check = query();
  const receipt: Operation = {
    ...running,
    actionId: "device.virtualPairRelease",
  };
  let finish!: (value: Operation) => void;
  change.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const first = panel(check);
  const release = () =>
    screen.findByRole("button", {
      name: en["virtualPairs.releaseNamed"].replace(
        "{port}",
        pair.endpoints[0],
      ),
    });
  fireEvent.click(await release());
  first.unmount();
  panel(check);
  expect(await release()).toBeDisabled();
  expect(await copy()).toBeDisabled();
  fireEvent.click(await copy());
  expect(writeSystemClipboard).not.toHaveBeenCalled();
  check.mockResolvedValueOnce({
    ...receipt,
    state: "failed",
    revision: "2",
    error: { code: "DEVICE_BUSY", message: "private", retryable: true },
  });
  fireEvent.click(refresh());
  await act(async () => finish(receipt));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    en["virtualPairs.portBusy"],
  );
  expect(check).toHaveBeenCalledWith(receipt, expect.any(AbortSignal));
  expect(await release()).toBeEnabled();
  expect(change).toHaveBeenCalledTimes(1);
});

it("isolates late operation reads from the next attachment", async () => {
  const check = query();
  change.mockResolvedValueOnce(running);
  const first = panel(check);
  fireEvent.click(await create());
  await pending();
  let finish!: (value: Operation) => void;
  check.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => fireEvent.click(refresh()));
  first.unmount();
  expect(check.mock.calls[0]?.[1]?.aborted).toBe(true);
  panel(check, "12");
  expect(await create()).toBeEnabled();
  await act(async () =>
    finish({
      ...running,
      state: "succeeded",
      revision: "2",
      result: { kind: "virtual_serial_pair", value: pair },
    }),
  );
  expect(screen.queryByText(en["virtualPairs.created"])).toBeNull();
  expect(list).toHaveBeenCalledTimes(2);
});

it("rejects a successful release receipt for a different pair", async () => {
  const receipt: Operation = {
    ...running,
    actionId: "device.virtualPairRelease",
  };
  change.mockResolvedValueOnce(receipt);
  const check = query().mockResolvedValueOnce({
    ...receipt,
    revision: "2",
    state: "succeeded",
    result: {
      kind: "virtual_serial_pair",
      value: { ...pair, pairId: "different", active: false },
    },
  });
  panel(check);
  fireEvent.click(
    await screen.findByRole("button", {
      name: en["virtualPairs.releaseNamed"].replace(
        "{port}",
        pair.endpoints[0],
      ),
    }),
  );
  await pending();
  fireEvent.click(refresh());
  await screen.findByRole("alert");
  expect(refreshDevices).not.toHaveBeenCalled();
  expect(screen.queryByText(en["virtualPairs.released"])).toBeNull();
  expect(change).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledTimes(1);
});

it("keeps the release receipt and removes old paths if device enumeration fails", async () => {
  panel();
  list.mockResolvedValueOnce({ canCreatePty: true, pairs: [] });
  refreshDevices.mockRejectedValueOnce({ code: "INTERNAL" });
  change.mockResolvedValueOnce({
    ...running,
    actionId: "device.virtualPairRelease",
    state: "succeeded",
    result: {
      kind: "virtual_serial_pair",
      value: { ...pair, active: false },
    },
  });
  fireEvent.click(
    await screen.findByRole("button", {
      name: en["virtualPairs.releaseNamed"].replace(
        "{port}",
        pair.endpoints[0],
      ),
    }),
  );
  await screen.findByText(en["virtualPairs.released"]);
  expect(screen.queryByText(pair.endpoints[0])).toBeNull();
  expect(refreshDevices).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledTimes(1);
  const button = await create();
  await waitFor(() => expect(button).toHaveFocus());
});
