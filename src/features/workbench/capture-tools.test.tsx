import {
  allowControlActions,
  observeControlActions,
} from "./session-controls.test-fixtures";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "sonner";
import { clearUserLog, getUserLog } from "@/lib/user-log";
import userEvent from "@testing-library/user-event";
import { defaults, type ActionSpec } from "@serial-workbench/contracts";
import { WorkbenchBeforeLeave } from "./workbench-dialog-exit";
import { CaptureTools } from "./capture-tools";
import type { RedactionPreview } from "./capture-redaction-fields";
import { operation, verification } from "./test-fixtures";
import { selectedFile, toolLabels } from "./transfer-capture-test-helpers";
afterEach(cleanup);
beforeEach(() => {
  clearUserLog();
  render(<Toaster />);
});
async function selectOption(label: string, name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name }));
}
it("invalidates a late preview, focuses a rejected rule and submits current rules without a sample", async () => {
  let finishPreview: (
    result: Awaited<ReturnType<RedactionPreview>>,
  ) => void = () => {};
  const preview = vi
    .fn<RedactionPreview>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPreview = resolve;
        }),
    )
    .mockRejectedValueOnce({
      code: "INVALID_ARGUMENT",
      details: { details: { ruleIndex: 1 } },
    });
  const start = vi.fn().mockResolvedValue(operation());
  const user = userEvent.setup();
  const redaction = toolLabels.redaction;
  render(
    <CaptureTools
      contextKey="redaction-host"
      watchActions={allowControlActions}
      labels={toolLabels}
      sessionRefs={[
        {
          hostId: "host",
          kind: "session",
          id: "visible",
          sessionId: "visible",
          sessionEpoch: "1",
        },
      ]}
      pickFile={async () => selectedFile}
      onRedactionPreview={preview}
      onStart={start}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: toolLabels.selectTarget }),
  );
  await selectOption(toolLabels.writeMode, toolLabels.append);
  expect(screen.queryByDisplayValue("payload.bin")).toBeNull();
  await user.click(
    screen.getByRole("button", { name: toolLabels.selectTarget }),
  );
  await selectOption(toolLabels.contentType, toolLabels.redacted);
  const submit = screen.getByRole("button", { name: toolLabels.startCapture });
  expect(submit).toBeDisabled();
  expect(screen.getByText(toolLabels.redactedAppendHint)).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: redaction.pattern }), {
    target: { value: "[" },
  });
  await user.click(screen.getByRole("tab", { name: redaction.preview }));
  const sample = screen.getByRole("textbox", { name: redaction.sample });
  const run = screen.getByRole("button", { name: redaction.run });
  for (const text of [
    "中".repeat(2731),
    "x".repeat(8193),
    "x\n".repeat(64) + "z",
    "a\u0000b",
  ]) {
    fireEvent.change(sample, { target: { value: text } });
    expect(run).toBeDisabled();
    expect(sample).toHaveAttribute("aria-invalid", "true");
  }
  expect(preview).not.toHaveBeenCalled();
  fireEvent.change(sample, { target: { value: "x\n".repeat(64) } });
  await user.click(run);
  expect(preview).toHaveBeenCalledOnce();
  fireEvent.change(sample, { target: { value: "token=changed\n" } });
  expect(preview.mock.calls[0]?.[1].aborted).toBe(true);
  await act(async () =>
    finishPreview({ text: "stale value", replacements: "0" }),
  );
  expect(screen.queryByText("stale value")).not.toBeInTheDocument();
  await user.click(run);
  const expression = await screen.findByRole("textbox", {
    name: redaction.pattern,
  });
  expect(expression).toHaveFocus();
  expect(expression).toHaveAttribute("aria-invalid", "true");
  expect(expression).toHaveAccessibleDescription(redaction.invalidRule);
  const replacement = screen.getByRole("textbox", {
    name: redaction.replacement,
  });
  fireEvent.change(expression, { target: { value: "a".repeat(256) } });
  fireEvent.change(replacement, { target: { value: "x".repeat(128) } });
  await waitFor(() => expect(submit).toBeEnabled());
  for (const value of ["多".repeat(43), "a\nb", "a\u0000b"]) {
    fireEvent.change(replacement, { target: { value } });
    expect(submit).toBeDisabled();
  }
  expect(start).not.toHaveBeenCalled();
  fireEvent.change(expression, { target: { value: "token=[^\\s]+" } });
  fireEvent.change(
    screen.getByRole("textbox", { name: redaction.replacement }),
    { target: { value: "token=[hidden]" } },
  );
  await waitFor(() => expect(submit).toBeEnabled());
  await user.click(submit);
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    mode: "redacted",
    writeMode: "append",
    sessionRefs: [{ id: "visible" }],
    redactionRules: [
      { pattern: "token=[^\\s]+", replacement: "token=[hidden]" },
    ],
  });
  expect(start.mock.calls[0]?.[0]).not.toHaveProperty("sample");
  expect(preview).toHaveBeenCalledTimes(2);
});
it("keeps a new recording ready when unrelated destination metadata arrives", async () => {
  let finish!: (
    value: import("@serial-workbench/contracts").FileMetadata,
  ) => void;
  const watch = vi.fn<typeof allowControlActions>((inputs, listener) => {
    if (watch.mock.calls.length === 1)
      return allowControlActions(inputs, listener);
    return () => {};
  });
  render(
    <CaptureTools
      contextKey="host:new-recording"
      labels={toolLabels}
      sessionRefs={[
        {
          hostId: "host",
          kind: "session",
          id: "session",
          sessionId: "session",
          sessionEpoch: "1",
        },
      ]}
      pickFile={async () => selectedFile}
      readMetadata={() =>
        new Promise((resolve) => {
          finish = resolve;
        })
      }
      watchActions={watch}
      onStart={vi.fn().mockResolvedValue(operation())}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture target" }),
  );
  const start = screen.getByRole("button", { name: "Start capture" });
  await waitFor(() => expect(start).toBeEnabled());
  await act(async () =>
    finish({
      fileRef: selectedFile.reference,
      purpose: "capture_target",
      length: "0",
      fingerprint: "a".repeat(64),
    }),
  );
  expect(start).toBeEnabled();
  expect(watch).toHaveBeenCalledOnce();
});
it("uses the shared popup for recording mode and replay timing without starting a task", async () => {
  const start = vi.fn();
  const replay = vi.fn();
  render(
    <CaptureTools
      contextKey="dropdown-host"
      watchActions={allowControlActions}
      labels={toolLabels}
      sessionRefs={[]}
      onStart={start}
      onReplay={replay}
    />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Write mode" }));
  expect(screen.getByRole("listbox")).toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: toolLabels.append }));
  expect(
    screen.getByRole("combobox", { name: "Write mode" }),
  ).toHaveTextContent(toolLabels.append);
  await user.click(screen.getByRole("tab", { name: "Playback" }));
  await user.click(screen.getByRole("combobox", { name: "Replay timing" }));
  expect(screen.getByRole("listbox")).toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: toolLabels.fastest }));
  expect(
    screen.getByRole("combobox", { name: "Replay timing" }),
  ).toHaveTextContent(toolLabels.fastest);
  expect(start).not.toHaveBeenCalled();
  expect(replay).not.toHaveBeenCalled();
});
it.each([
  ["1234567", "1,234,567 records"],
  ["18446744073709551615", "18,446,744,073,709,551,615 records"],
])(
  "preserves the exact verified record prefix %s in recovery preview instead of converting it to bytes",
  async (prefix, expected) => {
    const verify = vi.fn().mockResolvedValue({
      ...operation("verify-record-prefix"),
      actionId: "capture.verify",
      result: {
        kind: "capture_verification",
        value: {
          ...verification,
          verifiedPrefix: prefix,
          volumeResults: verification.volumeResults.map((volume) => ({
            ...volume,
            verifiedPrefix: prefix,
          })),
        },
      },
    });
    render(
      <CaptureTools
        watchActions={allowControlActions}
        contextKey="host:record-prefix"
        labels={toolLabels}
        sessionRefs={[]}
        pickFile={async () => selectedFile}
        onVerify={verify}
      />,
    );
    await userEvent
      .setup()
      .click(screen.getByRole("tab", { name: "Playback" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Select capture source" }),
    );
    await screen.findByDisplayValue("payload.bin");
    const verifyButton = screen.getByRole("button", { name: "Verify capture" });
    await waitFor(() => expect(verifyButton).toBeEnabled());
    fireEvent.click(verifyButton);
    expect(await screen.findByText(expected)).toHaveAttribute("title", prefix);
    expect(screen.queryByText("1.23 MB")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "View details" }),
    ).not.toBeInTheDocument();
  },
);
it.each([
  "read-only",
  "epoch",
  "device",
  "disconnect",
  "additional source",
] as const)(
  "retires replacement consent after %s without erasing the recording draft",
  async (change) => {
    const start = vi.fn().mockResolvedValue(operation());
    const readMetadata = vi.fn().mockResolvedValue({
      fileRef: selectedFile.reference,
      purpose: "capture_target",
      length: "123",
      fingerprint: "c".repeat(64),
    });
    const session = {
      hostId: "host",
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    };
    const panel = (changed = false) => (
      <CaptureTools
        contextKey="host:1"
        watchActions={allowControlActions}
        labels={toolLabels}
        sessionRefs={
          changed && change === "read-only"
            ? []
            : [
                {
                  ...session,
                  sessionEpoch: changed && change === "epoch" ? "2" : "1",
                },
                ...(changed && change === "additional source"
                  ? [{ ...session, id: "peer", sessionId: "peer" }]
                  : []),
              ]
        }
        disabled={changed && change === "disconnect"}
        recordingDeviceId={changed && change === "device" ? "other" : "first"}
        onStart={start}
        readMetadata={readMetadata}
        pickFile={async () => selectedFile}
      />
    );
    const view = render(panel());
    await selectOption("Write mode", toolLabels.replace);
    fireEvent.click(
      screen.getByRole("button", { name: "Select capture target" }),
    );
    const confirm = screen.getByRole("checkbox", {
      name: "Confirm replacement",
    });
    const begin = screen.getByRole("button", { name: "Start capture" });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    await waitFor(() => expect(begin).toBeEnabled());
    view.rerender(panel());
    expect(confirm).toBeChecked();
    view.rerender(panel(true));
    expect(confirm).not.toBeChecked();
    view.rerender(panel());
    expect(confirm).not.toBeChecked();
    expect(begin).toBeDisabled();
    expect(screen.getByDisplayValue(selectedFile.name)).toBeVisible();
    fireEvent.click(begin);
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(begin).toBeEnabled());
  },
);
it("requires the current original fingerprint confirmation before a raw replace", async () => {
  const start = vi.fn().mockResolvedValue(operation());
  const readMetadata = vi.fn().mockResolvedValue({
    fileRef: selectedFile.reference,
    purpose: "capture_target",
    length: "123",
    fingerprint: "a".repeat(64),
  });
  const sessionRefs = [
    {
      hostId: "host",
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
  ];
  render(
    <CaptureTools
      watchActions={allowControlActions}
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={sessionRefs}
      pickFile={async () => selectedFile}
      onStart={start}
      {...{ readMetadata }}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture target" }),
  );
  await screen.findByDisplayValue("payload.bin");
  await selectOption("Write mode", toolLabels.replace);
  expect(screen.queryByDisplayValue("payload.bin")).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox")).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture target" }),
  );
  await screen.findByDisplayValue("payload.bin");
  await selectOption("Write mode", toolLabels.append);
  expect(screen.getByDisplayValue("payload.bin")).toBeVisible();
  await selectOption("Write mode", toolLabels.replace);
  await waitFor(() =>
    expect(readMetadata).toHaveBeenCalledWith(
      selectedFile.reference,
      expect.any(AbortSignal),
    ),
  );
  expect(screen.queryByText("a".repeat(64))).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
  expect(screen.getByRole("button", { name: "Start capture" })).toBeDisabled();
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: "Confirm replacement",
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start capture" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
  await waitFor(() =>
    expect(start).toHaveBeenCalledWith(
      {
        targetRef: selectedFile.reference,
        sessionRefs,
        mode: "raw",
        overflowPolicy: "stop",
        writeMode: "replace",
        storageLimits: defaults.captureStorageLimits,
        expectedFingerprint: "a".repeat(64),
      },
      expect.any(AbortSignal),
    ),
  );
});
it.each([
  {
    report: {
      ...verification,
      containerComplete: true,
      sourceContinuous: true,
      volumeResults: [],
      unsettledOperations: [],
    },
    expected: "Container complete · Source continuous · Recoverable",
  },
  {
    report: {
      ...verification,
      recoverable: false,
      verifiedPrefix: "0",
      sourceContinuous: true,
      volumeResults: [
        { volumeId: "A", status: "missing", verifiedPrefix: "0" },
      ],
    },
    expected: "Container incomplete · Source continuous · Not recoverable",
  },
  { report: undefined, expected: toolLabels.missingVerification },
])(
  "reports $expected without inferring recovery from a successful task",
  async ({ report, expected }) => {
    const user = userEvent.setup();
    const verify = vi.fn().mockResolvedValue({
      ...operation("verify"),
      actionId: "capture.verify",
      result: report && { kind: "capture_verification", value: report },
    });
    render(
      <CaptureTools
        watchActions={allowControlActions}
        contextKey="host:verdict"
        labels={toolLabels}
        sessionRefs={[]}
        pickFile={async () => selectedFile}
        onVerify={verify}
      />,
    );
    await user.click(screen.getByRole("tab", { name: "Playback" }));
    await user.click(
      screen.getByRole("button", { name: toolLabels.selectCapture }),
    );
    await user.click(screen.getByRole("button", { name: toolLabels.verify }));
    expect(await screen.findByText(expected)).toHaveAttribute("role", "status");
    const target = screen.queryByRole("button", {
      name: toolLabels.selectRecoveryTarget,
    });
    if (report?.recoverable) expect(target).toBeEnabled();
    else expect(target).toBeNull();
  },
);
it("shows actual corrupt and discontinuous evidence then recovers only the verified prefix to a separately picked target", async () => {
  const destination = {
    ...selectedFile,
    reference: { ...selectedFile.reference, id: "new-target" },
    name: "recovered",
  };
  const pick = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(destination);
  const recover = vi.fn().mockResolvedValue(operation());
  const verify = vi.fn().mockResolvedValue({
    ...operation(),
    result: { kind: "capture_verification", value: verification },
  });
  render(
    <CaptureTools
      watchActions={allowControlActions}
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={[]}
      pickFile={pick}
      onVerify={verify}
      onRecover={recover}
    />,
  );
  expect(verify).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue("payload.bin");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Verify capture" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Verify capture" }));
  await screen.findByText(/Container incomplete/);
  expect(
    screen.getByRole("group", { name: toolLabels.verify }),
  ).toHaveTextContent(
    "Container incomplete · Source discontinuous · Recoverable",
  );
  expect(screen.getByText(/Source discontinuous/)).toBeVisible();
  expect(screen.getByText("volume · Damaged")).toBeVisible();
  expect(screen.getByText(toolLabels.recoveryPreservesSource)).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: toolLabels.selectRecoveryTarget }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save verified prefix as" }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Save verified prefix as" }),
  );
  await waitFor(() =>
    expect(recover).toHaveBeenCalledWith(
      {
        verificationId: "verified-source",
        sourceFingerprint: "a".repeat(64),
        targetRef: destination.reference,
      },
      expect.any(AbortSignal),
    ),
  );
  expect(pick).toHaveBeenLastCalledWith(
    "captureTarget",
    expect.any(AbortSignal),
  );
});
it("retires recovery and all export targets on source replacement but not picker cancellation", async () => {
  const file = (name: string) => ({
    ...selectedFile,
    name,
    reference: { ...selectedFile.reference, id: name },
  });
  const pick = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(file("recovery-A"))
    .mockResolvedValueOnce(file("A.jsonl"))
    .mockResolvedValueOnce(file("A.csv"))
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(file("source-B"));
  const verify = vi.fn().mockResolvedValue({
    ...operation("proof"),
    actionId: "capture.verify",
    result: { kind: "capture_verification", value: verification },
  });
  const recover = vi.fn(),
    onExport = vi.fn();
  render(
    <CaptureTools
      contextKey="host:1"
      watchActions={allowControlActions}
      labels={toolLabels}
      sessionRefs={[]}
      pickFile={pick}
      onVerify={verify}
      onRecover={recover}
      onExport={onExport}
    />,
  );
  const user = userEvent.setup();
  const button = (name: string) => screen.getByRole("button", { name });
  const choose = () => user.click(button("Select capture source"));
  await user.click(screen.getByRole("tab", { name: "Playback" }));
  await choose();
  await user.click(button("Verify capture"));
  await user.click(button(toolLabels.selectRecoveryTarget));
  await user.click(button("Select JSONL destination"));
  await selectOption("Export format", "CSV");
  await user.click(button("Select CSV destination"));
  await choose();
  expect(button("Save verified prefix as")).toBeEnabled();
  expect(button("Export text as")).toBeEnabled();
  await choose();
  expect(screen.getByDisplayValue("source-B")).toBeVisible();
  expect(screen.queryByText(/Container incomplete/)).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue("A.csv")).not.toBeInTheDocument();
  expect(button("Export text as")).toBeDisabled();
  await selectOption("Export format", "JSONL");
  expect(screen.queryByDisplayValue("A.jsonl")).not.toBeInTheDocument();
  await user.click(button("Verify capture"));
  expect(screen.queryByDisplayValue("recovery-A")).not.toBeInTheDocument();
  await user.click(button("Save verified prefix as"));
  await user.click(button("Export text as"));
  expect(recover).not.toHaveBeenCalled();
  expect(onExport).not.toHaveBeenCalled();
});
it("uses an explicitly picked destination for text export and sends selected read-only replay timing", async () => {
  const destination = {
    ...selectedFile,
    reference: { ...selectedFile.reference, id: "text-target" },
  };
  const pick = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(destination);
  const exportText = vi.fn().mockResolvedValue(operation()),
    replay = vi.fn().mockResolvedValue(operation());
  render(
    <CaptureTools
      watchActions={allowControlActions}
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={[]}
      pickFile={pick}
      onExport={exportText}
      onReplay={replay}
    />,
  );
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue("payload.bin");
  expect(exportText).not.toHaveBeenCalled();
  expect(replay).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Select JSONL destination" }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Export text as" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Export text as" }));
  await waitFor(() =>
    expect(exportText).toHaveBeenCalledWith(
      { captureRef: selectedFile.reference, targetRef: destination.reference },
      expect.any(AbortSignal),
    ),
  );
  await selectOption("Replay timing", toolLabels.fastest);
  fireEvent.click(screen.getByRole("button", { name: "Open replay" }));
  await waitFor(() =>
    expect(replay).toHaveBeenCalledWith(
      { captureRef: selectedFile.reference, mode: "fastest" },
      expect.any(AbortSignal),
    ),
  );
});
it("exports a text log using the selected encoding, time, and direction", async () => {
  const destination = {
    ...selectedFile,
    name: "capture.txt",
    reference: { ...selectedFile.reference, id: "text-log-target" },
  };
  const pickFile = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(destination);
  const onExport = vi.fn().mockResolvedValue(operation());
  const user = userEvent.setup();
  render(
    <CaptureTools
      watchActions={allowControlActions}
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={[]}
      pickFile={pickFile}
      onExport={onExport}
    />,
  );
  await user.click(screen.getByRole("tab", { name: "Playback" }));
  await user.click(
    screen.getByRole("button", { name: toolLabels.selectCapture }),
  );
  await screen.findByDisplayValue("payload.bin");
  await selectOption(toolLabels.exportFormat, toolLabels.textLogFormat);
  await selectOption(toolLabels.textLogEncoding, "ISO-8859-1");
  await selectOption(toolLabels.textLogTimestamp, toolLabels.textLogSource);
  await selectOption(toolLabels.textLogDirection, "RX");
  const exportButton = screen.getByRole("button", {
    name: toolLabels.exportText,
  });
  expect(exportButton).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: toolLabels.selectTextTarget }),
  );
  expect(pickFile).toHaveBeenLastCalledWith(
    { exportCaptureTarget: "txt" },
    expect.any(AbortSignal),
  );
  await waitFor(() => expect(exportButton).toBeEnabled());
  await user.click(exportButton);
  expect(onExport).toHaveBeenCalledWith(
    {
      captureRef: selectedFile.reference,
      targetRef: destination.reference,
      format: "text",
      textOptions: {
        encoding: "iso-8859-1",
        timestamp: "source",
        direction: "rx",
      },
    },
    expect.any(AbortSignal),
  );
  await screen.findByText("Completed");
  await selectOption(toolLabels.textLogDirection, "TX");
  expect(screen.queryByText("Completed")).toBeNull();
  await selectOption(toolLabels.exportFormat, "JSONL");
  expect(
    screen.queryByRole("combobox", { name: toolLabels.textLogEncoding }),
  ).toBeNull();
  expect(exportButton).toBeDisabled();
});

