import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import {
  defaults,
  type DeviceFingerprint,
  type Operation,
  type Target,
  type WorkspaceDocumentResult,
  type WorkspaceScriptReference,
} from "@serial-workbench/contracts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import type { HostInvocation } from "@/providers/host-context";
import { Rfc2217ConnectionParameters } from "./rfc2217-connection-parameters";
import { operation, session } from "./test-fixtures";
import { WorkspaceStartup } from "./workspace-startup";

afterEach(cleanup);

const language = { language: "en", t: createTranslator(en) } as const;

function startupScriptFixture() {
  const action: WorkspaceScriptReference = {
    actionId: "example.startup.status",
    packageId: "example.startup",
    version: "1.0.0",
    archiveSha256: "5".repeat(64),
  };
  const hostTarget: Target = { hostId: "host", kind: "host", id: "host" };
  const base: WorkspaceDocumentResult = {
    scope: {
      scopeId: "workspace.bench",
      target: { hostId: "host", kind: "workspace", id: "bench" },
    },
    document: {
      revision: "1",
      value: {
        ...defaults.workspace,
        views: [
          {
            id: "console",
            bindingId: "saved-binding",
            name: "Console",
            color: "#2266AA",
            icon: "terminal",
            pinned: false,
            receiveMode: "text",
            sendMode: "text",
          },
        ],
      },
    },
  };
  let resolvePrior!: (value: Operation) => void;
  const prior = new Promise<Operation>((resolve) => {
    resolvePrior = resolve;
  });
  const invoke = vi
    .fn<(input: HostInvocation, signal?: AbortSignal) => Promise<Operation>>()
    .mockImplementationOnce(() => prior)
    .mockResolvedValueOnce(operation("new-session-accepted"));
  type Host = ComponentProps<typeof WorkspaceStartup>["host"];
  const readPlan = vi
    .fn<NonNullable<Host["readWorkspaceStartupPlan"]>>()
    .mockResolvedValue({
      scope: base.scope,
      workspaceRevision: "1",
      scripts: [
        { reference: action, status: "matched", targetKinds: ["session"] },
      ],
    });
  const host: Host = {
    state: {
      status: "ready",
      devices: [],
      devicesStale: false,
      operations: [],
    },
    connection: { hostTarget, attachment: { hostId: "host" } },
    readWorkspaceStartupPlan: readPlan,
    checkAction: async ({ actionId, target }) => ({
      actionId,
      target,
      allowed: true,
    }),
    invoke,
  };
  const renderForEpoch = (epoch: string, deviceId = "device") => (
    <I18nContext.Provider value={language}>
      <WorkspaceStartup
        base={base}
        host={host}
        connections={{
          busy: false,
          blockedReason: () => undefined,
          connect: vi.fn(),
          sessions: new Map([
            [
              "console",
              { ...session("same-session"), deviceId, sessionEpoch: epoch },
            ],
          ]),
        }}
      />
    </I18nContext.Provider>
  );
  return { renderForEpoch, invoke, resolvePrior, readPlan, base, action, host };
}

it("rechecks the script plan on reopen even when the workspace revision is unchanged", async () => {
  const user = userEvent.setup();
  const { renderForEpoch, invoke, readPlan, base, action } =
    startupScriptFixture();
  render(renderForEpoch("1"));
  const trigger = await screen.findByRole("button", {
    name: "Connections & scripts",
  });
  const select = { name: "Select script example.startup.status" };
  await user.click(trigger);
  expect(await screen.findByRole("button", select)).toBeEnabled();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  readPlan.mockImplementationOnce(async () => {
    await pending;
    return {
      scope: base.scope,
      workspaceRevision: "1",
      scripts: [{ reference: action, status: "unavailable", targetKinds: [] }],
    };
  });
  await user.click(trigger);
  expect(screen.queryByRole("button", select)).toBeNull();
  await act(async () => finish());
  expect(
    await screen.findByText("Check access and execution trust"),
  ).toBeVisible();
  expect(screen.queryByRole("button", select)).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
});

function addStartupDevice(
  { host, base, readPlan, action }: ReturnType<typeof startupScriptFixture>,
  fingerprint: DeviceFingerprint,
) {
  const { capabilities, configuration } = session();
  const board = {
    hostId: "host",
    deviceId: "a",
    systemName: "UART",
    fingerprint,
    capabilities,
  };
  base.document.value.bindings = [
    {
      ...board,
      bindingId: "saved-binding",
      configuration,
      reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
    },
  ];
  host.state.devices = [board];
  readPlan.mockResolvedValue({
    scope: base.scope,
    workspaceRevision: "1",
    scripts: [
      {
        reference: action,
        status: "matched",
        targetKinds: ["device", "session"],
      },
    ],
  });
  return board;
}

it("updates a device label on directory changes without restoring stale script choices", async () => {
  const user = userEvent.setup();
  const fixture = startupScriptFixture();
  const { renderForEpoch, invoke, host } = fixture;
  const board = addStartupDevice(fixture, {
    transport: "virtual",
    evidence: "unreliable",
  });
  const other = { ...board, deviceId: "b" };
  const view = render(renderForEpoch("1", "b"));
  await user.click(
    await screen.findByRole("button", { name: "Connections & scripts" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: "Select script example.startup.status",
    }),
  );
  const select = screen.getByRole("combobox", { name: "Run target" });
  await user.click(select);
  await user.click(await screen.findByRole("option", { name: "UART" }));
  host.state.devices = [other, board];
  view.rerender(renderForEpoch("1", "b"));
  expect(select).toHaveTextContent("UART · a");
  expect(screen.getByRole("button", { name: "Run script" })).toBeEnabled();
  expect(screen.getByText("UART · b")).toBeVisible();
  host.state.devicesStale = true;
  view.rerender(renderForEpoch("1", "b"));
  expect(select).toHaveTextContent("Select a run target");
  host.state.devicesStale = false;
  view.rerender(renderForEpoch("1", "b"));
  expect(screen.getByRole("button", { name: "Run script" })).toBeDisabled();
  expect(invoke).not.toHaveBeenCalled();
});

