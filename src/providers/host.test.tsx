import {
  StrictMode,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
} from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { HostProvider } from "./host";
import { OperationFailureObserver } from "@/features/workbench/operation-failure-notices";
import { clearUserLog, getUserLog } from "@/lib/user-log";
import { I18nContext } from "./i18n-context";
import { createTranslator } from "@/i18n/translate";
import { en } from "@/i18n/en";
import { CaptureTailPanel } from "@/features/workbench/capture-tail-panel";
import { labels as workbenchLabels } from "@/features/workbench/test-fixtures";
import { HostContext, useHost } from "./host-context";
import { createHostConnection } from "@/lib/host-client";
import { createHostWorkspace } from "./host-controller";
import type { HostConnection, HostNativePort } from "@/lib/host-client";
import fixtures from "../../packages/contracts/src/generated/fixtures.json";
import {
  ContractValidationError,
  parseReply,
} from "@serial-workbench/contracts";
import type {
  Call,
  CaptureStatusResult,
  ObjectRef,
  Query,
  SessionSnapshot,
  WireFrame,
  WorkspaceDocumentResult,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";

vi.mock("sonner", () => ({ toast: { custom: vi.fn(), dismiss: vi.fn() } }));

function fixture(schema: string): unknown {
  const found = fixtures.valid.find((value) => value.schema === schema);
  if (!found) throw new Error(`Missing fixture ${schema}`);
  return found.value;
}
function port() {
  return {
    attachment: vi.fn().mockResolvedValue({
      attachment: {
        hostId: "host",
        instanceEpoch: "7",
        protocolVersion: "1.0",
        catalogVersion: "1",
        actorId: "actor",
        clientId: "client",
        requestContext: "signed-context",
        requestContextAcceptUntil: "2026-11-08T00:00:00Z",
        limits: {
          maxRequestBytes: "100000",
          maxPageItems: "100",
          maxBatchBytes: "100000",
          maxReaderQueueBytes: "100000",
          resultRetentionMs: "1000",
          maxLeaseTtlMs: "1000",
        },
      },
      generation: "1",
    }),
    request: vi.fn<HostNativePort["request"]>(async (request) => {
      if (request.method !== "action.query")
        throw new Error("Unexpected request");
      switch (request.params.actionId) {
        case "workspace.read": {
          const reply = parseReply({
            ok: true,
            result: {
              kind: "workspace",
              value: fixture("WorkspaceDocumentResult"),
            },
          });
          if (
            !reply.ok ||
            !("kind" in reply.result) ||
            reply.result.kind !== "workspace"
          )
            throw new Error("fixture");
          return {
            ok: true,
            result: {
              kind: "workspace",
              value: {
                ...reply.result.value,
                scope: {
                  ...reply.result.value.scope,
                  target: request.params.target,
                },
              },
            },
          };
        }
        case "state.scopes":
          return {
            ok: true,
            result: { kind: "scopes", value: { scopes: [] } },
          };
        case "device.list":
          return {
            ok: true,
            result: { kind: "devices", value: { devices: [], stale: false } },
          };
        case "catalog.list":
          return {
            ok: true,
            result: {
              kind: "catalog",
              value: { catalogVersion: "1", items: [] },
            },
          };
        default:
          throw new Error(`Unexpected query ${request.params.actionId}`);
      }
    }),
    subscribe: vi.fn(),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
    rawRequest: vi.fn(),
    rawSubscribe: vi.fn(),
    rawUnsubscribe: vi.fn().mockResolvedValue(undefined),
    ack: vi.fn().mockResolvedValue(undefined),
  } satisfies HostNativePort;
}
it("publishes connection readiness before unrelated historical projections finish loading", async () => {
  const connection = await createHostConnection(port());
  let release!: (
    value: Awaited<ReturnType<HostConnection["refreshScopes"]>>,
  ) => void;
  const scopes = new Promise<
    Awaited<ReturnType<HostConnection["refreshScopes"]>>
  >((resolve) => {
    release = resolve;
  });
  const history = vi.spyOn(connection, "refreshScopes").mockReturnValue(scopes);
  const workspace = createHostWorkspace(connection);
  const pending = workspace.refresh();
  try {
    await waitFor(() => expect(history).toHaveBeenCalled());
    expect(workspace.getSnapshot().state.status).toBe("ready");
  } finally {
    release([]);
    await pending;
    workspace.dispose();
  }
});

it("does not publish a ready empty workspace before the selected workspace document arrives", async () => {
  const connection = await createHostConnection(port());
  const original = connection.client.query.bind(connection.client);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input, signal) => {
      if (input.actionId === "workspace.read") await gate;
      return original(input, signal);
    });
  const workspace = createHostWorkspace(connection);
  const pending = workspace.refresh();
  try {
    await waitFor(() =>
      expect(
        query.mock.calls.some(([input]) => input.actionId === "workspace.read"),
      ).toBe(true),
    );
    expect(workspace.getSnapshot().state.status).toBe("connecting");
  } finally {
    release();
    await pending;
    workspace.dispose();
  }
});

function Probe() {
  const host = useHost();
  return <span>{host.state.status}</span>;
}

async function sessionProjectionRace(
  mode: "once" | "always" | "live" | "directory-once" | "directory-always",
) {
  const parsed = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (
    !parsed.ok ||
    !("kind" in parsed.result) ||
    parsed.result.kind !== "session"
  )
    throw new Error("session fixture");
  let session: SessionSnapshot = parsed.result.value;
  const firstEpoch = session.sessionEpoch;
  const scopeId = "fixture-session-state";
  let failSnapshot = mode === "once" || mode === "always";
  let failDirectory = false;
  let directoryFailures = 0;
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  const snapshots: string[] = [];
  const deliveries: Array<{
    query: Query;
    deliver: (frame: WireFrame) => void;
    id: string;
  }> = [];
  native.subscribe.mockImplementation(async (query, deliver) => {
    const id = `session-state-${deliveries.length}`;
    deliveries.push({ query, deliver, id });
    return id;
  });
  native.request.mockImplementation(async (request, generation) => {
    if (request.method !== "action.query") throw new Error("read-only fixture");
    const query = request.params;
    if (query.actionId === "state.scopes") {
      if (failDirectory) {
        directoryFailures++;
        if (mode === "directory-once") {
          failDirectory = false;
          session = {
            ...session,
            sessionEpoch: String(BigInt(session.sessionEpoch) + 1n),
            revision: String(BigInt(session.revision) + 1n),
          };
        }
        return parseReply({
          ok: false,
          error: {
            code: "EPOCH_MISMATCH",
            message: "Fixture session directory changed during authorization",
            retryable: false,
          },
        });
      }
      return parseReply({
        ok: true,
        result: {
          kind: "scopes",
          value: {
            scopes: [
              {
                scopeId,
                target: {
                  hostId: "host",
                  kind: "session",
                  id: session.sessionId,
                  sessionId: session.sessionId,
                  sessionEpoch: session.sessionEpoch,
                },
              },
            ],
          },
        },
      });
    }
    if (query.actionId === "device.list")
      return parseReply({
        ok: true,
        result: {
          kind: "devices",
          value: {
            stale: false,
            devices: [
              {
                hostId: "host",
                deviceId: session.deviceId,
                systemName: "COM14",
                fingerprint: { transport: "virtual", evidence: "unreliable" },
                capabilities: session.capabilities,
              },
            ],
          },
        },
      });
    if (query.actionId === "state.snapshot") {
      snapshots.push(query.target.sessionEpoch ?? "missing");
      if (failSnapshot) {
        if (mode === "once") {
          failSnapshot = false;
          session = {
            ...session,
            sessionEpoch: String(BigInt(session.sessionEpoch) + 1n),
            revision: String(BigInt(session.revision) + 1n),
          };
        }
        return parseReply({
          ok: false,
          error: {
            code: "EPOCH_MISMATCH",
            message: "Fixture session projection changed",
            retryable: false,
          },
        });
      }
      return parseReply({
        ok: true,
        result: {
          kind: "snapshot",
          value: {
            hostId: "host",
            instanceEpoch: "7",
            revision: session.revision,
            cursor: {
              hostId: "host",
              instanceEpoch: "7",
              scopeId,
              position: "0",
            },
            state: session,
          },
        },
      });
    }
    return fallback(request, generation);
  });
  const connection = await createHostConnection(native);
  // 只覆盖工作区恢复阶段，不把构造连接的首个目录读取伪造成失败。
  failDirectory = mode === "directory-once" || mode === "directory-always";
  const dispose = vi.spyOn(connection, "dispose");
  const connect = vi.fn(async () => connection);
  let current: ReturnType<typeof useHost> | undefined;
  function RaceProbe() {
    current = useHost();
    return <span>{current.state.status}</span>;
  }
  const view = render(
    <HostProvider enabled connect={connect}>
      <RaceProbe />
    </HostProvider>,
  );
  return {
    native,
    connection,
    dispose,
    connect,
    snapshots,
    deliveries,
    firstEpoch,
    view,
    current: () => current!,
    directoryFailures: () => directoryFailures,
    advance() {
      failSnapshot = false;
      failDirectory = false;
      session = {
        ...session,
        sessionEpoch: String(BigInt(session.sessionEpoch) + 1n),
        revision: String(BigInt(session.revision) + 1n),
      };
    },
    session: () => session,
  };
}

