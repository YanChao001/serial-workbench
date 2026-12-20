import { randomBytes, X509Certificate } from "node:crypto";
import { EventEmitter } from "node:events";
import { connect } from "mqtt";
import type {
  NodeRegister,
  TransportMessageConnection,
} from "@serial-workbench/plugin-sdk/node";
import { waitForActivity } from "../reference-websocket/connection.ts";
import {
  mqttProviderId,
  validMqttEndpoint,
  type MqttEndpoint,
} from "./endpoint.ts";

const messageLimit = 128 * 1024;
// Optional SWB v1 envelope: three ASCII bytes, version, 16-byte connection ID.
// A relay must preserve this header. It does not authenticate the sender.
const prefix = Buffer.from([0x53, 0x57, 0x42, 1]);
const queueLimit = 1024 * 1024;

async function untilAbort<T>(work: Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  let abort: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([work, interrupted]);
  } finally {
    signal.removeEventListener("abort", abort!);
  }
}

function brokerCa(url: string, der: string | undefined) {
  if (der === undefined) return;
  if (url.startsWith("mqtts://") && der.length <= 44 * 1024) {
    try {
      const certificate = new X509Certificate(Buffer.from(der, "base64"));
      if (certificate.ca && certificate.raw.toString("base64") === der)
        return certificate.toString();
    } catch {
      // Keep certificate bytes out of session diagnostics.
    }
  }
  throw new Error("Invalid MQTT CA certificate or non-TLS broker");
}

function hostRelay(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("port" in value) ||
    typeof value.port !== "number" ||
    !Number.isInteger(value.port) ||
    value.port < 1 ||
    value.port > 65535 ||
    !("ticket" in value) ||
    typeof value.ticket !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(value.ticket) ||
    Object.keys(value).length !== 2
  )
    throw new Error("Invalid MQTT Host relay");
  return { url: "mqtt://127.0.0.1:" + value.port, username: value.ticket };
}

