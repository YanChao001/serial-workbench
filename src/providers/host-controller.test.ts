import { expect, it, vi } from "vitest";
import {
  ContractValidationError,
  parseReply,
} from "@serial-workbench/contracts";
import type {
  ActionSpec,
  DeviceDescriptor,
  FileTransferReceiptsResult,
  ObjectRef,
  SessionSnapshot,
} from "@serial-workbench/contracts";
import { createHostConnection, type HostNativePort } from "@/lib/host-client";
import type { ProjectionEvent } from "@serial-workbench/host-client";
import { createHostWorkspace } from "./host-controller";
import fixtures from "../../packages/contracts/src/generated/fixtures.json";
import catalog from "../../packages/contracts/src/generated/catalog.json";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";

function fixture(schema: string): unknown {
  const found = fixtures.valid.find((value) => value.schema === schema);
  if (!found) throw new Error(`Missing fixture ${schema}`);
  return found.value;
}

function session(): SessionSnapshot {
  const reply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (!reply.ok || !("kind" in reply.result) || reply.result.kind !== "session")
    throw new Error("fixture");
  return reply.result.value;
}

function port(devices: () => DeviceDescriptor[]): HostNativePort {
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
      generation: "8",
    }),
    request: vi.fn<HostNativePort["request"]>(async (request) => {
      if (request.method !== "action.query")
        throw new Error("Unexpected request");
      switch (request.params.actionId) {
        case "state.scopes":
          return {
            ok: true,
            result: { kind: "scopes", value: { scopes: [] } },
          };
        case "catalog.list":
          return {
            ok: true,
            result: {
              kind: "catalog",
              value: { catalogVersion: "1", items: [] },
            },
          };
        case "device.list":
        case "device.refresh":
          return {
            ok: true,
            result: {
              kind: "devices",
              value: { devices: devices(), stale: false },
            },
          };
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
  };
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function requestedActions(native: HostNativePort) {
  return vi
    .mocked(native.request)
    .mock.calls.map(([request]) =>
      request.method === "action.query"
        ? request.params.actionId
        : request.method,
    );
}

function pluginDevice(deviceId: string): DeviceDescriptor {
  return {
    hostId: "host",
    deviceId,
    systemName: "reference.transport.tcp",
    driver: "reference.transport",
    fingerprint: { transport: "plugin", evidence: "unreliable" },
    capabilities: session().capabilities,
  };
}

it("sends plugin transport parameters only through the existing desktop connect intent", async () => {
  const opened = {
    ...session(),
    sessionId: "plugin-session",
    deviceId: "plugin:loopback",
  };
  const denied = pluginDevice("plugin:denied");
  const native = port(() => [pluginDevice(opened.deviceId), denied]);
  const connectDevice = vi
    .fn()
    .mockResolvedValueOnce(opened)
    .mockResolvedValueOnce(session())
    .mockRejectedValueOnce({ code: "PERMISSION_DENIED" });
  const workspace = createHostWorkspace(await createHostConnection(native), {
    connectDevice,
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
  });
  const configuration = opened.configuration;
  const transportParams = { port: 43210 };
  try {
    await workspace.refresh();
    await expect(
      workspace.trustedConnect(
        opened.deviceId,
        undefined,
        configuration,
        transportParams,
      ),
    ).resolves.toEqual(opened);
    expect(connectDevice).toHaveBeenNthCalledWith(1, "8", opened.deviceId, {
      configuration,
      transportParams,
    });

    await workspace.trustedConnect(
      session().deviceId,
      undefined,
      configuration,
    );
    expect(connectDevice).toHaveBeenNthCalledWith(2, "8", session().deviceId, {
      configuration,
    });

    await expect(
      workspace.trustedConnect(
        denied.deviceId,
        undefined,
        configuration,
        transportParams,
      ),
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(connectDevice).toHaveBeenCalledTimes(3);
    expect(requestedActions(native)).not.toContain("action.invoke");
    expect(requestedActions(native)).not.toContain("auth.authorize");
  } finally {
    workspace.dispose();
  }
});

it("rejects a native reply that assigns the same session epoch to a second device", async () => {
  const first = session();
  const other = {
    ...first,
    deviceId: "plugin:other",
    revision: String(BigInt(first.revision) + 1n),
  };
  const native = port(() => [pluginDevice(other.deviceId)]);
  const workspace = createHostWorkspace(await createHostConnection(native), {
    connectDevice: vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(other),
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
  });
  try {
    await expect(workspace.trustedConnect(first.deviceId)).resolves.toEqual(
      first,
    );
    await expect(
      workspace.trustedConnect(other.deviceId),
    ).rejects.toBeInstanceOf(ContractValidationError);
    expect(workspace.getSnapshot().state.sessions).toContainEqual(first);
  } finally {
    workspace.dispose();
  }
});

it("uses one ordinary device.open with plugin parameters per explicit attempt", async () => {
  const opened = { ...session(), deviceId: "plugin:loopback" };
  const device = pluginDevice(opened.deviceId);
  const native = port(() => [device]);
  const parsed = parseReply({
    ok: true,
    result: { operation: fixture("Operation") },
  });
  if (!parsed.ok || !("operation" in parsed.result))
    throw new Error("operation fixture");
  const operation = parsed.result.operation;
  const requests = vi.mocked(native.request);
  const original = requests.getMockImplementation();
  if (!original) throw new Error("Missing Native request fixture");
  let allowed = false;
  requests.mockImplementation(async (request, generation) => {
    if (request.method === "action.invoke") {
      const input = request.params;
      if (input.actionId !== "device.open") throw new Error(input.actionId);
      if (!allowed)
        return {
          ok: false,
          error: {
            code: "PERMISSION_DENIED",
            message: "Transport device denied",
            retryable: false,
          },
        };
      return {
        ok: true,
        result: {
          operation: {
            ...operation,
            actionId: input.actionId,
            requestId: input.requestId,
            target: input.target,
            state: "succeeded",
            result: {
              kind: "opened",
              value: {
                sessionId: opened.sessionId,
                sessionEpoch: opened.sessionEpoch,
                revision: opened.revision,
                reused: false,
              },
            },
          },
        },
      };
    }
    if (
      request.method === "action.query" &&
      request.params.actionId === "session.get"
    )
      return { ok: true, result: { kind: "session", value: opened } };
    return original(request, generation);
  });
  const workspace = createHostWorkspace(
    await createHostConnection(native),
    null,
  );
  const transportParams = { port: 43210 };
  const invocation = {
    actionId: "device.open",
    target: { hostId: "host", kind: "device", id: device.deviceId },
    params: { configuration: opened.configuration, transportParams },
  };
  const attempt = () =>
    workspace.trustedConnect(
      device.deviceId,
      undefined,
      opened.configuration,
      transportParams,
    );
  const invokes = () =>
    requests.mock.calls
      .map(([request]) => request)
      .filter((request) => request.method === "action.invoke")
      .map(({ params }) => params);
  try {
    await workspace.refresh();
    await expect(attempt()).rejects.toMatchObject({
      code: "PERMISSION_DENIED",
    });
    expect(invokes()).toEqual([expect.objectContaining(invocation)]);

    allowed = true;
    await expect(attempt()).resolves.toEqual(opened);
    expect(invokes()).toEqual([
      expect.objectContaining(invocation),
      expect.objectContaining(invocation),
    ]);
  } finally {
    workspace.dispose();
  }
});

it("updates a signed plugin action after reactivation on the same desktop attachment", async () => {
  const viewAction = catalog.actions.find(
    (item) => item.actionId === "session.tx",
  );
  const action = { ...viewAction, actionId: "swb.reference.terminal.open" };
  if (!validateActionSpec(action)) throw new Error("Invalid action fixture");
  let items: ActionSpec[] = [];
  let holdRead:
    | {
        started: ReturnType<typeof deferred>;
        reply: ReturnType<typeof deferred>;
      }
    | undefined;
  let notify: ((generation: string) => void) | undefined;
  const stop = vi.fn();
  const native = {
    ...port(() => []),
    onCatalogChanged: vi.fn(async (listener: (generation: string) => void) => {
      notify = listener;
      return stop;
    }),
  };
  const original = vi.mocked(native.request).getMockImplementation();
  if (!original) throw new Error("Missing Native request fixture");
  vi.mocked(native.request).mockImplementation(async (request, generation) => {
    if (
      request.method === "action.query" &&
      request.params.actionId === "catalog.list"
    ) {
      const captured = items;
      const held = holdRead;
      holdRead = undefined;
      if (held) {
        held.started.release();
        await held.reply.promise;
      }
      return {
        ok: true,
        result: {
          kind: "catalog",
          value: { catalogVersion: "2", items: captured },
        },
      };
    }
    return original(request, generation);
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  const visible = () =>
    workspace.getSnapshot().state.catalog.map((item) => item.actionId);
  const publish = (next: ActionSpec[]) => {
    items = next;
    notify?.("8");
  };
  const snapshots: string[][] = [];
  workspace.subscribe(() => snapshots.push(visible()));
  const held = { started: deferred(), reply: deferred() };
  try {
    await workspace.refresh();
    expect(visible()).toEqual([]);
    publish([action]);
    await vi.waitFor(() => expect(visible()).toEqual([action.actionId]));
    publish([]);
    await vi.waitFor(() => expect(visible()).toEqual([]));

    items = [action];
    const requests = vi.mocked(native.request).mock.calls.length;
    notify?.("7");
    await Promise.resolve();
    expect(native.request).toHaveBeenCalledTimes(requests);

    const obsolete = { ...action, actionId: "swb.reference.previous.open" };
    holdRead = held;
    publish([obsolete]);
    await held.started.promise;
    publish([action]);
    held.reply.release();
    await vi.waitFor(() => expect(visible()).toEqual([action.actionId]));
    expect(snapshots.flat()).not.toContain(obsolete.actionId);
    expect(native.attachment).toHaveBeenCalledTimes(1);
  } finally {
    held.reply.release();
    workspace.dispose();
  }
  expect(stop).toHaveBeenCalledOnce();
});

it("enumerates devices only for an explicit refresh option without opening or authorizing one", async () => {
  let devices: DeviceDescriptor[] = [];
  const native = port(() => devices);
  const connectDevice = vi.fn();
  const workspace = createHostWorkspace(await createHostConnection(native), {
    connectDevice,
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
  });
  try {
    await workspace.refresh();
    expect(requestedActions(native)).toContain("device.list");
    expect(requestedActions(native)).not.toContain("device.refresh");
    expect(workspace.getSnapshot().state.devices).toEqual([]);
    devices = [
      {
        hostId: "host",
        deviceId: "fresh-device",
        systemName: "COM14",
        fingerprint: { transport: "virtual", evidence: "unreliable" },
        capabilities: session().capabilities,
      },
    ];
    await workspace.refresh({ enumerateDevices: true });
    expect(workspace.getSnapshot().state.devices).toEqual(devices);
    expect(
      requestedActions(native).filter((id) => id === "device.refresh"),
    ).toHaveLength(1);
    expect(
      requestedActions(native).filter((id) => id === "device.list"),
    ).toHaveLength(1);
    expect(requestedActions(native)).not.toContain("auth.authorize");
    expect(requestedActions(native)).not.toContain("action.invoke");
    expect(connectDevice).not.toHaveBeenCalled();
  } finally {
    workspace.dispose();
  }
});

it("refreshes the session directory after an in-flight scope read without listing devices", async () => {
  const native = port(() => []);
  const connection = await createHostConnection(native);
  const workspace = createHostWorkspace(connection);
  const first = deferred();
  const scopes = vi
    .spyOn(connection, "refreshScopes")
    .mockImplementationOnce(async () => {
      await first.promise;
      return [];
    });
  try {
    const prior = workspace.refresh({ projectionsOnly: true });
    expect(scopes).toHaveBeenCalledOnce();
    const handoff = workspace.refresh({ projectionsOnly: true });
    first.release();
    await Promise.all([prior, handoff]);
    expect(scopes).toHaveBeenCalledTimes(2);
    expect(requestedActions(native)).toEqual(["state.scopes"]);
  } finally {
    workspace.dispose();
  }
});

it("queues one enumeration behind a cached refresh and merges repeated in-flight enumeration requests", async () => {
  const native = port(() => []);
  const connection = await createHostConnection(native);
  const read = connection.client.query;
  const cached = deferred();
  const enumerated = deferred();
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input, signal) => {
      if (input.actionId === "device.list") await cached.promise;
      if (input.actionId === "device.refresh") await enumerated.promise;
      return read(input, signal);
    });
  const workspace = createHostWorkspace(connection);
  try {
    const background = workspace.refresh();
    await vi.waitFor(() =>
      expect(
        query.mock.calls.some(([input]) => input.actionId === "device.list"),
      ).toBe(true),
    );
    const first = workspace.refresh({ enumerateDevices: true });
    const second = workspace.refresh({ enumerateDevices: true });
    expect(
      query.mock.calls.filter(([input]) => input.actionId === "device.refresh"),
    ).toHaveLength(0);
    cached.release();
    await vi.waitFor(() =>
      expect(
        query.mock.calls.filter(
          ([input]) => input.actionId === "device.refresh",
        ),
      ).toHaveLength(1),
    );
    const third = workspace.refresh({ enumerateDevices: true });
    const anotherBackground = workspace.refresh();
    enumerated.release();
    await Promise.all([background, first, second, third, anotherBackground]);
    expect(
      requestedActions(native).filter((id) => id === "device.list"),
    ).toHaveLength(1);
    expect(
      requestedActions(native).filter((id) => id === "device.refresh"),
    ).toHaveLength(1);
    expect(requestedActions(native)).not.toContain("auth.authorize");
    expect(requestedActions(native)).not.toContain("action.invoke");
    expect(workspace.getSnapshot().state.status).toBe("ready");
  } finally {
    cached.release();
    enumerated.release();
    workspace.dispose();
  }
});

function watchDeviceDirectory(
  connection: Awaited<ReturnType<typeof createHostConnection>>,
  onSubscribe?: () => void,
) {
  const scopeId = "host.devices";
  vi.spyOn(connection, "refreshScopes").mockResolvedValue([
    { scopeId, target: connection.hostTarget },
  ]);
  let listener: ((event: ProjectionEvent) => void) | undefined;
  vi.spyOn(connection.client, "subscribe").mockImplementation(
    async (_scope, callback) => {
      listener = callback;
      onSubscribe?.();
      return vi.fn<() => void>();
    },
  );
  const cursor = {
    hostId: connection.attachment.hostId,
    instanceEpoch: connection.attachment.instanceEpoch,
    scopeId,
    position: "1",
  };
  return {
    snapshot() {
      if (!listener) throw new Error("Missing device subscription");
      listener({
        type: "snapshot",
        snapshot: {
          hostId: cursor.hostId,
          instanceEpoch: cursor.instanceEpoch,
          cursor,
          revision: "1",
          state: {},
        },
      });
    },
    changed(position: string, previousPosition: string) {
      if (!listener) throw new Error("Missing device subscription");
      listener({
        type: "delta",
        delta: {
          cursor: { ...cursor, position },
          previousCursor: { ...cursor, position: previousPosition },
          revision: position,
          eventType: "devices.changed",
          payload: {},
        },
      });
    },
  };
}

it("reconciles a device change between the startup read and the subscription snapshot", async () => {
  const old = { ...pluginDevice("unplugged"), systemName: "COM4" };
  const replacement = { ...pluginDevice("plugged"), systemName: "COM5" };
  let devices = [old];
  const native = port(() => devices);
  const connection = await createHostConnection(native);
  const directory = watchDeviceDirectory(connection, () => {
    devices = [replacement];
    directory.snapshot();
  });
  const workspace = createHostWorkspace(connection);
  try {
    await workspace.refresh();
    await vi.waitFor(() =>
      expect(workspace.getSnapshot().state.devices).toEqual([replacement]),
    );
    expect(
      requestedActions(native).filter((id) => id === "device.list"),
    ).toHaveLength(2);
    expect(requestedActions(native)).not.toContain("device.refresh");
  } finally {
    workspace.dispose();
  }
});

it("keeps plugin forms on device-only changes but republishes visibility, versions and explicit invalidations", async () => {
  const action = catalog.actions.find((item) => item.actionId === "session.tx");
  if (!validateActionSpec(action)) throw new Error("Invalid action fixture");
  let version = "1";
  let items: ActionSpec[] = [action];
  let notify: ((generation: string) => void) | undefined;
  let sequence = 1;
  const native = {
    ...port(() => [pluginDevice(String(sequence))]),
    onCatalogChanged: async (listener: (generation: string) => void) => {
      notify = listener;
      return () => {};
    },
  };
  const connection = await createHostConnection(native);
  const directory = watchDeviceDirectory(connection);
  const query = connection.client.query;
  vi.spyOn(connection.client, "query").mockImplementation(
    async (input, signal) => {
      if (input.actionId === "catalog.list")
        return {
          kind: "catalog",
          value: { catalogVersion: version, items: [...items] },
        };
      return query(input, signal);
    },
  );
  const workspace = createHostWorkspace(connection);
  const current = () => workspace.getSnapshot().state.catalog;
  async function hotPlug() {
    const before = workspace.getSnapshot().state.devices;
    directory.changed(String(++sequence), String(sequence - 1));
    await vi.waitFor(() =>
      expect(workspace.getSnapshot().state.devices).not.toBe(before),
    );
  }
  try {
    await workspace.refresh();
    const initial = current();
    await hotPlug();
    expect(current()).toBe(initial);
    items = [{ ...action, actionId: "swb.reference.terminal.open" }];
    await hotPlug();
    expect(current()).toEqual(items);
    const changed = current();
    version = "2";
    await hotPlug();
    expect(current()).not.toBe(changed);
    const latest = current();
    notify?.("8");
    await vi.waitFor(() => expect(current()).not.toBe(latest));
  } finally {
    workspace.dispose();
  }
});

it("coalesces hot-plug updates received after an in-flight device scan collected its result", async () => {
  const initial = { ...pluginDevice("initial"), systemName: "COM4" };
  const replacement = { ...pluginDevice("replacement"), systemName: "COM5" };
  let devices = [initial];
  const native = port(() => devices);
  const connection = await createHostConnection(native);
  const directory = watchDeviceDirectory(connection);
  const scanCollected = deferred();
  const finishScan = deferred();
  const query = connection.client.query;
  vi.spyOn(connection.client, "query").mockImplementation(
    async (input, signal) => {
      const result = await query(input, signal);
      if (input.actionId === "device.refresh") {
        scanCollected.release();
        await finishScan.promise;
      }
      return result;
    },
  );
  const workspace = createHostWorkspace(connection);
  try {
    await workspace.refresh();
    const enumeration = workspace.refresh({ enumerateDevices: true });
    await scanCollected.promise;
    devices = [];
    directory.changed("2", "1");
    devices = [replacement];
    directory.changed("3", "2");
    finishScan.release();
    await enumeration;
    await vi.waitFor(() =>
      expect(workspace.getSnapshot().state.devices).toEqual([replacement]),
    );
    expect(
      requestedActions(native).filter((id) => id === "device.list"),
    ).toHaveLength(2);
    expect(
      requestedActions(native).filter((id) => id === "device.refresh"),
    ).toHaveLength(1);
    expect(requestedActions(native)).not.toContain("action.invoke");
  } finally {
    finishScan.release();
    workspace.dispose();
  }
});

it("preserves a failed cached refresh while a queued explicit enumeration can succeed", async () => {
  const native = port(() => []);
  const connection = await createHostConnection(native);
  const read = connection.client.query;
  const cached = deferred();
  const failure = new Error("EXPLICIT_CACHED_READ_FAILED");
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input, signal) => {
      if (input.actionId === "device.list") {
        await cached.promise;
        throw failure;
      }
      return read(input, signal);
    });
  const workspace = createHostWorkspace(connection);
  try {
    const background = workspace.refresh();
    const rejected = expect(background).rejects.toBe(failure);
    await vi.waitFor(() =>
      expect(
        query.mock.calls.some(([input]) => input.actionId === "device.list"),
      ).toBe(true),
    );
    const forced = workspace.refresh({ enumerateDevices: true });
    cached.release();
    await rejected;
    await forced;
    expect(
      requestedActions(native).filter((id) => id === "device.refresh"),
    ).toHaveLength(1);
    expect(workspace.getSnapshot().state.status).toBe("ready");
  } finally {
    cached.release();
    workspace.dispose();
  }
});

it("keeps a connected session and device facts when explicit enumeration fails", async () => {
  const device: DeviceDescriptor = {
    deviceId: session().deviceId,
    hostId: "host",
    systemName: "COM14",
    fingerprint: { transport: "virtual", evidence: "unreliable" },
    capabilities: session().capabilities,
  };
  const native = port(() => [device]);
  const connection = await createHostConnection(native);
  const connectDevice = vi.fn().mockResolvedValue(session());
  const workspace = createHostWorkspace(connection, {
    connectDevice,
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
  });
  try {
    await workspace.refresh();
    await workspace.trustedConnect(device.deviceId);
    await workspace.refresh();
    const before = workspace.getSnapshot().state;
    const failure = new Error("EXPLICIT_ENUMERATION_FAILED");
    const read = connection.client.query;
    vi.spyOn(connection.client, "query").mockImplementation(
      async (input, signal) => {
        if (input.actionId === "device.refresh") throw failure;
        return read(input, signal);
      },
    );
    await expect(workspace.refresh({ enumerateDevices: true })).rejects.toBe(
      failure,
    );
    const after = workspace.getSnapshot().state;
    expect(after.status).toBe("ready");
    expect(after.error).toBe(failure);
    expect(after.errorSource).toBe("deviceRefresh");
    expect(after.sessions).toBe(before.sessions);
    expect(after.devices).toBe(before.devices);
    expect(connectDevice).toHaveBeenCalledOnce();
    await workspace.refresh();
    expect(workspace.getSnapshot().state.error).toBeNull();
    expect(workspace.getSnapshot().state.errorSource).toBeUndefined();
  } finally {
    workspace.dispose();
  }
});

it("does not start a queued device enumeration after workspace disposal", async () => {
  const native = port(() => []);
  const connection = await createHostConnection(native);
  const read = connection.client.query;
  const cached = deferred();
  const query = vi
    .spyOn(connection.client, "query")
    .mockImplementation(async (input, signal) => {
      if (input.actionId === "device.list") await cached.promise;
      return read(input, signal);
    });
  const workspace = createHostWorkspace(connection);
  const background = workspace.refresh();
  await vi.waitFor(() =>
    expect(
      query.mock.calls.some(([input]) => input.actionId === "device.list"),
    ).toBe(true),
  );
  const forced = workspace.refresh({ enumerateDevices: true });
  const results = Promise.allSettled([background, forced]);
  workspace.dispose();
  const stopped = workspace.getSnapshot();
  cached.release();
  expect((await results).every((result) => result.status === "rejected")).toBe(
    true,
  );
  expect(
    query.mock.calls.filter(([input]) => input.actionId === "device.refresh"),
  ).toHaveLength(0);
  expect(workspace.getSnapshot()).toBe(stopped);
});

it("names capture targets from the selected actual session and its matching device", async () => {
  const first = { ...session(), sessionId: "first", deviceId: "first-device" };
  const selected = {
    ...session(),
    sessionId: "selected",
    deviceId: "selected-device",
    configuration: { ...session().configuration, baudRate: "230400" },
  };
  const devices = [first, selected].map<DeviceDescriptor>((value) => ({
    deviceId: value.deviceId,
    hostId: "host",
    systemName: value.deviceId === "selected-device" ? "COM7" : "COM2",
    fingerprint: { transport: "virtual", evidence: "unreliable" },
    capabilities: value.capabilities,
  }));
  const connection = await createHostConnection(port(() => devices));
  const chooseFile = vi.fn().mockResolvedValue(null);
  const connectDevice = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(selected);
  const workspace = createHostWorkspace(connection, {
    connectDevice,
    chooseFile,
    applyDocumentIntent: vi.fn(),
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await workspace.refresh();
    expect(workspace.getSnapshot().state.status).toBe("ready");
    expect(workspace.getSnapshot().state.devices).toEqual(devices);
    const read = connection.client.query;
    const query = vi
      .spyOn(connection.client, "query")
      .mockImplementation(async (input, signal) => {
        if (input.actionId === "catalog.list") await gate;
        return read(input, signal);
      });
    await workspace.trustedConnect(first.deviceId);
    await workspace.trustedConnect(selected.deviceId);
    expect(workspace.getSnapshot().state.sessions).toEqual([first, selected]);
    expect(workspace.getSnapshot().state.status).toBe("ready");
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ actionId: "catalog.list" }),
      expect.any(AbortSignal),
    );
    await workspace.pickFile("captureTarget", undefined, selected.sessionId);
    expect(chooseFile).toHaveBeenLastCalledWith("captureTarget", "8", {
      deviceName: "COM7",
      baudRate: "230400",
    });
    await workspace.pickFile("source", undefined, selected.sessionId);
    expect(chooseFile).toHaveBeenLastCalledWith("source", "8");
    expect(connectDevice).toHaveBeenCalledTimes(2);
  } finally {
    release();
    workspace.dispose();
  }
});