describe("session projection epoch recovery", () => {
  it("confirms the original attachment before retrying a changed session scope directory", async () => {
    const h = await sessionProjectionRace("directory-once");
    try {
      await waitFor(() => expect(h.current().state.status).toBe("ready"));
      expect(h.directoryFailures()).toBe(1);
      const probes = h.native.request.mock.calls.flatMap(([request]) =>
        request.method === "action.query" &&
        request.params.actionId === "catalog.list" &&
        request.params.params.pageSize === "1"
          ? [request.params]
          : [],
      );
      expect(probes).toHaveLength(1);
      expect(probes[0]).toMatchObject({
        hostId: "host",
        instanceEpoch: "7",
        target: { kind: "host", hostId: "host", id: "host" },
      });
      expect(h.current().connection).toBe(h.connection);
      expect(
        h.current().state.devices.map((device) => device.systemName),
      ).toEqual(["COM14"]);
      expect(h.current().state.sessions).toEqual([h.session()]);
      expect(h.current().state.error).toBeNull();
      expect(h.snapshots).toEqual([h.session().sessionEpoch]);
      expect(h.dispose).not.toHaveBeenCalled();
      expect(h.connect).toHaveBeenCalledOnce();
      expect(
        h.native.request.mock.calls.every(
          ([request]) => request.method === "action.query",
        ),
      ).toBe(true);
    } finally {
      h.view.unmount();
    }
  });

  it("bounds a repeatedly changed session directory while retaining devices and explicit recovery", async () => {
    const h = await sessionProjectionRace("directory-always");
    try {
      await waitFor(() => {
        expect(h.current().state.status).toBe("ready");
        expect(h.current().state.error).toMatchObject({
          code: "EPOCH_MISMATCH",
        });
      });
      expect(h.directoryFailures()).toBe(3);
      expect(h.current().state.error).not.toBeInstanceOf(HostRequestError);
      expect(h.current().connection).toBe(h.connection);
      expect(
        h.current().state.devices.map((device) => device.systemName),
      ).toEqual(["COM14"]);
      const probes = h.native.request.mock.calls.filter(
        ([request]) =>
          request.method === "action.query" &&
          request.params.actionId === "catalog.list" &&
          request.params.params.pageSize === "1",
      );
      expect(probes).toHaveLength(3);
      expect(h.dispose).not.toHaveBeenCalled();
      h.advance();
      await act(async () => {
        await h.current().refresh();
      });
      expect(h.current().state.status).toBe("ready");
      expect(h.current().state.error).toBeNull();
      expect(h.current().state.sessions).toEqual([h.session()]);
      expect(h.connect).toHaveBeenCalledOnce();
      expect(
        h.native.request.mock.calls.every(
          ([request]) => request.method === "action.query",
        ),
      ).toBe(true);
    } finally {
      h.view.unmount();
    }
  });

  it("refreshes the session directory after snapshot epoch changes without retiring the authenticated Host", async () => {
    const h = await sessionProjectionRace("once");
    try {
      await waitFor(() => expect(h.current().state.status).toBe("ready"));
      expect(h.current().connection).toBe(h.connection);
      expect(
        h.current().state.devices.map((device) => device.systemName),
      ).toEqual(["COM14"]);
      expect(h.current().state.sessions).toEqual([h.session()]);
      expect(h.current().state.error).toBeNull();
      expect(h.snapshots).toEqual([h.firstEpoch, h.session().sessionEpoch]);
      expect(h.deliveries[0]?.query.target.sessionEpoch).toBe(
        h.session().sessionEpoch,
      );
      expect(h.dispose).not.toHaveBeenCalled();
      expect(h.connect).toHaveBeenCalledOnce();
      expect(
        h.native.request.mock.calls.every(
          ([request]) => request.method === "action.query",
        ),
      ).toBe(true);
      expect(h.native.rawRequest).not.toHaveBeenCalled();
    } finally {
      h.view.unmount();
    }
  });

  it("bounds repeated session epoch changes while keeping devices and permits an explicit retry", async () => {
    const h = await sessionProjectionRace("always");
    try {
      await waitFor(() => {
        expect(h.current().state.status).toBe("ready");
        expect(h.current().state.error).toMatchObject({
          code: "EPOCH_MISMATCH",
        });
      });
      expect(h.current().state.error).not.toBeInstanceOf(HostRequestError);
      expect(h.current().connection).toBe(h.connection);
      expect(
        h.current().state.devices.map((device) => device.systemName),
      ).toEqual(["COM14"]);
      expect(h.snapshots).toHaveLength(3);
      expect(h.dispose).not.toHaveBeenCalled();
      expect(h.connect).toHaveBeenCalledOnce();
      h.advance();
      await act(async () => {
        await h.current().refresh();
      });
      expect(h.current().state.status).toBe("ready");
      expect(h.current().state.error).toBeNull();
      expect(h.current().state.sessions).toEqual([h.session()]);
      expect(h.deliveries).toHaveLength(1);
      expect(h.connect).toHaveBeenCalledOnce();
      expect(
        h.native.request.mock.calls.every(
          ([request]) => request.method === "action.query",
        ),
      ).toBe(true);
    } finally {
      h.view.unmount();
    }
  });

  it("replaces an ended session projection and ignores late frames from its former epoch", async () => {
    const h = await sessionProjectionRace("live");
    try {
      await waitFor(() => expect(h.current().state.status).toBe("ready"));
      const old = h.deliveries[0]!;
      h.advance();
      act(() =>
        old.deliver({
          requestId: old.query.requestId,
          channel: "state",
          body: {
            type: "subscriptionEnded",
            subscriptionId: old.id,
            error: {
              code: "EPOCH_MISMATCH",
              message: "Fixture session reopened",
              retryable: false,
            },
          },
        }),
      );
      await waitFor(() => expect(h.deliveries).toHaveLength(2));
      expect(h.native.unsubscribe).toHaveBeenCalledWith(old.id, "1");
      expect(h.deliveries[1]?.query.target.sessionEpoch).toBe(
        h.session().sessionEpoch,
      );
      expect(h.current().state.sessions).toEqual([h.session()]);
      act(() =>
        old.deliver({
          requestId: old.query.requestId,
          channel: "state",
          body: {
            type: "error",
            error: {
              code: "EPOCH_MISMATCH",
              message: "late old projection",
              retryable: false,
            },
          },
        }),
      );
      expect(h.current().state.status).toBe("ready");
      expect(h.current().state.error).toBeNull();
      expect(h.current().connection).toBe(h.connection);
      expect(h.dispose).not.toHaveBeenCalled();
      expect(h.connect).toHaveBeenCalledOnce();
    } finally {
      h.view.unmount();
    }
  });
  it("bounds session epoch endings across completed recovery tasks until an explicit refresh", async () => {
    const h = await sessionProjectionRace("live");
    try {
      await waitFor(() => expect(h.current().state.status).toBe("ready"));
      for (let failure = 1; failure <= 3; failure++) {
        const active = h.deliveries.at(-1)!;
        h.advance();
        act(() =>
          active.deliver({
            requestId: active.query.requestId,
            channel: "state",
            body: {
              type: "subscriptionEnded",
              subscriptionId: active.id,
              error: {
                code: "EPOCH_MISMATCH",
                message: "Fixture session reopened after completed recovery",
                retryable: false,
              },
            },
          }),
        );
        if (failure < 3) {
          // 新订阅及新 epoch 快照均已交付，下一次结束发生在另一轮恢复任务之后。
          await waitFor(() => {
            expect(h.deliveries).toHaveLength(failure + 1);
            expect(h.current().state.sessions).toEqual([h.session()]);
          });
        }
      }
      await waitFor(() =>
        expect({
          deliveries: h.deliveries.length,
          error: h.current().state.error,
        }).toMatchObject({ deliveries: 3, error: { code: "EPOCH_MISMATCH" } }),
      );
      expect(h.snapshots).toHaveLength(3);
      expect(h.current().state.status).toBe("ready");
      expect(h.current().connection).toBe(h.connection);
      expect(
        h.current().state.devices.map((device) => device.systemName),
      ).toEqual(["COM14"]);
      expect(h.dispose).not.toHaveBeenCalled();
      expect(h.connect).toHaveBeenCalledOnce();
      expect(
        h.native.request.mock.calls.every(
          ([request]) => request.method === "action.query",
        ),
      ).toBe(true);
      expect(h.native.rawRequest).not.toHaveBeenCalled();
      expect(h.native.rawSubscribe).not.toHaveBeenCalled();
      await act(async () => {
        await h.current().refresh();
      });
      expect(h.deliveries).toHaveLength(4);
      expect(h.current().state.sessions).toEqual([h.session()]);
      expect(h.current().state.error).toBeNull();
      expect(h.connect).toHaveBeenCalledOnce();
    } finally {
      h.view.unmount();
    }
  });
  it("retires a genuinely failed attachment when its session recovery budget is exhausted", async () => {
    const h = await sessionProjectionRace("live");
    try {
      await waitFor(() => expect(h.current().state.status).toBe("ready"));
      for (let recovery = 1; recovery <= 2; recovery++) {
        const active = h.deliveries.at(-1)!;
        h.advance();
        act(() =>
          active.deliver({
            requestId: active.query.requestId,
            channel: "state",
            body: {
              type: "subscriptionEnded",
              subscriptionId: active.id,
              error: {
                code: "EPOCH_MISMATCH",
                message: "Fixture session reopened before attachment failure",
                retryable: false,
              },
            },
          }),
        );
        await waitFor(() => {
          expect(h.deliveries).toHaveLength(recovery + 1);
          expect(h.current().state.sessions).toEqual([h.session()]);
        });
      }
      const original = h.native.request.getMockImplementation()!;
      const failedProbe = vi.fn(() =>
        parseReply({
          ok: false,
          error: {
            code: "EPOCH_MISMATCH",
            message: "Fixture original Host instance is no longer current",
            retryable: false,
          },
        }),
      );
      h.native.request.mockImplementation(async (request, generation) => {
        if (
          request.method === "action.query" &&
          request.params.actionId === "catalog.list" &&
          request.params.params.pageSize === "1"
        )
          return failedProbe();
        return original(request, generation);
      });
      const active = h.deliveries.at(-1)!;
      h.advance();
      act(() =>
        active.deliver({
          requestId: active.query.requestId,
          channel: "state",
          body: {
            type: "subscriptionEnded",
            subscriptionId: active.id,
            error: {
              code: "EPOCH_MISMATCH",
              message: "Fixture final session projection ended",
              retryable: false,
            },
          },
        }),
      );
      await waitFor(() => expect(h.current().state.status).toBe("error"));
      expect(failedProbe).toHaveBeenCalledOnce();
      expect(h.current().state.error).toBeInstanceOf(HostRequestError);
      expect(h.current().state.error).toMatchObject({ code: "EPOCH_MISMATCH" });
      expect(h.current().connection).toBeUndefined();
      expect(h.dispose).toHaveBeenCalledOnce();
      expect(h.deliveries).toHaveLength(3);
      expect(h.connect).toHaveBeenCalledOnce();
      expect(
        h.native.request.mock.calls.every(
          ([request]) => request.method === "action.query",
        ),
      ).toBe(true);
      expect(h.native.rawRequest).not.toHaveBeenCalled();
      expect(h.native.rawSubscribe).not.toHaveBeenCalled();
    } finally {
      h.view.unmount();
    }
  });
});
describe("HostProvider lifecycle", () => {
  it("ordinary browser preview never initializes native attachment", () => {
    const connect = vi.fn();
    render(
      <HostProvider connect={connect} enabled={false}>
        <Probe />
      </HostProvider>,
    );
    expect(screen.getByText("preview")).toBeInTheDocument();
    expect(connect).not.toHaveBeenCalled();
  });
  it("publishes desktop LAN file handoff through the provider while local native actions stay gated", async () => {
    const connection = await createHostConnection(port());
    connection.lanRoute = {
      hostId: connection.attachment.hostId,
      address: "127.0.0.1:33562",
    };
    const connect = async () => connection;
    let attached: ReturnType<typeof useHost> | undefined;
    function LanProbe() {
      attached = useHost();
      return <Probe />;
    }
    const view = render(
      <HostProvider connect={connect} enabled>
        <LanProbe />
      </HostProvider>,
    );
    try {
      await waitFor(() => expect(attached?.state.status).toBe("ready"));
      expect(attached?.connection?.lanRoute).toEqual(connection.lanRoute);
      expect(attached?.lanFileTransfer).toEqual({
        choose: expect.any(Function),
        readSample: expect.any(Function),
        release: expect.any(Function),
        send: expect.any(Function),
      });
      expect(attached?.pickDroppedFile).toBeUndefined();
      expect(attached?.runConfirmedScript).toBeUndefined();
      expect(attached?.credentialSequence).toBeUndefined();
      expect(attached?.takeover).toBeUndefined();
      await expect(attached?.pickFile("source")).rejects.toMatchObject({
        code: "UNSUPPORTED_CAPABILITY",
      });
    } finally {
      view.unmount();
    }
  });
  it("StrictMode discards the first late connection and closes the live one on unmount", async () => {
    const first = await createHostConnection(port());
    const second = await createHostConnection(port());
    const disposeFirst = vi.spyOn(first, "dispose");
    const disposeSecond = vi.spyOn(second, "dispose");
    let finish: (connection: HostConnection) => void = () => {};
    const connect = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<HostConnection>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue(second);
    const view = render(
      <StrictMode>
        <HostProvider connect={connect} enabled>
          <Probe />
        </HostProvider>
      </StrictMode>,
    );
    await waitFor(() => expect(screen.getByText("ready")).toBeInTheDocument());
    await act(async () => finish(first));
    expect(disposeFirst).toHaveBeenCalledOnce();
    expect(disposeSecond).not.toHaveBeenCalled();
    view.unmount();
    expect(disposeSecond).toHaveBeenCalledOnce();
  });
  async function openFixture() {
    const native = port();
    const connection = await createHostConnection(native);
    const parsedSession = parseReply({
      ok: true,
      result: { kind: "session", value: fixture("SessionSnapshot") },
    });
    if (
      !parsedSession.ok ||
      !("kind" in parsedSession.result) ||
      parsedSession.result.kind !== "session"
    )
      throw new Error("session fixture");
    const session = parsedSession.result.value;
    const parsedOperation = parseReply({
      ok: true,
      result: { operation: fixture("Operation") },
    });
    if (!parsedOperation.ok || !("operation" in parsedOperation.result))
      throw new Error("operation fixture");
    const operation = {
      ...parsedOperation.result.operation,
      state: "succeeded" as const,
      result: {
        kind: "opened" as const,
        value: {
          sessionId: session.sessionId,
          sessionEpoch: session.sessionEpoch,
          revision: session.revision,
          reused: false,
        },
      },
    };
    const invoke = vi
      .spyOn(connection.client, "invoke")
      .mockResolvedValue(operation);
    const query = vi
      .spyOn(connection.client, "query")
      .mockImplementation(async (query) => {
        if (query.actionId === "session.get")
          return { kind: "session", value: session };
        if (query.actionId === "state.scopes")
          return { kind: "scopes", value: { scopes: [] } };
        throw new Error(query.actionId);
      });
    return { connection, session, operation, invoke, query };
  }

  async function directFixture() {
    const { connection, session, operation, query } = await openFixture();
    const hostId = connection.attachment.hostId;
    const target = {
      kind: "session",
      hostId,
      id: session.sessionId,
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
    };
    const intent = {
      requestId: crypto.randomUUID(),
      target,
      sessionRevision: session.revision,
      params: {
        configurationRevision: session.configurationRevision,
        writeWaitMs: "1000",
        credentialRef: { hostId, slot: "demo", referenceId: "demo" },
      },
    };
    const accepted = {
      ...operation,
      target,
      actorId: connection.attachment.actorId,
      executionHostId: hostId,
      requestId: intent.requestId,
      actionId: "session.txCredential",
      executionMode: "independent" as const,
      state: "running" as const,
      result: undefined,
    };
    const send = vi.fn<() => Promise<typeof accepted>>();
    const workspace = createHostWorkspace(connection, {
      connectDevice: vi.fn(),
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn(),
      saveSerialCredential: vi.fn(),
      sendConfirmedCredential: send,
    });
    const completed = {
      ...accepted,
      state: "succeeded" as const,
      revision: String(BigInt(accepted.revision) + 1n),
      result: {
        kind: "credential_tx" as const,
        value: {
          outcome: "accepted" as const,
          acceptedRanges: [{ start: "0", end: "2" }],
          unknownRanges: [],
          sourceRange: { start: "10", end: "12" },
        },
      },
    };
    return {
      workspace,
      send,
      service: workspace.getSnapshot().credential!,
      intent,
      query,
      accepted,
      completed,
    };
  }

  it("only reads the admitted credential operation after losing its terminal reply", async () => {
    const { workspace, send, service, intent, query, accepted, completed } =
      await directFixture();
    const signal = new AbortController().signal;
    const missing = new HostRequestError({
      code: "NOT_FOUND",
      message: "missing reply",
      retryable: false,
    });
    try {
      send.mockResolvedValueOnce(accepted);
      const initial = await service.send(intent, signal);
      query.mockRejectedValueOnce(missing);
      await expect(service.receipt(intent, initial, signal)).rejects.toBe(
        missing,
      );
      expect(service.pending(intent.target)).toBe(intent);
      expect(
        service.pending({ ...intent.target, sessionEpoch: "99" }),
      ).toBeUndefined();
      query.mockRejectedValueOnce(missing);
      await expect(service.lookup(intent, signal)).rejects.toBe(missing);
      expect(query.mock.calls.at(-1)?.[0].params).toEqual({
        operationId: initial.operationId,
      });
      await expect(service.retry(intent, signal)).rejects.toThrow(
        ContractValidationError,
      );
      await expect(
        service.send({ ...intent, requestId: crypto.randomUUID() }, signal),
      ).rejects.toThrow(ContractValidationError);
      for (const mismatch of [
        { operationId: "another" },
        { actorId: "another" },
        { requestId: crypto.randomUUID() },
      ]) {
        query.mockResolvedValueOnce({
          kind: "operation",
          value: { operation: { ...completed, ...mismatch } },
        });
        await expect(service.lookup(intent, signal)).rejects.toThrow(
          ContractValidationError,
        );
      }
      expect(service.pending(intent.target)).toBe(intent);
      query.mockResolvedValueOnce({
        kind: "operation",
        value: { operation: completed },
      });
      const operation = await service.lookup(intent, signal);
      await expect(
        service.receipt(intent, operation!, signal),
      ).resolves.toEqual(completed);
      expect(service.pending(intent.target)).toBeUndefined();
      expect(send).toHaveBeenCalledOnce();
    } finally {
      workspace.dispose();
    }
  });

  it("does not turn denied reads or a rejected retry into a fresh credential request", async () => {
    const { workspace, send, service, intent, query } = await directFixture();
    const signal = new AbortController().signal;
    const denied = new HostRequestError({
      code: "PERMISSION_DENIED",
      message: "denied",
      retryable: false,
    });
    try {
      send
        .mockRejectedValueOnce(denied)
        .mockRejectedValueOnce(new Error("lost reply"))
        .mockRejectedValueOnce(denied);
      await expect(service.send(intent, signal)).rejects.toBe(denied);
      expect(service.pending(intent.target)).toBeUndefined();
      await expect(service.send(intent, signal)).rejects.toThrow("lost reply");
      query.mockRejectedValueOnce(denied);
      await expect(service.lookup(intent, signal)).rejects.toBe(denied);
      await expect(service.retry(intent, signal)).rejects.toThrow(
        ContractValidationError,
      );
      query.mockRejectedValueOnce(
        new HostRequestError({
          code: "NOT_FOUND",
          message: "missing reply",
          retryable: false,
        }),
      );
      expect(await service.lookup(intent, signal)).toBeUndefined();
      await expect(service.retry(intent, signal)).rejects.toBe(denied);
      await expect(service.retry(intent, signal)).rejects.toThrow(
        ContractValidationError,
      );
      expect(send).toHaveBeenCalledTimes(3);
      expect(service.pending(intent.target)).toBe(intent);
    } finally {
      workspace.dispose();
    }
    expect(service.pending(intent.target)).toBeUndefined();
  });
  async function sequenceFixture() {
    const { connection, operation, session, query } = await openFixture();
    const target = {
      kind: "session",
      hostId: connection.attachment.hostId,
      id: session.sessionId,
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
    };
    const intent = {
      target,
      requestId: crypto.randomUUID(),
      definition: "{}",
      startEventSeq: "7",
      fileBindings: [],
      credentials: [],
      configurationRevision: "2",
      sessionRevision: "3",
    };
    const accepted = {
      ...operation,
      target,
      requestId: intent.requestId,
      actionId: "swb.builtin.automation.sequence",
      executionMode: "independent" as const,
      actorId: connection.attachment.actorId,
      executionHostId: target.hostId,
    };
    const run = vi.fn<() => Promise<typeof accepted>>();
    const actions = {
      connectDevice: vi.fn(),
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn(),
      runConfirmedCredentialSequence: run,
    };
    const workspace = createHostWorkspace(connection, actions);
    return {
      workspace,
      actions,
      intent,
      target,
      run,
      service: workspace.getSnapshot().credentialSequence!,
      accepted,
      query,
    };
  }
  it.each(["READ_ONLY", "CONFIGURATION_PENDING", "CONTROL_UNKNOWN"])(
    "releases a credential request after a definite %s refusal",
    async (code) => {
      const { workspace, intent, target, run, service } =
        await sequenceFixture();
      try {
        run.mockRejectedValueOnce(
          new HostRequestError({ code, retryable: false, message: code }),
        );
        await expect(
          service.run(intent, new AbortController().signal),
        ).rejects.toMatchObject({ code });
        expect(service.pending(target)).toBeUndefined();
      } finally {
        workspace.dispose();
      }
    },
  );
  it("keeps the retried request when the previous wait is rejected late", async () => {
    const { workspace, intent, target, run, service } = await sequenceFixture();
    try {
      let rejectFirst!: (error: unknown) => void;
      run
        .mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              rejectFirst = reject;
            }),
        )
        .mockRejectedValueOnce(
          new HostRequestError({
            code: "UNAUTHENTICATED",
            retryable: false,
            message: "disconnected",
          }),
        );
      const wait = new AbortController();
      const first = service.run(intent, wait.signal);
      wait.abort();
      await expect(first).rejects.toMatchObject({ name: "AbortError" });
      const retry = service.run(intent, new AbortController().signal);
      rejectFirst(
        new HostRequestError({
          code: "NOT_FOUND",
          retryable: false,
          message: "old rejection",
        }),
      );
      await expect(retry).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
      expect(service.pending(target)).toBe(intent);
    } finally {
      workspace.dispose();
    }
    expect(service.pending(target)).toBeUndefined();
  });
  it("keeps a credential sequence scoped to its attachment after closing the wait", async () => {
    const {
      workspace,
      actions,
      intent,
      target,
      run,
      service,
      accepted,
      query,
    } = await sequenceFixture();
    let release!: () => void;
    run.mockImplementation(
      () =>
        new Promise<typeof accepted>((resolve) => {
          release = () => resolve(accepted);
        }),
    );
    const other = createHostWorkspace(
      await createHostConnection(port()),
      actions,
    );
    try {
      const waiting = new AbortController();
      const result = service.run(intent, waiting.signal);
      waiting.abort();
      await expect(result).rejects.toMatchObject({ name: "AbortError" });
      expect(service.pending(target)).toBe(intent);
      expect(
        service.pending({ ...target, sessionEpoch: "99" }),
      ).toBeUndefined();
      expect(
        other.getSnapshot().credentialSequence!.pending(target),
      ).toBeUndefined();
      const signal = new AbortController().signal;
      await expect(
        service.run({ ...intent, requestId: crypto.randomUUID() }, signal),
      ).rejects.toThrow(ContractValidationError);
      release();
      await waitFor(() =>
        expect(workspace.getSnapshot().state.operations).toContainEqual(
          accepted,
        ),
      );
      expect(service.pending(target)).toBe(intent);
      query.mockResolvedValueOnce({
        kind: "operation",
        value: { operation: { ...accepted, actorId: "someone-else" } },
      });
      await expect(service.lookup(intent, signal)).rejects.toThrow(
        ContractValidationError,
      );
      expect(service.pending(target)).toBe(intent);
      query.mockResolvedValueOnce({
        kind: "operation",
        value: { operation: accepted },
      });
      await expect(service.lookup(intent, signal)).resolves.toEqual(accepted);
      expect(service.pending(target)).toBeUndefined();
      expect(run).toHaveBeenCalledOnce();
      await expect(service.lookup(intent, signal)).rejects.toThrow(
        ContractValidationError,
      );
    } finally {
      workspace.dispose();
      other.dispose();
    }
  });

  it.each(["sessionId", "sessionEpoch", "deviceId", "revision"] as const)(
    "rejects an inconsistent %s on open and permits retry",
    async (field) => {
      const { connection, session, operation, invoke, query } =
        await openFixture();
      const workspace = createHostWorkspace(connection);
      if (field === "revision") {
        invoke.mockResolvedValueOnce({
          ...operation,
          result: {
            kind: "opened",
            value: {
              ...operation.result.value,
              revision: String(BigInt(session.revision) + 1n),
            },
          },
        });
      } else {
        query.mockResolvedValueOnce({
          kind: "session",
          value: {
            ...session,
            [field]:
              field === "sessionEpoch"
                ? String(BigInt(session.sessionEpoch) + 1n)
                : "other",
          },
        });
      }
      await expect(workspace.open(session.deviceId)).rejects.toBeInstanceOf(
        ContractValidationError,
      );
      expect(workspace.getSnapshot().state.sessions).toEqual([]);
      await expect(workspace.open(session.deviceId)).resolves.toEqual(session);
      workspace.dispose();
    },
  );

  it("rejects a delayed native open after the session changes epoch", async () => {
    const { connection, session, operation, invoke, query } =
      await openFixture();
    const newer = {
      ...session,
      sessionEpoch: String(BigInt(session.sessionEpoch) + 1n),
      revision: String(BigInt(session.revision) + 1n),
    };
    invoke.mockResolvedValueOnce({
      ...operation,
      result: {
        kind: "opened",
        value: {
          ...operation.result.value,
          sessionEpoch: newer.sessionEpoch,
          revision: newer.revision,
        },
      },
    });
    query.mockResolvedValueOnce({ kind: "session", value: newer });
    let finish!: (value: SessionSnapshot) => void;
    const delayed = new Promise<SessionSnapshot>((resolve) => {
      finish = resolve;
    });
    const workspace = createHostWorkspace(connection, {
      connectDevice: vi.fn().mockReturnValue(delayed),
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn(),
    });
    const pending = workspace.trustedConnect(session.deviceId);
    await expect(workspace.open(session.deviceId)).resolves.toEqual(newer);
    finish(session);
    await expect(pending).rejects.toMatchObject({ code: "EPOCH_MISMATCH" });
    expect(workspace.getSnapshot().state.sessions).toEqual([newer]);
    workspace.dispose();
  });

  it("adopts the current read-only snapshot when a sequence returns an older revision", async () => {
    const { connection, session, query } = await openFixture();
    const current = {
      ...session,
      readOnly: true,
      revision: String(BigInt(session.revision) + 1n),
    };
    query.mockResolvedValueOnce({ kind: "session", value: current });
    const workspace = createHostWorkspace(connection, {
      connectDevice: vi.fn(),
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn(),
      connectionSequenceIntent: vi.fn().mockResolvedValue({
        kind: "session",
        value: { ...session, readOnly: false },
      }),
    });
    await expect(workspace.open(session.deviceId)).resolves.toEqual(current);
    await expect(
      workspace.connectionSequenceIntent!(
        { kind: "adopt", operationId: "sequence", openedOperationId: "open" },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ kind: "session", value: current });
    expect(workspace.getSnapshot().state.sessions).toEqual([current]);
    workspace.dispose();
  });

  it("keeps a closed readback visible without reporting an open session", async () => {
    const { connection, session, query } = await openFixture();
    const closed = {
      ...session,
      state: "closed" as const,
      revision: String(BigInt(session.revision) + 1n),
    };
    query.mockResolvedValueOnce({ kind: "session", value: closed });
    const workspace = createHostWorkspace(connection);
    await expect(workspace.open(session.deviceId)).rejects.toMatchObject({
      code: "SESSION_NOT_OPEN",
    });
    expect(workspace.getSnapshot().state.sessions).toEqual([closed]);
    workspace.dispose();
  });

  it("two opens for one device share the in-flight invocation and reuse its session", async () => {
    const { connection, session, invoke } = await openFixture();
    const workspace = createHostWorkspace(connection);
    const configuration = { ...session.configuration, baudRate: "115200" };
    const a = workspace.open(session.deviceId, undefined, configuration);
    const b = workspace.open(session.deviceId);
    expect(await a).toEqual(session);
    expect(await b).toEqual(session);
    expect(await workspace.open(session.deviceId)).toEqual(session);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({ params: { configuration } }),
      expect.any(AbortSignal),
    );
    expect(workspace.getSnapshot().connection).toBe(connection);
    await expect(
      workspace.send(
        {
          hostId: "host",
          kind: "session",
          id: session.sessionId,
          sessionId: session.sessionId,
          sessionEpoch: "999",
        },
        new Uint8Array([1]),
      ),
    ).rejects.toMatchObject({ code: "EPOCH_MISMATCH" });
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockRejectedValueOnce(
      new HostRequestError({
        code: "PERMISSION_DENIED",
        message: "current target denied",
        retryable: false,
      }),
    );
    await expect(
      workspace.send(
        {
          hostId: "host",
          kind: "session",
          id: session.sessionId,
          sessionId: session.sessionId,
          sessionEpoch: session.sessionEpoch,
        },
        new Uint8Array([1]),
      ),
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(invoke).toHaveBeenCalledTimes(2);
    workspace.dispose();
  });
});

