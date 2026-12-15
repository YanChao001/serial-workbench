import { once } from "node:events";
import { createConnection } from "node:net";
import type {
  NodeRegister,
  TransportConnection,
} from "@serial-workbench/plugin-sdk/node";
import { socketConnection } from "../reference-transport/tcp-transport.ts";

function localPath(endpoint: unknown) {
  if (typeof endpoint !== "string" || endpoint.length > 128)
    throw new Error("Expected a local pipe endpoint");
  if (process.platform === "win32") {
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(endpoint))
      throw new Error("Expected a local pipe name");
    return "\\\\.\\pipe\\" + endpoint;
  }
  if (
    !endpoint.startsWith("/") ||
    endpoint.includes("\0") ||
    Buffer.byteLength(endpoint) > (process.platform === "linux" ? 107 : 103)
  )
    throw new Error("Expected a local socket path");
  return endpoint;
}

export const register: NodeRegister = (context) => {
  const lifetime = new AbortController();
  const connections = new Set<TransportConnection>();
  context.transports.register(
    "reference.pipe.transport",
    async ({ params, signal }) => {
      const opening = AbortSignal.any([signal, lifetime.signal]);
      opening.throwIfAborted();
      if (Object.keys(params).length !== 1)
        throw new Error("Expected only a local pipe endpoint");
      const socket = createConnection({ path: localPath(params.endpoint) });
      const connection = socketConnection(socket);
      connections.add(connection);
      async function close() {
        await connection.close();
        connections.delete(connection);
      }
      try {
        await once(socket, "connect", { signal: opening });
        opening.throwIfAborted();
        return { ...connection, close };
      } catch (error) {
        await close();
        throw error;
      }
    },
  );
  return async () => {
    lifetime.abort();
    await Promise.all([...connections].map((connection) => connection.close()));
    connections.clear();
  };
};
