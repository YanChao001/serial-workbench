import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import type { FileReadResult, Target } from "@serial-workbench/contracts";
import type { HostContextValue } from "@/providers/host-context";
import { WorkbenchBeforeLeave } from "./workbench-dialog-exit";
import { TransferOptions } from "./transfer-options";
import { operation } from "./test-fixtures";
import { selectedFile, toolLabels } from "./transfer-capture-test-helpers";
import {
  allowControlActions,
  observeControlActions,
  target,
} from "./session-controls.test-fixtures";
import {
  UnsavedWorkContext,
  type UnsavedWork,
} from "@/providers/unsaved-work-context";
const sendButton = () => screen.getByRole("button", { name: "Send file" });
afterEach(cleanup);
it("drops an old browser input across permission loss without clearing an accepted file", async () => {
  const browserFile = {
    hasPending: () => false,
    recover: vi.fn(),
    send: vi.fn(),
  };
  const panel = (disabled: boolean) => (
    <TransferOptions
      labels={toolLabels}
      contextKey="browser:1"
      watchActions={allowControlActions}
      target={target}
      writeWaitMs="1000"
      browserFile={browserFile}
      browserTransferAvailable
      disabled={disabled}
    />
  );
  const view = render(panel(false));
  const input = () =>
    view.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await waitFor(() => expect(input()).toBeEnabled());
  const user = userEvent.setup();
  await user.upload(input(), new File(["abc"], "keep.bin"));
  const previous = input();
  view.rerender(panel(true));
  view.rerender(panel(false));
  await waitFor(() => expect(input()).toBeEnabled());
  expect(previous).not.toBeInTheDocument();
  fireEvent.change(previous, {
    target: {
      files: { length: 1, item: () => new File(["late"], "late.bin") },
    },
  });
  expect(screen.getByLabelText(toolLabels.source)).toHaveValue("keep.bin");
  await user.upload(input(), new File(["abc"], "new.bin"));
  expect(screen.getByLabelText(toolLabels.source)).toHaveValue("new.bin");
  expect(browserFile.send).not.toHaveBeenCalled();
});

it("discards a pending source on a cancelled leave and keeps submitted work alive", async () => {
  const listeners = new Set<() => void>();
  let finish!: (file: typeof selectedFile) => void;
  const pick = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    )
    .mockResolvedValue(selectedFile);
  let settle!: (operation: null) => void;
  const transfer = vi.fn().mockReturnValue(
    new Promise((done) => {
      settle = done;
    }),
  );
  render(
    <WorkbenchBeforeLeave.Provider value={listeners}>
      <TransferOptions
        labels={toolLabels}
        contextKey="session:1"
        target={target}
        watchActions={allowControlActions}
        writeWaitMs="1000"
        pickSource={pick}
        onTransfer={transfer}
      />
    </WorkbenchBeforeLeave.Provider>,
  );
  const select = screen.getByRole("button", { name: "Select source" });
  fireEvent.click(select);
  act(() => listeners.forEach((stop) => stop()));
  expect(pick.mock.calls[0]![0].aborted).toBe(true);
  fireEvent.click(select);
  await screen.findByText("payload.bin");
  await act(async () => finish({ ...selectedFile, name: "late.bin" }));
  expect(screen.getByLabelText(toolLabels.source)).toHaveValue(
    selectedFile.name,
  );
  fireEvent.click(sendButton());
  expect(transfer).toHaveBeenCalledTimes(1);
  act(() => listeners.forEach((stop) => stop()));
  expect(transfer.mock.calls[0]![1].aborted).toBe(false);
  await act(async () => settle(null));
});

