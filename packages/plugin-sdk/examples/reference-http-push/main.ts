import { createHash, X509Certificate } from "node:crypto";
import { request } from "node:https";
import { setTimeout as delay } from "node:timers/promises";
import { locks } from "node:worker_threads";
import type {
  NodeActionHandler,
  NodeRegister,
} from "@serial-workbench/plugin-sdk/node";

import {
  httpPushAction as action,
  httpPreviewAction,
  validBatch,
  validEndpoint,
  maxEvents,
  maxBytes,
} from "./endpoint.ts";
// Never hold the shared push lock for a receiver-controlled delay.
// An unrecognised value still stops retries, without exposing raw headers.
const retryable = [408, 429, 500, 502, 503, 504];
function retryDelay(value: string) {
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toUTCString() !== value) return;
  return Math.max(0, Math.ceil((date.getTime() - Date.now()) / 1000));
}

function receiverCa(endpoint: string | undefined, der: string | undefined) {
  if (der === undefined) return;
  if (
    validEndpoint(endpoint) &&
    endpoint.startsWith("https://") &&
    der.length <= 44 * 1024
  ) {
    try {
      const certificate = new X509Certificate(Buffer.from(der, "base64"));
      if (
        certificate.ca &&
        certificate.raw.length <= 32 * 1024 &&
        certificate.raw.toString("base64") === der
      )
        return certificate.toString();
    } catch {
      // Do not expose the certificate or native parser diagnostics.
    }
  }
  throw new Error("Invalid HTTP push CA certificate or non-TLS destination");
}

function postWithPrivateCa(
  endpoint: string,
  ca: string,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
) {
  return new Promise<{ status: number; retryAfter: string | null }>(
    (resolve, reject) => {
      // A fresh agent prevents pooled sockets and TLS sessions crossing trust boundaries.
      const post = request(
        endpoint,
        {
          method: "POST",
          agent: false,
          ca,
          rejectUnauthorized: true,
          signal,
          headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
        },
        (response) => {
          resolve({
            status: response.statusCode ?? 0,
            retryAfter: response.headers["retry-after"] ?? null,
          });
          response.destroy();
        },
      );
      post.on("error", reject);
      post.end(body);
    },
  );
}