it("keeps an active export bound to its host and target until a real terminal receipt", async () => {
  const pending = {
    ...operation("export-A"),
    actionId: "capture.export",
    state: "running" as const,
    revision: "1",
  };
  const done = { ...pending, state: "succeeded" as const, revision: "2" };
  const props = {
    contextKey: "host:1",
    labels: toolLabels,
    sessionRefs: [],
    watchActions: allowControlActions,
    openPlayback: true,
    pickFile: vi
      .fn()
      .mockResolvedValueOnce(selectedFile)
      .mockResolvedValueOnce({ ...selectedFile, name: "A.jsonl" })
      .mockResolvedValueOnce({ ...selectedFile, name: "B.jsonl" }),
    onExport: vi.fn().mockResolvedValue(pending),
  };
  const view = render(<CaptureTools {...props} />);
  const user = userEvent.setup();
  const button = (name: string) => screen.getByRole("button", { name });
  await user.click(button(toolLabels.selectCapture));
  await user.click(button(toolLabels.selectJsonlTarget));
  const submit = button(toolLabels.exportText);
  await user.click(submit);
  await screen.findByText("Running");
  expect(submit).toBeDisabled();
  view.rerender(
    <CaptureTools
      {...props}
      operations={[{ ...done, executionHostId: "foreign" }]}
    />,
  );
  expect(submit).toBeDisabled();
  expect(screen.getByText("Running")).toBeVisible();
  await user.click(submit);
  expect(props.onExport).toHaveBeenCalledOnce();
  view.rerender(<CaptureTools {...props} operations={[done]} />);
  expect(await screen.findByText("Completed")).toBeVisible();
  view.rerender(<CaptureTools {...props} operations={[pending]} />);
  expect(screen.getByText("Completed")).toBeVisible();
  view.rerender(<CaptureTools {...props} operations={[]} />);
  expect(submit).toBeEnabled();
  expect(screen.getByText("Completed")).toBeVisible();
  await user.click(button(toolLabels.selectJsonlTarget));
  expect(screen.getByDisplayValue("B.jsonl")).toBeVisible();
  expect(screen.queryByText("Completed")).toBeNull();
});

