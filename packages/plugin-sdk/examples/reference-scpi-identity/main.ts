import { validDcReading } from "./reading.ts";
import { readRecordedExchange } from "../recorded-exchange.ts";
import type {
  NodeActionHandler,
  NodeRegister,
} from "@serial-workbench/plugin-sdk/node";

const unavailable = { outcome: "unavailable" } as const;

function identify(text: string, firstRxSeq: string, lastRxSeq: string) {
  const fields = text.split(",").map((field) => field.trim());
  if (
    fields.length !== 4 ||
    fields.some((field) => !field || field.length > 128)
  )
    return unavailable;
  return {
    outcome: "identified",
    manufacturer: fields[0]!,
    model: fields[1]!,
    serialNumber: fields[2]!,
    firmware: fields[3]!,
    firstRxSeq,
    lastRxSeq,
  };
}

const inspect =
  (measurement: boolean): NodeActionHandler =>
  async (call, task) => {
    let quantity: "voltage" | "current" | undefined;
    let line = "";
    let first: string | undefined;
    let last: string | undefined;
    const valid = await readRecordedExchange(
      call,
      task,
      65536,
      (command) => {
        if (!measurement) return /^\*IDN\?\r?\n$/i.test(command);
        // Only an explicit DC query establishes both the quantity and the unit.
        const match =
          /^:?MEAS(?:URE)?:(VOLT(?:AGE)?|CURR(?:ENT)?):DC\?\r?\n$/i.exec(
            command,
          );
        if (!match) return false;
        quantity = /^V/i.test(match[1]!) ? "voltage" : "current";
        return true;
      },
      (bytes, seq) => {
        first ??= seq;
        // A single RX event can include a later, unrelated line.
        const lf = bytes.indexOf(10);
        const end = lf === -1 ? bytes.length : lf;
        if (line.length + end >= 512) return "reject";
        line += bytes.toString("latin1", 0, end);
        if (lf === -1) return "next";
        last = seq;
        return "stop";
      },
    );
    if (!valid || !first || !last) return unavailable;
    const text = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (!/^[\x20-\x7e]+$/.test(text)) return unavailable;
    if (!quantity) return identify(text, first, last);
    const reading = text.trim();
    if (!validDcReading(reading)) return unavailable;
    return {
      outcome: "measured",
      quantity,
      reading,
      firstRxSeq: first,
      lastRxSeq: last,
    };
  };

export const register: NodeRegister = (context) => {
  context.actions.register("swb.market.scpi-identity.inspect", inspect(false));
  context.actions.register("swb.market.scpi-identity.measure", inspect(true));
  return () => {};
};
