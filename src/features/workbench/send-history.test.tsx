import type { Operation, Target } from "@serial-workbench/contracts";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import type { HostContextValue } from "@/providers/host-context";
import type { OperationInputReader } from "./operation-input";
import { SendHistoryPanel } from "./send-history-panel";
import {
  filterHistoryRows,
  historyRows,
  sharedSendHistory,
} from "./send-history-model";
import { operation, session, labels } from "./test-fixtures";

const target: Target = {
  hostId: "host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "1",
};

function tx(id: string, overrides: Partial<Operation> = {}): Operation {
  return { ...operation(id), actionId: "session.tx", target, ...overrides };
}

function result(id: string, bytesBase64: string, complete: boolean): Operation {
  return tx(id, {
    result: {
      kind: "tx",
      value: {
        operationId: id,
        sessionId: "session",
        sessionEpoch: "1",
        outcome: complete ? "accepted" : "partial",
        bytesBase64,
        byteStart: "50",
        byteEnd: "52",
        acceptedRanges: [{ start: "0", end: complete ? "2" : "1" }],
        unknownRanges: [],
        peerAcknowledged: false,
      },
    },
  });
}

function setup({
  rs485 = false,
  extraRows = 0,
  restore,
}: {
  rs485?: boolean;
  extraRows?: number;
  restore?: (id: string) => void;
} = {}) {
  const read = vi.fn<OperationInputReader>(async (id) => ({
    kind: "tx",
    value: {
      bytesBase64: id === "old-first" ? "AP8=" : "QQA=",
      writeWaitMs: "100",
    },
  }));
  let sends = 0;
  const send = vi.fn(async (_bytes: Uint8Array) =>
    tx("new-" + ++sends, { state: "queued" }),
  );
  const wait = vi.fn<HostContextValue["waitForOperation"]>(async (operation) =>
    result(
      operation.operationId,
      operation.operationId === "new-1" ? "AP8=" : "QQA=",
      true,
    ),
  );
  const permissionObservers = new Set<(allowed: boolean) => void>();
  const watch: HostContextValue["watchActions"] = (inputs, notify) => {
    const observe = (allowed: boolean) =>
      notify(
        inputs.map((input) => ({
          input,
          error: null,
          result: {
            actionId: input.actionId,
            target: input.target,
            allowed,
          },
        })),
      );
    permissionObservers.add(observe);
    observe(true);
    return () => {
      permissionObservers.delete(observe);
    };
  };
  const panel = (writable: boolean, retained = true) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <SendHistoryPanel
        rows={[
          { operation: tx("old-first"), port: "COM9" },
          { operation: tx("old-second"), port: "COM5" },
          ...Array.from({ length: extraRows }, (_, i) => ({
            operation: tx("item-" + (i + 3)),
          })),
        ].slice(0, retained ? 2 + extraRows : 1)}
        pinned={new Set(restore ? ["old-second"] : [])}
        onRestorePin={restore}
        turnaround={{ enabled: rs485 }}
        onPin={vi.fn()}
        destination={
          writable
            ? { target, revision: "1", port: "COM12", send, wait }
            : undefined
        }
        hostId="host"
        read={read}
        watchActions={watch}
        labels={labels}
      />
    </I18nContext.Provider>
  );
  const { rerender } = render(panel(true, !restore));
  const update = (writable: boolean, retained = true) =>
    rerender(panel(writable, retained));
  return {
    update,
    read,
    send,
    wait,
    permissionObservers,
    user: userEvent.setup(),
  };
}

