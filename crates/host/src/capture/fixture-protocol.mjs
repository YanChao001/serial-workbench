// Fixed adapter for the two signed, bundled protocol actions.
import { Console } from "node:console";

globalThis.console = new Console({
  stdout: process.stderr,
  stderr: process.stderr,
});

async function readInput() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 2 * 1024 * 1024) throw new Error("input budget");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks, bytes));
}

async function loadAction(base64, actionId) {
  const module = await import("data:text/javascript;base64," + base64);
  let handler;
  const dispose = await module.register({
    parsers: {
      register(id, candidate) {
        if (id === actionId) {
          if (handler !== undefined) throw new Error("duplicate handler");
          handler = candidate;
        }
      },
    },
  });
  if (typeof handler !== "function") throw new Error("missing handler");
  return { handler, dispose };
}

function source(events, endEventSeq, target) {
  return {
    async read({ startEventSeq, maxEvents, sessionId, sessionEpoch }) {
      if (
        sessionId !== target.sessionId ||
        sessionEpoch !== target.sessionEpoch
      ) {
        throw new Error("fixture source");
      }
      const start = BigInt(startEventSeq);
      const limit = BigInt(endEventSeq);
      const requested = start + BigInt(maxEvents);
      const end = requested < limit ? requested : limit;
      if (start >= end) throw new Error("fixture range");
      return {
        events: events.filter(({ eventSeq }) => {
          const seq = BigInt(eventSeq);
          return seq >= start && seq < end;
        }),
        nextEventSeq: String(end),
        hasMore: end < limit,
      };
    },
  };
}

async function execute(input) {
  const events = input.events.map(({ event, timeNs }) => ({
    ...event,
    time: {
      ...event.time,
      clockId: "fixture",
      sourceMonoNs: timeNs,
      precision: { source: "host_read", resolutionNs: "1", syncMethod: "none" },
    },
  }));
  const { hostId, sessionId, sessionEpoch } = events[0] ?? {
    hostId: "fixture",
    sessionId: "empty",
    sessionEpoch: "1",
  };
  const target = { hostId, sessionId, sessionEpoch };
  const signal = new AbortController().signal;
  const scanner = await loadAction(
    input.framingModule,
    "swb.reference.framing.scan",
  );
  let result;
  try {
    result = await scanner.handler(
      { target, params: input.framing },
      { signal, streams: source(events, input.framing.endEventSeq, target) },
    );
  } catch {
    return { error: "framing" };
  } finally {
    await scanner.dispose?.();
  }

  const frames = result.frames.map(({ bytesBase64, source: frameSource }) => ({
    bytesBase64,
    eventStart: frameSource.eventStart,
  }));
  if (input.fields && frames.length > 0 && !result.nextCursor) {
    let decodedBytes = 0;
    const decoder = await loadAction(
      input.fieldsModule,
      "swb.reference.fields.decode",
    );
    try {
      for (const frame of frames) {
        frame.decoded = await decoder.handler(
          {
            target,
            params: { ...input.fields, bytesBase64: frame.bytesBase64 },
          },
          { signal },
        );
        decodedBytes += Buffer.byteLength(JSON.stringify(frame.decoded));
        if (decodedBytes > 1024 * 1024 - 1) return { error: "output_limit" };
      }
    } finally {
      await decoder.dispose?.();
    }
  }
  return {
    frames,
    incompleteBytes: result.incompleteBytes,
    limitReached: Boolean(result.nextCursor),
  };
}

try {
  const result = await execute(await readInput());
  const output = JSON.stringify(result);
  if (Buffer.byteLength(output) > 1024 * 1024 - 1) {
    process.stdout.write(JSON.stringify({ error: "output_limit" }));
  } else {
    process.stdout.write(output);
  }
} catch {
  process.stdout.write(JSON.stringify({ error: "executor" }));
}