it.each(["session device", "device fingerprint", "device port"])(
  "discards late approval but keeps script parameters when the %s changes",
  async (change) => {
    const user = userEvent.setup();
    const fixture = startupScriptFixture();
    const { renderForEpoch, invoke, host } = fixture;
    const board =
      change === "session device"
        ? undefined
        : addStartupDevice(fixture, {
            transport: "serial",
            evidence: "serialNumber",
            serialNumber: "A",
          });
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let checkSignal: AbortSignal | undefined;
    host.checkAction = async ({ actionId, target }, signal) => {
      checkSignal = signal;
      await waiting;
      return { actionId, target, allowed: true };
    };
    const view = render(renderForEpoch("1"));
    await user.click(
      await screen.findByRole("button", { name: "Connections & scripts" }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "Select script example.startup.status",
      }),
    );
    const select = screen.getByRole("combobox", { name: "Run target" });
    async function chooseTarget() {
      await user.click(select);
      await user.click(
        await screen.findByRole("option", {
          name: board ? /^UART( · A)?$/ : /Console/,
        }),
      );
    }
    await chooseTarget();
    const params = screen.getByRole("textbox", { name: /Script parameters/ });
    fireEvent.change(params, { target: { value: '{"channel":2}' } });
    const run = () => screen.getByRole("button", { name: "Run script" });
    expect(run()).toBeEnabled();
    await user.click(run());
    expect(checkSignal?.aborted).toBe(false);
    if (board) {
      host.state.devices = [{ ...board, description: "Updated description" }];
      view.rerender(renderForEpoch("1"));
      expect(checkSignal?.aborted).toBe(false);
      expect(select).toHaveTextContent("UART");
      host.state.devices = [
        change === "device port"
          ? { ...board, systemName: "UART2" }
          : {
              ...board,
              fingerprint: { ...board.fingerprint, serialNumber: "B" },
            },
      ];
      view.rerender(renderForEpoch("1"));
      host.state.devices = [board];
    } else {
      view.rerender(renderForEpoch("1", "peer"));
    }
    expect(checkSignal?.aborted).toBe(true);
    expect(run()).toBeDisabled();
    expect(select).toHaveTextContent("Select a run target");
    view.rerender(renderForEpoch("1"));
    await act(async () => finish());
    expect(run()).toBeDisabled();
    expect(select).toHaveTextContent("Select a run target");
    expect(params).toHaveValue('{"channel":2}');
    expect(select).toHaveAccessibleDescription(
      "Select a run target again. Your parameters are unchanged.",
    );
    expect(invoke).not.toHaveBeenCalled();
    await chooseTarget();
    expect(select).not.toHaveAccessibleDescription();
    expect(run()).toBeEnabled();
    expect(invoke).not.toHaveBeenCalled();
  },
);

it("stops awaiting an old session when a script reply arrives after reconnect", async () => {
  const user = userEvent.setup();
  const { renderForEpoch, invoke, resolvePrior } = startupScriptFixture();
  const view = render(renderForEpoch("1"));
  await user.click(
    await screen.findByRole("button", { name: "Connections & scripts" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: "Select script example.startup.status",
    }),
  );
  async function chooseTarget() {
    await user.click(screen.getByRole("combobox", { name: "Run target" }));
    await user.click(
      await screen.findByRole("option", { name: "Session · Console · device" }),
    );
  }
  await chooseTarget();
  await user.click(screen.getByRole("button", { name: "Run script" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
  const oldSignal = invoke.mock.calls[0]?.[1];
  expect(oldSignal?.aborted).toBe(false);
  view.rerender(renderForEpoch("2"));
  expect(oldSignal?.aborted).toBe(true);
  expect(screen.getByRole("button", { name: "Run script" })).toBeDisabled();
  await act(async () => resolvePrior(operation("old-session-accepted")));
  expect(screen.queryByText(/old-session-accepted/)).not.toBeInTheDocument();
  await chooseTarget();
  await user.click(screen.getByRole("button", { name: "Run script" }));
  expect(await screen.findByText(/new-session-accepted/)).toBeVisible();
  expect(invoke.mock.calls[1]?.[0].target.sessionEpoch).toBe("2");
});

it("starts RFC 2217 with saved line settings after entering only the endpoint", () => {
  const onSubmit = vi.fn();
  const line = {
    baudRate: "9600",
    dataBits: "7",
    parity: "even",
    stopBits: "two",
    flowControl: "xonXoff",
  } as const;
  render(
    <I18nContext.Provider value={language}>
      <Dialog open>
        <DialogContent>
          <DialogTitle>RFC 2217</DialogTitle>
          <DialogDescription>Saved serial settings</DialogDescription>
          <Rfc2217ConnectionParameters
            opening={false}
            initialConfiguration={line}
            onSubmit={onSubmit}
          />
        </DialogContent>
      </Dialog>
    </I18nContext.Provider>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Remote address" }), {
    target: { value: "127.0.0.1" },
  });
  fireEvent.change(screen.getByLabelText("Port", { exact: true }), {
    target: { value: "2217" },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }));
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
    {
      host: "127.0.0.1",
      port: 2217,
      baudRate: 9600,
      dataBits: 7,
      parity: "even",
      stopBits: "2",
      flowControl: "software",
    },
    line,
  );
});