it("uses a separately picked CSV destination and keeps the JSONL destination", async () => {
  const jsonl = {
    ...selectedFile,
    name: "capture.jsonl",
    reference: { ...selectedFile.reference, id: "jsonl-target" },
  };
  const csv = {
    ...selectedFile,
    name: "capture.csv",
    reference: { ...selectedFile.reference, id: "csv-target" },
  };
  const pick = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(jsonl)
    .mockResolvedValueOnce(csv);
  const onExport = vi.fn().mockResolvedValue(operation());
  const watchActions = vi.fn(allowControlActions);
  render(
    <CaptureTools
      watchActions={watchActions}
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={[]}
      pickFile={pick}
      onExport={onExport}
    />,
  );
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue(selectedFile.name);
  fireEvent.click(
    screen.getByRole("button", { name: "Select JSONL destination" }),
  );
  await screen.findByDisplayValue(jsonl.name);
  expect(pick).toHaveBeenLastCalledWith(
    "exportJsonlTarget",
    expect.any(AbortSignal),
  );
  const exportButton = screen.getByRole("button", { name: "Export text as" });
  await waitFor(() => expect(exportButton).toBeEnabled());

  await selectOption("Export format", "CSV");
  expect(exportButton).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Select CSV destination" }),
  );
  await screen.findByDisplayValue(csv.name);
  expect(pick).toHaveBeenLastCalledWith(
    "exportCsvTarget",
    expect.any(AbortSignal),
  );
  const params = {
    captureRef: selectedFile.reference,
    targetRef: csv.reference,
    format: "csv",
  };
  await waitFor(() => expect(exportButton).toBeEnabled());
  expect(watchActions).toHaveBeenLastCalledWith(
    expect.arrayContaining([
      expect.objectContaining({ actionId: "capture.export", params }),
    ]),
    expect.any(Function),
  );
  fireEvent.click(exportButton);
  await waitFor(() =>
    expect(onExport).toHaveBeenCalledWith(params, expect.any(AbortSignal)),
  );

  await selectOption("Export format", "JSONL");
  await waitFor(() => expect(exportButton).toBeEnabled());
  fireEvent.click(exportButton);
  await waitFor(() =>
    expect(onExport).toHaveBeenLastCalledWith(
      { captureRef: selectedFile.reference, targetRef: jsonl.reference },
      expect.any(AbortSignal),
    ),
  );
});
it("leaves the playback page usable after cancelling close and ignores an old source during retry", async () => {
  const listeners = new Set<() => void>();
  let finish!: (file: typeof selectedFile) => void;
  let retry!: (file: typeof selectedFile) => void;
  const pickFile = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        retry = resolve;
      }),
    );
  const replay = vi.fn();
  render(
    <WorkbenchBeforeLeave.Provider value={listeners}>
      <CaptureTools
        openPlayback
        contextKey="host:1"
        labels={toolLabels}
        sessionRefs={[]}
        pickFile={pickFile}
        watchActions={allowControlActions}
        onReplay={replay}
      />
    </WorkbenchBeforeLeave.Provider>,
  );
  const choose = screen.getByRole("button", { name: toolLabels.selectCapture });
  fireEvent.click(choose);
  await screen.findByDisplayValue(selectedFile.name);
  fireEvent.click(choose);
  fireEvent.click(choose);
  expect(pickFile).toHaveBeenCalledTimes(2);
  act(() => listeners.forEach((stop) => stop()));
  expect(pickFile.mock.calls[1]![1].aborted).toBe(true);
  fireEvent.click(choose);
  await act(async () => finish({ ...selectedFile, name: "obsolete.swbc" }));
  expect(screen.getByDisplayValue(selectedFile.name)).toBeVisible();
  expect(choose).toHaveAttribute("aria-disabled", "true");
  await act(async () => retry({ ...selectedFile, name: "current.swbc" }));
  expect(screen.getByDisplayValue("current.swbc")).toBeVisible();
  expect(replay).not.toHaveBeenCalled();
});