it("uses a generic capture suggestion when the actual session or matching device is unavailable", async () => {
  const opened = session();
  const connection = await createHostConnection(port(() => []));
  const chooseFile = vi.fn().mockResolvedValue(null);
  const workspace = createHostWorkspace(connection, {
    connectDevice: vi.fn().mockResolvedValue(opened),
    chooseFile,
    applyDocumentIntent: vi.fn(),
  });
  try {
    await workspace.trustedConnect(opened.deviceId);
    await workspace.pickFile("captureTarget", undefined, opened.sessionId);
    expect(chooseFile).toHaveBeenLastCalledWith("captureTarget", "8");
    await workspace.pickFile("captureTarget", undefined, "unknown");
    expect(chooseFile).toHaveBeenLastCalledWith("captureTarget", "8");
    await workspace.pickFile("captureTarget");
    expect(chooseFile).toHaveBeenLastCalledWith("captureTarget", "8");
  } finally {
    workspace.dispose();
  }
});

it("reads capture tails through Raw with current attachment and rejects foreign result identity", async () => {
  const native = port(() => []);
  const tail = fixture(
    "CaptureTailResult",
  ) as import("@serial-workbench/contracts").CaptureTailResult;
  const reference = {
    ...tail.captureRef,
    hostId: "host",
    kind: "capture",
    id: "saved",
    revision: "3",
  };
  const raw = vi.fn().mockResolvedValue({
    ok: true,
    result: {
      kind: "capture_tail",
      value: { ...tail, captureRef: reference },
    },
  });
  native.rawRequest = raw;
  const connection = await createHostConnection(native);
  const workspace = createHostWorkspace(connection);
  const reader = workspace.readCaptureTail;
  expect(typeof reader).toBe("function");
  await expect(reader(reference)).resolves.toMatchObject({
    captureRef: reference,
  });
  expect(raw).toHaveBeenCalledWith(
    expect.objectContaining({
      method: "action.query",
      params: expect.objectContaining({
        hostId: "host",
        instanceEpoch: "7",
        actionId: "capture.tail",
        params: {
          captureRef: reference,
          maxRecords: "100",
          maxBytes: "262144",
        },
      }),
    }),
    "8",
  );
  raw.mockResolvedValue({
    ok: true,
    result: {
      kind: "capture_tail",
      value: { ...tail, captureRef: { ...reference, revision: "4" } },
    },
  });
  await expect(reader(reference)).rejects.toThrow();
  for (const foreign of [
    { ...reference, hostId: "other" },
    { ...reference, id: "other" },
    { ...reference, kind: "file" },
  ]) {
    raw.mockResolvedValue({
      ok: true,
      result: { kind: "capture_tail", value: { ...tail, captureRef: foreign } },
    });
    await expect(reader(reference)).rejects.toThrow();
  }
  raw.mockResolvedValue({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  await expect(reader(reference)).rejects.toThrow();
  const live = {
    hostId: reference.hostId,
    kind: reference.kind,
    id: reference.id,
  };
  raw.mockResolvedValue({
    ok: true,
    result: { kind: "capture_tail", value: { ...tail, captureRef: reference } },
  });
  await expect(reader(live)).resolves.toMatchObject({ captureRef: reference });
  expect(live).not.toHaveProperty("revision");
  expect(
    vi
      .mocked(native.request)
      .mock.calls.some(
        ([request]) =>
          request.method === "action.query" &&
          request.params.actionId === "capture.tail",
      ),
  ).toBe(false);
  workspace.dispose();
});

const receiptsRef: ObjectRef = {
  hostId: "host",
  kind: "transfer_receipts",
  id: "transfer-a",
  revision: "1",
};
const receiptsPage = (reference: ObjectRef): FileTransferReceiptsResult => ({
  receiptsRef: reference,
  count: "0",
  receipts: [],
  nextOrdinal: "0",
  hasMore: false,
  sealed: true,
});
const receiptParams = (reference: ObjectRef) => ({
  receiptsRef: reference,
  startOrdinal: "0",
  maxReceipts: "32",
  maxBytes: "65536",
});

it.each([
  ["Host", { ...receiptsRef, hostId: "other-host" }],
  ["kind", { ...receiptsRef, kind: "file" }],
  ["id", { ...receiptsRef, id: "transfer-b" }],
  ["pinned revision", { ...receiptsRef, revision: "2" }],
])(
  "rejects transfer receipts with a different returned %s",
  async (_name, returned) => {
    const native = port(() => []);
    native.rawRequest = vi.fn().mockResolvedValue({
      ok: true,
      result: {
        kind: "file_transfer_receipts",
        value: receiptsPage(returned),
      },
    });
    const workspace = createHostWorkspace(await createHostConnection(native));
    try {
      await expect(
        workspace.readFileReceipts(receiptParams(receiptsRef)),
      ).rejects.toThrow();
      expect(native.rawRequest).toHaveBeenCalledTimes(1);
    } finally {
      workspace.dispose();
    }
  },
);

it.each([
  ["foreign Host", { ...receiptsRef, hostId: "other-host" }],
  ["unrelated resource kind", { ...receiptsRef, kind: "file" }],
])(
  "rejects a transfer receipt request for a %s before Raw",
  async (_name, reference) => {
    const native = port(() => []);
    native.rawRequest = vi.fn().mockResolvedValue({
      ok: true,
      result: {
        kind: "file_transfer_receipts",
        value: receiptsPage(reference),
      },
    });
    const workspace = createHostWorkspace(await createHostConnection(native));
    try {
      await expect(
        workspace.readFileReceipts(receiptParams(reference)),
      ).rejects.toThrow();
      expect(native.rawRequest).not.toHaveBeenCalled();
    } finally {
      workspace.dispose();
    }
  },
);

it("accepts matching transfer receipts and the current revision for an unversioned request", async () => {
  const native = port(() => []);
  native.rawRequest = vi.fn().mockResolvedValue({
    ok: true,
    result: {
      kind: "file_transfer_receipts",
      value: receiptsPage(receiptsRef),
    },
  });
  const workspace = createHostWorkspace(await createHostConnection(native));
  const live = {
    hostId: receiptsRef.hostId,
    kind: receiptsRef.kind,
    id: receiptsRef.id,
  };
  try {
    await expect(
      workspace.readFileReceipts(receiptParams(receiptsRef)),
    ).resolves.toEqual(receiptsPage(receiptsRef));
    await expect(
      workspace.readFileReceipts(receiptParams(live)),
    ).resolves.toEqual(receiptsPage(receiptsRef));
    expect(live).not.toHaveProperty("revision");
    expect(native.rawRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "action.query",
        params: expect.objectContaining({
          hostId: "host",
          instanceEpoch: "7",
          actionId: "transfer.receiptsRead",
          target: {
            hostId: "host",
            kind: "transfer_receipts",
            id: "transfer-a",
          },
          params: receiptParams(live),
        }),
      }),
      "8",
    );
  } finally {
    workspace.dispose();
  }
});