it("keeps the checked order across Show more and focuses the first extra row", async () => {
  const { user, read, send } = setup({ extraRows: 40 });
  const first = screen.getByRole("checkbox", { name: /old-first/ });
  await user.click(first);
  await user.click(screen.getByRole("button", { name: "Show more" }));
  const next = screen.getByRole("checkbox", { name: /item-41/ });
  expect(next).toHaveFocus();
  await user.keyboard(" ");
  expect(next).toHaveAccessibleName(/Resend #2/);
  expect(first).toHaveAccessibleName(/Resend #1/);
  expect(read).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it("leaves focus on the filter if a pinned send arrives after the user moved on", async () => {
  const restore = vi.fn();
  const { user, update, read, send } = setup({ restore });
  await user.click(screen.getByText("Pins outside visible history (1)"));
  const button = screen.getByRole("button", { name: "Read pinned record" });
  expect(button).toHaveAccessibleDescription("old-second");
  await user.click(button);
  expect(restore).toHaveBeenCalledWith("old-second");
  const filter = screen.getByRole("searchbox");
  await user.click(filter);
  update(true);
  expect(
    screen.getByRole("checkbox", { name: /old-second/ }),
  ).not.toBeChecked();
  expect(filter).toHaveFocus();
  expect(read).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

async function startPreview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("checkbox", { name: /old-first/ }));
  await user.click(screen.getByRole("checkbox", { name: /old-second/ }));
  const button = screen.getByRole("button", { name: "Preview selected bytes" });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
}
async function preview(user: ReturnType<typeof userEvent.setup>) {
  await startPreview(user);
  return screen.findByRole("button", { name: "Resend in preview order" });
}

afterEach(cleanup);

it("keeps multi-entry previews readable but only resends single entries with manual RTS", async () => {
  const { user, send } = setup({ rs485: true });
  const submit = await preview(user);
  expect(screen.getByText("00 FF")).toBeVisible();
  expect(screen.getByText("41 00")).toBeVisible();
  expect(screen.getByText(en["rs485.singleOnly"])).toBeVisible();
  expect(submit).toBeDisabled();
  await user.click(submit);
  expect(send).not.toHaveBeenCalled();
  await user.click(screen.getByRole("checkbox", { name: /old-second/ }));
  await user.click(
    screen.getByRole("button", { name: "Preview selected bytes" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Resend in preview order" }),
  );
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
});

it("limits shared history to this actor and session epoch and drops input bytes", () => {
  const own = result("own", "AP8=", true);
  const operations = [
    own,
    tx("other-actor", { actorId: "another" }),
    tx("other-host", { executionHostId: "elsewhere" }),
    tx("other-session", {
      target: { ...target, id: "other", sessionId: "other" },
    }),
    tx("prior", { target: { ...target, sessionEpoch: "0" } }),
    tx("pending", { state: "running" }),
    tx("credential", { actionId: "session.txCredential" }),
  ];
  const records = sharedSendHistory(operations, own.actorId, target);
  expect(records.map((row) => row.operationId)).toEqual(["own"]);
  expect(records[0]).not.toHaveProperty("result");
  expect(sharedSendHistory(operations, own.actorId, undefined)).toEqual([]);
});

it("does not attribute an old send to a new session epoch or conflicting opens", () => {
  function opened(id: string): Operation {
    return tx("open-" + id, {
      actionId: "device.open",
      target: { hostId: "host", kind: "device", id },
      revealTarget: { pageId: "workbench", sessionId: "session" },
    });
  }
  function source(
    sessions: ReturnType<typeof session>[],
    ...opens: Operation[]
  ) {
    return historyRows(
      [tx("sent"), ...opens],
      sessions,
      [],
      "host",
      new Set(),
    )[0]?.port;
  }
  const current = { ...session(), sessionEpoch: "2", deviceId: "replacement" };
  expect(source([current], opened("replacement"))).toBeUndefined();
  expect(source([], opened("one"), opened("two"))).toBeUndefined();
  expect(source([], opened("one"), opened("one"))).toBe("one");
  expect(source([session()], opened("other"))).toBe("device");
});

it("orders pinned records first and only searches terminal sends from this Host", () => {
  const first = tx("old-first", { acceptedAt: "2026-11-24T00:00:00Z" });
  const second = tx("old-second", { acceptedAt: "2026-11-24T01:00:00Z" });
  const rows = historyRows(
    [
      second,
      { ...first, operationId: "other-host", executionHostId: "other" },
      { ...first, operationId: "waiting", state: "queued" },
      operation("other-action"),
      first,
    ],
    [session()],
    [],
    "host",
    new Set(["old-first"]),
  );
  expect(rows.map(({ operation }) => operation.operationId)).toEqual([
    "old-first",
    "old-second",
  ]);
  expect(filterHistoryRows(rows, " DEVICE ")).toEqual(rows);
  expect(filterHistoryRows(rows, "01:00:00")).toEqual([rows[1]]);
});

it("previews original bytes without sending and confirms each new write before the next", async () => {
  const { user, read, send, wait } = setup();
  const submit = await preview(user);
  expect(screen.getByText(/COM12 · session/)).toBeVisible();
  expect(screen.getByText("00 FF")).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  await user.click(submit);
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "All 2 writes confirmed.",
    ),
  );
  expect(read.mock.calls.map(([id]) => id)).toEqual([
    "old-first",
    "old-second",
    "old-first",
    "old-second",
  ]);
  expect(send.mock.calls.map(([bytes]) => [...bytes])).toEqual([
    [0, 255],
    [65, 0],
  ]);
  expect(wait.mock.invocationCallOrder[0]).toBeLessThan(
    send.mock.invocationCallOrder[1] ?? -1,
  );
});

it("hides preview on source permission revocation and never resends it", async () => {
  const { user, send, permissionObservers } = setup();
  await preview(user);
  act(() => permissionObservers.forEach((observe) => observe(false)));
  expect(screen.queryByText("00 FF")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Resend in preview order" }),
  ).not.toBeInTheDocument();
  expect(send).not.toHaveBeenCalled();
});

for (const loss of ["permission", "retention"]) {
  it("discards a pending first preview after loss of " + loss, async () => {
    const { user, read, send, permissionObservers, update } = setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    read.mockImplementationOnce(async () => {
      await gate;
      return { kind: "tx", value: { bytesBase64: "AP8=", writeWaitMs: "100" } };
    });
    await startPreview(user);
    expect(read).toHaveBeenCalledOnce();
    const signal = read.mock.calls[0]![1];
    if (loss === "permission") {
      act(() => permissionObservers.forEach((notify) => notify(false)));
      act(() => permissionObservers.forEach((notify) => notify(true)));
    } else {
      update(true, false);
      update(true);
    }
    expect(signal?.aborted).toBe(true);
    expect(read).toHaveBeenCalledOnce();
    expect(screen.queryByText("00 FF")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Resend in preview order" }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Preview selected bytes" }),
    );
    expect(await screen.findByText("00 FF")).toBeVisible();
    await act(async () => {
      release();
      await gate;
    });
    expect(read).toHaveBeenCalledTimes(3);
    expect(screen.getByText("00 FF")).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  });
}

it("allows a read-only preview and requires confirmation when a destination returns", async () => {
  const { user, send, update } = setup();
  update(false);
  const submit = await preview(user);
  expect(submit).toBeDisabled();
  expect(screen.getByText("00 FF")).toBeVisible();
  update(true);
  expect(
    screen.getByRole("button", { name: "Resend in preview order" }),
  ).toBeEnabled();
  expect(send).not.toHaveBeenCalled();
});

it("stops the batch when write access is lost even if it recovers before the receipt", async () => {
  const { user, send, wait, update } = setup();
  const submit = await preview(user);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  wait.mockImplementationOnce(async (op) => {
    await gate;
    return result(op.operationId, "AP8=", true);
  });
  await user.click(submit);
  await waitFor(() => expect(wait).toHaveBeenCalledOnce());
  const signal = wait.mock.calls[0]![1];
  update(true);
  expect(signal?.aborted).toBe(false);
  update(false);
  update(true);
  await act(async () => {
    release();
    await gate;
  });
  expect(signal?.aborted).toBe(true);
  expect(send).toHaveBeenCalledOnce();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Batch stopped after 0 confirmed writes.",
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Last admitted operation new-1",
  );
});

it.each(["partial", "unknown"])(
  "stops on a %s receipt and reports the admitted operation",
  async (outcome) => {
    const { user, send, wait } = setup();
    const submit = await preview(user);
    wait.mockImplementationOnce(async (operation) =>
      outcome === "unknown"
        ? tx(operation.operationId, { state: "unknown" })
        : result(operation.operationId, "AP8=", false),
    );
    await user.click(submit);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Batch stopped after 0 confirmed writes.",
      ),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Last admitted operation new-1",
    );
    expect(send).toHaveBeenCalledOnce();
  },
);

