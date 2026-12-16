import type {
  NodeRegister,
  TransportConnection,
} from "@serial-workbench/plugin-sdk/node";
import {
  bleDiscoverId,
  bleProviderId,
  resolveBinding,
  simulatedCatalog,
} from "./catalog.ts";
import { simulatedStream } from "./stream.ts";

export const register: NodeRegister = (context) => {
  const lifetime = new AbortController();
  const connections = new Set<TransportConnection>();
  context.queries.register(bleDiscoverId, () => {
    lifetime.signal.throwIfAborted();
    return simulatedCatalog();
  });
  context.transports.register(bleProviderId, ({ params, signal }) => {
    signal.throwIfAborted();
    lifetime.signal.throwIfAborted();
    const binding = resolveBinding(simulatedCatalog(), params);
    if (!binding) throw new Error("Invalid BLE simulator binding");
    const connection = simulatedStream(binding.payloadBytes, binding.mode, () =>
      connections.delete(connection),
    );
    connections.add(connection);
    return connection;
  });
  return async () => {
    lifetime.abort();
    await Promise.all([...connections].map((c) => c.close()));
  };
};