async function open(
  endpoint: MqttEndpoint,
  route: { url: string; username?: string; ca?: string },
  signal: AbortSignal,
  release: () => void,
): Promise<TransportMessageConnection> {
  signal.throwIfAborted();
  const { subscribeTopic, publishTopic, qos, willTopic, willMessage } =
    endpoint;
  const origin = endpoint.originTag
    ? Buffer.concat([prefix, randomBytes(16)])
    : undefined;
  const client = connect(route.url, {
    manualConnect: true,
    protocolVersion: 4,
    clean: true,
    connectTimeout: 3000,
    reconnectPeriod: 0,
    queueQoSZero: false,
    resubscribe: false,
    rejectUnauthorized: true,
    ...(route.ca && { ca: route.ca }),
    // Only the one-use loopback ticket is sent here. The Host owns broker TLS and credentials.
    ...(route.username && { username: route.username }),
    ...(willTopic &&
      willMessage && {
        will: {
          topic: willTopic,
          payload: Buffer.from(willMessage),
          qos,
          retain: false,
        },
      }),
  });
  const events = new EventEmitter();
  const ended = new AbortController();
  const incoming: Buffer[] = [];
  let queued = 0;
  let stopping: Promise<void> | undefined;
  let fault: Error | undefined;

  function close(force = false) {
    if (!stopping) {
      ended.abort();
      events.emit("ready");
      const timer = setTimeout(() => client.stream.destroy(), 750);
      stopping = client.endAsync(force).finally(() => {
        clearTimeout(timer);
        release();
      });
    }
    return stopping;
  }
  function fail(error: Error) {
    if (ended.signal.aborted) return;
    fault = error;
    void close(true).catch(() => {});
  }
  client.on("error", fail);
  client.once("close", () => fail(new Error("MQTT broker disconnected")));
  client.on("message", (topic, payload, packet) => {
    if (ended.signal.aborted) return;
    // Discard only the subscribed snapshot before applying the incoming queue budget.
    if (topic === subscribeTopic && endpoint.ignoreRetained && packet.retain)
      return;
    if (
      topic !== subscribeTopic ||
      payload.length > messageLimit + (origin?.length ?? 0)
    ) {
      fail(new Error("MQTT input outside session limits"));
      return;
    }
    if (origin) {
      if (
        payload.length < origin.length ||
        !payload.subarray(0, prefix.length).equals(prefix)
      ) {
        fail(new Error("Expected MQTT SWB v1 origin tag"));
        return;
      }
      if (payload.subarray(0, origin.length).equals(origin)) return;
      payload = payload.subarray(origin.length);
    }
    if (incoming.length >= 256 || queued + payload.length > queueLimit) {
      fail(new Error("MQTT input outside session limits"));
      return;
    }
    incoming.push(payload);
    queued += payload.length;
    events.emit("ready");
  });
  try {
    const opening = AbortSignal.any([
      signal,
      ended.signal,
      AbortSignal.timeout(5000),
    ]);
    const connected = new Promise<void>((resolve) => {
      client.once("connect", () => resolve());
    });
    client.connect();
    await untilAbort(connected, opening);
    opening.throwIfAborted();
    const [grant] = await untilAbort(
      client.subscribeAsync(subscribeTopic, { qos }),
      opening,
    );
    if (grant?.topic !== subscribeTopic || grant.qos !== qos)
      throw new Error("MQTT subscription or requested QoS not granted");
    opening.throwIfAborted();
  } catch (error) {
    // A refused or cancelled subscription can still send DISCONNECT to suppress the will.
    await close(!client.connected || fault !== undefined);
    throw fault ?? error;
  }
  return {
    async readMessage({ maxBytes, waitMs, signal }) {
      signal.throwIfAborted();
      if (!incoming.length && !ended.signal.aborted)
        await waitForActivity(events, waitMs, signal);
      signal.throwIfAborted();
      const bytes = incoming.shift();
      if (bytes) {
        queued -= bytes.length;
        if (bytes.length > maxBytes)
          throw new Error("MQTT message exceeds the receive budget");
        return { bytes, messageType: "binary" };
      }
      if (fault) throw fault;
      return ended.signal.aborted ? null : undefined;
    },
    async write({ bytes, waitMs, signal }) {
      signal.throwIfAborted();
      if (
        !client.connected ||
        ended.signal.aborted ||
        !bytes.length ||
        bytes.length > messageLimit
      )
        return 0;
      const deadline = AbortSignal.any([
        signal,
        ended.signal,
        AbortSignal.timeout(waitMs),
      ]);
      try {
        await untilAbort(
          client.publishAsync(
            publishTopic,
            origin ? Buffer.concat([origin, bytes]) : Buffer.from(bytes),
            {
              qos,
              retain: false,
            },
          ),
          deadline,
        );
        return bytes.length;
      } catch (error) {
        await close(true);
        throw fault ?? error;
      }
    },
    close: () => close(),
  };
}

export const register: NodeRegister = (context) => {
  const approved = process.env.SWB_MQTT_URL;
  const authority = process.env.SWB_MQTT_CA_DER_BASE64;
  const authenticated = process.env.SWB_MQTT_AUTH_REF !== undefined;
  const lifetime = new AbortController();
  const connections = new Map<symbol, TransportMessageConnection>();
  context.transports.register(mqttProviderId, async ({ params, signal }) => {
    if (!validMqttEndpoint(params) || !approved || params.url !== approved)
      throw new Error("Invalid MQTT topics or unapproved broker");
    if (
      authenticated !== (params.hostAuth === true) ||
      authenticated !== Object.hasOwn(params, "hostRelay")
    )
      throw new Error("MQTT Host authentication mismatch");
    const ca = brokerCa(approved, authority);
    const route = authenticated
      ? hostRelay("hostRelay" in params ? params.hostRelay : undefined)
      : { url: approved, ca };
    const opening = AbortSignal.any([signal, lifetime.signal]);
    const id = Symbol();
    const session = await open(params, route, opening, () =>
      connections.delete(id),
    );
    if (opening.aborted) {
      await session.close();
      opening.throwIfAborted();
    }
    connections.set(id, session);
    return session;
  });
  return async () => {
    lifetime.abort();
    await Promise.all([...connections.values()].map((c) => c.close()));
  };
};