it("uses the enabled SQLite formatter and drops its destination when that formatter disappears", async () => {
  const actionId = "swb.market.sqlite-log.export";
  const spec: ActionSpec = {
    actionId,
    kind: "action",
    targetKinds: ["capture", "file"],
    inputSchema: {},
    outputSchema: {
      "x-swb-capture-export": "sqlite",
      type: "boolean",
      const: true,
    },
    executionLocation: "resource_host",
    permissions: ["content.read"],
    stateScopes: [],
    eventTypes: [],
    cancellation: "cooperative",
    revealTarget: { pageId: "workbench" },
  };
  const destination = {
    ...selectedFile,
    name: "capture.sqlite",
    reference: { ...selectedFile.reference, id: "sqlite-target" },
  };
  const props = {
    contextKey: "host:1",
    labels: toolLabels,
    sessionRefs: [],
    watchActions: vi.fn(allowControlActions),
    pickFile: vi
      .fn()
      .mockResolvedValueOnce(selectedFile)
      .mockResolvedValueOnce({
        ...selectedFile,
        name: "previous.jsonl",
        reference: { ...selectedFile.reference, id: "previous" },
      })
      .mockResolvedValueOnce(destination),
    onExport: vi.fn(),
    onPluginExport: vi.fn().mockResolvedValue(operation()),
  };
  const view = render(<CaptureTools {...props} catalog={[spec]} />);
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue(selectedFile.name);
  fireEvent.click(
    screen.getByRole("button", { name: "Select JSONL destination" }),
  );
  await screen.findByDisplayValue("previous.jsonl");
  await selectOption("Export format", "SQLite");
  fireEvent.click(
    screen.getByRole("button", { name: "Select export destination" }),
  );
  await screen.findByDisplayValue(destination.name);
  expect(props.pickFile).toHaveBeenLastCalledWith(
    { exportCaptureTarget: "sqlite" },
    expect.any(AbortSignal),
  );
  const params = {
    captureRef: selectedFile.reference,
    targetRef: destination.reference,
  };
  await waitFor(() =>
    expect(props.watchActions).toHaveBeenLastCalledWith(
      expect.arrayContaining([expect.objectContaining({ actionId, params })]),
      expect.any(Function),
    ),
  );
  const exportButton = screen.getByRole("button", { name: "Export text as" });
  await waitFor(() => expect(exportButton).toBeEnabled());
  fireEvent.click(exportButton);
  await waitFor(() =>
    expect(props.onPluginExport).toHaveBeenCalledWith(
      actionId,
      params,
      expect.any(AbortSignal),
    ),
  );
  expect(props.onExport).not.toHaveBeenCalled();
  await screen.findByText("Completed");
  view.rerender(<CaptureTools {...props} catalog={[]} />);
  expect(screen.queryByText("Completed")).toBeNull();
  expect(screen.queryByDisplayValue(destination.name)).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Select JSONL destination" }),
  ).toBeInTheDocument();
  expect(screen.queryByDisplayValue("previous.jsonl")).toBeNull();
  expect(exportButton).toBeDisabled();
  view.rerender(<CaptureTools {...props} catalog={[spec]} />);
  expect(
    screen.getByRole("combobox", { name: "Export format" }),
  ).toHaveTextContent("JSONL");
  await selectOption("Export format", "SQLite");
  expect(screen.queryByDisplayValue(destination.name)).toBeNull();
  expect(exportButton).toBeDisabled();
  expect(props.onExport).not.toHaveBeenCalled();
  let finish!: (file: typeof destination) => void;
  props.pickFile.mockReturnValueOnce(
    new Promise((done) => {
      finish = done;
    }),
  );
  const chooseExport = screen.getByRole("button", {
    name: "Select export destination",
  });
  fireEvent.click(chooseExport);
  const pending = props.pickFile.mock.calls.at(-1)?.[1] as AbortSignal;
  view.rerender(<CaptureTools {...props} catalog={[]} />);
  view.rerender(<CaptureTools {...props} catalog={[spec]} />);
  await act(async () => finish(destination));
  await selectOption("Export format", "SQLite");
  expect(screen.queryByDisplayValue(destination.name)).toBeNull();
  expect(pending.aborted).toBe(true);
  expect(exportButton).toBeDisabled();
  expect(props.onPluginExport).toHaveBeenCalledTimes(1);
});
it("tracks the actual verification operation and retains its report when recovery fails", async () => {
  const selected = { ...operation("verify"), state: "running" as const };
  const pick = vi.fn().mockResolvedValue(selectedFile);
  const props = {
    contextKey: "host:1",
    labels: toolLabels,
    sessionRefs: [],
    pickFile: pick,
    onVerify: async () => selected,
    onRecover: async () => {
      throw {
        code: "TARGET_EXISTS",
        message: "Original retained",
        retryable: false,
      };
    },
  };
  const view = render(
    <CaptureTools
      watchActions={allowControlActions}
      {...props}
      operations={[]}
    />,
  );
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue("payload.bin");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Verify capture" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Verify capture" }));
  await screen.findByText("Running");
  expect(
    screen.queryByRole("button", { name: "Save verified prefix as" }),
  ).not.toBeInTheDocument();
  view.rerender(
    <CaptureTools
      watchActions={allowControlActions}
      {...props}
      operations={[
        {
          ...selected,
          state: "succeeded",
          result: { kind: "capture_verification", value: verification },
        },
      ]}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: toolLabels.selectRecoveryTarget }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save verified prefix as" }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Save verified prefix as" }),
  );
  await screen.findByRole("alert");
  expect(screen.getByRole("alert")).toHaveTextContent(
    toolLabels.operationText.failure("TARGET_EXISTS"),
  );
  expect(getUserLog().some((entry) => entry.code === "TARGET_EXISTS")).toBe(
    true,
  );
  expect(screen.getByText(/Source discontinuous/)).toBeVisible();
  expect(
    screen.getByText(toolLabels.recoveryVolumeCorrupt, { exact: false }),
  ).toBeVisible();
  expect(
    screen.queryByRole("textbox", { name: "View details" }),
  ).not.toBeInTheDocument();
});
it("locks the accepted recovery to its destination and requires a fresh verification before retry", async () => {
  const pending = {
    ...operation("recover"),
    actionId: "capture.recover",
    state: "running" as const,
  };
  const target = {
    ...selectedFile,
    name: "copy.swbc",
    reference: { ...selectedFile.reference, id: "copy" },
  };
  let checks = 0;
  const verify = vi.fn().mockImplementation(async () => ({
    ...operation("verify-" + ++checks),
    actionId: "capture.verify",
    result: {
      kind: "capture_verification",
      value: { ...verification, verificationId: "proof-" + checks },
    },
  }));
  const props = {
    contextKey: "host:1",
    openPlayback: true,
    labels: toolLabels,
    sessionRefs: [],
    watchActions: allowControlActions,
    pickFile: vi
      .fn()
      .mockResolvedValueOnce(selectedFile)
      .mockResolvedValueOnce(target)
      .mockResolvedValueOnce(target),
    onVerify: verify,
    onRecover: vi
      .fn()
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({
        ...operation("copy-done"),
        actionId: "capture.recover",
      }),
  };
  const view = render(<CaptureTools {...props} />);
  const user = userEvent.setup();
  const button = (name: string) => screen.getByRole("button", { name });
  await user.click(button(toolLabels.selectCapture));
  await user.click(button(toolLabels.verify));
  await user.click(button(toolLabels.selectRecoveryTarget));
  await user.click(button(toolLabels.recoverPrefix));
  await screen.findByText("Running");
  expect(button(toolLabels.selectRecoveryTarget)).toBeDisabled();
  expect(button(toolLabels.verify)).toBeDisabled();
  expect(button(toolLabels.selectCapture)).toBeDisabled();
  view.rerender(
    <CaptureTools
      {...props}
      operations={[
        {
          ...pending,
          revision: "2",
          state: "failed",
          error: {
            code: "TARGET_EXISTS",
            message: "Target exists",
            retryable: false,
          },
        },
      ]}
    />,
  );
  expect(button(toolLabels.selectRecoveryTarget)).toBeDisabled();
  expect(button(toolLabels.selectCapture)).toBeEnabled();
  expect(screen.getByDisplayValue(target.name)).toBeVisible();
  const retry = button("Verify again");
  await user.click(retry);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(screen.queryByDisplayValue(target.name)).toBeNull();
  expect(
    screen.queryByText(toolLabels.operationText.failure("TARGET_EXISTS")),
  ).toBeNull();
  expect(button(toolLabels.recoverPrefix)).toBeDisabled();
  expect(props.onRecover).toHaveBeenCalledOnce();
  await user.click(button(toolLabels.selectRecoveryTarget));
  await user.click(button(toolLabels.recoverPrefix));
  expect(props.onRecover).toHaveBeenLastCalledWith(
    expect.objectContaining({
      verificationId: "proof-2",
      targetRef: target.reference,
    }),
    expect.any(AbortSignal),
  );
  expect(button(toolLabels.selectRecoveryTarget)).toBeDisabled();
  expect(screen.getByDisplayValue(target.name)).toBeVisible();
  expect(
    screen.getByRole("group", { name: toolLabels.recoverPrefix }),
  ).toHaveTextContent("Completed");
});
it("aborts verification and drops a late report when attachment generation changes", async () => {
  let signal: AbortSignal | undefined,
    resolve!: (value: ReturnType<typeof operation>) => void;
  const props = {
    labels: toolLabels,
    sessionRefs: [],
    pickFile: async () => selectedFile,
    onVerify: (_params: unknown, s?: AbortSignal) => {
      signal = s;
      return new Promise<ReturnType<typeof operation>>((done) => {
        resolve = done;
      });
    },
  };
  const view = render(
    <CaptureTools
      watchActions={allowControlActions}
      {...props}
      contextKey="host:1"
    />,
  );
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue("payload.bin");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Verify capture" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Verify capture" }));
  view.rerender(
    <CaptureTools
      watchActions={allowControlActions}
      {...props}
      contextKey="host:2"
    />,
  );
  expect(signal?.aborted).toBe(true);
  await act(async () =>
    resolve({
      ...operation(),
      result: { kind: "capture_verification", value: verification },
    }),
  );
  expect(screen.queryByText(/Container incomplete/)).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  expect(
    screen.queryByRole("button", { name: "Save verified prefix as" }),
  ).not.toBeInTheDocument();
});

