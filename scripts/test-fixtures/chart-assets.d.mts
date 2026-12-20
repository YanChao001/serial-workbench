import type {
  DerivedReadResult,
  SessionSnapshot,
} from "@serial-workbench/contracts";

export function fileRead(
  text: string,
  start: bigint,
  sequence: number | bigint,
): {
  kind: "rx";
  eventSeq: string;
  payload: { bytesBase64: string; byteStart: string; byteEnd: string };
};

export function chartPage(
  session: Pick<SessionSnapshot, "sessionId" | "sessionEpoch">,
): Promise<DerivedReadResult>;

export function shippedChart(): {
  html: string;
  css: string;
  script: string;
  parserId: string;
  parserVersion: string;
};

export function buildOfflineChart(): Promise<{
  assets: ReturnType<typeof shippedChart>;
  pageFor: typeof chartPage;
}>;

export function unsignedChart(): ReturnType<typeof shippedChart>;