it("two views share one reader startup and only the final unmount aborts it", async () => {
  const native = port();
  const connection = await createHostConnection(native);
  const sessionReply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (
    !sessionReply.ok ||
    !("kind" in sessionReply.result) ||
    sessionReply.result.kind !== "session"
  )
    throw new Error("fixture");
  const session = sessionReply.result.value;
  const scope = {
    scopeId: "opaque-session",
    target: {
      hostId: connection.attachment.hostId,
      kind: "session",
      id: session.sessionId,
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
    },
  };
  vi.spyOn(connection, "refreshScopes").mockResolvedValue([scope]);
  vi.spyOn(connection.client, "subscribe").mockImplementation(
    async (_scope, listener) => {
      listener({
        type: "snapshot",
        snapshot: {
          hostId: connection.attachment.hostId,
          instanceEpoch: connection.attachment.instanceEpoch,
          revision: "1",
          cursor: {
            hostId: connection.attachment.hostId,
            instanceEpoch: connection.attachment.instanceEpoch,
            scopeId: scope.scopeId,
            position: "0",
          },
          state: JSON.parse(JSON.stringify(session)),
        },
      });
      return () => {};
    },
  );
  let readerSignal: AbortSignal | undefined;
  vi.spyOn(connection.transport, "rawRequest").mockImplementation(
    (_request, signal) => {
      readerSignal = signal;
      return new Promise(() => {});
    },
  );
  const workspace = createHostWorkspace(connection);
  await workspace.refresh();
  const first = workspace.watchSession(session.sessionId, () => {});
  const second = workspace.watchSession(session.sessionId, () => {});
  expect(connection.transport.rawRequest).toHaveBeenCalledTimes(1);
  first();
  expect(readerSignal?.aborted).toBe(false);
  second();
  expect(readerSignal?.aborted).toBe(true);
  expect(workspace.getSnapshot().state.streams.has(session.sessionId)).toBe(
    false,
  );
  workspace.dispose();
});

it("retries attachment only after an explicit refresh following a connection failure", async () => {
  let current: ReturnType<typeof useHost> | undefined;
  function RetryProbe() {
    current = useHost();
    return <span>{current.state.status}</span>;
  }
  const connected = await createHostConnection(port());
  const connect = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(connected);
  const view = render(
    <HostProvider enabled connect={connect}>
      <RetryProbe />
    </HostProvider>,
  );
  await waitFor(() => expect(current?.state.status).toBe("error"));
  expect(connect).toHaveBeenCalledTimes(1);
  await act(async () => {
    await current?.refresh();
  });
  expect(current?.state.status).toBe("ready");
  expect(connect).toHaveBeenCalledTimes(2);
  view.unmount();
});

it("forwards explicit COM enumeration through the published Host provider", async () => {
  const connection = await createHostConnection(port());
  const read = connection.client.query;
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input, signal) => {
      if (input.actionId === "device.refresh")
        return { kind: "devices", value: { devices: [], stale: false } };
      return read(input, signal);
    });
  let current: ReturnType<typeof useHost> | undefined;
  function Probe() {
    current = useHost();
    return null;
  }
  const connect = vi.fn().mockResolvedValue(connection);
  const view = render(
    <HostProvider enabled connect={connect}>
      <Probe />
    </HostProvider>,
  );
  try {
    await waitFor(() => expect(current?.state.status).toBe("ready"));
    await act(async () => {
      if (!current) throw new Error("Missing published Host");
      await current.refresh({ enumerateDevices: true });
    });
    expect(
      query.mock.calls.filter(([input]) => input.actionId === "device.refresh"),
    ).toHaveLength(1);
    expect(
      query.mock.calls.filter(([input]) => input.actionId === "device.list"),
    ).toHaveLength(1);
    expect(connect).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
  }
});

async function establishedProvider() {
  const connection = await createHostConnection(port());
  vi.spyOn(connection, "refreshScopes").mockResolvedValue([
    { scopeId: "host.devices", target: connection.hostTarget },
  ]);
  let projection: Parameters<typeof connection.client.subscribe>[1] = () => {};
  const stop = vi.fn();
  vi.spyOn(connection.client, "subscribe").mockImplementation(
    async (_scope, listener) => {
      projection = listener;
      return stop;
    },
  );
  let current: ReturnType<typeof useHost> | undefined;
  function EstablishedProbe() {
    current = useHost();
    return <span>{current.state.status}</span>;
  }
  const connect = vi.fn(async () => connection);
  const view = render(
    <HostProvider enabled connect={connect}>
      <EstablishedProbe />
    </HostProvider>,
  );
  await waitFor(() => expect(current?.state.status).toBe("ready"));
  expect(connection.client.subscribe).toHaveBeenCalledOnce();
  return {
    connection,
    connect,
    stop,
    view,
    current: () => current!,
    lateProjection: () =>
      projection({ type: "error", error: new Error("late old projection") }),
    failProjection: (error: Error) => projection({ type: "error", error }),
  };
}

it("keeps an old render's action effect safe when its Host retires during commit", async () => {
  const established = await establishedProvider();
  const failure = new HostRequestError({
    code: "UNAUTHENTICATED",
    message: "Owned Host stopped",
    retryable: true,
  });
  const query = vi.spyOn(established.connection.client, "query");
  const dispose = vi.spyOn(established.connection, "dispose");
  const observed = vi.fn();
  const pendingInput = {
    actionId: "session.open",
    target: established.connection.hostTarget,
    params: {},
  };
  function OldRender() {
    const watch = established.current().watchActions;
    useLayoutEffect(() => established.failProjection(failure), []);
    useEffect(() => watch([pendingInput], observed), [watch]);
    return <input aria-label="Preserved draft" defaultValue="UNSENT" />;
  }
  // 固定交错：渲染捕获旧观察器，layout 阶段退休 Host，随后提交旧 passive effect。
  const committed = render(<OldRender />);
  expect(screen.getByRole("textbox", { name: "Preserved draft" })).toHaveValue(
    "UNSENT",
  );
  expect(established.current().state.status).toBe("error");
  expect(established.current().state.error).toBe(failure);
  expect(dispose).toHaveBeenCalledOnce();
  expect(observed).toHaveBeenCalledExactlyOnceWith([
    { input: pendingInput, result: null, error: null },
  ]);
  expect(query).not.toHaveBeenCalled();
  expect(established.connect).toHaveBeenCalledOnce();
  committed.unmount();
  established.view.unmount();
});

it.each(["HOST_START_FAILED", "UNAUTHENTICATED", "EPOCH_MISMATCH"])(
  "retires a %s attachment and restores reads only after explicit Retry",
  async (code) => {
    const established = await establishedProvider();
    const retiredWatch = established.current().watchActions;
    const failure = new HostRequestError({
      code,
      message:
        "cargo run --secret=EXPLICIT_FIXTURE_SECRET C:/private/fixture-user",
      retryable: true,
    });
    const dispose = vi.spyOn(established.connection, "dispose");
    vi.spyOn(established.connection.client, "query").mockRejectedValueOnce(
      failure,
    );
    await act(async () => {
      await expect(established.current().refresh()).rejects.toBe(failure);
    });
    expect(established.current().state.status).toBe("error");
    act(established.lateProjection);
    expect(established.current().state.status).toBe("error");
    expect(established.current().state.error).toBe(failure);
    expect(established.current().connection).toBeUndefined();
    expect(dispose).toHaveBeenCalledOnce();
    expect(established.stop).toHaveBeenCalledOnce();
    expect(established.connect).toHaveBeenCalledOnce();
    const observed = vi.fn();
    const pendingInput = {
      actionId: "session.open",
      target: established.connection.hostTarget,
      params: {},
    };
    function LateCommittedWatcher() {
      useEffect(() => retiredWatch([pendingInput], observed), []);
      return <span>Preserved draft</span>;
    }
    // Host 退休后仍可能提交持有旧快照的被动 effect；它不能使路由进入错误边界。
    const late = render(<LateCommittedWatcher />);
    expect(screen.getByText("Preserved draft")).toBeInTheDocument();
    expect(observed).toHaveBeenCalledExactlyOnceWith([
      { input: pendingInput, result: null, error: null },
    ]);
    late.unmount();
    const native = port();
    const old = await native.attachment();
    native.attachment.mockResolvedValue({
      ...old,
      generation: "2",
      attachment: { ...old.attachment, instanceEpoch: "8" },
    });
    const replacement = await createHostConnection(native);
    established.connect.mockResolvedValue(replacement);
    await act(async () => {
      await established.current().refresh();
    });
    expect(established.current().state.status).toBe("ready");
    expect(established.current().connection?.generation).toBe("2");
    expect(established.current().connection?.attachment.instanceEpoch).toBe(
      "8",
    );
    act(established.lateProjection);
    expect(established.current().state.status).toBe("ready");
    expect(
      native.request.mock.calls.some(
        ([request]) =>
          request.method === "action.query" &&
          request.params.instanceEpoch === "8",
      ),
    ).toBe(true);
    expect(
      native.request.mock.calls.every(
        ([request]) => request.method !== "action.invoke",
      ),
    ).toBe(true);
    established.view.unmount();
  },
);

it("keeps an established attachment ready after an ordinary refresh query permission failure", async () => {
  const established = await establishedProvider();
  const failure = new HostRequestError({
    code: "PERMISSION_DENIED",
    message:
      "cargo run --secret=EXPLICIT_FIXTURE_SECRET C:/private/fixture-user",
    retryable: false,
  });
  const dispose = vi.spyOn(established.connection, "dispose");
  vi.spyOn(established.connection.client, "query").mockRejectedValueOnce(
    failure,
  );
  await act(async () => {
    await expect(established.current().refresh()).rejects.toBe(failure);
  });
  expect(established.current().state.status).toBe("ready");
  expect(established.current().connection).toBe(established.connection);
  expect(dispose).not.toHaveBeenCalled();
  expect(established.stop).not.toHaveBeenCalled();
  expect(established.connect).toHaveBeenCalledOnce();
  established.view.unmount();
});

it.each(["PERMISSION_DENIED", "STORAGE_UNAVAILABLE"])(
  "keeps the authenticated connection when the first workspace refresh fails with %s",
  async (code) => {
    const native = port();
    const connection = await createHostConnection(native);
    const dispose = vi.spyOn(connection, "dispose");
    const failure = new HostRequestError({
      code,
      message: "metadata failed",
      retryable: false,
    });
    vi.spyOn(connection.client, "query").mockRejectedValueOnce(failure);
    const connect = vi.fn(async () => connection);
    let current: ReturnType<typeof useHost> | undefined;
    function InitialRefreshProbe() {
      current = useHost();
      return <span>{current.state.status}</span>;
    }
    const view = render(
      <HostProvider enabled connect={connect}>
        <InitialRefreshProbe />
      </HostProvider>,
    );
    try {
      await waitFor(() => expect(current?.state.status).toBe("error"));
      expect(current?.state.error).toBe(failure);
      expect(current?.connection).toBe(connection);
      expect(dispose).not.toHaveBeenCalled();
      await act(async () => current?.refresh());
      expect(current?.state.status).toBe("ready");
      expect(current?.connection).toBe(connection);
      expect(connect).toHaveBeenCalledOnce();
      expect(
        native.request.mock.calls.every(
          ([request]) => request.method !== "action.invoke",
        ),
      ).toBe(true);
    } finally {
      view.unmount();
    }
    expect(dispose).toHaveBeenCalledOnce();
  },
);

it("keeps a pending workspace selection when the next request is already cancelled", async () => {
  const connection = await createHostConnection(port());
  const base = workspaceFixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(connection, "refreshScopes").mockResolvedValue([]);
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementationOnce(async () => {
      await gate;
      return { kind: "workspace", value: base };
    });
  const workspace = createHostWorkspace(connection);
  const pending = workspace.loadWorkspace("chosen");
  await expect(
    workspace.loadWorkspace("other", AbortSignal.abort()),
  ).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(query).toHaveBeenCalledTimes(1);
  release();
  await expect(pending).resolves.toEqual(base);
  expect(workspace.getSnapshot().state.workspace?.scope.target.id).toBe(
    "chosen",
  );
  workspace.dispose();
});

it("loads workspace configuration without opening devices and saves against the returned revision and target", async () => {
  const connection = await createHostConnection(port());
  const parsed = parseReply({
    ok: true,
    result: { kind: "workspace", value: fixture("WorkspaceDocumentResult") },
  });
  if (
    !parsed.ok ||
    !("kind" in parsed.result) ||
    parsed.result.kind !== "workspace"
  )
    throw new Error("workspace fixture");
  const document = {
    ...parsed.result.value,
    scope: {
      ...parsed.result.value.scope,
      target: {
        hostId: connection.attachment.hostId,
        kind: "workspace",
        id: "chosen",
      },
    },
  };
  const query = vi
    .spyOn(connection.client, "query")
    .mockResolvedValue({ kind: "workspace", value: document });
  vi.spyOn(connection, "refreshScopes").mockResolvedValue([document.scope]);
  vi.spyOn(connection.client, "subscribe").mockResolvedValue(() => {});
  const invoke = vi.spyOn(connection.client, "invoke");
  const applyDocumentIntent = vi.fn();
  const workspace = createHostWorkspace(connection, {
    connectDevice: vi.fn(),
    chooseFile: vi.fn(),
    applyDocumentIntent,
  });
  const directory = {
    workspaces: [
      {
        scope: document.scope,
        name: document.document.value.name,
        revision: document.document.revision,
      },
    ],
  };
  query.mockResolvedValueOnce({ kind: "workspaces", value: directory });
  expect(await workspace.listWorkspaces()).toEqual(directory);
  expect(query).toHaveBeenCalledWith(
    expect.objectContaining({ actionId: "workspace.list" }),
    expect.any(AbortSignal),
  );
  expect(workspace.getSnapshot().state.workspace).toBeUndefined();
  expect(invoke).not.toHaveBeenCalled();
  const loaded = await workspace.loadWorkspace("chosen");
  expect(loaded).toEqual(document);
  expect(workspace.getSnapshot().state.workspace).toEqual(document);
  expect(query).toHaveBeenCalledWith(
    expect.objectContaining({
      actionId: "workspace.read",
      target: expect.objectContaining({ id: "chosen" }),
    }),
    expect.any(AbortSignal),
  );
  expect(invoke).not.toHaveBeenCalled();
  const operationReply = parseReply({
    ok: true,
    result: { operation: fixture("Operation") },
  });
  if (!operationReply.ok || !("operation" in operationReply.result))
    throw new Error("operation fixture");
  const receipt = {
    ...document,
    document: {
      ...document.document,
      revision: (BigInt(document.document.revision) + 1n).toString(),
    },
  };
  applyDocumentIntent.mockResolvedValue({
    ...operationReply.result.operation,
    actionId: "workspace.save",
    executionHostId: "host",
    target: document.scope.target,
    state: "succeeded",
    result: { kind: "workspace", value: receipt },
  });
  await expect(
    workspace.saveWorkspace(document, document.document.value),
  ).resolves.toEqual(receipt);
  expect(invoke).not.toHaveBeenCalled();
  expect(applyDocumentIntent).toHaveBeenCalledWith(connection.generation, {
    kind: "workspaceSave",
    workspaceId: "chosen",
    expectedRevision: document.document.revision,
    params: { value: document.document.value },
  });
  workspace.dispose();
});