it("keeps source rights independent and invalidates replay timing and source reference grants", async () => {
  const observer = observeControlActions();
  const verify = vi.fn(),
    replay = vi.fn();
  const sourceSubscription = async (
    reference: typeof selectedFile.reference,
    mode: "original_timing" | "fastest",
  ) =>
    waitFor(() => {
      const subscription = observer.subscriptions
        .slice()
        .reverse()
        .find((value) => !value.stopped);
      expect(subscription?.inputs).toEqual([
        {
          actionId: "capture.verify",
          target: {
            hostId: reference.hostId,
            kind: reference.kind,
            id: reference.id,
          },
          params: { captureRef: reference },
        },
        {
          actionId: "replay.open",
          target: {
            hostId: reference.hostId,
            kind: reference.kind,
            id: reference.id,
          },
          params: { captureRef: reference, mode },
        },
      ]);
      if (!subscription)
        throw new Error("Capture source action subscription is not registered");
      return subscription;
    });
  const second = {
    ...selectedFile,
    name: "second.capture",
    reference: { ...selectedFile.reference, id: "second", revision: "4" },
  };
  const pick = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(second);
  render(
    <CaptureTools
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={[]}
      pickFile={pick}
      onVerify={verify}
      onReplay={replay}
      watchActions={observer.watchActions}
    />,
  );
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  expect(
    screen.getByRole("button", { name: "Select capture source" }),
  ).toBeEnabled();
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue("payload.bin");
  const verifyButton = () =>
    screen.getByRole("button", { name: "Verify capture" });
  const replayButton = () =>
    screen.getByRole("button", { name: "Open replay" });
  expect(verifyButton()).toBeDisabled();
  expect(replayButton()).toBeDisabled();
  const first = await sourceSubscription(
    selectedFile.reference,
    "original_timing",
  );
  act(() =>
    observer.publish(first, (input) => input.actionId === "capture.verify"),
  );
  expect(verifyButton()).toBeEnabled();
  expect(replayButton()).toBeDisabled();
  act(() =>
    observer.publish(first, (input) => input.actionId === "replay.open"),
  );
  expect(verifyButton()).toBeDisabled();
  expect(replayButton()).toBeEnabled();
  await selectOption("Replay timing", toolLabels.fastest);
  expect(replayButton()).toBeDisabled();
  const timing = await sourceSubscription(selectedFile.reference, "fastest");
  act(() => observer.publish(first, () => true));
  expect(replayButton()).toBeDisabled();
  expect(timing.inputs).toContainEqual({
    actionId: "replay.open",
    target: { hostId: "host", kind: "file", id: "source" },
    params: { captureRef: selectedFile.reference, mode: "fastest" },
  });
  act(() => observer.publish(timing, () => true));
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue("second.capture");
  expect(replayButton()).toBeDisabled();
  await sourceSubscription(second.reference, "fastest");
  act(() => observer.publish(timing, () => true));
  expect(replayButton()).toBeDisabled();
  fireEvent.click(replayButton());
  expect(replay).not.toHaveBeenCalled();
  expect(verify).not.toHaveBeenCalled();
});
it("observes a complete recovery token and selected destination without starting work, then clears grants for a replacement token", async () => {
  const observer = observeControlActions();
  const actionSubscription = (expected: {
    actionId: string;
    target: { hostId: string; kind: string; id: string };
    params: unknown;
  }) =>
    waitFor(() => {
      // 文件名已渲染不代表权限 effect 已建立；等待当前输入的订阅。
      const subscription = observer.subscriptions
        .slice()
        .reverse()
        .find((value) => !value.stopped);
      expect(subscription?.inputs).toContainEqual(expected);
      if (!subscription)
        throw new Error("Capture action subscription is not registered");
      return subscription;
    });
  const selected = {
    ...operation("verification"),
    state: "succeeded" as const,
    result: { kind: "capture_verification" as const, value: verification },
  };
  const targetFile = {
    ...selectedFile,
    name: "recovery-target",
    reference: { ...selectedFile.reference, id: "target" },
  };
  const pick = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(targetFile);
  const recover = vi.fn(),
    exportText = vi.fn();
  const props = {
    contextKey: "host:1",
    labels: toolLabels,
    sessionRefs: [],
    pickFile: pick,
    onVerify: async () => selected,
    onRecover: recover,
    onExport: exportText,
    watchActions: observer.watchActions,
  };
  const view = render(<CaptureTools {...props} operations={[selected]} />);
  await userEvent.setup().click(screen.getByRole("tab", { name: "Playback" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture source" }),
  );
  await screen.findByDisplayValue("payload.bin");
  const source = await actionSubscription({
    actionId: "capture.verify",
    target: { hostId: "host", kind: "file", id: "source" },
    params: { captureRef: selectedFile.reference },
  });
  act(() =>
    observer.publish(source, (input) => input.actionId === "capture.verify"),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Verify capture" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Verify capture" }));
  await screen.findByText(/Container incomplete/);
  expect(
    screen.getByRole("button", { name: toolLabels.selectRecoveryTarget }),
  ).toBeEnabled();
  fireEvent.click(
    screen.getByRole("button", { name: toolLabels.selectRecoveryTarget }),
  );
  await screen.findByDisplayValue("recovery-target");
  expect(recover).not.toHaveBeenCalled();
  expect(exportText).not.toHaveBeenCalled();
  const recoverButton = () =>
    screen.getByRole("button", { name: "Save verified prefix as" });
  const exportButton = () =>
    screen.getByRole("button", { name: "Export text as" });
  expect(recoverButton()).toBeDisabled();
  expect(exportButton()).toBeDisabled();
  const first = await actionSubscription({
    actionId: "capture.recover",
    target: { hostId: "host", kind: "file", id: "target" },
    params: {
      verificationId: "verified-source",
      sourceFingerprint: "a".repeat(64),
      targetRef: targetFile.reference,
    },
  });
  act(() =>
    first.listener(
      first.inputs.map((input) => ({
        input,
        result: null,
        error:
          input.actionId === "capture.recover"
            ? Object.assign(new Error("Target already exists"), {
                code: "TARGET_EXISTS",
              })
            : null,
      })),
    ),
  );
  expect(recoverButton()).toBeDisabled();
  expect(
    screen.getByText(toolLabels.operationText.failure("TARGET_EXISTS")),
  ).toBeVisible();
  expect(screen.getByText("volume · Damaged")).toBeVisible();
  act(() =>
    observer.publish(first, (input) => input.actionId === "capture.recover"),
  );
  expect(recoverButton()).toBeEnabled();
  expect(exportButton()).toBeDisabled();
  view.rerender(
    <CaptureTools
      {...props}
      operations={[
        {
          ...selected,
          result: {
            kind: "capture_verification",
            value: {
              ...verification,
              verificationId: "replacement-token",
              sourceFingerprint: "b".repeat(64),
            },
          },
        },
      ]}
    />,
  );
  expect(recoverButton()).toBeDisabled();
  expect(screen.queryByDisplayValue(targetFile.name)).not.toBeInTheDocument();
  act(() => observer.publish(first, () => true));
  expect(recoverButton()).toBeDisabled();
  expect(recover).not.toHaveBeenCalled();
});
it("gates capture start by exact target, write mode and source session epoch", async () => {
  const observer = observeControlActions();
  const start = vi.fn();
  const firstSession = {
    hostId: "host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  };
  const props = {
    contextKey: "host:1",
    labels: toolLabels,
    pickFile: async () => selectedFile,
    onStart: start,
    watchActions: observer.watchActions,
  };
  const view = render(<CaptureTools {...props} sessionRefs={[firstSession]} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture target" }),
  );
  await screen.findByDisplayValue("payload.bin");
  const button = () => screen.getByRole("button", { name: "Start capture" });
  expect(button()).toBeDisabled();
  const first = await waitFor(() => {
    const subscription = observer.subscriptions.at(-1);
    expect(subscription?.inputs).toContainEqual({
      actionId: "capture.start",
      target: { hostId: "host", kind: "file", id: "source" },
      params: {
        targetRef: selectedFile.reference,
        sessionRefs: [firstSession],
        mode: "raw",
        overflowPolicy: "stop",
        writeMode: "create_new",
        storageLimits: defaults.captureStorageLimits,
      },
    });
    return subscription!;
  });
  act(() => observer.publish(first, () => false));
  expect(button()).toBeDisabled();
  fireEvent.click(button());
  expect(start).not.toHaveBeenCalled();
  act(() => observer.publish(first, () => true));
  expect(button()).toBeEnabled();
  await selectOption("Write mode", toolLabels.append);
  expect(button()).toBeDisabled();
  act(() => observer.publish(first, () => true));
  expect(button()).toBeDisabled();
  expect(screen.queryByDisplayValue("payload.bin")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture target" }),
  );
  await screen.findByDisplayValue("payload.bin");
  const append = await waitFor(() => {
    const subscription = observer.subscriptions.at(-1)!;
    expect(subscription).not.toBe(first);
    return subscription;
  });
  act(() => observer.publish(append, () => true));
  expect(button()).toBeEnabled();
  view.rerender(
    <CaptureTools
      {...props}
      sessionRefs={[{ ...firstSession, sessionEpoch: "2" }]}
    />,
  );
  expect(button()).toBeDisabled();
  act(() => observer.publish(append, () => true));
  expect(button()).toBeDisabled();
  await waitFor(() =>
    expect(observer.subscriptions.at(-1)?.inputs).toContainEqual({
      actionId: "capture.start",
      target: { hostId: "host", kind: "file", id: "source" },
      params: {
        targetRef: selectedFile.reference,
        sessionRefs: [{ ...firstSession, sessionEpoch: "2" }],
        mode: "raw",
        overflowPolicy: "stop",
        writeMode: "append",
        storageLimits: defaults.captureStorageLimits,
      },
    }),
  );
});

it("clears replacement evidence and confirmation when selection is cancelled or metadata fails", async () => {
  const readMetadata = vi
    .fn()
    .mockResolvedValueOnce({
      fileRef: selectedFile.reference,
      purpose: "capture_target",
      length: "123",
      fingerprint: "a".repeat(64),
    })
    .mockRejectedValueOnce(
      Object.assign(new Error("Private metadata failure"), {
        code: "REVISION_CONFLICT",
      }),
    );
  const pickFile = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(selectedFile);
  render(
    <CaptureTools
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={[{ hostId: "host", kind: "session", id: "session" }]}
      pickFile={pickFile}
      readMetadata={readMetadata}
      watchActions={allowControlActions}
      onStart={vi.fn()}
    />,
  );
  await selectOption("Write mode", toolLabels.replace);
  const pick = () =>
    screen.getByRole("button", { name: "Select capture target" });
  fireEvent.click(pick());
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start capture" })).toBeEnabled(),
  );
  fireEvent.click(pick());
  await waitFor(() => expect(pick()).toBeEnabled());
  expect(screen.queryByLabelText("Target revision")).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(screen.getByRole("checkbox")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Start capture" })).toBeDisabled();
  fireEvent.click(pick());
  expect(await screen.findByRole("alert")).toHaveTextContent(
    toolLabels.operationText.failure("REVISION_CONFLICT"),
  );
  expect(getUserLog().some((entry) => entry.code === "REVISION_CONFLICT")).toBe(
    true,
  );
  expect(screen.queryByLabelText("Target revision")).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox")).toBeDisabled();
});
it("aborts metadata on attachment change and ignores a late snapshot", async () => {
  let resolve!: (
    value: import("@serial-workbench/contracts").FileMetadata,
  ) => void;
  let pending: AbortSignal | undefined;
  const props = {
    labels: toolLabels,
    sessionRefs: [{ hostId: "host", kind: "session", id: "session" }],
    watchActions: allowControlActions,
    pickFile: async () => selectedFile,
    readMetadata: vi.fn((_ref: unknown, signal?: AbortSignal) => {
      pending = signal;
      return new Promise<import("@serial-workbench/contracts").FileMetadata>(
        (done) => {
          resolve = done;
        },
      );
    }),
  };
  props.readMetadata.mockResolvedValueOnce({
    fileRef: selectedFile.reference,
    purpose: "capture_target",
    length: "123",
    fingerprint: "a".repeat(64),
  });
  const view = render(<CaptureTools {...props} contextKey="host:1" />);
  await selectOption("Write mode", toolLabels.replace);
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture target" }),
  );
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
  view.rerender(<CaptureTools {...props} contextKey="host:2" />);
  expect(screen.queryByLabelText("Target revision")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture target" }),
  );
  await waitFor(() => expect(props.readMetadata).toHaveBeenCalledTimes(2));
  view.rerender(<CaptureTools {...props} contextKey="host:3" />);
  expect(pending?.aborted).toBe(true);
  await act(async () =>
    resolve({
      fileRef: selectedFile.reference,
      purpose: "capture_target",
      length: "123",
      fingerprint: "b".repeat(64),
    }),
  );
  expect(screen.queryByDisplayValue("payload.bin")).not.toBeInTheDocument();
  expect(screen.queryByText("b".repeat(64))).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Target revision")).not.toBeInTheDocument();
});