it("retires a LAN choice on revocation, releases a late ticket and keeps a new choice locked", async () => {
  const controls = observeControlActions();
  const source = { ticket: "17", name: "old.bin", length: "3" };
  let finish!: (value: typeof source) => void;
  let retry!: (value: typeof source) => void;
  const choose = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    )
    .mockReturnValueOnce(
      new Promise((done) => {
        retry = done;
      }),
    );
  const release = vi.fn().mockResolvedValue(undefined);
  const send = vi.fn();
  const native = {
    choose,
    release,
    send,
    readSample: vi.fn().mockResolvedValue("AQID"),
  };
  render(
    <TransferOptions
      contextKey="lan:1"
      target={target}
      labels={toolLabels}
      writeWaitMs="1000"
      watchActions={controls.watchActions}
      lanFileTransfer={native}
    />,
  );
  const permission = controls.subscriptions[0]!;
  const pick = screen.getByRole("button", { name: "Select source" });
  act(() => controls.publish(permission, () => true));
  fireEvent.click(pick);
  expect(choose).toHaveBeenCalledTimes(1);
  act(() => controls.publish(permission, () => false));
  act(() => controls.publish(permission, () => true));
  fireEvent.click(pick);
  expect(choose).toHaveBeenCalledTimes(2);
  await act(async () => finish(source));
  expect(release).toHaveBeenCalledExactlyOnceWith("17");
  expect(screen.queryByText("old.bin")).toBeNull();
  expect(screen.getByRole("button", { name: "Send file" })).toBeDisabled();
  await act(async () => retry({ ...source, ticket: "18", name: "new.bin" }));
  await screen.findByText("new.bin");
  expect(send).not.toHaveBeenCalled();
});
it("previews an exact large range without sending, then explicitly submits fixed source parameters", async () => {
  const transfer = vi.fn().mockResolvedValue(operation());
  render(
    <TransferOptions
      target={target}
      watchActions={allowControlActions}
      contextKey="session:1"
      labels={toolLabels}
      pickSource={async () => selectedFile}
      onTransfer={transfer}
      writeWaitMs="1000"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Select source" }));
  await screen.findByText("payload.bin");
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  fireEvent.change(screen.getByLabelText("Offset"), {
    target: { value: "9007199254740990" },
  });
  fireEvent.change(screen.getByLabelText("Length"), { target: { value: "9" } });
  expect(screen.getByLabelText("Range preview")).toHaveTextContent(
    "[9007199254740990, 9007199254740999)",
  );
  expect(transfer).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send file" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Send file" }));
  await waitFor(() =>
    expect(transfer).toHaveBeenCalledWith(
      {
        sourceRef: selectedFile.reference,
        offset: "9007199254740990",
        length: "9",
        chunkBytes: "4096",
        bytesPerSecond: "1048576",
        interChunkMs: "0",
        writeWaitMs: "1000",
      },
      expect.any(AbortSignal),
    ),
  );
});
it("previews and sends a LAN range with its original offset and pacing, then releases the ticket", async () => {
  const source = { ticket: "17", name: "payload.bin", length: "24" };
  const choose = vi.fn().mockResolvedValue(source);
  const readSample = vi.fn(
    async (_ticket: string, offset: string, length: string) =>
      btoa(
        String.fromCharCode(
          ...Array.from(
            { length: Number(length) },
            (_, index) => Number(offset) + index,
          ),
        ),
      ),
  );
  const release = vi.fn().mockResolvedValue(undefined);
  const send = vi.fn().mockResolvedValue(operation());
  const native = { choose, readSample, release, send };
  const local = vi.fn();
  const props = {
    target,
    watchActions: allowControlActions,
    labels: toolLabels,
    lanFileTransfer: native,
    browserTransferAvailable: false,
    pickSource: local,
    writeWaitMs: "1000",
  };
  const controls = observeControlActions();
  const { rerender } = render(
    <TransferOptions
      contextKey="lan:1"
      {...props}
      watchActions={controls.watchActions}
    />,
  );
  const select = () => screen.getByRole("button", { name: "Select source" });
  const permission = controls.subscriptions[0]!;
  expect(permission.inputs).toEqual([
    {
      actionId: "session.tx",
      target,
      params: { bytesBase64: "AA==", writeWaitMs: "1000" },
    },
  ]);
  act(() => controls.publish(permission, () => false));
  expect(select()).toBeDisabled();
  expect(choose).not.toHaveBeenCalled();
  act(() => controls.publish(permission, () => true));
  await waitFor(() => expect(select()).toBeEnabled());
  fireEvent.click(select());
  await screen.findByText("payload.bin");
  expect(choose).toHaveBeenCalledWith(target, expect.any(AbortSignal));
  expect(local).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  for (const [label, value] of [
    ["Length", "3"],
    ["Offset", "5"],
    ["Chunk bytes", "2"],
    ["Bytes per second", "120"],
    ["Inter chunk milliseconds", "7"],
    ["Write wait milliseconds", "2300"],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  expect(screen.getByLabelText("Range preview")).toHaveTextContent(
    "[5, 8) / 24",
  );
  await waitFor(() => {
    expect(
      screen.getByLabelText("Beginning of selected bytes"),
    ).toHaveTextContent("5: 05 06 07");
  });
  expect(screen.getByText("Chunks: 2 · Pacing: 9 ms")).toBeVisible();
  expect(readSample).toHaveBeenLastCalledWith("17", "5", "3");
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send file" }));
  await waitFor(() => {
    expect(send).toHaveBeenCalledExactlyOnceWith(
      "17",
      {
        offset: "5",
        length: "3",
        chunkBytes: "2",
        bytesPerSecond: "120",
        interChunkMs: "7",
        writeWaitMs: "2300",
      },
      expect.any(AbortSignal),
      undefined,
    );
    expect(release).toHaveBeenCalledExactlyOnceWith("17");
  });
  rerender(<TransferOptions contextKey="lan:2" {...props} />);
  await waitFor(() => expect(select()).toBeEnabled());
  choose.mockResolvedValue({ ...source, ticket: "18" });
  fireEvent.click(select());
  await screen.findByText("payload.bin");
  rerender(<TransferOptions contextKey="lan:3" {...props} />);
  expect(release).toHaveBeenLastCalledWith("18");
  expect(send).toHaveBeenCalledTimes(1);
});

it("reads a bounded desktop sample and discards a late result for a previous range", async () => {
  let finishFirst!: (page: FileReadResult) => void;
  const page = {
    fileRef: selectedFile.reference,
    totalBytes: selectedFile.length,
    fingerprint: "a".repeat(64),
  };
  const read = vi
    .fn<HostContextValue["readFile"]>()
    .mockImplementationOnce(
      () => new Promise((resolve) => (finishFirst = resolve)),
    )
    .mockResolvedValueOnce({
      ...page,
      offset: "9007199254740997",
      nextOffset: selectedFile.length,
      bytesBase64: "/iM=",
      atEnd: true,
    });
  const send = vi.fn();
  render(
    <TransferOptions
      target={target}
      watchActions={allowControlActions}
      contextKey="session:1"
      labels={toolLabels}
      pickSource={async () => selectedFile}
      readSource={read}
      onTransfer={send}
      writeWaitMs="1000"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Select source" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith({
      fileRef: selectedFile.reference,
      offset: "0",
      maxBytes: "16",
    }),
  );
  expect(screen.getByLabelText("Range preview")).toHaveTextContent(
    "[0, 9007199254740999)",
  );
  expect(sendButton()).toBeDisabled();
  expect(screen.getByText(toolLabels.browserFile.samplePending)).toBeVisible();
  fireEvent.click(sendButton());
  expect(send).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  fireEvent.change(screen.getByLabelText("Length"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("Offset"), {
    target: { value: "9007199254740997" },
  });
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () =>
    finishFirst({
      ...page,
      offset: "0",
      nextOffset: "16",
      bytesBase64: "AAAAAAAAAAAAAAAAAAAAAA==",
      atEnd: false,
    }),
  );
  expect(
    await screen.findByLabelText("Beginning of selected bytes"),
  ).toHaveTextContent("9007199254740997: FE 23");
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenLastCalledWith({
    fileRef: selectedFile.reference,
    offset: "9007199254740997",
    maxBytes: "2",
  });
  await waitFor(() => expect(sendButton()).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Bytes per second"), {
    target: { value: "" },
  });
  expect(sendButton()).toBeDisabled();
  expect(screen.getByLabelText("Range preview")).toHaveTextContent(
    "[9007199254740997, 9007199254740999)",
  );
  expect(
    screen.getByLabelText("Beginning of selected bytes"),
  ).toHaveTextContent("9007199254740997: FE 23");
  expect(read).toHaveBeenCalledTimes(2);
  expect(send).not.toHaveBeenCalled();
});