it("preserves explicit independent execution, revision and lease through generic invocation", async () => {
  const connection = await createHostConnection(port());
  const reply = parseReply({
    ok: true,
    result: { operation: fixture("Operation") },
  });
  if (!reply.ok || !("operation" in reply.result)) throw new Error("fixture");
  const invoke = vi
    .spyOn(connection.client, "invoke")
    .mockResolvedValue(reply.result.operation);
  const workspace = createHostWorkspace(connection);
  const signal = new AbortController().signal;
  const input = {
    actionId: "transfer.start",
    target: connection.hostTarget,
    params: { objectId: "chosen-source" },
    executionMode: "independent",
    expectedRevision: "9",
    leaseId: "issued-lease",
  } satisfies Pick<
    Call,
    | "actionId"
    | "target"
    | "params"
    | "executionMode"
    | "expectedRevision"
    | "leaseId"
  >;
  await workspace.invoke(input, signal);
  expect(invoke).toHaveBeenCalledWith(
    expect.objectContaining({
      ...input,
      requestContext: connection.attachment.requestContext,
    }),
    signal,
  );
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(workspace.getSnapshot().state.operations).toEqual([
    reply.result.operation,
  ]);
  workspace.dispose();
});

async function operationProjection(
  userActions?: Parameters<typeof createHostWorkspace>[1],
) {
  const connection = await createHostConnection(port());
  const reply = parseReply({
    ok: true,
    result: { operation: fixture("Operation") },
  });
  if (!reply.ok || !("operation" in reply.result)) throw new Error("fixture");
  const operation = reply.result.operation;
  let publish: Parameters<typeof connection.client.subscribe>[1] = () => {};
  vi.spyOn(connection, "refreshScopes").mockResolvedValue([
    { scopeId: "host.operations", target: connection.hostTarget },
  ]);
  vi.spyOn(connection.client, "subscribe").mockImplementation(
    async (_scope, listener) => {
      publish = listener;
      return () => {};
    },
  );
  const workspace = createHostWorkspace(connection, userActions);
  await workspace.refresh();
  return {
    connection,
    workspace,
    operation,
    metadata(
      ids: string[],
      source = operation,
      options?: { delta?: boolean; revisions?: Record<string, string> },
    ) {
      const snapshot = {
        hostId: connection.attachment.hostId,
        instanceEpoch: connection.attachment.instanceEpoch,
        revision: "1",
        cursor: {
          hostId: connection.attachment.hostId,
          instanceEpoch: connection.attachment.instanceEpoch,
          scopeId: "host.operations",
          position: "1",
        },
        state: {
          items: ids.map((operationId) => ({
            operationId,
            executionHostId: source.executionHostId,
            actorId: source.actorId,
            actionId: source.actionId,
            target: source.target,
            executionMode: source.executionMode,
            state: source.state,
            revision: options?.revisions?.[operationId] ?? source.revision,
            revealTarget: source.revealTarget,
            acceptedAt: source.acceptedAt,
            ...(source.progress ? { progress: source.progress } : {}),
            ...(source.error ? { errorCode: source.error.code } : {}),
          })),
        },
      };
      if (options?.delta) {
        publish({
          type: "delta",
          delta: {
            cursor: snapshot.cursor,
            previousCursor: { ...snapshot.cursor, position: "0" },
            revision: "1",
            eventType: "operations",
            payload: snapshot.state,
          },
        });
      } else
        publish({
          type: "snapshot",
          snapshot,
        });
    },
  };
}

it.each([false, true])(
  "keeps delayed startup history quiet and reports a later capture failure (persisted failures: %s)",
  async (persisted) => {
    const { connection, workspace, operation, metadata } =
      await operationProjection();
    const failure = {
      ...operation,
      actionId: "capture.start",
      state: "failed" as const,
      error: {
        code: "PERMISSION_DENIED",
        message: "Fixture denied",
        retryable: false,
      },
    };
    vi.spyOn(connection.client, "query").mockResolvedValue({
      kind: "operation",
      value: { operation: failure },
    });
    function Observer() {
      const value = useSyncExternalStore(
        workspace.subscribe,
        workspace.getSnapshot,
      );
      return (
        <HostContext value={value}>
          <I18nContext value={{ language: "en", t: createTranslator(en) }}>
            <OperationFailureObserver />
          </I18nContext>
        </HostContext>
      );
    }
    clearUserLog();
    vi.mocked(toast.custom).mockClear();
    const view = render(
      <StrictMode>
        <Observer />
      </StrictMode>,
    );
    try {
      expect(workspace.getSnapshot().state.status).toBe("ready");
      expect(workspace.getSnapshot().state.operationSummaries).toEqual([]);
      const history = persisted
        ? ["old-capture-1", "old-capture-2", "old-capture-3"]
        : [];
      await act(async () => metadata(history, failure));
      expect(workspace.getSnapshot().state.operationSummaries).toHaveLength(
        history.length,
      );
      expect(toast.custom).not.toHaveBeenCalled();
      expect(getUserLog()).toEqual([]);

      await act(async () =>
        metadata([`new-capture-failure-${persisted}`, ...history], failure),
      );
      expect(toast.custom).toHaveBeenCalledOnce();
      expect(getUserLog()).toEqual([
        expect.objectContaining({
          module: "capture",
          code: "PERMISSION_DENIED",
          count: 1,
        }),
      ]);
    } finally {
      view.unmount();
      workspace.dispose();
      clearUserLog();
      vi.mocked(toast.custom).mockClear();
    }
  },
);

it("drops expired startup history without reporting a connection failure or losing other receipts", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const terminal = { ...operation, state: "succeeded" as const };
  const id = operation.operationId;
  const observed = vi.fn();
  const stop = workspace.watchOperation(id, observed);
  let expired = false;
  vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
    const operationId = query.params.operationId;
    if (typeof operationId !== "string") throw new Error("operation id");
    if (operationId === "expired" || (expired && operationId === id))
      throw new HostRequestError({
        code: "NOT_FOUND",
        message: "Operation was not found",
        retryable: false,
      });
    return {
      kind: "operation",
      value: { operation: { ...terminal, operationId } },
    };
  });
  try {
    metadata(["expired", id], terminal);
    await waitFor(() =>
      expect(
        workspace
          .getSnapshot()
          .state.operationSummaries.map((item) => item.operationId),
      ).toEqual([id]),
    );
    expect(observed).toHaveBeenCalledWith(terminal);
    expect(workspace.getSnapshot().state.error).toBeNull();
    expired = true;
    metadata(["new"], terminal);
    await waitFor(() => expect(observed).toHaveBeenLastCalledWith(undefined));
    expect(
      workspace.getSnapshot().state.operations.map((item) => item.operationId),
    ).toEqual(["new"]);
    expect(workspace.getSnapshot().state.status).toBe("ready");
    expect(workspace.getSnapshot().state.error).toBeNull();
  } finally {
    stop();
    workspace.dispose();
  }
});

it("still reports missing active operations and unexpected history read failures", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const missing = new HostRequestError({
    code: "NOT_FOUND",
    message: "Missing live operation",
    retryable: false,
  });
  const failed = new HostRequestError({
    code: "INTERNAL",
    message: "Read failed",
    retryable: false,
  });
  vi.spyOn(connection.client, "query")
    .mockRejectedValueOnce(missing)
    .mockRejectedValueOnce(failed);
  try {
    metadata(["live"], { ...operation, state: "running" });
    await waitFor(() =>
      expect(workspace.getSnapshot().state.error).toBe(missing),
    );
    metadata(["settled"], { ...operation, state: "succeeded" });
    await waitFor(() =>
      expect(workspace.getSnapshot().state.error).toBe(failed),
    );
  } finally {
    workspace.dispose();
  }
});

it("selects the first 128 active-first newest operation metadata entries", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const queried: string[] = [];
  vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
    const id = query.params.operationId;
    if (typeof id !== "string") throw new Error("operation id");
    queried.push(id);
    return {
      kind: "operation",
      value: { operation: { ...operation, operationId: id } },
    };
  });
  const ids = Array.from({ length: 256 }, (_, index) => `priority-${index}`);
  metadata(ids);
  await waitFor(() => expect(queried).toHaveLength(128));
  expect(queried).toEqual(ids.slice(0, 128));
  expect(
    workspace
      .getSnapshot()
      .state.operationSummaries.map((item) => item.operationId),
  ).toEqual(ids.slice(0, 128));
  expect(
    workspace.getSnapshot().state.operations.map((item) => item.operationId),
  ).toEqual(ids.slice(0, 128));
  workspace.dispose();
});

it("serves newest operation metadata after the in-flight batch instead of draining an obsolete history round", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queried: string[] = [];
  vi.spyOn(connection.client, "query").mockImplementation(async (input) => {
    const id = input.params.operationId;
    if (typeof id !== "string") throw new Error("operation id");
    queried.push(id);
    if (queried.length <= 8) await gate;
    return {
      kind: "operation",
      value: { operation: { ...operation, operationId: id } },
    };
  });
  const ids = Array.from({ length: 128 }, (_, index) => `older-${index}`);
  try {
    metadata(ids);
    await waitFor(() => expect(queried).toHaveLength(8));
    metadata(["newest-operation", ...ids]);
    release();
    await waitFor(() => expect(queried.length).toBeGreaterThan(8));
    expect(queried[8]).toBe("newest-operation");
  } finally {
    release();
    workspace.dispose();
  }
});

it("keeps a watched receipt through eviction and rechecks it outside the shared window", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const id = operation.operationId;
  const others = Array.from({ length: 128 }, (_, i) => "other-" + i);
  let denied = false;
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input) => {
      const operationId = input.params.operationId;
      if (typeof operationId !== "string") throw new Error("operation id");
      if (operationId === id && denied)
        throw new HostRequestError({
          code: "PERMISSION_DENIED",
          message: "Fixture denied",
          retryable: false,
        });
      return {
        kind: "operation",
        value: { operation: { ...operation, operationId } },
      };
    });
  try {
    const observed = vi.fn();
    const stop = workspace.watchOperation(id, observed);
    metadata([id]);
    await waitFor(() => expect(observed).toHaveBeenCalledWith(operation));
    metadata(others, operation, { delta: true });
    await waitFor(() =>
      expect(workspace.getSnapshot().state.operations).toHaveLength(128),
    );
    await waitFor(() =>
      expect(
        workspace
          .getSnapshot()
          .state.operations.some((o) => o.operationId === id),
      ).toBe(false),
    );
    expect(observed).toHaveBeenCalledOnce();
    const retained = workspace.getSnapshot().state.operations;
    metadata([]);
    await waitFor(() => expect(observed).toHaveBeenCalledTimes(2));
    expect(observed).toHaveBeenLastCalledWith(operation);
    expect(workspace.getSnapshot().state.operations).toBe(retained);
    denied = true;
    metadata([]);
    await waitFor(() => expect(observed).toHaveBeenLastCalledWith(undefined));
    expect(workspace.getSnapshot().state.operations).toHaveLength(128);
    stop();
    query.mockClear();
    metadata([others[0]!]);
    await waitFor(() => expect(query).toHaveBeenCalled());
    expect(query.mock.calls.map(([q]) => q.params.operationId)).toEqual([
      others[0],
    ]);
  } finally {
    workspace.dispose();
  }
});

it("reads only changed operation details for a delta but reauthorizes all details for a fresh snapshot", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const ids = Array.from(
    { length: 128 },
    (_, index) => `delta-detail-${index}`,
  );
  const changedId = ids[0]!;
  let revision = operation.revision;
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input) => {
      const id = input.params.operationId;
      if (typeof id !== "string") throw new Error("operation id");
      return {
        kind: "operation",
        value: {
          operation: {
            ...operation,
            operationId: id,
            revision: id === changedId ? revision : operation.revision,
          },
        },
      };
    });
  try {
    metadata(ids);
    await waitFor(() =>
      expect(workspace.getSnapshot().state.operations).toHaveLength(128),
    );
    query.mockClear();
    revision = String(BigInt(revision) + 1n);
    const options = { delta: true, revisions: { [changedId]: revision } };
    metadata(ids, operation, options);
    await waitFor(() =>
      expect(
        workspace
          .getSnapshot()
          .state.operations.find((value) => value.operationId === changedId)
          ?.revision,
      ).toBe(revision),
    );
    expect(query).toHaveBeenCalledTimes(1);
    query.mockClear();
    metadata(ids, operation, options);
    expect(query).not.toHaveBeenCalled();
    metadata(ids, operation, { delta: true });
    expect(query).not.toHaveBeenCalled();
    metadata(ids, operation, { revisions: options.revisions });
    await waitFor(() => expect(query).toHaveBeenCalledTimes(128));
  } finally {
    workspace.dispose();
  }
});

it("finishes fresh authorization reads even if an unchanged delta arrives mid-refresh", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const ids = Array.from(
    { length: 16 },
    (_, index) => `authorized-detail-${index}`,
  );
  let sanitize = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input) => {
      const id = input.params.operationId;
      if (typeof id !== "string") throw new Error("operation id");
      if (sanitize) await gate;
      return {
        kind: "operation",
        value: {
          operation: {
            ...operation,
            operationId: id,
            error: {
              code: "STORAGE_IO",
              message: "write failed",
              retryable: false,
              ...(sanitize
                ? {}
                : { details: { privateDiagnostic: "old details" } }),
            },
          },
        },
      };
    });
  try {
    metadata(ids);
    await waitFor(() =>
      expect(workspace.getSnapshot().state.operations).toHaveLength(16),
    );
    query.mockClear();
    sanitize = true;
    metadata(ids);
    await waitFor(() => expect(query).toHaveBeenCalledTimes(8));
    metadata(ids, operation, { delta: true });
    release();
    await waitFor(() =>
      expect(
        workspace
          .getSnapshot()
          .state.operations.every(
            (value) => value.error?.details === undefined,
          ),
      ).toBe(true),
    );
    expect(query).toHaveBeenCalledTimes(16);
  } finally {
    release();
    workspace.dispose();
  }
});

it("batches running progress with details without delaying the first snapshot or terminal state", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const running = (revision: string) => ({
    ...operation,
    revision,
    state: "running" as const,
    progress: { completed: revision, unit: "bytes" },
  });
  const ids = [operation.operationId];
  const published = vi.fn();
  const stop = workspace.subscribe(published);
  vi.useFakeTimers();
  let revision = "1";
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async () => ({
      kind: "operation" as const,
      value: { operation: running(revision) },
    }));
  const progress = (next: string) => {
    revision = next;
    metadata(ids, running(revision), { delta: true });
  };
  try {
    metadata([]);
    expect(published).toHaveBeenCalledOnce();
    expect(workspace.getSnapshot().state.operationSummariesReady).toBe(true);
    progress("1");
    expect(published).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(32);
    published.mockClear();
    progress("2");
    expect(workspace.getSnapshot().state.operationSummaries[0]?.revision).toBe(
      "2",
    );
    await vi.advanceTimersByTimeAsync(8);
    progress("3");
    await vi.advanceTimersByTimeAsync(7);
    expect(published).not.toHaveBeenCalled();
    expect(
      workspace.getSnapshot().state.operations[0]?.progress?.completed,
    ).toBe("3");
    await vi.advanceTimersByTimeAsync(1);
    expect(published.mock.calls).toEqual([[false]]);
    expect(query).toHaveBeenCalledTimes(3);
    revision = "4";
    metadata(ids, running(revision));
    expect(published).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    published.mockClear();
    progress("5");
    metadata(
      ids,
      { ...operation, state: "succeeded", revision: "6" },
      { delta: true },
    );
    expect(published).toHaveBeenCalledOnce();
    expect(workspace.getSnapshot().state.operationSummaries[0]?.state).toBe(
      "succeeded",
    );
  } finally {
    stop();
    workspace.dispose();
    vi.useRealTimers();
  }
});

it("keeps unchanged operation summaries and details stable while rechecking permissions", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const ids = ["stable-a", "stable-b", "stable-c", "changing"];
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input) => {
      const id = input.params.operationId;
      if (typeof id !== "string") throw new Error("operation id");
      return {
        kind: "operation",
        value: {
          operation: structuredClone({ ...operation, operationId: id }),
        },
      };
    });
  const published = vi.fn(
    () => workspace.getSnapshot().state.operations.length,
  );
  const stop = workspace.subscribe(published);
  try {
    metadata(ids);
    await waitFor(() => expect(published).toHaveReturnedWith(ids.length));
    const before = workspace.getSnapshot().state;
    published.mockClear();
    query.mockClear();
    metadata(ids);
    await waitFor(() => expect(query).toHaveBeenCalledTimes(ids.length));
    await Promise.all(query.mock.results.map((result) => result.value));
    expect(published).not.toHaveBeenCalled();
    expect(workspace.getSnapshot().state).toBe(before);
    expect(query.mock.calls.map(([input]) => input.params.operationId)).toEqual(
      ids,
    );
    metadata([...ids].reverse(), operation, { delta: true });
    expect(published).toHaveBeenCalledOnce();
    expect(
      workspace
        .getSnapshot()
        .state.operationSummaries.map((item) => item.operationId),
    ).toEqual([...ids].reverse());
    metadata(
      [...ids].reverse(),
      { ...operation, actorId: "another-actor" },
      { delta: true },
    );
    expect(published).toHaveBeenCalledTimes(2);
    expect(workspace.getSnapshot().state.operationSummaries[0]?.actorId).toBe(
      "another-actor",
    );
  } finally {
    stop();
    workspace.dispose();
  }
});

it("gives a pending desktop connection priority over historical detail reads", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (!reply.ok || !("kind" in reply.result) || reply.result.kind !== "session")
    throw new Error("session fixture");
  const session = reply.result.value;
  const { connection, workspace, operation, metadata } =
    await operationProjection({
      connectDevice: async () => {
        await gate;
        return session;
      },
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn(),
    });
  const original = connection.client.query.bind(connection.client);
  const reads = vi.fn();
  vi.spyOn(connection.client, "query").mockImplementation(
    async (input, signal) => {
      if (input.actionId !== "operation.get") return original(input, signal);
      reads(input.params.operationId);
      return { kind: "operation", value: { operation } };
    },
  );
  const pending = workspace.trustedConnect(session.deviceId);
  try {
    metadata([operation.operationId]);
    expect(workspace.getSnapshot().state.operationSummaries).toHaveLength(1);
    expect(reads).not.toHaveBeenCalled();
    release();
    await expect(pending).resolves.toEqual(session);
    await waitFor(() =>
      expect(reads).toHaveBeenCalledExactlyOnceWith(operation.operationId),
    );
  } finally {
    release();
    await pending.catch(() => {});
    workspace.dispose();
  }
});