it("offers independent integer MiB storage limits from Host defaults in Advanced", async () => {
  render(
    <CaptureTools
      labels={toolLabels}
      sessionRefs={[]}
      contextKey="host:1"
      watchActions={allowControlActions}
    />,
  );
  expect(screen.queryByLabelText("Capacity (MiB)")).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  expect(screen.getByLabelText("Capacity (MiB)")).toHaveValue("1024");
  expect(screen.getByLabelText("Disk reserve (MiB)")).toHaveValue("128");
  const input = screen.getByRole("textbox", { name: "Capacity (MiB)" });
  const user = userEvent.setup();
  await user.clear(input);
  await user.paste("1\n2");
  expect(input).toHaveValue("1 2");
  expect(input).toHaveAttribute("aria-invalid", "true");
});

it("uses exact MiB bytes for both action checks and capture invocation and sends nothing for invalid limits", async () => {
  const observer = observeControlActions();
  const start = vi.fn().mockResolvedValue(operation());
  render(
    <CaptureTools
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={[{ hostId: "host", kind: "session", id: "session" }]}
      pickFile={async () => selectedFile}
      watchActions={observer.watchActions}
      onStart={start}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Select capture target" }),
  );
  await screen.findByDisplayValue("payload.bin");
  await userEvent.setup().click(screen.getByRole("tab", { name: "Advanced" }));
  fireEvent.change(screen.getByLabelText("Capacity (MiB)"), {
    target: { value: "9007199254741" },
  });
  fireEvent.change(screen.getByLabelText("Disk reserve (MiB)"), {
    target: { value: "0" },
  });
  const checked = observer.subscriptions.at(-1)!;
  act(() => observer.publish(checked, () => true));
  fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
  await waitFor(() => expect(start).toHaveBeenCalledOnce());
  const input = checked.inputs.find(
    (value) => value.actionId === "capture.start",
  )!;
  expect(start.mock.calls[0]?.[0]).toBe(input.params);
  expect(input.params).toMatchObject({
    storageLimits: {
      capacityBytes: (9007199254741n * 1048576n).toString(),
      reserveBytes: "0",
    },
  });
  for (const invalid of ["", "0", "1.5", "17592186044416", "-1"]) {
    fireEvent.change(screen.getByLabelText("Capacity (MiB)"), {
      target: { value: invalid },
    });
    expect(
      screen.getByRole("button", { name: "Start capture" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Capacity (MiB)")).toHaveAccessibleDescription(
      /17592186044415/,
    );
    expect(screen.getByLabelText("Disk reserve (MiB)")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
  }
  expect(start).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("Capacity (MiB)"), {
    target: { value: "1" },
  });
  for (const invalid of ["", "-1", "1.1", "17592186044416"]) {
    fireEvent.change(screen.getByLabelText("Disk reserve (MiB)"), {
      target: { value: invalid },
    });
    expect(
      screen.getByLabelText("Disk reserve (MiB)"),
    ).toHaveAccessibleDescription(/17592186044415/);
    expect(screen.getByLabelText("Capacity (MiB)")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    expect(
      screen.getByRole("button", { name: "Start capture" }),
    ).toBeDisabled();
  }
});

it("allows a new target selection while metadata is pending and ignores the old target snapshot", async () => {
  let finish!: (
    value: import("@serial-workbench/contracts").FileMetadata,
  ) => void;
  let pending: AbortSignal | undefined;
  const second = {
    ...selectedFile,
    name: "second-target",
    reference: { ...selectedFile.reference, id: "second", revision: "4" },
  };
  const pick = vi
    .fn()
    .mockResolvedValueOnce(selectedFile)
    .mockResolvedValueOnce(second);
  const readMetadata = vi
    .fn()
    .mockImplementationOnce((_ref: unknown, signal?: AbortSignal) => {
      pending = signal;
      return new Promise((done) => {
        finish = done;
      });
    })
    .mockResolvedValueOnce({
      fileRef: second.reference,
      purpose: "capture_target",
      length: "1",
      fingerprint: "b".repeat(64),
    });
  render(
    <CaptureTools
      contextKey="host:1"
      labels={toolLabels}
      sessionRefs={[{ hostId: "host", kind: "session", id: "session" }]}
      pickFile={pick}
      readMetadata={readMetadata}
      watchActions={allowControlActions}
    />,
  );
  const select = () =>
    screen.getByRole("button", { name: "Select capture target" });
  await selectOption("Write mode", toolLabels.replace);
  fireEvent.click(select());
  await waitFor(() => expect(readMetadata).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText("Target revision")).not.toBeInTheDocument();
  expect(select()).toBeEnabled();
  fireEvent.click(select());
  await screen.findByDisplayValue("second-target");
  expect(pending?.aborted).toBe(true);
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
  await act(async () =>
    finish({
      fileRef: selectedFile.reference,
      purpose: "capture_target",
      length: "1",
      fingerprint: "a".repeat(64),
    }),
  );
  expect(screen.getByDisplayValue("second-target")).toBeInTheDocument();
  expect(screen.getByRole("checkbox")).toBeEnabled();
});

it("keeps storage drafts independent between two capture forms", async () => {
  render(
    <>
      <CaptureTools
        contextKey="one"
        labels={toolLabels}
        sessionRefs={[]}
        watchActions={allowControlActions}
      />
      <CaptureTools
        contextKey="two"
        labels={toolLabels}
        sessionRefs={[]}
        watchActions={allowControlActions}
      />
    </>,
  );
  for (const tab of screen.getAllByRole("tab", { name: "Advanced" }))
    await userEvent.setup().click(tab);
  const capacities = screen.getAllByLabelText("Capacity (MiB)");
  fireEvent.change(capacities[0]!, { target: { value: "4" } });
  expect(capacities[0]).toHaveValue("4");
  expect(capacities[1]).toHaveValue("1024");
  expect(screen.getAllByLabelText("Disk reserve (MiB)")[1]).toHaveValue("128");
});
