import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation, Target } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import type { SelectedFileResource } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { ymodemReceive, ymodemSend } from "./file-protocol-actions";
import { operationText } from "./operation-text";
import { operation } from "./test-fixtures";
import { YmodemTransfer } from "./ymodem-transfer";

const t = createTranslator(en);
const target: Target = {
  hostId: "file-host",
  kind: "session",
  id: "session-4",
  sessionId: "session-4",
  sessionEpoch: "19",
};
afterEach(cleanup);

function file(id: string, name: string, length: string): SelectedFileResource {
  return {
    reference: { hostId: target.hostId, kind: "file", id, revision: "5" },
    name,
    mime: "application/octet-stream",
    length,
  };
}

function fixture(
  actionId: string,
  files: SelectedFileResource[],
  result?: Operation["result"],
) {
  const admitted: Operation = {
    ...operation(undefined, target.id),
    executionHostId: target.hostId,
    target,
    actionId,
    state: "queued",
  };
  const pickFile = vi.fn<HostContextValue["pickFile"]>();
  files.forEach((item) => pickFile.mockResolvedValueOnce(item));
  const host = {
    pickFile,
    invoke: vi.fn<HostContextValue["invoke"]>().mockResolvedValue(admitted),
    readFile: vi.fn<HostContextValue["readFile"]>(),
    waitForOperation: vi
      .fn<HostContextValue["waitForOperation"]>()
      .mockResolvedValue({
        ...admitted,
        revision: "50",
        state: "cancelled",
        result,
      }),
    watchActions: vi.fn<HostContextValue["watchActions"]>(() => () => {}),
  };
  const user = userEvent.setup();
  render(
    <YmodemTransfer
      t={t}
      host={host}
      target={target}
      operations={[]}
      disabled={false}
      revision="21"
      readCursor={async () => "741"}
      operationText={operationText(t, (code) => code ?? "Failed")}
    />,
  );
  return { user, host };
}

it("adds files in selection order and requires unique wire names before explicit send", async () => {
  const first = file("file-first", "image.bin", "1025");
  const second = file("file-second", "IMAGE.BIN", "0");
  const { user, host } = fixture(ymodemSend, [first, second]);
  const add = screen.getByRole("button", { name: "Add file" });
  const start = () =>
    screen.getByRole("button", { name: "Send batch with YMODEM" });
  expect(start()).toBeDisabled();
  await user.click(add);
  await user.click(add);
  const names = screen.getAllByRole("textbox", { name: "Name on peer" });
  expect(names[1]).toHaveAttribute("aria-invalid", "true");
  expect(start()).toBeDisabled();
  await user.clear(names[1]!);
  await user.type(names[1]!, "second.bin");
  expect(host.invoke).not.toHaveBeenCalled();
  await user.click(start());
  expect(host.invoke).toHaveBeenCalledExactlyOnceWith(
    {
      actionId: ymodemSend,
      target,
      expectedRevision: "21",
      executionMode: "independent",
      params: {
        startEventSeq: "741",
        blockBytes: "1024",
        sources: [
          { sourceRef: first.reference, name: "image.bin" },
          { sourceRef: second.reference, name: "second.bin" },
        ],
      },
    },
    expect.any(AbortSignal),
  );
});

it("shows exact file and batch overages and rechecks the remaining selection", async () => {
  const full = Array.from({ length: 4 }, (_, i) =>
    file(String(i), i + ".bin", "67108864"),
  );
  const { user, host } = fixture(ymodemSend, [
    ...full,
    file("extra", "extra.bin", "1"),
    file("large", "large.bin", "67108865"),
    file("bad", "bad.bin", "?"),
  ]);
  const add = screen.getByRole("button", { name: "Add file" });
  const start = () =>
    screen.getByRole("button", { name: "Send batch with YMODEM" });
  for (const _file of full) await user.click(add);
  expect(start()).toBeEnabled();
  expect(screen.getByRole("status")).toHaveTextContent(
    "4 of 32 files, 268,435,456 B",
  );
  await user.click(add);
  expect(screen.getByRole("status")).toHaveTextContent(
    "268,435,457 B (1 B over limit)",
  );
  expect(start()).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Remove extra.bin" }));
  expect(start()).toBeEnabled();
  await user.click(add);
  expect(screen.getByText("67,108,865 B (1 B over limit)")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Remove 0.bin" }));
  await user.click(screen.getByRole("button", { name: "Remove 1.bin" }));
  expect(start()).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Remove large.bin" }));
  await user.click(add);
  expect(screen.getByRole("status")).toHaveTextContent("Size unavailable");
  expect(start()).toBeDisabled();
  expect(host.invoke).not.toHaveBeenCalled();
});

it("binds the folder on explicit receive and displays earlier saves after cancellation", async () => {
  const directory = file("folder", "Downloads", "0");
  const saved = file("saved", "done.bin", "3");
  const { user, host } = fixture(ymodemReceive, [directory], {
    kind: "protocol_batch_files",
    value: { fileRefs: [saved.reference], bytes: "3" },
  });
  await user.click(screen.getByRole("radio", { name: "Receive" }));
  const start = () =>
    screen.getByRole("button", {
      name: "Receive batch with YMODEM",
    });
  expect(start()).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Choose save folder" }));
  expect(host.pickFile).toHaveBeenCalledWith(
    "protocolDirectory",
    expect.any(AbortSignal),
  );
  expect(host.invoke).not.toHaveBeenCalled();
  await user.click(start());
  expect(host.invoke).toHaveBeenCalledExactlyOnceWith(
    {
      actionId: ymodemReceive,
      target,
      expectedRevision: "21",
      executionMode: "independent",
      params: { directoryRef: directory.reference, startEventSeq: "741" },
    },
    expect.any(AbortSignal),
  );
  expect(await screen.findByRole("status")).toHaveTextContent("Stopped");
  expect(screen.getByRole("status")).toHaveTextContent("Saved files (1) · 3 B");
});