it("keeps an interrupted receipt through selection and preview until a new write is admitted", async () => {
  const { user, send, wait } = setup();
  const submit = await preview(user);
  wait.mockImplementationOnce(async (operation) =>
    tx(operation.operationId, { state: "unknown" }),
  );
  await user.click(submit);
  const status = screen.getByRole("status");
  await waitFor(() =>
    expect(status).toHaveTextContent("Last admitted operation new-1"),
  );
  await user.click(screen.getByRole("button", { name: "Clear selection" }));
  expect(status).toHaveTextContent("Previous receipt");
  expect(status).toHaveTextContent("Batch stopped after 0 confirmed writes");
  const retry = await preview(user);
  expect(retry).toHaveAccessibleDescription(
    /Previous receipt.*Last admitted operation new-1/,
  );
  expect(send).toHaveBeenCalledOnce();
  send.mockRejectedValueOnce(new Error("not admitted"));
  await user.click(retry);
  expect(status).toHaveTextContent("Last admitted operation new-1");
  await user.click(
    screen.getByRole("button", { name: "Preview selected bytes" }),
  );
  wait.mockImplementationOnce(async (operation) =>
    tx(operation.operationId, { state: "unknown" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Resend in preview order" }),
  );
  await waitFor(() =>
    expect(status).toHaveTextContent("Last admitted operation new-2"),
  );
  expect(status).not.toHaveTextContent("Previous receipt");
  expect(status).not.toHaveTextContent("new-1");
  expect(send).toHaveBeenCalledTimes(3);
});

it("revalidates previewed contents and sends nothing when the input has changed", async () => {
  const { user, read, send } = setup();
  const submit = await preview(user);
  read.mockResolvedValueOnce({
    kind: "tx",
    value: { bytesBase64: "AAA=", writeWaitMs: "100" },
  });
  await user.click(submit);
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "Batch stopped after 0 confirmed writes.",
    ),
  );
  expect(send).not.toHaveBeenCalled();
});

it("stops waiting on request and keeps the admitted operation for reconciliation", async () => {
  const { user, send, wait } = setup();
  const submit = await preview(user);
  wait.mockImplementationOnce(
    (_operation, signal) =>
      new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  await user.click(submit);
  await waitFor(() => expect(wait).toHaveBeenCalledOnce());
  await user.click(
    screen.getByRole("button", { name: "Stop remaining sends" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "Batch stopped after 0 confirmed writes.",
    ),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Last admitted operation new-1",
  );
  expect(send).toHaveBeenCalledOnce();
});
