import { once } from "node:events";
import { createConnection } from "node:net";
import type {
  NodeRegister,
  TransportConnection,
} from "@serial-workbench/plugin-sdk/node";
import { socketConnection } from "../reference-transport/tcp-transport.ts";
import { pipeProviderId, validPipeEndpoint } from "./endpoint.ts";

function localPath(endpoint: unknown) {
  if (!validPipeEndpoint(endpoint, process.platform))
    throw new Error("Expected a local pipe endpoint");
  return process.platform === "win32" ? "\\\\.\\pipe\\" + endpoint : endpoint;
}

export const register: NodeRegister = (context) => {
  const lifetime = new AbortController();
  const connections = new Set<TransportConnection>();
  context.transports.register(pipeProviderId, async ({ params, signal }) => {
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
  });
  return async () => {
    lifetime.abort();
    await Promise.all([...connections].map((connection) => connection.close()));
    connections.clear();
  };
};