it("retires the desktop sample when its reader changes and displays read failure without submitting", async () => {
  const initial = vi.fn<HostContextValue["readFile"]>().mockResolvedValue({
    fileRef: selectedFile.reference,
    totalBytes: selectedFile.length,
    fingerprint: "a".repeat(64),
    offset: "0",
    nextOffset: "16",
    bytesBase64: "AAAAAAAAAAAAAAAAAAAAAA==",
    atEnd: false,
  });
  const replacement = vi.fn<HostContextValue["readFile"]>();
  let failRead!: (error: Error) => void;
  replacement.mockImplementation(
    () => new Promise((_resolve, reject) => (failRead = reject)),
  );
  const transfer = vi.fn().mockResolvedValue(operation());
  const props = {
    target,
    watchActions: allowControlActions,
    contextKey: "session:1",
    labels: toolLabels,
    pickSource: async () => selectedFile,
    onTransfer: transfer,
    writeWaitMs: "1000",
  };
  const view = render(<TransferOptions {...props} readSource={initial} />);
  fireEvent.click(screen.getByRole("button", { name: "Select source" }));
  const sample = toolLabels.browserFile.sample;
  expect(await screen.findByLabelText(sample)).toHaveTextContent("0: 00");

  view.rerender(<TransferOptions {...props} readSource={replacement} />);
  expect(screen.queryByLabelText(sample)).not.toBeInTheDocument();
  expect(sendButton()).toBeDisabled();
  await waitFor(() => expect(replacement).toHaveBeenCalledOnce());
  await act(async () => failRead(new Error("File is no longer readable")));
  expect(
    screen.getByText(toolLabels.browserFile.sampleUnavailable),
  ).toBeVisible();
  expect(screen.getByLabelText(toolLabels.preview)).toBeVisible();
  expect(sendButton()).toBeEnabled();
  expect(transfer).not.toHaveBeenCalled();
});