it("reauthorizes cached operation details while a desktop connection is still waiting", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (!reply.ok || !("kind" in reply.result) || reply.result.kind !== "session")
    throw new Error("session fixture");
  const session = reply.result.value;
  const { connection, workspace, operation, metadata } =
    await operationProjection({
      connectDevice: async () => {
        await gate;
        return session;
      },
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn(),
    });
  const original = connection.client.query.bind(connection.client);
  let revoked = false;
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input, signal) => {
      if (input.actionId !== "operation.get") return original(input, signal);
      if (revoked)
        throw new HostRequestError({
          code: "PERMISSION_DENIED",
          message: "Fixture denied",
          retryable: false,
        });
      return { kind: "operation", value: { operation } };
    });
  const ids = [operation.operationId];
  try {
    metadata(ids);
    await waitFor(() =>
      expect(workspace.getSnapshot().state.operations).toEqual([operation]),
    );
    query.mockClear();
    const pending = workspace.trustedConnect(session.deviceId);
    try {
      const revisions = {
        [operation.operationId]: String(BigInt(operation.revision) + 1n),
      };
      metadata(ids, operation, { delta: true, revisions });
      expect(query).not.toHaveBeenCalled();
      revoked = true;
      metadata(ids, operation, { revisions });
      await waitFor(() =>
        expect(workspace.getSnapshot().state.operations).toHaveLength(0),
      );
    } finally {
      release();
      await pending.catch(() => {});
    }
  } finally {
    workspace.dispose();
  }
});

it("publishes changed operation details together while retaining unchanged objects", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const ids = ["stable-a", "stable-b", "changing-c", "changing-d"];
  let changed = false;
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input) => {
      const id = input.params.operationId;
      if (typeof id !== "string") throw new Error("operation id");
      return {
        kind: "operation",
        value: {
          operation: structuredClone({
            ...operation,
            operationId: id,
            revision:
              changed && id.startsWith("changing-")
                ? String(BigInt(operation.revision) + 1n)
                : operation.revision,
          }),
        },
      };
    });
  metadata(ids);
  await waitFor(() =>
    expect(workspace.getSnapshot().state.operations).toHaveLength(ids.length),
  );
  const before = workspace.getSnapshot().state.operations;
  const published = vi.fn();
  const stop = workspace.subscribe(published);
  try {
    changed = true;
    query.mockClear();
    const revision = String(BigInt(operation.revision) + 1n);
    metadata(ids, operation, {
      delta: true,
      revisions: { "changing-c": revision, "changing-d": revision },
    });
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    await Promise.all(query.mock.results.map((result) => result.value));
    await waitFor(() => expect(published).toHaveBeenCalledTimes(2));
    const current = workspace.getSnapshot().state.operations;
    for (const id of ids.slice(0, 2))
      expect(current.find((value) => value.operationId === id)).toBe(
        before.find((value) => value.operationId === id),
      );
    for (const id of ids.slice(2))
      expect(current.find((value) => value.operationId === id)).toHaveProperty(
        "revision",
        String(BigInt(operation.revision) + 1n),
      );
  } finally {
    stop();
    workspace.dispose();
  }
});

it("accepts same-revision operation detail redaction returned by a fresh authorized read", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const full = {
    ...operation,
    error: {
      code: "STORAGE_IO",
      message: "write failed",
      retryable: false,
      details: { privateDiagnostic: "not displayed" },
    },
  };
  const query = vi
    .spyOn(connection.client, "query")
    .mockResolvedValue({ kind: "operation", value: { operation: full } });
  metadata([operation.operationId]);
  await waitFor(() =>
    expect(workspace.getSnapshot().state.operations).toHaveLength(1),
  );
  const sanitized = {
    ...full,
    error: { code: "STORAGE_IO", message: "write failed", retryable: false },
  };
  query.mockResolvedValue({
    kind: "operation",
    value: { operation: sanitized },
  });
  metadata([operation.operationId]);
  await waitFor(() =>
    expect(
      workspace.getSnapshot().state.operations[0]?.error?.details,
    ).toBeUndefined(),
  );
  expect(workspace.getSnapshot().state.operations[0]?.revision).toBe(
    full.revision,
  );
  expect(query).toHaveBeenCalledTimes(2);
  workspace.dispose();
});

it("still resolves a missing replay session after a same-revision operation is read again", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const parsed = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (
    !parsed.ok ||
    !("kind" in parsed.result) ||
    parsed.result.kind !== "session"
  )
    throw new Error("session fixture");
  const session = { ...parsed.result.value, readOnly: true };
  const replay = {
    ...operation,
    actionId: "replay.open",
    state: "succeeded" as const,
    result: {
      kind: "opened" as const,
      value: {
        sessionId: session.sessionId,
        sessionEpoch: session.sessionEpoch,
        revision: session.revision,
        reused: false,
      },
    },
  };
  let denied = true;
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input) => {
      if (input.actionId === "operation.get")
        return {
          kind: "operation",
          value: { operation: structuredClone(replay) },
        };
      if (input.actionId === "session.get") {
        if (denied)
          throw new HostRequestError({
            code: "PERMISSION_DENIED",
            message: "old authorization",
            retryable: false,
          });
        return { kind: "session", value: session };
      }
      throw new Error(input.actionId);
    });
  try {
    metadata([replay.operationId], replay);
    await waitFor(() =>
      expect(workspace.getSnapshot().state.error).toMatchObject({
        code: "PERMISSION_DENIED",
      }),
    );
    expect(workspace.getSnapshot().state.sessions).toHaveLength(0);
    denied = false;
    metadata([replay.operationId], replay);
    await waitFor(() =>
      expect(workspace.getSnapshot().state.sessions).toEqual([session]),
    );
    expect(
      query.mock.calls.filter(([input]) => input.actionId === "session.get"),
    ).toHaveLength(2);
  } finally {
    workspace.dispose();
  }
});

it("continues authorized operation detail reads after another actor's detail is denied", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const queried: string[] = [];
  vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
    const id = query.params.operationId;
    if (typeof id !== "string") throw new Error("operation id");
    queried.push(id);
    if (id === "mcp-private")
      throw new HostRequestError({
        code: "PERMISSION_DENIED",
        message: "owner only",
        retryable: false,
      });
    return {
      kind: "operation",
      value: { operation: { ...operation, operationId: id } },
    };
  });
  const own = Array.from({ length: 10 }, (_, index) => `own-${index}`);
  metadata(["mcp-private", ...own]);
  await waitFor(() =>
    expect(workspace.getSnapshot().state.operations).toHaveLength(10),
  );
  expect(queried).toEqual(["mcp-private", ...own]);
  expect(
    workspace.getSnapshot().state.operations.map((item) => item.operationId),
  ).toEqual(own);
  expect(
    workspace
      .getSnapshot()
      .state.operationSummaries.map((item) => item.operationId),
  ).toEqual(["mcp-private", ...own]);
  expect(
    workspace.getSnapshot().state.operationSummaries[0],
  ).not.toHaveProperty("requestId");
  expect(
    workspace.getSnapshot().state.operationSummaries[0],
  ).not.toHaveProperty("admission");
  expect(
    workspace.getSnapshot().state.operationSummaries[0],
  ).not.toHaveProperty("result");
  expect(workspace.getSnapshot().state.error).toBeNull();
  workspace.dispose();
});

it("stops queued detail lookups after disposal while at most eight reads are pending", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const release: (() => void)[] = [];
  const queried: string[] = [];
  vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
    const id = query.params.operationId;
    if (typeof id !== "string") throw new Error("operation id");
    queried.push(id);
    await new Promise<void>((resolve) => release.push(resolve));
    return {
      kind: "operation",
      value: { operation: { ...operation, operationId: id } },
    };
  });
  metadata(Array.from({ length: 20 }, (_, index) => `own-${index}`));
  expect(queried).toHaveLength(8);
  workspace.dispose();
  await act(async () => {
    for (const resolve of release) resolve();
  });
  expect(queried).toHaveLength(8);
  expect(workspace.getSnapshot().state.operations).toHaveLength(0);
});

it("drops previously readable details when permission is revoked while retaining the safe summary", async () => {
  const { connection, workspace, operation, metadata } =
    await operationProjection();
  const query = vi
    .spyOn(connection.client, "query")
    .mockResolvedValue({ kind: "operation", value: { operation } });
  metadata([operation.operationId]);
  await waitFor(() =>
    expect(workspace.getSnapshot().state.operations).toHaveLength(1),
  );
  query.mockRejectedValue(
    new HostRequestError({
      code: "PERMISSION_DENIED",
      message: "revoked",
      retryable: false,
    }),
  );
  metadata([operation.operationId]);
  await waitFor(() =>
    expect(workspace.getSnapshot().state.operations).toHaveLength(0),
  );
  expect(workspace.getSnapshot().state.operationSummaries[0]?.operationId).toBe(
    operation.operationId,
  );
  expect(workspace.getSnapshot().state.error).toBeNull();
  workspace.dispose();
});

it("loads the authoritative replay session from a successful replay.open operation", async () => {
  const connection = await createHostConnection(port());
  const operationReply = parseReply({
    ok: true,
    result: { operation: fixture("Operation") },
  });
  const sessionReply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (
    !operationReply.ok ||
    !("operation" in operationReply.result) ||
    !sessionReply.ok ||
    !("kind" in sessionReply.result) ||
    sessionReply.result.kind !== "session"
  )
    throw new Error("fixtures");
  const session = {
    ...sessionReply.result.value,
    sessionId: "replay-real",
    readOnly: true,
  };
  const operation = {
    ...operationReply.result.operation,
    actionId: "replay.open",
    state: "succeeded" as const,
    result: {
      kind: "opened" as const,
      value: {
        sessionId: session.sessionId,
        sessionEpoch: session.sessionEpoch,
        revision: session.revision,
        reused: false,
      },
    },
  };
  vi.spyOn(connection.client, "invoke").mockResolvedValue(operation);
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (query) => {
      if (query.actionId === "session.get")
        return { kind: "session", value: session };
      if (query.actionId === "state.scopes")
        return { kind: "scopes", value: { scopes: [] } };
      throw new Error(query.actionId);
    });
  const raw = vi.spyOn(connection.transport, "rawRequest");
  const workspace = createHostWorkspace(connection);
  await workspace.invoke({
    actionId: "replay.open",
    target: { hostId: "host", kind: "capture", id: "selected" },
    params: {},
    executionMode: "interactive",
  });
  await waitFor(() =>
    expect(workspace.getSnapshot().state.sessions).toEqual([session]),
  );
  expect(query).toHaveBeenCalledWith(
    expect.objectContaining({
      actionId: "session.get",
      target: expect.objectContaining({
        id: session.sessionId,
        sessionEpoch: session.sessionEpoch,
      }),
    }),
    expect.any(AbortSignal),
  );
  expect(workspace.getSnapshot().state.replaySessionEpochs).toEqual(
    new Map([[session.sessionId, session.sessionEpoch]]),
  );
  expect(raw).not.toHaveBeenCalled();
  workspace.dispose();
});

