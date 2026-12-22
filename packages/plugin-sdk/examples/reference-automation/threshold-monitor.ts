import { locks } from "node:worker_threads";
import type {
  DerivedPublishParams,
  StreamReadResult,
  NodeActionHandler,
  QueryValue,
} from "@serial-workbench/plugin-sdk/node";
import { compileProtocolFields } from "../reference-framing/protocol-fields.ts";
import {
  compileChartSampler,
  isChartField,
} from "../reference-framing/field-sampler.ts";
import { readSession } from "./session-transaction.ts";
import { createLiveMonitor, type LiveThreshold } from "./threshold-rule.ts";

export const thresholdMonitorAction = "swb.reference.automation.monitor";
const maxU64 = 18_446_744_073_709_551_615n;

function parseMonitor(text: unknown) {
  if (typeof text !== "string" || text.length > 32768)
    throw new Error("Expected a bounded monitor definition");
  const config: unknown = JSON.parse(text);
  if (
    !config ||
    typeof config !== "object" ||
    Object.keys(config).length !== 5 ||
    !("protocol" in config) ||
    !("field" in config) ||
    typeof config.field !== "string" ||
    !("hysteresis" in config) ||
    typeof config.hysteresis !== "number" ||
    !("consecutive" in config) ||
    typeof config.consecutive !== "number"
  )
    throw new Error("Expected a fixed-frame monitor definition");
  const { protocol, field, hysteresis, consecutive } = config;
  const options = { field, hysteresis, consecutive };
  let rule: LiveThreshold;
  if ("high" in config && typeof config.high === "number")
    rule = { ...options, high: config.high };
  else if ("low" in config && typeof config.low === "number")
    rule = { ...options, low: config.low };
  else throw new Error("Expected one numeric alarm limit");
  const monitor = createLiveMonitor(rule);
  const codec = compileProtocolFields(protocol);
  const frame = Buffer.alloc(codec.byteLength);
  const channel = codec.decode(frame).find((item) => item.id === field);
  if (!channel || !isChartField(channel))
    throw new Error("Expected a numeric monitor field");
  const sample = compileChartSampler({ codec, definition: protocol }, [field]);
  return { field, unit: channel.unit, monitor, frame, sample };
}

class SourceChanged extends Error {}

function createObservation(
  {
    hostId,
    instanceEpoch,
    sessionId,
    sessionEpoch,
    configurationRevision,
  }: {
    hostId: string;
    instanceEpoch: string;
    sessionId: string;
    sessionEpoch: string;
    configurationRevision: string;
  },
  { monitor, frame, field, sample, unit }: ReturnType<typeof parseMonitor>,
) {
  const values = new Float64Array(1);
  let nextByte: bigint | undefined;
  let clock: string | undefined;
  let lastTime = 0n;
  let eventStart = "";
  let filled = 0;

  return function* observe(
    event: Extract<StreamReadResult["events"][number], { kind: "rx" }>,
  ): Generator<DerivedPublishParams> {
    const { time, payload } = event;
    const start = BigInt(payload.byteStart);
    const end = BigInt(payload.byteEnd);
    const timestamp = BigInt(time.sourceMonoNs);
    if (
      event.hostId !== hostId ||
      event.instanceEpoch !== instanceEpoch ||
      event.sessionId !== sessionId ||
      event.sessionEpoch !== sessionEpoch ||
      event.configurationRevision !== configurationRevision ||
      (nextByte !== undefined && nextByte !== start) ||
      (clock !== undefined && clock !== time.clockId) ||
      timestamp < lastTime
    )
      throw new SourceChanged();
    const bytes = Buffer.from(payload.bytesBase64, "base64");
    if (!bytes.length || start + BigInt(bytes.length) !== end)
      throw new SourceChanged();
    nextByte = end;
    clock = time.clockId;
    lastTime = timestamp;

    for (let index = 0; index < bytes.length;) {
      if (!filled) eventStart = event.eventSeq;
      const length = Math.min(bytes.length - index, frame.length - filled);
      bytes.copy(frame, filled, index, index + length);
      index += length;
      filled += length;
      if (filled !== frame.length) break;
      filled = 0;
      sample(frame, values);
      const value = values[0]!;
      const active = monitor(value, false);
      if (active === undefined) continue;
      const eventEnd = BigInt(event.eventSeq) + 1n;
      if (eventEnd - BigInt(eventStart) > 100n) throw new SourceChanged();
      const byteEnd = start + BigInt(index);
      yield {
        sources: [
          {
            hostId,
            sessionId,
            sessionEpoch,
            direction: "rx",
            eventStart,
            eventEnd: String(eventEnd),
            byteStart: String(byteEnd - BigInt(frame.length)),
            byteEnd: String(byteEnd),
          },
        ],
        value: {
          field,
          active,
          value,
          configurationRevision,
          time: {
            clockId: time.clockId,
            sourceMonoNs: time.sourceMonoNs,
            receivedWallTime: time.receivedWallTime,
          },
        },
        quality: ["complete", "transformed"],
        ...(unit ? { unit } : {}),
      };
    }
  };
}

