import {
  ContractValidationError,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import { parseAutomationHex, type AutomationHexError } from "./automation-hex";
import { matchesSessionOperation } from "@/lib/host-target";
import { bytesToBase64 } from "@/lib/base64";
import { readVerifiedFile } from "@/lib/host-reader";
import { isRecord } from "@/lib/settings-model";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import {
  builtinCalendarTaskAction,
  calendarMaxPlanMs,
  calendarMaxRuns,
  calendarTaskAction,
} from "../../../packages/plugin-sdk/examples/reference-automation/calendar-settings";
import {
  compileCalendarSchedule,
  parseCalendarInstant,
} from "../../../packages/plugin-sdk/examples/reference-automation/calendar-schedule";

export const calendarActionIds = [
  builtinCalendarTaskAction,
  calendarTaskAction,
] as const;
export type CalendarActionId = (typeof calendarActionIds)[number];

export type CalendarDraft = {
  mode: "once" | "cron";
  at: string;
  expression: string;
  timeZone: string;
  endAt: string;
  count: string;
  hex: string;
};

export type CalendarInput = NonNullable<HostInvocation["params"]>;
export type CalendarPreview = {
  asOf: string;
  slots: string[] | "beyondWindow";
};
export type CalendarField = Exclude<keyof CalendarDraft, "hex" | "mode">;
type Preparation =
  | { problem: "hex"; error: AutomationHexError; params?: never }
  | {
      problem: "schedule";
      invalid: CalendarField[];
      error?: AutomationHexError;
      params?: never;
    }
  | {
      params: CalendarInput;
      size: number;
      previewAt: string;
      preview?: (now: number) => CalendarPreview;
      problem?: never;
    };

function instant(value: string) {
  try {
    return parseCalendarInstant(value.trim());
  } catch {
    return undefined;
  }
}

function cron(expression: string, timeZone: string) {
  if (!expression || !timeZone) return;
  try {
    return compileCalendarSchedule({ kind: "cron", expression, timeZone });
  } catch {
    return undefined;
  }
}

export function prepareCalendar(draft: CalendarDraft): Preparation {
  const { bytes, error } = parseAutomationHex(draft.hex);
  if (draft.mode === "once") {
    const atMs = instant(draft.at);
    if (atMs === undefined)
      return { problem: "schedule", invalid: ["at"], error };
    if (!bytes) return { problem: "hex", error };
    return {
      size: bytes.length,
      previewAt: new Date(atMs).toISOString(),
      params: {
        bytesBase64: bytesToBase64(bytes),
        schedule: { kind: "once", at: draft.at.trim() },
      },
    };
  }
  const count = Number(draft.count);
  const schedule = {
    kind: "cron",
    expression: draft.expression.trim(),
    timeZone: draft.timeZone.trim(),
  };
  const compiled = cron(schedule.expression, schedule.timeZone);
  const endAt = draft.endAt.trim();
  const endMs = instant(endAt);
  const invalid: CalendarField[] = [];
  if (!compiled) {
    // 校验仍交给执行端的编译器，分别替换为有效字段以定位错误。
    if (!cron(schedule.expression, "UTC")) invalid.push("expression");
    if (!cron("* * * * *", schedule.timeZone)) invalid.push("timeZone");
  }
  if (endMs === undefined) invalid.push("endAt");
  if (!/^[1-9][0-9]?$/.test(draft.count) || count > calendarMaxRuns)
    invalid.push("count");
  if (!compiled || endMs === undefined || invalid.length)
    return { problem: "schedule", invalid, error };
  if (!bytes) return { problem: "hex", error };
  const bytesBase64 = bytesToBase64(bytes);
  return {
    size: bytes.length,
    previewAt: new Date(endMs).toISOString(),
    preview(now) {
      const asOf = new Date(now).toISOString();
      if (endMs - now > calendarMaxPlanMs)
        return { asOf, slots: "beyondWindow" };
      const slots: string[] = [];
      let cursor = now;
      while (slots.length < Math.min(3, count)) {
        const next = compiled.nextOccurrence(cursor, endMs);
        if (next === undefined) break;
        slots.push(new Date(next).toISOString());
        cursor = next;
      }
      return { asOf, slots };
    },
    params: { bytesBase64, schedule, count, endAt },
  };
}

export function sameCalendar(operation: Operation, target: Target) {
  return (
    calendarActionIds.some((id) => operation.actionId === id) &&
    matchesSessionOperation(operation, target)
  );
}

const outcomes = [
  "completed",
  "completed_with_misses",
  "missed",
  "window_ended",
  "transmit_unconfirmed",
  "capacity_reached",
] as const;
const runOutcomes = ["written", "missed", "transmit_unconfirmed"] as const;

function calendarTime(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    Math.abs(value) <= 8_640_000_000_000_000
  );
}

function parseCalendarResult(value: unknown) {
  const outcome = isRecord(value)
    ? outcomes.find((item) => item === value.outcome)
    : undefined;
  if (
    !isRecord(value) ||
    !outcome ||
    !Array.isArray(value.runs) ||
    value.runs.length > calendarMaxRuns ||
    !Array.isArray(value.skipped) ||
    value.skipped.length > calendarMaxRuns + 1
  )
    throw new ContractValidationError("Invalid calendar result");
  const runs = value.runs.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      typeof entry.operationId !== "string" ||
      !entry.operationId ||
      !calendarTime(entry.scheduledMs) ||
      entry.scheduledMs < 0 ||
      !calendarTime(entry.observedMs) ||
      entry.observedMs < entry.scheduledMs
    )
      throw new ContractValidationError("Invalid calendar slot");
    const outcome = runOutcomes.find((item) => item === entry.outcome);
    if (!outcome)
      throw new ContractValidationError("Invalid calendar slot outcome");
    return {
      operationId: entry.operationId,
      scheduledMs: entry.scheduledMs,
      observedMs: entry.observedMs,
      outcome,
    };
  });
  const skipped = value.skipped.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      !calendarTime(entry.firstMs) ||
      !calendarTime(entry.throughMs) ||
      entry.throughMs < entry.firstMs
    )
      throw new ContractValidationError("Invalid missed calendar range");
    return { firstMs: entry.firstMs, throughMs: entry.throughMs };
  });
  return { outcome, runs, skipped };
}

export async function readCalendarResult(
  accepted: Operation,
  finished: Operation,
  target: Target,
  read: HostContextValue["readFile"],
  signal: AbortSignal,
) {
  const ref =
    finished.result?.kind === "reference"
      ? finished.result.value.resultRef
      : undefined;
  if (
    finished.state !== "succeeded" ||
    finished.operationId !== accepted.operationId ||
    finished.actionId !== accepted.actionId ||
    !sameCalendar(accepted, target) ||
    !sameCalendar(finished, target) ||
    ref?.kind !== "plugin_result" ||
    ref.hostId !== target.hostId ||
    ref.id !== finished.operationId
  )
    throw new ContractValidationError(
      "Calendar result belongs to another operation",
    );
  const bytes = await readVerifiedFile(ref, read, signal);
  signal.throwIfAborted();
  const result: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  return parseCalendarResult(result);
}

export type CalendarReport = Awaited<ReturnType<typeof readCalendarResult>>;
