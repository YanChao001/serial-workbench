import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type {
  VirtualSerialPair,
  VirtualSerialPairs,
} from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { hostListVirtualSerialPairs, writeSystemClipboard } from "@/lib/tauri";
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
const list = vi.mocked(hostListVirtualSerialPairs);
const copy = () => screen.findByRole("button", { name: /Copy ports for/ });
const refresh = () =>
  screen.getByRole("button", { name: en["virtualPairs.refresh"] });

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function panel() {
  list.mockResolvedValueOnce({ canCreatePty: true, pairs: [pair] });
  return render(<VirtualSerialPairsPanel generation="11" />);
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
    expect(refresh()).toHaveFocus();
    expect(writeSystemClipboard).not.toHaveBeenCalled();
    if (!pairs.length) expect(screen.queryByText(pair.endpoints[0])).toBeNull();
    else {
      expect(screen.getByText(pairs[0]!.endpoints[1])).toBeVisible();
      if (!pairs[0]!.active) expect(await copy()).toBeDisabled();
    }
  },
);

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
  expect(refresh()).toHaveFocus();
  expect(writeSystemClipboard).not.toHaveBeenCalled();
});

it.each(["win32", "linux", undefined] as const)(
  "uses the Host platform %s for driver guidance",
  async (platform) => {
    list.mockResolvedValueOnce({ canCreatePty: false, pairs: [] });
    render(<VirtualSerialPairsPanel generation="11" platform={platform} />);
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
  expect(refresh()).toHaveFocus();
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
      generation="11"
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