it("keeps zero write wait out of an otherwise valid transfer request", async () => {
  render(
    <TransferOptions
      target={target}
      watchActions={allowControlActions}
      contextKey="session:1"
      labels={toolLabels}
      pickSource={async () => selectedFile}
      onTransfer={vi.fn()}
      writeWaitMs="1000"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Select source" }));
  await screen.findByText("payload.bin");
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  fireEvent.change(screen.getByLabelText("Write wait milliseconds"), {
    target: { value: "0" },
  });
  expect(screen.getByRole("button", { name: "Send file" })).toBeDisabled();
});
it("prevents invalid ranges and ignores a picker result after unmount", async () => {
  const view = render(
    <TransferOptions
      target={target}
      watchActions={allowControlActions}
      contextKey="session:1"
      labels={toolLabels}
      pickSource={async () => selectedFile}
      onTransfer={vi.fn()}
      writeWaitMs="1000"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Select source" }));
  await screen.findByText("payload.bin");
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  fireEvent.change(screen.getByLabelText("Offset"), {
    target: { value: "9007199254740999" },
  });
  fireEvent.change(screen.getByLabelText("Length"), { target: { value: "1" } });
  expect(screen.getByRole("button", { name: "Send file" })).toBeDisabled();
  view.unmount();
  let signal: AbortSignal | undefined;
  let resolve!: (value: typeof selectedFile) => void;
  const next = render(
    <TransferOptions
      target={target}
      watchActions={allowControlActions}
      contextKey="session:2"
      labels={toolLabels}
      pickSource={(s) => {
        signal = s;
        return new Promise((done) => {
          resolve = done;
        });
      }}
      onTransfer={vi.fn()}
      writeWaitMs="1000"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Select source" }));
  next.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => resolve(selectedFile));
});
it("registers edited parameters as unsaved work and saving options never submits a transfer", async () => {
  let work: UnsavedWork | undefined;
  const save = vi.fn().mockResolvedValue(undefined),
    transfer = vi.fn();
  render(
    <UnsavedWorkContext.Provider
      value={{
        requestLeave: async () => true,
        releaseScope: () => {},
        register: (value) => {
          work = value;
        },
        unregister: vi.fn(),
      }}
    >
      <TransferOptions
        target={target}
        watchActions={allowControlActions}
        contextKey="session:1"
        labels={toolLabels}
        pickSource={async () => selectedFile}
        onTransfer={transfer}
        onSaveDraft={save}
        writeWaitMs="1000"
      />
    </UnsavedWorkContext.Provider>,
  );
  expect(work?.dirty).toBe(false);
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  fireEvent.change(screen.getByLabelText("Bytes per second"), {
    target: { value: "2500" },
  });
  expect(work?.dirty).toBe(true);
  await act(async () => work!.save!());
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ bytesPerSecond: "2500" }),
    undefined,
  );
  expect(transfer).not.toHaveBeenCalled();
  expect(work?.dirty).toBe(false);
});

