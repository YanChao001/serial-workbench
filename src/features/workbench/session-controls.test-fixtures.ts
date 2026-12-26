import type {
  HostActionAvailability,
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { workbenchToolLabels } from "./tool-labels";
import { createTranslator } from "../../i18n/translate";
import { en } from "../../i18n/en";

export const allowControlActions: HostContextValue["watchActions"] = (
  inputs,
  listener,
) => {
  listener(
    inputs.map((input) => ({
      input,
      result: { actionId: input.actionId, target: input.target, allowed: true },
      error: null,
    })),
  );
  return () => {};
};

export function observeControlActions() {
  const subscriptions: {
    inputs: readonly HostActionCheckInput[];
    listener: (values: readonly HostActionAvailability[]) => void;
    stopped: boolean;
  }[] = [];
  const watchActions: HostContextValue["watchActions"] = (inputs, listener) => {
    const subscription = { inputs, listener, stopped: false };
    subscriptions.push(subscription);
    return () => {
      subscription.stopped = true;
    };
  };
  function publish(
    subscription: (typeof subscriptions)[number],
    allowed: (input: HostActionCheckInput) => boolean | null,
  ) {
    subscription.listener(
      subscription.inputs.map((input) => {
        const value = allowed(input);
        return {
          input,
          result:
            value === null
              ? null
              : {
                  actionId: input.actionId,
                  target: input.target,
                  allowed: value,
                },
          error: null,
        };
      }),
    );
  }
  return { watchActions, subscriptions, publish };
}

export const target = {
  hostId: "host",
  kind: "session" as const,
  id: "session",
  sessionId: "session",
  sessionEpoch: "1",
};
export const controlLabels = {
  ...workbenchToolLabels(createTranslator(en)).parameters,
  sessionControls: "Session controls",
  configuration: "Requested configuration",
  baudRate: "Baud rate",
  baudPresets: "Baud presets",
  dataBits: "Data bits",
  parity: "Parity",
  stopBits: "Stop bits",
  flowControl: "Flow control",
  readWaitMs: "Read wait (ms)",
  writeWaitMs: "Write wait (ms)",
  reconnectBackoffMs: "Reconnect backoff (ms)",
  applyConfiguration: "Apply configuration",
  resetConfiguration: "Reset configuration",
  configurationBaseline: "Reset to",
  baudTooLarge: "This baud rate is too large.",
  invalidBaud: "Enter a positive integer without leading zeros.",
  invalidConfiguration:
    "Enter positive integer values within the supported range",
  controlLines: "Control lines",
  lastLineReceipts: "Last output receipts in this panel",
  waitingLine: (action: string) =>
    "Waiting for the device to confirm " + action + ".",
  dtrOn: "DTR on",
  dtrOff: "DTR off",
  rtsOn: "RTS on",
  rtsOff: "RTS off",
  flowOwnsLine: "Flow control owns the corresponding line",
  drainTimeout: "Drain timeout (ms)",
  invalidDuration: "Enter 1–2147483647 ms without leading zeros.",
  breakDuration: "BREAK duration (ms)",
  finiteBreak: "Finite BREAK",
  stopBreak: "Stop BREAK",
  stoppingBreak: "Stop requested. Waiting for BREAK release.",
  cancel: "Cancel",
  purgeTitle: "Purge queued data?",
  purgeApplication:
    "Cancel pending sends that have not reached the driver. Received history is kept.",
  purgeDriver:
    "Discard buffered data in the selected direction. The driver may not report how many bytes it discarded.",
  purgeNoRx:
    "There is no application RX queue. Select Driver to discard buffered RX data.",
  purgeAffected: "Affected sends",
  purgeUnknownExtent: "The driver did not report the discarded byte range.",
  purgeRanges: "Discarded byte ranges",
  purgeDirection: "Purge direction",
  purgeScope: "Purge scope",
  purge: "Purge queues",
  drain: "Drain",
  throughOperation: "Through operation",
  queueWaitMs: "Queue wait (ms)",
  waitBoundary: "Wait boundary",
  inputChanges: "Sampled changes",
  inputChangeHint:
    "Counts reset after a gap or when you reopen this panel. Sampling every 500 ms can miss short pulses.",
  inputSignals: "Actual input samples",
  sampledAt: "Sampled at",
  on: "On",
  off: "Off",
  inputSignalsUnavailable: "CTS / DSR / RI / CD sampling is unavailable",
  waitOutcome:
    "Stopping a wait leaves the line outcome unconfirmed; inspect the receipt.",
  requested: "Requested",
  actual: "Actual",
  unknown: "unknown",
  field: "Field",
  status: "Status",
  readback: "Driver readback",
  configurationReceipt: "Configuration receipt",
  controlReceipt: "Control receipt",
  breakReceipt: "BREAK receipt",
  receipt: "Receipt",
  unavailable: "Unavailable",
  readOnly: "Read only",
  gate: "Gate",
  rx: "RX",
  tx: "TX",
  both: "Both",
  application: "Application",
  driver: "Driver",
  none: "None",
  even: "Even",
  odd: "Odd",
  mark: "Mark",
  space: "Space",
  one: "1",
  onePointFive: "1.5",
  two: "2",
  rtsCts: "RTS/CTS",
  xonXoff: "XON/XOFF",
  dsrDtr: "DSR/DTR",
};