// 一次任务只跟随一个已确认的定长帧边界。逐条等待 Host 接纳，避免在插件内积压事件。
export const monitorThreshold: NodeActionHandler = async (
  { target, params, instanceEpoch, hostId },
  task,
) => {
  const { sessionId, sessionEpoch } = target;
  const { startEventSeq, configurationRevision } = params;
  if (
    target.kind !== "session" ||
    target.hostId !== hostId ||
    !sessionId ||
    target.id !== sessionId ||
    !sessionEpoch ||
    params.startAtBoundary !== true ||
    typeof startEventSeq !== "string" ||
    !/^[1-9][0-9]{0,19}$/.test(startEventSeq) ||
    BigInt(startEventSeq) > maxU64 ||
    typeof configurationRevision !== "string" ||
    !/^(0|[1-9][0-9]{0,19})$/.test(configurationRevision) ||
    BigInt(configurationRevision) > maxU64
  )
    throw new Error(
      "Monitor requires an exact session, revision and confirmed frame boundary",
    );
  task.signal.throwIfAborted();
  const plan = parseMonitor(params.definition);
  const scope =
    "swb:monitor:" +
    JSON.stringify([hostId, sessionId, sessionEpoch, plan.field]);
  return locks.request(
    scope,
    { ifAvailable: true },
    async (lock): Promise<QueryValue> => {
      task.signal.throwIfAborted();
      if (!lock) return { outcome: "already_armed", lastPosition: "0" };
      const tail = await readSession(
        task,
        { ...target, sessionId, sessionEpoch },
        startEventSeq,
      );
      task.signal.throwIfAborted();
      if (
        tail.events.length ||
        tail.hasMore ||
        tail.nextEventSeq !== startEventSeq
      )
        return { outcome: "source_changed", lastPosition: "0" };

      const observe = createObservation(
        {
          hostId,
          instanceEpoch,
          sessionId,
          sessionEpoch,
          configurationRevision,
        },
        plan,
      );
      let lastPosition = "0";
      try {
        await task.streams.followSession(
          {
            sessionId,
            sessionEpoch,
            startEventSeq,
            maxEvents: "32",
            maxBytes: "65536",
          },
          {
            onError(error) {
              if (error.kind === "backend_fault")
                throw new Error("Monitor session failed");
              throw new SourceChanged();
            },
            async onReceive(event) {
              task.signal.throwIfAborted();
              for (const transition of observe(event)) {
                const receipt = await task.streams.publishDerived(transition);
                task.signal.throwIfAborted();
                lastPosition = receipt.position;
              }
            },
          },
        );
      } catch (error) {
        task.signal.throwIfAborted();
        if (error instanceof SourceChanged)
          return { outcome: "source_changed", lastPosition };
        throw error;
      }
      task.signal.throwIfAborted();
      return { outcome: "disconnected", lastPosition };
    },
  );
};