it("allows Native source selection while transfer rights are unknown and invalidates exact inputs on edits and epoch changes", async () => {
  const observer = observeControlActions();
  const transfer = vi.fn();
  const props = {
    contextKey: "session:1",
    labels: toolLabels,
    pickSource: async () => selectedFile,
    onTransfer: transfer,
    writeWaitMs: "1000",
    watchActions: observer.watchActions,
  };
  const observeTransfer = (sessionEpoch: string, bytesPerSecond?: string) =>
    waitFor(() => {
      const subscription = observer.subscriptions.at(-1);
      if (!subscription || subscription.stopped)
        throw new Error("The current transfer observation has not started");
      expect(subscription.inputs[0]).toMatchObject({
        actionId: "transfer.file",
        target: { ...target, sessionEpoch },
        params: {
          sourceRef: selectedFile.reference,
          ...(bytesPerSecond ? { bytesPerSecond } : {}),
        },
      });
      return subscription;
    });
  const view = render(<TransferOptions {...props} target={target} />);
  expect(screen.getByRole("button", { name: "Select source" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Select source" }));
  await screen.findByText("payload.bin");
  const button = () => screen.getByRole("button", { name: "Send file" });
  expect(button()).toBeDisabled();
  fireEvent.click(button());
  expect(transfer).not.toHaveBeenCalled();
  const first = await observeTransfer("1");
  act(() => observer.publish(first, () => false));
  expect(button()).toBeDisabled();
  act(() => observer.publish(first, () => true));
  expect(button()).toBeEnabled();
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  fireEvent.change(screen.getByLabelText("Bytes per second"), {
    target: { value: "2000" },
  });
  expect(button()).toBeDisabled();
  act(() => observer.publish(first, () => true));
  expect(button()).toBeDisabled();
  const edited = await observeTransfer("1", "2000");
  act(() => observer.publish(edited, () => true));
  expect(button()).toBeEnabled();
  view.rerender(
    <TransferOptions
      {...props}
      contextKey="session:2"
      target={{ ...target, sessionEpoch: "2" }}
    />,
  );
  expect(button()).toBeDisabled();
  act(() => observer.publish(edited, () => true));
  expect(button()).toBeDisabled();
  expect(edited.stopped).toBe(true);
  expect(screen.queryByText("payload.bin")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Select source" }));
  const switched = await observeTransfer("2", "1048576");
  expect(button()).toBeDisabled();
  act(() => observer.publish(switched, () => true));
  expect(button()).toBeEnabled();
  view.unmount();
  expect(switched.stopped).toBe(true);
});

it("surfaces the next running operation without binding it to an older source or regressing its receipt", async () => {
  const accepted = {
    ...operation("first"),
    target,
    actionId: "transfer.file",
    state: "running" as const,
  };
  const completed = { ...accepted, revision: "2", state: "succeeded" as const };
  const next = { ...accepted, operationId: "second", actorId: "peer" };
  const cancel = vi.fn().mockResolvedValue(undefined);
  const props = {
    target,
    watchActions: allowControlActions,
    contextKey: "raw",
    actorId: accepted.actorId,
    destination: "Virtual serial",
    labels: toolLabels,
    writeWaitMs: "1000",
    pickSource: async () => selectedFile,
    onTransfer: vi.fn().mockResolvedValue(accepted),
    onCancel: cancel,
  };
  const ui = render(<TransferOptions {...props} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Select source" }));
  await waitFor(() => expect(sendButton()).toBeEnabled());
  await user.click(sendButton());
  await screen.findByText(toolLabels.operationText.thisClient);
  expect(screen.queryByText("first")).toBeNull();
  ui.rerender(<TransferOptions {...props} operations={[completed]} />);
  expect(
    screen.getByText(toolLabels.operationText.states.succeeded),
  ).toBeVisible();
  ui.rerender(<TransferOptions {...props} operations={[accepted]} />);
  expect(
    screen.getByText(toolLabels.operationText.states.succeeded),
  ).toBeVisible();
  ui.rerender(<TransferOptions {...props} operations={[completed, next]} />);
  expect(screen.getByText(toolLabels.operationText.otherClient)).toBeVisible();
  expect(screen.queryByText("second")).toBeNull();
  expect(screen.queryByText(selectedFile.name)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Send file" }),
  ).not.toBeInTheDocument();
  const stop = screen.getByRole("button", { name: toolLabels.cancel });
  await waitFor(() => expect(stop).toBeEnabled());
  expect(stop).toHaveAccessibleDescription(/Other client.*Virtual serial/);
  expect(stop).not.toHaveAccessibleDescription(new RegExp(selectedFile.name));
  await user.click(stop);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(next, expect.any(AbortSignal));
  ui.rerender(
    <TransferOptions
      {...props}
      operations={[completed, { ...next, state: "cancelled", revision: "2" }]}
    />,
  );
  expect(screen.getByText(toolLabels.operationText.otherClient)).toBeVisible();
  expect(
    screen.getByText(toolLabels.operationText.states.cancelled),
  ).toBeVisible();
  expect(screen.getByText(selectedFile.name)).toBeVisible();
});

it("resumes a monitored transfer for this session, cancels the exact operation, and shows its terminal evidence", async () => {
  const cancel = vi.fn().mockResolvedValue(undefined);
  const sent = {
    ...operation("matching-file"),
    actionId: "transfer.file",
    state: "running",
    target,
    result: {
      kind: "file_transfer",
      value: {
        requested: "10",
        accepted: "4",
        unknown: "1",
        peerAcknowledged: false,
        receiptsRef: {
          hostId: "host",
          kind: "file",
          id: "receipts",
          revision: "1",
        },
      },
    },
  } as const;
  const stale = {
    ...sent,
    operationId: "old-file",
    target: { ...target, sessionEpoch: "0" },
  };
  const props = {
    labels: toolLabels,
    writeWaitMs: "1000",
    contextKey: "session:1",
    target,
    watchActions: allowControlActions,
    onCancel: cancel,
  };
  const view = render(
    <TransferOptions {...props} operations={[stale, sent]} />,
  );
  expect(screen.getByRole("progressbar")).toHaveAttribute(
    "aria-valuetext",
    "4 B / 10 B",
  );
  const stop = screen.getByRole("button", { name: toolLabels.cancel });
  await waitFor(() => expect(stop).toBeEnabled());
  await userEvent.setup().click(stop);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(sent, expect.any(AbortSignal));
  expect(screen.getByText(toolLabels.cancelRequested)).toBeInTheDocument();

  view.rerender(
    <TransferOptions
      {...props}
      operations={[stale, { ...sent, state: "cancelled" }]}
    />,
  );
  expect(
    screen.getByText(toolLabels.operationText.states.cancelled),
  ).toBeInTheDocument();
  expect(
    screen.getByLabelText(toolLabels.operationText.transfer.acceptedBytes),
  ).toHaveTextContent("4 B");
  expect(
    screen.getByLabelText(toolLabels.operationText.transfer.unknownBytes),
  ).toHaveTextContent("1 B");
  expect(
    screen.queryByRole("button", { name: toolLabels.cancel }),
  ).not.toBeInTheDocument();
});

it("keeps a late browser receipt and cancellation bound to the original session epoch", async () => {
  let resolve!: (value: ReturnType<typeof operation>) => void;
  const recover = vi.fn(
    (_target: Target, _signal: AbortSignal) =>
      new Promise<ReturnType<typeof operation>>((done) => {
        resolve = done;
      }),
  );
  const props = {
    labels: toolLabels,
    watchActions: allowControlActions,
    browserTransferAvailable: true,
    writeWaitMs: "1000",
    onCancel: vi.fn(),
    browserFile: {
      hasPending: (value: Target) => value.sessionEpoch === target.sessionEpoch,
      recover,
      send: vi.fn(),
    },
  };
  const view = render(
    <TransferOptions {...props} contextKey="browser:1" target={target} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Check send receipt" }));
  expect(recover).toHaveBeenCalledExactlyOnceWith(
    target,
    expect.any(AbortSignal),
  );
  view.rerender(
    <TransferOptions
      {...props}
      contextKey="browser:2"
      target={{ ...target, sessionEpoch: "2" }}
    />,
  );
  expect(recover.mock.calls[0]![1].aborted).toBe(true);
  await act(async () =>
    resolve({
      ...operation(),
      actionId: "transfer.file",
      target,
      state: "running",
    }),
  );
  expect(
    screen.queryByRole("button", { name: "Check send receipt" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: toolLabels.cancel }),
  ).not.toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Select source" })).toBeEnabled(),
  );
  expect(props.onCancel).not.toHaveBeenCalled();
  expect(props.browserFile.send).not.toHaveBeenCalled();
});

it("waits for the matching browser sample and keeps the advanced preview bound to the current file range", async () => {
  const file = new File([new Uint8Array([1, 2, 3, 4])], "delay.bin");
  let resolve!: (bytes: ArrayBuffer) => void;
  const delayed = file.slice();
  vi.spyOn(delayed, "arrayBuffer").mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const read = vi.spyOn(file, "slice").mockReturnValueOnce(delayed);
  const browserFile = {
    hasPending: () => false,
    recover: vi.fn(),
    send: vi.fn(),
  };
  const { container } = render(
    <TransferOptions
      target={target}
      destination="Virtual serial · session @ 1"
      watchActions={allowControlActions}
      contextKey="browser:1"
      labels={toolLabels}
      browserFile={browserFile}
      browserTransferAvailable
      writeWaitMs="1000"
    />,
  );
  const user = userEvent.setup();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Select source" })).toBeEnabled(),
  );
  await user.upload(
    container.querySelector<HTMLInputElement>('input[type="file"]')!,
    file,
  );
  await screen.findByText(toolLabels.browserFile.samplePending);
  expect(sendButton()).toBeDisabled();
  fireEvent.click(sendButton());
  fireEvent.change(screen.getByLabelText("Length"), { target: { value: "0" } });
  expect(screen.getByLabelText("Length")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(sendButton()).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Offset"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("Length"), { target: { value: "2" } });
  const sample = await screen.findByLabelText(toolLabels.browserFile.sample);
  expect(sample).toHaveTextContent("2: 03 04");
  await user.click(screen.getByRole("tab", { name: "Advanced" }));
  await act(async () => resolve(new Uint8Array([1, 2, 3, 4]).buffer));
  expect(screen.getByLabelText(toolLabels.browserFile.sample)).toBe(sample);
  expect(sample).toHaveTextContent("2: 03 04");
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Virtual serial · session @ 1")).toBeVisible();
  expect(sendButton()).toBeEnabled();
  for (const key of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }])
    expect(fireEvent.keyDown(sendButton(), { key: "Enter", ...key })).toBe(
      false,
    );
  expect(browserFile.send).not.toHaveBeenCalled();
});

it("shows browser local byte preview without uploading and lets the user cancel the handoff", async () => {
  const selected = new File([new Uint8Array([0, 255, 36, 123])], "browser.bin");
  const browserFile = {
    hasPending: () => false,
    recover: vi.fn(),
    send: vi.fn(async (_target, _file, _draft, report, signal: AbortSignal) => {
      report({ kind: "upload", received: 2, total: 4 });
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      return null;
    }),
  };
  const { container } = render(
    <TransferOptions
      target={target}
      watchActions={allowControlActions}
      contextKey="browser:1"
      labels={toolLabels}
      browserFile={browserFile}
      browserTransferAvailable
      writeWaitMs="1000"
    />,
  );
  const chooser = screen.getByRole("button", { name: "Select source" });
  await waitFor(() => expect(chooser).toBeEnabled());
  const user = userEvent.setup();
  await user.upload(
    container.querySelector<HTMLInputElement>('input[type="file"]')!,
    selected,
  );
  expect(screen.getByRole("textbox", { name: toolLabels.source })).toHaveValue(
    "browser.bin",
  );
  fireEvent.change(screen.getByLabelText("Offset"), { target: { value: "1" } });
  fireEvent.change(screen.getByLabelText("Length"), { target: { value: "2" } });
  await waitFor(() =>
    expect(
      screen.getByLabelText(toolLabels.browserFile.sample),
    ).toHaveTextContent("1: FF 24"),
  );
  await user.click(screen.getByRole("tab", { name: "Advanced" }));
  expect(screen.getByText("browser.bin")).toBeVisible();
  expect(screen.getByLabelText(toolLabels.preview)).toHaveTextContent(
    "[1, 3) / 4",
  );
  expect(
    screen.getByLabelText(toolLabels.browserFile.sample),
  ).toHaveTextContent("1: FF 24");
  expect(browserFile.send).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Send file" }));
  expect(
    await screen.findByRole("progressbar", {
      name: toolLabels.browserFile.upload,
    }),
  ).toHaveAttribute("aria-valuetext", "2 B / 4 B");
  expect(browserFile.send).toHaveBeenCalledWith(
    target,
    selected,
    expect.objectContaining({ offset: "1", length: "2" }),
    expect.any(Function),
    expect.any(AbortSignal),
    undefined,
  );
  await user.click(
    screen.getByRole("button", { name: toolLabels.browserFile.cancelUpload }),
  );
  await screen.findByText(toolLabels.browserFile.uploadCancelled);
  expect(screen.getByRole("button", { name: "Send file" })).toBeEnabled();
});

it("keeps read-only browser file selection and sending unavailable", async () => {
  const browserFile = {
    hasPending: () => false,
    recover: vi.fn(),
    send: vi.fn(),
  };
  render(
    <TransferOptions
      target={target}
      watchActions={allowControlActions}
      contextKey="browser:1"
      labels={toolLabels}
      browserFile={browserFile}
      browserTransferAvailable={false}
      writeWaitMs="1000"
    />,
  );
  expect(screen.getByRole("button", { name: "Select source" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Send file" })).toBeDisabled();
  expect(screen.getByText(toolLabels.browserFile.unavailable)).toBeVisible();
  expect(browserFile.send).not.toHaveBeenCalled();
});