it("uses the native user entry only for explicit connection and deduplicates simultaneous clicks", async () => {
  const connection = await createHostConnection(port());
  const reply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (!reply.ok || !("kind" in reply.result) || reply.result.kind !== "session")
    throw new Error("fixture");
  const session = reply.result.value;
  const userActions = {
    connectDevice: vi.fn().mockResolvedValue(session),
    chooseFile: vi.fn().mockResolvedValue(null),
    applyDocumentIntent: vi.fn(),
  };
  const workspace = createHostWorkspace(connection, userActions);
  await workspace.refresh();
  expect(userActions.connectDevice).not.toHaveBeenCalled();
  const configuration = { ...session.configuration, baudRate: "115200" };
  const first = workspace.trustedConnect(
    session.deviceId,
    undefined,
    configuration,
  );
  const second = workspace.trustedConnect(
    session.deviceId,
    undefined,
    configuration,
  );
  expect(await first).toEqual(session);
  expect(await second).toEqual(session);
  expect(userActions.connectDevice).toHaveBeenCalledExactlyOnceWith(
    connection.generation,
    session.deviceId,
    { configuration },
  );
  expect(workspace.getSnapshot().state.sessions).toEqual([session]);
  vi.spyOn(connection.client, "invoke").mockRejectedValue(
    new HostRequestError({
      code: "PERMISSION_DENIED",
      message: "target revoked",
      retryable: false,
    }),
  );
  await expect(
    workspace.send(
      {
        hostId: "host",
        kind: "session",
        id: session.sessionId,
        sessionId: session.sessionId,
        sessionEpoch: session.sessionEpoch,
      },
      new Uint8Array([1]),
    ),
  ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  expect(userActions.connectDevice).toHaveBeenCalledTimes(1);
  await expect(workspace.pickFile("source")).resolves.toBeNull();
  expect(userActions.chooseFile).toHaveBeenCalledExactlyOnceWith(
    "source",
    connection.generation,
  );
  workspace.dispose();
});

it("discards a late trusted connection result after the provider is disposed", async () => {
  const connection = await createHostConnection(port());
  const reply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (!reply.ok || !("kind" in reply.result) || reply.result.kind !== "session")
    throw new Error("fixture");
  const session = reply.result.value;
  let finish = (_value: typeof session) => {};
  const userActions = {
    connectDevice: vi.fn(
      () =>
        new Promise<typeof session>((resolve) => {
          finish = resolve;
        }),
    ),
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
  };
  const workspace = createHostWorkspace(connection, userActions);
  const pending = workspace.trustedConnect(session.deviceId);
  const rejected = expect(pending).rejects.toMatchObject({
    name: "AbortError",
  });
  workspace.dispose();
  finish(session);
  await rejected;
  expect(workspace.getSnapshot().state.sessions).toEqual([]);
});

it("keeps a confirmed native open successful when its later metadata refresh fails", async () => {
  const connection = await createHostConnection(port());
  const reply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (!reply.ok || !("kind" in reply.result) || reply.result.kind !== "session")
    throw new Error("fixture");
  const session = reply.result.value;
  const userActions = {
    connectDevice: vi.fn().mockResolvedValue(session),
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
  };
  const workspace = createHostWorkspace(connection, userActions);
  await workspace.refresh();
  const error = new HostRequestError({
    code: "STORAGE_IO",
    message: "metadata unavailable",
    retryable: false,
  });
  vi.spyOn(connection.client, "query").mockRejectedValue(error);
  try {
    await expect(workspace.trustedConnect(session.deviceId)).resolves.toEqual(
      session,
    );
    await waitFor(() =>
      expect(workspace.getSnapshot().state.error).toBe(error),
    );
    expect(workspace.getSnapshot().state.sessions).toEqual([session]);
    expect(userActions.connectDevice).toHaveBeenCalledOnce();
  } finally {
    workspace.dispose();
  }
});

it("reads typed operation input through the raw channel without constructing it from summary metadata", async () => {
  const connection = await createHostConnection(port());
  const raw = vi.spyOn(connection.transport, "rawRequest").mockResolvedValue({
    ok: true,
    result: {
      kind: "operation_input",
      value: { kind: "redacted", value: { reason: "sensitive_path" } },
    },
  });
  const workspace = createHostWorkspace(connection);
  await expect(workspace.operationInput("selected-operation")).resolves.toEqual(
    { kind: "redacted", value: { reason: "sensitive_path" } },
  );
  expect(raw).toHaveBeenCalledWith(
    {
      method: "action.query",
      params: expect.objectContaining({
        actionId: "operation.input",
        params: { operationId: "selected-operation" },
        target: connection.hostTarget,
      }),
    },
    expect.any(AbortSignal),
  );
  expect(workspace.getSnapshot().state.operations).toEqual([]);
  workspace.dispose();
});

it("routes replay search through Raw and matches both the cursor and page before delivery", async () => {
  const connection = await createHostConnection(port());
  const workspace = createHostWorkspace(connection);
  const searchId = "a6b21411-cf47-472c-98d4-79482bd9d433";
  const params = {
    sessionId: "recorded-session",
    sessionEpoch: "8",
    command: { kind: "next" as const, searchId, page: "2" },
  };
  const value = {
    kind: "page",
    searchId,
    page: "2",
    result: {
      hits: [],
      scannedRecords: "32",
      totalRecords: "50",
      complete: false,
    },
  };
  const reply = (body: typeof value) =>
    parseReply({
      ok: true,
      result: { kind: "replay_search", value: body },
    });
  const raw = vi.spyOn(connection.transport, "rawRequest");
  raw.mockResolvedValueOnce(reply(value));
  await expect(workspace.searchReplay(params)).resolves.toEqual(value);
  expect(raw).toHaveBeenCalledWith(
    {
      method: "action.query",
      params: expect.objectContaining({
        actionId: "replay.search",
        params,
        target: {
          hostId: connection.attachment.hostId,
          kind: "session",
          id: params.sessionId,
          sessionId: params.sessionId,
          sessionEpoch: params.sessionEpoch,
        },
      }),
    },
    expect.any(AbortSignal),
  );
  raw.mockResolvedValueOnce(reply({ ...value, page: "3" }));
  await expect(workspace.searchReplay(params)).rejects.toBeInstanceOf(
    ContractValidationError,
  );
  raw.mockResolvedValueOnce(
    reply({
      ...value,
      searchId: "a6b21411-cf47-472c-98d4-79482bd9d434",
    }),
  );
  await expect(workspace.searchReplay(params)).rejects.toBeInstanceOf(
    ContractValidationError,
  );
  const cancel = new AbortController();
  raw.mockImplementationOnce(async () => {
    cancel.abort();
    return reply(value);
  });
  await expect(
    workspace.searchReplay(params, cancel.signal),
  ).rejects.toMatchObject({
    name: "AbortError",
  });
  workspace.dispose();
});

it("routes typed workspace queries through their registered control and raw channels", async () => {
  const connection = await createHostConnection(port());
  const requests: Query[] = [];
  const response = (query: Query) => {
    requests.push(query);
    return parseReply({
      ok: false,
      error: {
        code: "PERMISSION_DENIED",
        message: "revoked",
        retryable: false,
      },
    });
  };
  const control = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (query) => {
      const reply = response(query);
      if (!reply.ok) throw new HostRequestError(reply.error);
      if (!("kind" in reply.result)) throw new Error("fixture");
      return reply.result;
    });
  const raw = vi
    .spyOn(connection.transport, "rawRequest")
    .mockImplementation(async (request) => {
      if (request.method !== "action.query") throw new Error("query required");
      return response(request.params);
    });
  const workspace = createHostWorkspace(connection);
  const signal = new AbortController().signal;
  const ref: ObjectRef = {
    hostId: connection.attachment.hostId,
    kind: "capture",
    id: "selected-capture",
  };
  await expect(workspace.metrics(signal)).rejects.toMatchObject({
    code: "PERMISSION_DENIED",
  });
  await expect(workspace.captureStatus(ref, signal)).rejects.toMatchObject({
    code: "PERMISSION_DENIED",
  });
  await expect(
    workspace.readFile({ fileRef: ref, offset: "0", maxBytes: "1024" }, signal),
  ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  await expect(
    workspace.readFileReceipts(
      {
        receiptsRef: { ...ref, kind: "transfer_receipts" },
        startOrdinal: "0",
        maxReceipts: "10",
        maxBytes: "1024",
      },
      signal,
    ),
  ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  await expect(
    workspace.readReplay(
      {
        sessionId: "replay-session",
        sessionEpoch: "8",
        maxRecords: "10",
        maxBytes: "1024",
      },
      signal,
    ),
  ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  expect(control.mock.calls.map(([query]) => query.actionId)).toEqual([
    "host.metrics",
    "capture.status",
  ]);
  expect(raw.mock.calls.map(([request]) => request.method)).toEqual([
    "action.query",
    "action.query",
    "action.query",
  ]);
  expect(requests.map((query) => query.actionId)).toEqual([
    "host.metrics",
    "capture.status",
    "file.read",
    "transfer.receiptsRead",
    "replay.read",
  ]);
  expect(requests[0]).toMatchObject({
    actionId: "host.metrics",
    hostId: connection.attachment.hostId,
    instanceEpoch: connection.attachment.instanceEpoch,
    target: connection.hostTarget,
  });
  expect(requests[4]?.target).toEqual({
    hostId: ref.hostId,
    kind: "session",
    id: "replay-session",
    sessionId: "replay-session",
    sessionEpoch: "8",
  });
  const [fileSignal, ...otherSignals] = raw.mock.calls.map(
    ([, waiting]) => waiting,
  );
  expect(fileSignal).toBeInstanceOf(AbortSignal);
  expect(otherSignals).toEqual([signal, signal]);
  workspace.dispose();
});

it.each(["caller", "workspace"] as const)(
  "discards pending control reads and skips new ones after %s cancellation",
  async (owner) => {
    const connection = await createHostConnection(port());
    const workspace = createHostWorkspace(connection);
    const caller = new AbortController();
    const capture: ObjectRef = {
      hostId: "host",
      kind: "capture",
      id: "selected",
    };
    const base = workspaceFixture();
    const query = vi
      .spyOn(connection.client, "query")
      .mockResolvedValueOnce({
        kind: "host_metrics",
        value: hostMetricsFixture(),
      })
      .mockResolvedValueOnce({ kind: "workspace", value: base })
      .mockResolvedValueOnce({
        kind: "recent",
        value: { revision: "1", entries: [] },
      })
      .mockResolvedValueOnce({ kind: "document_json", value: { json: "{}" } })
      .mockResolvedValueOnce({
        kind: "workspace_import_preview",
        value: base.document.value,
      })
      .mockResolvedValueOnce({
        kind: "capture_status",
        value: captureStatusFixture(capture),
      });
    const read = () => [
      workspace.metrics(caller.signal),
      workspace.loadWorkspace("chosen", caller.signal, { select: false }),
      workspace.recentConnections(caller.signal),
      workspace.exportWorkspace("chosen", caller.signal),
      workspace.previewWorkspaceImport("chosen", "{}", caller.signal),
      workspace.captureStatus(capture, caller.signal),
    ];
    const pending = read();
    expect(query).toHaveBeenCalledTimes(pending.length);
    if (owner === "caller") caller.abort();
    else workspace.dispose();
    const expectCancelled = (requests: typeof pending) =>
      Promise.all(
        requests.map((request) =>
          expect(request).rejects.toMatchObject({ name: "AbortError" }),
        ),
      );
    await expectCancelled(pending);
    await expectCancelled(read());
    expect(query).toHaveBeenCalledTimes(pending.length);
    for (const [, waiting] of query.mock.calls)
      expect(waiting?.aborted).toBe(true);
    expect(caller.signal.aborted).toBe(owner === "caller");
    if (owner === "caller") workspace.dispose();
  },
);

it.each(["caller", "workspace"] as const)(
  "discards a late file page after %s cancellation",
  async (owner) => {
    const connection = await createHostConnection(port());
    const reference: ObjectRef = {
      hostId: connection.attachment.hostId,
      kind: "file",
      id: "late-file",
    };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const raw = vi
      .spyOn(connection.transport, "rawRequest")
      .mockImplementation(async () => {
        await gate;
        return parseReply({
          ok: true,
          result: {
            kind: "file_read",
            value: {
              fileRef: reference,
              offset: "0",
              nextOffset: "1",
              totalBytes: "1",
              bytesBase64: "AQ==",
              fingerprint: "0".repeat(64),
              atEnd: true,
            },
          },
        });
      });
    const workspace = createHostWorkspace(connection);
    const caller = new AbortController();
    const pending = workspace.readFile(
      {
        fileRef: reference,
        offset: "0",
        maxBytes: "1024",
      },
      caller.signal,
    );
    const rejected = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });
    const waiting = raw.mock.calls[0]?.[1];
    expect(waiting?.aborted).toBe(false);
    if (owner === "caller") caller.abort();
    else {
      workspace.dispose();
      expect(caller.signal.aborted).toBe(false);
    }
    expect(waiting?.aborted).toBe(true);
    release();
    await rejected;
    if (owner === "caller") workspace.dispose();
  },
);

function workspaceFixture(): WorkspaceDocumentResult {
  const reply = parseReply({
    ok: true,
    result: { kind: "workspace", value: fixture("WorkspaceDocumentResult") },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "workspace"
  )
    throw new Error("fixture");
  return {
    ...reply.result.value,
    scope: {
      ...reply.result.value.scope,
      target: { hostId: "host", kind: "workspace", id: "chosen" },
    },
  };
}
function workspaceOperation(
  base: ReturnType<typeof workspaceFixture>,
  state: "queued" | "succeeded" | "failed" = "succeeded",
) {
  const reply = parseReply({
    ok: true,
    result: { operation: fixture("Operation") },
  });
  if (!reply.ok || !("operation" in reply.result)) throw new Error("fixture");
  const receipt = {
    ...base,
    document: {
      ...base.document,
      revision: (BigInt(base.document.revision) + 1n).toString(),
    },
  };
  return {
    ...reply.result.operation,
    actionId: "workspace.save",
    executionHostId: "host",
    target: base.scope.target,
    state,
    result: { kind: "workspace" as const, value: receipt },
  };
}

function captureStatusFixture(reference: ObjectRef): CaptureStatusResult {
  return {
    captureRef: reference,
    summary: {
      captureId: reference.id,
      state: "complete",
      containerComplete: true,
      sourceContinuous: true,
      watermarks: {
        written: "100",
        flushed: "100",
        synced: "100",
        verified: "100",
      },
    },
  };
}

it.each(["host", "kind", "id", "revision"] as const)(
  "rejects a capture status from a different %s before it can become a stop target",
  async (mismatch) => {
    const connection = await createHostConnection(port());
    const reference: ObjectRef = {
      hostId: "host",
      kind: "capture",
      id: "selected",
      revision: "3",
    };
    const returned: ObjectRef = {
      ...reference,
      ...(mismatch === "host" ? { hostId: "other" } : {}),
      ...(mismatch === "kind" ? { kind: "file" } : {}),
      ...(mismatch === "id" ? { id: "other" } : {}),
      ...(mismatch === "revision" ? { revision: "4" } : {}),
    };
    vi.spyOn(connection.client, "query").mockResolvedValue({
      kind: "capture_status",
      value: captureStatusFixture(returned),
    });
    const workspace = createHostWorkspace(connection);
    try {
      await expect(workspace.captureStatus(reference)).rejects.toThrow(
        "Invalid Host RPC reply",
      );
    } finally {
      workspace.dispose();
    }
  },
);

it("accepts the current capture status revision when the caller did not request a fixed revision", async () => {
  const connection = await createHostConnection(port());
  const reference: ObjectRef = {
    hostId: "host",
    kind: "capture",
    id: "selected",
  };
  const current = captureStatusFixture({ ...reference, revision: "4" });
  vi.spyOn(connection.client, "query").mockResolvedValue({
    kind: "capture_status",
    value: current,
  });
  const workspace = createHostWorkspace(connection);
  try {
    await expect(workspace.captureStatus(reference)).resolves.toEqual(current);
  } finally {
    workspace.dispose();
  }
});

it("attaches verified terminal operation identity while preserving its HostRequestError", async () => {
  const connection = await createHostConnection(port());
  const base = workspaceFixture();
  const terminal = {
    ...workspaceOperation(base, "failed"),
    error: { code: "STORAGE_IO", message: "write failed", retryable: false },
  };
  vi.spyOn(connection.client, "query").mockResolvedValue({
    kind: "operation",
    value: { operation: terminal },
  });
  const workspace = createHostWorkspace(connection);
  try {
    const error: unknown = await workspace
      .waitForOperation(workspaceOperation(base, "queued"))
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(HostRequestError);
    expect(error).toMatchObject({
      code: "STORAGE_IO",
      executionHostId: terminal.executionHostId,
      operationId: terminal.operationId,
    });
  } finally {
    workspace.dispose();
  }
});

it("allows a derived view to proceed once its operation starts", async () => {
  const connection = await createHostConnection(port());
  const initial = workspaceOperation(workspaceFixture(), "queued");
  const running = { ...initial, state: "running" as const };
  vi.spyOn(connection.client, "query").mockResolvedValue({
    kind: "operation",
    value: { operation: running },
  });
  const workspace = createHostWorkspace(connection);
  try {
    await expect(
      workspace.waitForOperation(initial, undefined, "running"),
    ).resolves.toEqual(running);
  } finally {
    workspace.dispose();
  }
});

it("keeps an operation-wait RPC failure free of terminal operation identity", async () => {
  const connection = await createHostConnection(port());
  const rpcError = new HostRequestError({
    code: "HOST_START_FAILED",
    message: "connection closed",
    retryable: false,
  });
  vi.spyOn(connection.client, "query").mockRejectedValue(rpcError);
  const workspace = createHostWorkspace(connection);
  try {
    const error: unknown = await workspace
      .waitForOperation(workspaceOperation(workspaceFixture(), "queued"))
      .catch((reason: unknown) => reason);
    expect(error).toBe(rpcError);
    expect(error).not.toHaveProperty("operationId");
    expect(error).not.toHaveProperty("executionHostId");
  } finally {
    workspace.dispose();
  }
});

it("drops a watched receipt on a denied wait without waiting for another projection", async () => {
  const connection = await createHostConnection(port());
  const initial = workspaceOperation(workspaceFixture(), "queued");
  const denied = new HostRequestError({
    code: "PERMISSION_DENIED",
    message: "denied",
    retryable: false,
  });
  vi.spyOn(connection.client, "query").mockRejectedValue(denied);
  const workspace = createHostWorkspace(connection);
  try {
    const observer = vi.fn();
    workspace.watchOperation(initial.operationId, observer);
    await expect(
      workspace.waitForOperation(initial, undefined, "terminal", 1),
    ).rejects.toBe(denied);
    expect(observer).toHaveBeenCalledWith(undefined);
  } finally {
    workspace.dispose();
  }
});

it("rejects a terminal revision older than the last poll even above Number precision", async () => {
  const connection = await createHostConnection(port());
  const initial = {
    ...workspaceOperation(workspaceFixture(), "queued"),
    revision: "9007199254740991",
  };
  const running = {
    ...initial,
    state: "running" as const,
    revision: "9007199254740993",
  };
  const stale = {
    ...initial,
    state: "succeeded" as const,
    revision: "9007199254740992",
  };
  vi.spyOn(connection.client, "query")
    .mockResolvedValueOnce({ kind: "operation", value: { operation: running } })
    .mockResolvedValueOnce({ kind: "operation", value: { operation: stale } });
  const workspace = createHostWorkspace(connection);
  try {
    await expect(
      workspace.waitForOperation(initial, undefined, "terminal", 1),
    ).rejects.toBeInstanceOf(ContractValidationError);
    expect(workspace.getSnapshot().state.operations).toEqual([running]);
  } finally {
    workspace.dispose();
  }
});

it.each(["operationId", "target"] as const)(
  "does not attach terminal identity from a mismatched operation %s",
  async (mismatch) => {
    const connection = await createHostConnection(port());
    const initial = workspaceOperation(workspaceFixture(), "queued");
    const terminal = {
      ...initial,
      state: "failed" as const,
      error: { code: "STORAGE_IO", message: "write failed", retryable: false },
      ...(mismatch === "operationId"
        ? { operationId: "other" }
        : { target: { ...initial.target, id: "other" } }),
    };
    vi.spyOn(connection.client, "query").mockResolvedValue({
      kind: "operation",
      value: { operation: terminal },
    });
    const workspace = createHostWorkspace(connection);
    try {
      const error: unknown = await workspace
        .waitForOperation(initial)
        .catch((reason: unknown) => reason);
      expect(error).not.toBeInstanceOf(HostRequestError);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toHaveProperty("operationId");
      expect(error).not.toHaveProperty("executionHostId");
    } finally {
      workspace.dispose();
    }
  },
);

it("exposes the real catalog and stale devices without inventing global write permission", async () => {
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  native.request.mockImplementation(async (request, generation) => {
    if (
      request.method === "action.query" &&
      request.params.actionId === "device.list"
    )
      return {
        ok: true,
        result: { kind: "devices", value: { devices: [], stale: true } },
      };
    return fallback(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  await workspace.refresh();
  expect(workspace.getSnapshot().state.devicesStale).toBe(true);
  expect(workspace.getSnapshot().state.catalog).toEqual([]);
  expect(workspace.getSnapshot().state).not.toHaveProperty("readOnly");
  workspace.dispose();
});

it("checks the exact action and complete target and rejects a receipt for an older epoch", async () => {
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  let epoch = "2";
  native.request.mockImplementation(async (request, generation) => {
    if (
      request.method === "action.query" &&
      request.params.actionId === "action.check"
    )
      return {
        ok: true,
        result: {
          kind: "action_check",
          value: {
            actionId: "session.tx",
            target: { ...request.params.target, sessionEpoch: epoch },
            allowed: false,
          },
        },
      };
    return fallback(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  const input = {
    actionId: "session.tx",
    target: {
      hostId: "host",
      kind: "session",
      id: "s",
      sessionId: "s",
      sessionEpoch: "2",
    },
    params: { bytesBase64: "AQ==", writeWaitMs: "0" },
  };
  await expect(workspace.checkAction(input)).resolves.toEqual({
    actionId: "session.tx",
    target: input.target,
    allowed: false,
  });
  epoch = "1";
  await expect(workspace.checkAction(input)).rejects.toThrow();
  workspace.dispose();
});

it("refreshes visible target rights after revocation even when catalog remains unchanged", async () => {
  vi.useFakeTimers();
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  let allowed = true;
  native.request.mockImplementation(async (request, generation) => {
    if (
      request.method === "action.query" &&
      request.params.actionId === "action.check"
    )
      return {
        ok: true,
        result: {
          kind: "action_check",
          value: {
            actionId: "session.tx",
            target: request.params.target,
            allowed,
          },
        },
      };
    return fallback(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  const observed: (boolean | null)[] = [];
  const stop = workspace.watchActions(
    [
      {
        actionId: "session.tx",
        target: {
          hostId: "host",
          kind: "session",
          id: "s",
          sessionId: "s",
          sessionEpoch: "2",
        },
        params: {},
      },
    ],
    (values) => observed.push(values[0]?.result?.allowed ?? null),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(observed.at(-1)).toBe(true);
  allowed = false;
  await vi.advanceTimersByTimeAsync(1000);
  expect(observed.at(-1)).toBe(false);
  expect(observed).toEqual([null, true, false]);
  stop();
  const calls = native.request.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2000);
  expect(native.request.mock.calls.length).toBe(calls);
  workspace.dispose();
  vi.useRealTimers();
});

it("keeps an existing unexpired action observation while unrelated controls subscribe and unsubscribe", async () => {
  vi.useFakeTimers();
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  native.request.mockImplementation(async (request, generation) => {
    if (
      request.method === "action.query" &&
      request.params.actionId === "action.check"
    ) {
      const actionId = request.params.params.actionId;
      if (typeof actionId !== "string")
        throw new Error("fixture action required");
      return {
        ok: true,
        result: {
          kind: "action_check",
          value: { actionId, target: request.params.target, allowed: true },
        },
      };
    }
    return fallback(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  const target = {
    hostId: "host",
    kind: "session",
    id: "s",
    sessionId: "s",
    sessionEpoch: "2",
  };
  const observed: (boolean | null)[] = [];
  workspace.watchActions(
    [
      { actionId: "session.close", target, params: {} },
      { actionId: "session.close", target, params: {} },
    ],
    (values) => observed.push(values[0]?.result?.allowed ?? null),
  );
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.at(-1)).toBe(true);
    expect(
      native.request.mock.calls.filter(
        ([request]) =>
          request.method === "action.query" &&
          request.params.actionId === "action.check",
      ),
    ).toHaveLength(1);
    const stopOther = workspace.watchActions(
      [{ actionId: "session.tx", target, params: {} }],
      () => {},
    );
    expect(observed.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    stopOther();
    expect(observed.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.slice(1)).not.toContain(null);
  } finally {
    workspace.dispose();
    vi.useRealTimers();
  }
});

it("does not extend existing action validity while a newly visible control is slow", async () => {
  vi.useFakeTimers();
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let closeChecked = false;
  native.request.mockImplementation(async (request, generation) => {
    if (
      request.method === "action.query" &&
      request.params.actionId === "action.check"
    ) {
      const actionId = request.params.params.actionId;
      if (typeof actionId !== "string")
        throw new Error("fixture action required");
      if (actionId === "session.tx" || closeChecked) await gate;
      if (actionId === "session.close") closeChecked = true;
      return {
        ok: true,
        result: {
          kind: "action_check",
          value: { actionId, target: request.params.target, allowed: true },
        },
      };
    }
    return fallback(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  const target = {
    hostId: "host",
    kind: "session",
    id: "s",
    sessionId: "s",
    sessionEpoch: "2",
  };
  const observed: (boolean | null)[] = [];
  workspace.watchActions(
    [{ actionId: "session.close", target, params: {} }],
    (values) => observed.push(values[0]?.result?.allowed ?? null),
  );
  try {
    await vi.advanceTimersByTimeAsync(400);
    expect(observed.at(-1)).toBe(true);
    workspace.watchActions(
      [{ actionId: "session.tx", target, params: {} }],
      () => {},
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(600);
    expect(observed.at(-1)).toBeNull();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.at(-1)).toBe(true);
  } finally {
    release();
    workspace.dispose();
    vi.useRealTimers();
  }
});

it("discards an old target observer's late grant while a new target checks independently", async () => {
  vi.useFakeTimers();
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  let release: (() => void) | undefined;
  let active = 0;
  let peak = 0;
  native.request.mockImplementation(async (request, generation) => {
    if (
      request.method === "action.query" &&
      request.params.actionId === "action.check"
    ) {
      active++;
      peak = Math.max(peak, active);
      if (request.params.target.sessionEpoch === "1")
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      active--;
      return {
        ok: true,
        result: {
          kind: "action_check",
          value: {
            actionId: "session.tx",
            target: request.params.target,
            allowed: request.params.target.sessionEpoch === "1",
          },
        },
      };
    }
    return fallback(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  const old = vi.fn();
  const target = {
    hostId: "host",
    kind: "session",
    id: "s",
    sessionId: "s",
    sessionEpoch: "1",
  };
  const stop = workspace.watchActions(
    [{ actionId: "session.tx", target, params: {} }],
    old,
  );
  await vi.advanceTimersByTimeAsync(0);
  stop();
  const observed: (boolean | null)[] = [];
  workspace.watchActions(
    [
      {
        actionId: "session.tx",
        target: { ...target, sessionEpoch: "2" },
        params: {},
      },
    ],
    (values) => observed.push(values[0]?.result?.allowed ?? null),
  );
  await vi.advanceTimersByTimeAsync(2000);
  release?.();
  await vi.advanceTimersByTimeAsync(0);
  expect(old).toHaveBeenCalledTimes(1);
  expect(observed.at(-1)).toBe(false);
  expect(observed).not.toContain(true);
  expect(peak).toBe(2);
  workspace.dispose();
  vi.useRealTimers();
});

it("checks the current LAN grant after selection and releases a denied file without uploading", async () => {
  const connection = await createHostConnection(port());
  const hostId = connection.attachment.hostId;
  connection.lanRoute = { hostId, address: "127.0.0.1:33562" };
  const target = {
    kind: "session" as const,
    hostId,
    id: "uart",
    sessionId: "uart",
    sessionEpoch: "2",
  };
  const choose = vi
    .fn()
    .mockResolvedValue({ ticket: "17", name: "payload.bin", length: "4" });
  const release = vi.fn().mockResolvedValue(undefined);
  const send = vi.fn();
  const query = vi.spyOn(connection.client, "query").mockResolvedValue({
    kind: "action_check",
    value: { actionId: "session.tx", target, allowed: false },
  });
  const workspace = createHostWorkspace(connection, {
    connectDevice: vi.fn(),
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
    lanFileTransfer: { choose, readSample: vi.fn(), release, send },
  });
  try {
    await expect(
      workspace.lanFileTransfer!.choose(target),
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(query).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actionId: "action.check", target }),
      expect.any(AbortSignal),
    );
    expect(release).toHaveBeenCalledExactlyOnceWith(
      connection.generation,
      "17",
    );
    expect(send).not.toHaveBeenCalled();
  } finally {
    workspace.dispose();
  }
});

it("observes a native LAN file to its terminal receipt without a Host-wide operation projection", async () => {
  const connection = await createHostConnection(port());
  connection.lanRoute = {
    hostId: connection.attachment.hostId,
    address: "127.0.0.1:33562",
  };
  const parsed = parseReply({
    ok: true,
    result: { operation: fixture("Operation") },
  });
  if (!parsed.ok || !("operation" in parsed.result))
    throw new Error("operation fixture");
  const queued = {
    ...parsed.result.operation,
    actionId: "transfer.file",
    actorId: connection.attachment.actorId,
    executionHostId: connection.attachment.hostId,
    target: {
      hostId: connection.attachment.hostId,
      kind: "session" as const,
      id: "shared-session",
      sessionId: "shared-session",
      sessionEpoch: "2",
    },
    executionMode: "independent" as const,
    revision: "1",
    state: "queued" as const,
  };
  const succeeded = { ...queued, state: "succeeded" as const, revision: "3" };
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (query) => {
      if (query.actionId === "operation.get")
        return { kind: "operation", value: { operation: succeeded } };
      throw new Error(query.actionId);
    });
  const send = vi.fn().mockResolvedValue(queued);
  const workspace = createHostWorkspace(connection, {
    connectDevice: vi.fn(),
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
    lanFileTransfer: {
      choose: vi.fn(),
      readSample: vi.fn(),
      release: vi.fn(),
      send,
    },
  });
  const selection = new AbortController();
  try {
    const accepted = await workspace.lanFileTransfer?.send(
      "native-ticket",
      {
        offset: "0",
        length: "32",
        chunkBytes: "4096",
        bytesPerSecond: "1048576",
        interChunkMs: "0",
        writeWaitMs: "1000",
      },
      selection.signal,
    );
    expect(accepted).toEqual(queued);
    expect(workspace.getSnapshot().state.operations).toEqual([queued]);

    // Closing the initiating surface must not stop observing the Host-owned send.
    selection.abort();
    await waitFor(() =>
      expect(workspace.getSnapshot().state.operations).toEqual([succeeded]),
    );
    expect(send).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actionId: "operation.get",
        params: { operationId: queued.operationId },
      }),
      expect.any(AbortSignal),
    );
  } finally {
    workspace.dispose();
  }
});

it("uses the first explicit Native save and returns its terminal receipt without a later workspace read", async () => {
  const connection = await createHostConnection(port());
  const base = workspaceFixture();
  const queued = workspaceOperation(base, "queued");
  const receipt = workspaceOperation(base);
  const applyDocumentIntent = vi.fn().mockResolvedValue(queued);
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (query) => {
      if (query.actionId === "operation.get")
        return { kind: "operation", value: { operation: receipt } };
      throw new Error(`Unexpected follow-up ${query.actionId}`);
    });
  const invoke = vi.spyOn(connection.client, "invoke");
  const workspace = createHostWorkspace(connection, {
    connectDevice: vi.fn(),
    chooseFile: vi.fn(),
    applyDocumentIntent,
  });
  const candidate = structuredClone(base.document.value);
  const pending = workspace.saveWorkspace(base, candidate);
  let completed = false;
  void pending.then(
    () => {
      completed = true;
    },
    () => {},
  );
  await Promise.resolve();
  expect(completed).toBe(false);
  await expect(pending).resolves.toEqual(receipt.result.value);
  expect(applyDocumentIntent).toHaveBeenCalledExactlyOnceWith(
    connection.generation,
    {
      kind: "workspaceSave",
      workspaceId: "chosen",
      expectedRevision: base.document.revision,
      params: { value: candidate },
    },
  );
  expect(invoke).not.toHaveBeenCalled();
  expect(query.mock.calls.map(([query]) => query.actionId)).toEqual([
    "operation.get",
  ]);
  workspace.dispose();
});

it.each(["failed", "cancelled", "interrupted", "unknown"] as const)(
  "never confirms a %s workspace operation",
  async (state) => {
    const connection = await createHostConnection(port());
    const base = workspaceFixture();
    const operation = { ...workspaceOperation(base), state };
    const workspace = createHostWorkspace(connection, {
      connectDevice: vi.fn(),
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn().mockResolvedValue(operation),
    });
    await expect(
      workspace.saveWorkspace(base, base.document.value),
    ).rejects.toMatchObject({
      code: "OPERATION_ABORTED",
      executionHostId: operation.executionHostId,
      operationId: operation.operationId,
    });
    expect(workspace.getSnapshot().state.workspace).toBeUndefined();
    workspace.dispose();
  },
);

it("aborts workspace waiting without resending or treating a late receipt as saved", async () => {
  const connection = await createHostConnection(port());
  const base = workspaceFixture();
  const applyDocumentIntent = vi
    .fn()
    .mockResolvedValue(workspaceOperation(base, "queued"));
  const invoke = vi.spyOn(connection.client, "invoke");
  const workspace = createHostWorkspace(connection, {
    connectDevice: vi.fn(),
    chooseFile: vi.fn(),
    applyDocumentIntent,
  });
  const abort = new AbortController();
  const pending = workspace.saveWorkspace(
    base,
    base.document.value,
    abort.signal,
  );
  const failed = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await Promise.resolve();
  abort.abort();
  await failed;
  expect(workspace.getSnapshot().state.workspace).toBeUndefined();
  expect(applyDocumentIntent).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalled();
  workspace.dispose();
});

it("keeps fresh action observations usable when the already visible window regains focus", async () => {
  vi.useFakeTimers();
  const connection = await createHostConnection(port());
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input) => ({
      kind: "action_check",
      value: { actionId: "session.close", target: input.target, allowed: true },
    }));
  const workspace = createHostWorkspace(connection);
  const observed: (boolean | null)[] = [];
  try {
    workspace.watchActions(
      [
        {
          actionId: "session.close",
          target: {
            hostId: "host",
            kind: "session",
            id: "s",
            sessionId: "s",
            sessionEpoch: "2",
          },
          params: {},
        },
      ],
      (values) => observed.push(values[0]?.result?.allowed ?? null),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.at(-1)).toBe(true);
    const beforeFocus = observed.length;
    await vi.advanceTimersByTimeAsync(100);
    window.dispatchEvent(new Event("focus"));
    expect(observed.slice(beforeFocus)).not.toContain(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.at(-1)).toBe(true);
    expect(
      query.mock.calls.every(([input]) => input.actionId === "action.check"),
    ).toBe(true);
  } finally {
    workspace.dispose();
    vi.useRealTimers();
  }
});

it("makes independent visible actions ready without a serial permission-check waterfall", async () => {
  vi.useFakeTimers();
  const connection = await createHostConnection(port());
  vi.spyOn(connection.client, "query").mockImplementation(async (input) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return {
      kind: "action_check",
      value: {
        actionId: "workspace.save",
        target: input.target,
        allowed: true,
      },
    };
  });
  const workspace = createHostWorkspace(connection);
  let observations: readonly (boolean | null)[] = [];
  try {
    workspace.watchActions(
      ["first", "second", "third"].map((id) => ({
        actionId: "workspace.save",
        target: { hostId: "host", kind: "workspace", id },
        params: {},
      })),
      (values) => {
        observations = values.map((value) => value.result?.allowed ?? null);
      },
    );
    await vi.advanceTimersByTimeAsync(450);
    expect(observations).toEqual([true, true, true]);
  } finally {
    workspace.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
  }
});

it("keeps close permission fresh while the same toolbar's send check is still pending", async () => {
  vi.useFakeTimers();
  const connection = await createHostConnection(port());
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let closeChecks = 0;
  vi.spyOn(connection.client, "query").mockImplementation(async (input) => {
    const actionId = input.params.actionId;
    if (typeof actionId !== "string") throw new Error("Action required");
    if (actionId === "session.tx") await waiting;
    else closeChecks++;
    return {
      kind: "action_check",
      value: { actionId, target: input.target, allowed: true },
    };
  });
  const workspace = createHostWorkspace(connection);
  let closeAllowed: boolean | null = null;
  try {
    workspace.watchActions(
      ["session.close", "session.tx"].map((actionId) => ({
        actionId,
        target: {
          hostId: "host",
          kind: "session",
          id: "s",
          sessionId: "s",
          sessionEpoch: "2",
        },
        params: {},
      })),
      (values) => {
        closeAllowed = values[0]?.result?.allowed ?? null;
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(closeAllowed).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(closeAllowed).toBe(true);
    expect(closeChecks).toBeGreaterThanOrEqual(3);
  } finally {
    release();
    await vi.advanceTimersByTimeAsync(0);
    workspace.dispose();
    vi.useRealTimers();
  }
});

it("bounds independent checks including retired targets until their real reads finish", async () => {
  vi.useFakeTimers();
  const connection = await createHostConnection(port());
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let inFlight = 0;
  let peak = 0;
  vi.spyOn(connection.client, "query").mockImplementation(async (input) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await waiting;
    inFlight--;
    return {
      kind: "action_check",
      value: {
        actionId: "workspace.save",
        target: input.target,
        allowed: true,
      },
    };
  });
  const workspace = createHostWorkspace(connection);
  const inputs = Array.from({ length: 128 }, (_, index) => ({
    actionId: "workspace.save",
    target: { hostId: "host", kind: "workspace", id: `target-${index}` },
    params: {},
  }));
  try {
    const stop = workspace.watchActions(inputs, () => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(inFlight).toBe(4);
    stop();
    workspace.watchActions(
      [{ ...inputs[0]!, target: { ...inputs[0]!.target, id: "new-target" } }],
      () => {},
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(inFlight).toBe(4);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(peak).toBe(4);
  } finally {
    release();
    workspace.dispose();
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
  }
});

it("expires observations while hidden and refreshes on focus without executing an action", async () => {
  vi.useFakeTimers();
  let hidden = false;
  const visibility = vi
    .spyOn(document, "hidden", "get")
    .mockImplementation(() => hidden);
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  let allowed = true;
  native.request.mockImplementation(async (request, generation) => {
    if (
      request.method === "action.query" &&
      request.params.actionId === "action.check"
    )
      return {
        ok: true,
        result: {
          kind: "action_check",
          value: {
            actionId: "session.tx",
            target: request.params.target,
            allowed,
          },
        },
      };
    return fallback(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  const observed: (boolean | null)[] = [];
  workspace.watchActions(
    [
      {
        actionId: "session.tx",
        target: {
          hostId: "host",
          kind: "session",
          id: "s",
          sessionId: "s",
          sessionEpoch: "2",
        },
        params: {},
      },
    ],
    (values) => observed.push(values[0]?.result?.allowed ?? null),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(observed.at(-1)).toBe(true);
  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(observed.at(-1)).toBe(true);
  const requests = native.request.mock.calls.length;
  await vi.advanceTimersByTimeAsync(3000);
  expect(observed.at(-1)).toBeNull();
  expect(native.request.mock.calls.length).toBe(requests);
  hidden = false;
  allowed = false;
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(observed.at(-1)).toBe(false);
  expect(
    native.request.mock.calls.every(
      ([request]) => request.method === "action.query",
    ),
  ).toBe(true);
  workspace.dispose();
  visibility.mockRestore();
  vi.useRealTimers();
});

it("invalidates target observations after a failed explicit Native connection too", async () => {
  vi.useFakeTimers();
  const connection = await createHostConnection(port());
  vi.spyOn(connection.client, "query").mockImplementation(async (query) => ({
    kind: "action_check",
    value: { actionId: "session.tx", target: query.target, allowed: true },
  }));
  const workspace = createHostWorkspace(connection, {
    connectDevice: vi
      .fn()
      .mockRejectedValue(new Error("failed after native admission")),
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
  });
  const observed: (boolean | null)[] = [];
  workspace.watchActions(
    [
      {
        actionId: "session.tx",
        target: {
          hostId: "host",
          kind: "session",
          id: "s",
          sessionId: "s",
          sessionEpoch: "2",
        },
        params: {},
      },
    ],
    (values) => observed.push(values[0]?.result?.allowed ?? null),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(observed).toEqual([null, true]);
  await expect(workspace.trustedConnect("d")).rejects.toThrow(
    "failed after native admission",
  );
  expect(observed.slice(2)).toContain(null);
  workspace.dispose();
  vi.useRealTimers();
});

it.each([
  "action",
  "host",
  "target",
  "epoch",
  "result",
  "revision",
  "operationId",
] as const)(
  "rejects a workspace receipt with mismatched %s",
  async (mismatch) => {
    const connection = await createHostConnection(port());
    const base = workspaceFixture();
    const initial = workspaceOperation(base, "queued");
    let terminal = workspaceOperation(base);
    if (mismatch === "action")
      terminal = { ...terminal, actionId: "favorites.save" };
    if (mismatch === "host")
      terminal = { ...terminal, executionHostId: "elsewhere" };
    if (mismatch === "target")
      terminal = {
        ...terminal,
        target: { ...terminal.target, id: "elsewhere" },
      };
    if (mismatch === "epoch")
      terminal = {
        ...terminal,
        target: { ...terminal.target, sessionId: "s", sessionEpoch: "9" },
      };
    if (mismatch === "revision")
      terminal = { ...terminal, result: { kind: "workspace", value: base } };
    if (mismatch === "operationId")
      terminal = { ...terminal, operationId: "different-operation" };
    const response =
      mismatch === "result" ? { ...terminal, result: undefined } : terminal;
    vi.spyOn(connection.client, "query").mockResolvedValue({
      kind: "operation",
      value: { operation: response },
    });
    const workspace = createHostWorkspace(connection, {
      connectDevice: vi.fn(),
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn().mockResolvedValue(initial),
    });
    await expect(
      workspace.saveWorkspace(base, base.document.value),
    ).rejects.toThrow();
    expect(workspace.getSnapshot().state.workspace).toBeUndefined();
    workspace.dispose();
  },
);

it("keeps newer tab properties across stale workspace reads and projections", async () => {
  const connection = await createHostConnection(port());
  const base = workspaceFixture();
  const { scope } = base;
  const query = vi.spyOn(connection.client, "query").mockResolvedValue({
    kind: "workspace",
    value: base,
  });
  vi.spyOn(connection, "refreshScopes").mockResolvedValue([scope]);
  let publish: Parameters<typeof connection.client.subscribe>[1] = () => {};
  vi.spyOn(connection.client, "subscribe").mockImplementation(
    async (_, listener) => {
      publish = listener;
      return () => {};
    },
  );
  const workspace = createHostWorkspace(connection);
  await workspace.loadWorkspace("chosen");
  const updated = workspaceOperation(base).result.value;
  updated.document.value = {
    ...base.document.value,
    views: [
      {
        id: "probe",
        bindingId: "device",
        name: "Bench A",
        color: "#334455",
        icon: "cpu",
        pinned: true,
        receiveMode: "text",
        sendMode: "hex",
      },
    ],
  };
  let position = 0;
  function project(document: WorkspaceDocumentResult) {
    const cursor = {
      hostId: connection.attachment.hostId,
      instanceEpoch: connection.attachment.instanceEpoch,
      scopeId: scope.scopeId,
      position: String(++position),
    };
    publish({
      type: "delta",
      delta: {
        cursor,
        previousCursor: { ...cursor, position: String(position - 1) },
        revision: String(position),
        eventType: "workspace.changed",
        payload: JSON.parse(JSON.stringify(document)),
      },
    });
  }
  const pending = workspace.loadWorkspace("chosen");
  project(updated);
  expect(workspace.getSnapshot().state.workspace).toEqual(updated);
  await expect(pending).resolves.toEqual(updated);
  project(base);
  const foreign = workspaceOperation(updated).result.value;
  project({ ...foreign, scope: { ...scope, scopeId: "other" } });
  project({
    ...foreign,
    scope: { ...scope, target: { ...scope.target, id: "other" } },
  });
  expect(workspace.getSnapshot().state.workspace).toEqual(updated);

  const other = {
    ...base,
    scope: { ...scope, target: { ...scope.target, id: "other" } },
  };
  query.mockResolvedValueOnce({ kind: "workspace", value: other });
  await expect(workspace.loadWorkspace("other")).resolves.toEqual(other);
  project(updated);
  expect(workspace.getSnapshot().state.workspace).toEqual(other);
  workspace.dispose();
});

it("keeps a newly selected workspace while returning the earlier save receipt", async () => {
  const connection = await createHostConnection(port());
  const base = workspaceFixture();
  const terminal = workspaceOperation(base);
  const other = {
    ...base,
    scope: { ...base.scope, target: { ...base.scope.target, id: "other" } },
  };
  let release: (() => void) | undefined;
  let started: (() => void) | undefined;
  const polling = new Promise<void>((resolve) => {
    started = resolve;
  });
  vi.spyOn(connection, "refreshScopes").mockResolvedValue([]);
  vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
    if (query.actionId === "workspace.read")
      return {
        kind: "workspace",
        value: query.target.id === "chosen" ? base : other,
      };
    if (query.actionId === "operation.get") {
      started?.();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { kind: "operation", value: { operation: terminal } };
    }
    throw new Error(query.actionId);
  });
  const workspace = createHostWorkspace(connection, {
    connectDevice: vi.fn(),
    chooseFile: vi.fn(),
    applyDocumentIntent: vi
      .fn()
      .mockResolvedValue(workspaceOperation(base, "queued")),
  });
  await workspace.loadWorkspace("chosen");
  const submitted = structuredClone(base.document.value);
  const saved = workspace.saveWorkspace(base, submitted);
  await polling;
  await workspace.loadWorkspace("other");
  release?.();
  await expect(saved).resolves.toEqual(terminal.result.value);
  expect(workspace.getSnapshot().state.workspace?.scope.target.id).toBe(
    "other",
  );
  workspace.dispose();
});

it("uses Host query envelopes for recent, JSON export and import preview without invoking", async () => {
  const native = port();
  const fallback = native.request.getMockImplementation()!;
  const candidate = workspaceFixture().document.value;
  native.request.mockImplementation(async (request, generation) => {
    if (request.method === "action.query") {
      if (request.params.actionId === "recent.list")
        return {
          ok: true,
          result: { kind: "recent", value: { revision: "1", entries: [] } },
        };
      if (request.params.actionId === "workspace.export")
        return {
          ok: true,
          result: { kind: "document_json", value: { json: '{"saved":true}' } },
        };
      if (request.params.actionId === "workspace.importPreview")
        return {
          ok: true,
          result: { kind: "workspace_import_preview", value: candidate },
        };
    }
    return fallback(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  await expect(workspace.recentConnections()).resolves.toEqual({
    revision: "1",
    entries: [],
  });
  await expect(workspace.exportWorkspace("chosen")).resolves.toEqual({
    json: '{"saved":true}',
  });
  await expect(
    workspace.previewWorkspaceImport("chosen", "candidate-json"),
  ).resolves.toEqual(candidate);
  const requests = native.request.mock.calls.map(([request]) => request);
  expect(requests.every((request) => request.method === "action.query")).toBe(
    true,
  );
  expect(requests.at(-1)).toMatchObject({
    method: "action.query",
    params: {
      actionId: "workspace.importPreview",
      target: { hostId: "host", kind: "workspace", id: "chosen" },
      params: { json: "candidate-json" },
    },
  });
  workspace.dispose();
});

it.each(["two watchers", "one watcher"] as const)(
  "renews fast observations independently and discards stale slow replies across %s",
  async (grouping) => {
    vi.useFakeTimers();
    let hidden = true;
    const visibility = vi
      .spyOn(document, "hidden", "get")
      .mockImplementation(() => hidden);
    const native = port();
    const fallback = native.request.getMockImplementation()!;
    let release: (() => void) | undefined;
    let delay = true;
    let allowed = true;
    let inFlight = 0;
    let peak = 0;
    let checks = 0;
    native.request.mockImplementation(async (request, generation) => {
      if (
        request.method === "action.query" &&
        request.params.actionId === "action.check"
      ) {
        checks++;
        inFlight++;
        peak = Math.max(peak, inFlight);
        const receiptAllowed = allowed;
        if (request.params.target.id === "slow" && delay) {
          delay = false;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        inFlight--;
        return {
          ok: true,
          result: {
            kind: "action_check",
            value: {
              actionId: "workspace.save",
              target: request.params.target,
              allowed: receiptAllowed,
            },
          },
        };
      }
      return fallback(request, generation);
    });
    const workspace = createHostWorkspace(await createHostConnection(native));
    const input = (id: string) => ({
      actionId: "workspace.save",
      target: { hostId: "host", kind: "workspace", id },
      params: {},
    });
    const observed: (boolean | null)[] = [];
    const slowObserved: (boolean | null)[] = [];
    try {
      workspace.watchActions(
        grouping === "two watchers"
          ? [input("fast")]
          : [input("fast"), input("slow")],
        (values) => {
          observed.push(values[0]?.result?.allowed ?? null);
          if (grouping === "one watcher")
            slowObserved.push(values[1]?.result?.allowed ?? null);
        },
      );
      if (grouping === "two watchers")
        workspace.watchActions([input("slow")], (values) =>
          slowObserved.push(values[0]?.result?.allowed ?? null),
        );
      hidden = false;
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(0);
      expect(checks).toBe(2);
      if (grouping === "two watchers") expect(observed.at(-1)).toBe(true);
      allowed = false;
      await vi.advanceTimersByTimeAsync(1000);
      expect(observed.at(-1)).toBe(false);
      const deadlineIndex = observed.length;
      expect(checks).toBeGreaterThan(2);
      await vi.advanceTimersByTimeAsync(2000);
      expect(observed.at(-1)).toBe(false);
      expect(slowObserved).not.toContain(true);
      release?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(observed.at(-1)).toBe(false);
      expect(observed.slice(deadlineIndex)).not.toContain(true);
      expect(slowObserved).not.toContain(true);
      expect(peak).toBe(2);
    } finally {
      workspace.dispose();
      visibility.mockRestore();
      vi.useRealTimers();
    }
  },
);

it("reads the selected file metadata through its exact object reference and rejects stale attachment results", async () => {
  const connection = await createHostConnection(port());
  const ref = { hostId: "host", kind: "file", id: "target", revision: "3" };
  const value = {
    fileRef: ref,
    purpose: "capture_target" as const,
    length: "15",
    fingerprint: "a".repeat(64),
  };
  const query = vi
    .spyOn(connection.client, "query")
    .mockResolvedValue({ kind: "file_metadata", value });
  const workspace = createHostWorkspace(connection);
  expect(await workspace.fileMetadata(ref)).toEqual(value);
  expect(query.mock.calls[0]?.[0]).toMatchObject({
    actionId: "file.metadata",
    target: { hostId: "host", kind: "file", id: "target" },
    params: { fileRef: ref },
  });
  query.mockResolvedValueOnce({
    kind: "file_metadata",
    value: { ...value, fileRef: { ...ref, revision: "4" } },
  });
  await expect(workspace.fileMetadata(ref)).rejects.toThrow(
    "Invalid Host RPC reply",
  );
  let resolve!: (
    reply: import("@serial-workbench/contracts").QueryResult,
  ) => void;
  query.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pending = workspace.fileMetadata(ref);
  workspace.dispose();
  resolve({ kind: "file_metadata", value });
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});

function hostMetricsFixture() {
  const reply = parseReply({
    ok: true,
    result: { kind: "host_metrics", value: fixture("HostMetrics") },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "host_metrics"
  )
    throw new Error("fixture");
  return { ...reply.result.value, hostId: "host", instanceEpoch: "7" };
}

it("only accepts metrics from the attached Host and instance", async () => {
  const native = port();
  const workspace = createHostWorkspace(await createHostConnection(native));
  const current = hostMetricsFixture();
  function respond(value: unknown) {
    native.request.mockResolvedValueOnce(
      parseReply({ ok: true, result: { kind: "host_metrics", value } }),
    );
  }
  respond(current);
  await expect(workspace.metrics()).resolves.toEqual(current);
  respond({ ...current, hostId: "foreign" });
  await expect(workspace.metrics()).rejects.toThrow(ContractValidationError);
  respond({ ...current, instanceEpoch: "6" });
  await expect(workspace.metrics()).rejects.toThrow(ContractValidationError);
  workspace.dispose();
});

it("binds annotation requests to the connected host and discards stale lists", async () => {
  const connection = await createHostConnection(port());
  const workspace = createHostWorkspace(connection);
  const target = {
    hostId: "host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  };
  const items = [{ eventSeq: "3", actorId: "writer", text: "transition" }];
  const query = vi
    .spyOn(connection.client, "query")
    .mockResolvedValue({ kind: "session_annotations", value: { items } });
  const invoke = vi.spyOn(connection.client, "invoke");
  await expect(workspace.sessionAnnotations(target)).resolves.toEqual(items);
  expect(query.mock.calls[0]?.[0]).toMatchObject({
    actionId: "session.annotations",
    target,
    params: {},
  });
  await expect(
    workspace.annotateSession(
      { ...target, hostId: "foreign" },
      "3",
      "transition",
    ),
  ).rejects.toThrow(ContractValidationError);
  expect(invoke).not.toHaveBeenCalled();
  const pending = workspace.sessionAnnotations(target);
  workspace.dispose();
  await expect(pending).rejects.toThrow();
});

it("queries session observations with exact target epochs and rejects foreign or mismatched snapshots", async () => {
  const connection = await createHostConnection(port());
  const target = {
    hostId: "host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  };
  const sample: import("@serial-workbench/contracts").SessionInputs = {
    sessionId: "session",
    sessionEpoch: "1",
    sampledAt: "2026-11-08T00:00:00Z",
    sampledMonoNs: "1",
    cts: true,
    dsr: false,
    ri: true,
    cd: false,
  };
  const metrics: import("@serial-workbench/contracts").SessionMetrics = {
    sessionId: "session",
    sessionEpoch: "1",
    instanceEpoch: "7",
    observedAt: "2026-11-08T00:00:00Z",
    observedMonoNs: "1",
    connectionDurationMs: "1",
    rxBytes: "5",
    txAcceptedBytes: "2",
    txUnknownBytes: "1",
    rxReadErrors: "0",
    txWriteErrors: "0",
    rxBytesPerSecond: "5",
    txAcceptedBytesPerSecond: "2",
    rateWindowMs: "1000",
    rateResolutionMs: "10",
    frameCountsAvailable: false,
  };
  const query = vi
    .spyOn(connection.client, "query")
    .mockResolvedValueOnce({ kind: "session_inputs", value: sample })
    .mockResolvedValueOnce({ kind: "session_metrics", value: metrics });
  const workspace = createHostWorkspace(connection);
  expect(await workspace.sessionInputs(target)).toEqual(sample);
  expect(await workspace.sessionMetrics(target)).toEqual(metrics);
  expect(
    query.mock.calls.map(([input]) => ({
      actionId: input.actionId,
      target: input.target,
      params: input.params,
    })),
  ).toEqual([
    { actionId: "session.inputs", target, params: {} },
    { actionId: "session.metrics", target, params: {} },
  ]);
  query.mockResolvedValueOnce({
    kind: "session_inputs",
    value: { ...sample, sessionEpoch: "2" },
  });
  await expect(workspace.sessionInputs(target)).rejects.toThrow(
    "Invalid Host RPC reply",
  );
  query.mockResolvedValueOnce({
    kind: "session_metrics",
    value: { ...metrics, instanceEpoch: "8" },
  });
  await expect(workspace.sessionMetrics(target)).rejects.toThrow(
    "Invalid Host RPC reply",
  );
  await expect(
    workspace.sessionMetrics({ ...target, hostId: "foreign" }),
  ).rejects.toThrow("Invalid Host RPC reply");
  expect(query).toHaveBeenCalledTimes(4);
  query.mockRejectedValueOnce(
    new HostRequestError({
      code: "PERMISSION_DENIED",
      message: "revoked",
      retryable: false,
    }),
  );
  await expect(workspace.sessionInputs(target)).rejects.toMatchObject({
    code: "PERMISSION_DENIED",
  });
  workspace.dispose();
});

it("renews healthy capture observations across periods without synthetic unknown or another Raw tail", async () => {
  vi.useFakeTimers();
  const native = port();
  const reference = {
    hostId: "host",
    kind: "capture",
    id: "healthy-tail",
    revision: "3",
  };
  const reply = parseReply({
    ok: true,
    result: { kind: "capture_tail", value: fixture("CaptureTailResult") },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "capture_tail"
  )
    throw new Error("tail fixture");
  native.rawRequest.mockResolvedValue({
    ok: true,
    result: {
      kind: "capture_tail",
      value: { ...reply.result.value, captureRef: reference },
    },
  });
  const connection = await createHostConnection(native);
  const checks = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (query) => ({
      kind: "action_check",
      value: { actionId: "capture.tail", target: query.target, allowed: true },
    }));
  const workspace = createHostWorkspace(connection);
  const observed: (boolean | null)[] = [];
  const watch: typeof workspace.watchActions = (inputs, listener) =>
    workspace.watchActions(inputs, (values) => {
      observed.push(values[0]?.result?.allowed ?? null);
      listener(values);
    });
  const view = render(
    <CaptureTailPanel
      reference={reference}
      scopeKey="healthy"
      ready
      watchActions={watch}
      read={workspace.readCaptureTail}
      labels={workbenchLabels}
    />,
  );
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(native.rawRequest).toHaveBeenCalledOnce();
    fireEvent.click(
      screen.getByRole("button", {
        name: workbenchLabels.captureTail + " · " + workbenchLabels.expand,
      }),
    );
    expect(
      screen.getByRole("dialog", { name: workbenchLabels.captureTail }),
    ).toBeInTheDocument();
    for (let period = 0; period < 5; period++)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
    expect(observed[0]).toBeNull();
    expect(observed.slice(1).every((value) => value === true)).toBe(true);
    expect(checks.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(native.rawRequest).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("dialog", { name: workbenchLabels.captureTail }),
    ).toBeInTheDocument();
    view.unmount();
    const count = checks.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(checks).toHaveBeenCalledTimes(count);
  } finally {
    view.unmount();
    workspace.dispose();
    vi.useRealTimers();
  }
});

it("expires a hung early renewal at the original deadline and rejects its late allow sequentially", async () => {
  vi.useFakeTimers();
  const connection = await createHostConnection(port());
  let checks = 0,
    active = 0,
    peak = 0,
    allowed = true;
  let release!: () => void;
  vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
    checks++;
    active++;
    peak = Math.max(peak, active);
    const granted = allowed;
    if (checks === 2) await new Promise<void>((resolve) => (release = resolve));
    active--;
    return {
      kind: "action_check",
      value: {
        actionId: "workspace.save",
        target: query.target,
        allowed: granted,
      },
    };
  });
  const workspace = createHostWorkspace(connection);
  const observed: (boolean | null)[] = [];
  const renewing: (true | undefined)[] = [];
  workspace.watchActions(
    [
      {
        actionId: "workspace.save",
        target: { hostId: "host", kind: "workspace", id: "same" },
        params: {},
      },
    ],
    (values) => {
      observed.push(values[0]?.result?.allowed ?? null);
      renewing.push(values[0]?.renewing);
    },
  );
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(499);
    expect(checks).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(checks).toBe(2);
    allowed = false;
    await vi.advanceTimersByTimeAsync(499);
    expect(observed.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(observed.at(-1)).toBeNull();
    expect(renewing.at(-1)).toBe(true);
    const expired = observed.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(checks).toBe(2);
    expect(observed.at(-1)).toBeNull();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.at(-1)).toBe(false);
    expect(renewing.at(-1)).toBeUndefined();
    expect(observed.slice(expired)).not.toContain(true);
    expect(peak).toBe(1);
  } finally {
    workspace.dispose();
    vi.useRealTimers();
  }
});

it("clears an observation when an early renewal fails instead of keeping its allow", async () => {
  vi.useFakeTimers();
  const connection = await createHostConnection(port());
  let checks = 0;
  vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
    if (++checks > 1) throw new Error("permission check unavailable");
    return {
      kind: "action_check",
      value: {
        actionId: "workspace.save",
        target: query.target,
        allowed: true,
      },
    };
  });
  const workspace = createHostWorkspace(connection);
  const observed: (boolean | null)[] = [];
  workspace.watchActions(
    [
      {
        actionId: "workspace.save",
        target: { hostId: "host", kind: "workspace", id: "same" },
        params: {},
      },
    ],
    (values) => observed.push(values[0]?.result?.allowed ?? null),
  );
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(checks).toBe(2);
    expect(observed.at(-1)).toBeNull();
  } finally {
    workspace.dispose();
    vi.useRealTimers();
  }
});