export const register: NodeRegister = (context) => {
  // The operator supplies one non-secret endpoint when starting the Host.
  const endpoint = process.env.SWB_HTTP_PUSH_URL;
  const authenticated = process.env.SWB_HTTP_PUSH_AUTH_REF !== undefined;
  const ca = receiverCa(endpoint, process.env.SWB_HTTP_PUSH_CA_DER_BASE64);
  // One approved receiver per activation, shared by all session actions.
  let retryUntil = 0;
  const remaining = () =>
    Math.min(
      Number.MAX_SAFE_INTEGER,
      Math.ceil((retryUntil - performance.now()) / 1000),
    );
  const handler =
    (preview: boolean): NodeActionHandler =>
    async (call, task) => {
      const { target, params, instanceEpoch, hostId } = call;
      const { sessionId, sessionEpoch } = target;
      const { url, startEventSeq, retries = 0, batch, stopBefore } = params;
      task.signal.throwIfAborted();
      if (
        !endpoint ||
        url !== endpoint ||
        !validEndpoint(url) ||
        (authenticated && !url.startsWith("https://"))
      )
        throw new Error("HTTP push destination not approved");
      if (
        target.kind !== "session" ||
        !sessionId ||
        target.id !== sessionId ||
        !sessionEpoch ||
        target.hostId !== hostId ||
        typeof startEventSeq !== "string" ||
        !/^[1-9][0-9]{0,19}$/.test(startEventSeq) ||
        BigInt(startEventSeq) > 18446744073709551615n ||
        typeof retries !== "number" ||
        !Number.isInteger(retries) ||
        retries < 0 ||
        retries > 3
      )
        throw new Error("Invalid HTTP push source or retry count");

      if (batch !== undefined && !validBatch(batch, startEventSeq))
        throw new Error("Invalid HTTP push batch");
      if (
        params.authMode !==
          (authenticated && !preview ? "host_bearer" : undefined) ||
        (authenticated &&
          (typeof task.httpPush?.post !== "function" || (!preview && !batch)))
      )
        throw new Error(
          "HTTP push authentication requires a confirmed Host batch",
        );
      // The preview bounds the read. Submissions and retries already pin its exact batch.
      if (
        stopBefore !== undefined &&
        (!preview ||
          batch !== undefined ||
          typeof stopBefore !== "string" ||
          !/^[1-9][0-9]{0,19}$/.test(stopBefore) ||
          BigInt(stopBefore) > 18446744073709551615n ||
          BigInt(stopBefore) <= BigInt(startEventSeq))
      )
        throw new Error("Invalid HTTP push range");
      const limit =
        batch !== undefined
          ? Number(BigInt(batch.endEventSeq) - BigInt(startEventSeq))
          : stopBefore === undefined
            ? maxEvents
            : Math.min(
                maxEvents,
                Number(BigInt(stopBefore) - BigInt(startEventSeq)),
              );

      // No waiting queue or automatic catch-up. A caller resumes at the confirmed cursor.
      return locks.request(action, { ifAvailable: true }, async (lock) => {
        const receipt = {
          attempts: 0,
          status: 0,
          rxCount: 0,
          nextEventSeq: startEventSeq,
          hasMore: true,
        };
        task.signal.throwIfAborted();
        if (!lock) return { ...receipt, outcome: "busy" };
        const wait = remaining();
        if (!preview && wait > 0)
          return { ...receipt, outcome: "cooldown", retryAfterSeconds: wait };
        const read = (count: number) =>
          task.streams.read({
            sessionId,
            sessionEpoch,
            startEventSeq,
            maxEvents: String(count),
            maxBytes: String(maxBytes),
          });
        const page = await read(limit);
        task.signal.throwIfAborted();
        const gap = () => ({ ...receipt, outcome: "gap" });
        const events = [];
        let cursor = BigInt(startEventSeq);
        let offset: bigint | undefined;
        let size = 0;
        if (
          page.events.length > limit ||
          (batch && page.nextEventSeq !== batch.endEventSeq)
        )
          return gap();
        for (const event of page.events) {
          if (
            event.hostId !== hostId ||
            event.instanceEpoch !== instanceEpoch ||
            event.sessionId !== sessionId ||
            event.sessionEpoch !== sessionEpoch ||
            event.eventSeq !== String(cursor) ||
            event.kind === "gap"
          )
            return gap();
          cursor++;
          if (event.kind !== "rx") continue;
          const { byteStart, byteEnd, bytesBase64, message } = event.payload;
          const bytes = Buffer.from(bytesBase64, "base64");
          size += bytes.length;
          if (
            // Empty datagrams have their own event sequence but consume no bytes.
            (!bytes.length &&
              (message?.messageLength !== "0" ||
                message.fragmentOffset !== "0")) ||
            size > maxBytes ||
            bytes.toString("base64") !== bytesBase64 ||
            (offset !== undefined && BigInt(byteStart) !== offset) ||
            BigInt(byteEnd) !== BigInt(byteStart) + BigInt(bytes.length)
          )
            return gap();
          offset = BigInt(byteEnd);
          events.push({
            eventSeq: event.eventSeq,
            byteStart,
            byteEnd,
            bytesBase64,
          });
        }
        if (
          String(cursor) !== page.nextEventSeq ||
          (!page.events.length && page.hasMore)
        )
          return gap();
        const consumed = {
          nextEventSeq: page.nextEventSeq,
          hasMore: page.hasMore && page.nextEventSeq !== stopBefore,
        };
        if (!events.length)
          return batch ? gap() : { ...receipt, ...consumed, outcome: "empty" };

        receipt.rxCount = events.length;
        const body = JSON.stringify({
          hostId,
          instanceEpoch,
          sessionId,
          sessionEpoch,
          events,
        });
        const key = createHash("sha256").update(body).digest("hex");
        if (preview) {
          const seconds = remaining();
          return {
            ...(seconds > 0 ? { retryAfterSeconds: seconds } : {}),
            ...receipt,
            outcome: "preview",
            ...(authenticated ? { authMode: "host_bearer" } : {}),
            hasMore: consumed.hasMore,
            batch: {
              endEventSeq: page.nextEventSeq,
              sha256: key,
              byteCount: size,
            },
          };
        }
        if (batch && (key !== batch.sha256 || size !== batch.byteCount))
          return gap();
        for (let attempt = 0; attempt <= retries; attempt++) {
          if (attempt) {
            await delay(200 * 2 ** (attempt - 1), undefined, {
              signal: task.signal,
            });
            // Check the original grant and retained page again before resending.
            const current = await read(page.events.length);
            task.signal.throwIfAborted();
            if (
              current.nextEventSeq !== page.nextEventSeq ||
              JSON.stringify(current.events) !== JSON.stringify(page.events)
            )
              return gap();
          }
          let retryAfter: string | null = null;
          let seconds: number | undefined;
          let response: Response | undefined;
          if (authenticated) {
            if (!task.httpPush || !batch)
              throw new Error("HTTP push authentication unavailable");
            try {
              const result = await task.httpPush.post({
                endEventSeq: batch.endEventSeq,
                sha256: batch.sha256,
                byteCount: batch.byteCount,
              });
              if ("deferredSeconds" in result) {
                const wait = result.deferredSeconds;
                if (wait > 0) retryUntil = performance.now() + wait * 1000;
                task.signal.throwIfAborted();
                return {
                  ...receipt,
                  rxCount: receipt.attempts ? receipt.rxCount : 0,
                  outcome: receipt.attempts
                    ? "failed"
                    : wait
                      ? "cooldown"
                      : "busy",
                  ...(wait > 0 ? { retryAfterSeconds: wait } : {}),
                };
              }
              receipt.status = result.status;
              retryAfter = result.retryAfter ?? null;
            } catch {
              task.signal.throwIfAborted();
              throw new Error("Host HTTP push failed");
            }
          } else {
            receipt.status = 0;
            try {
              const headers = {
                "Content-Type": "application/json",
                "Idempotency-Key": key,
              };
              const signal = AbortSignal.any([
                task.signal,
                AbortSignal.timeout(3000),
              ]);
              if (ca) {
                const result = await postWithPrivateCa(
                  endpoint,
                  ca,
                  headers,
                  body,
                  signal,
                );
                receipt.status = result.status;
                retryAfter = result.retryAfter;
              } else {
                response = await fetch(endpoint, {
                  method: "POST",
                  body,
                  redirect: "manual",
                  headers,
                  signal,
                });
                receipt.status = response.status;
                retryAfter = response.headers.get("retry-after");
              }
            } catch {
              task.signal.throwIfAborted();
            }
          }
          receipt.attempts++;
          // Record the deadline before cancellation can discard the caller's result.
          if (retryAfter !== null && retryable.includes(receipt.status)) {
            seconds = retryDelay(retryAfter);
            if (seconds) retryUntil = performance.now() + seconds * 1000;
          }
          if (response?.body) await response.body.cancel().catch(() => {});
          task.signal.throwIfAborted();
          if (receipt.status >= 200 && receipt.status < 300)
            return { ...receipt, ...consumed, outcome: "delivered" };
          if (receipt.status !== 0 && !retryable.includes(receipt.status))
            break;
          if (retryAfter !== null) {
            if (seconds === undefined) break;
            if (seconds > 0)
              return {
                ...receipt,
                outcome: "failed",
                retryAfterSeconds: seconds,
              };
          }
        }
        return { ...receipt, outcome: "failed" };
      });
    };
  context.actions.register(action, handler(false));
  context.actions.register(httpPreviewAction, handler(true));
  return () => {};
};
