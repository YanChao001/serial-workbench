import type {
  ChecksumAlgorithm,
  ChecksumOrder,
} from "../../src/wire-checksum.ts";
import { compileProtocolFields } from "../reference-framing/protocol-fields.ts";
import type { ProtocolCandidate } from "./infer-protocol.ts";

type DraftField = { id: string; byteOffset: number } & (
  | { kind: "bytes" | "utf8"; width: number }
  | {
      kind: "integer";
      width: number;
      order: ChecksumOrder;
      labels?: Record<string, string>;
    }
  | {
      kind: "checksum";
      algorithm: ChecksumAlgorithm;
      order: ChecksumOrder;
      coverageStart: number;
      coverageEnd: number;
    }
);

function draftField(
  candidate: ProtocolCandidate,
  byteOffset: number,
): DraftField {
  const id = `${candidate.kind}_${byteOffset}`;
  const base = { id, byteOffset };
  if (candidate.kind === "checksum")
    return {
      ...base,
      kind: "checksum",
      algorithm: candidate.algorithm,
      order: candidate.order,
      coverageStart: candidate.coverageStart,
      coverageEnd: byteOffset,
    };
  const { width } = candidate;
  if (candidate.kind === "length")
    return { ...base, kind: "integer", width, order: candidate.order };
  if (candidate.kind === "enum")
    return {
      ...base,
      kind: "integer",
      width,
      order: "big",
      labels: Object.fromEntries(
        candidate.values.map((value) => [
          value,
          `0x${value.toString(16).padStart(2, "0").toUpperCase()}`,
        ]),
      ),
    };
  if (candidate.kind === "counter")
    return { ...base, kind: "integer", width, order: "big" };
  return { ...base, kind: candidate.kind === "text" ? "utf8" : "bytes", width };
}

export function protocolDrafts(
  samples: readonly { index: number; byteLength: number }[],
  candidates: readonly ProtocolCandidate[],
) {
  const lengths = [
    ...new Set(samples.map(({ byteLength }) => byteLength)),
  ].sort((a, b) => a - b);
  return lengths.map((byteLength) => {
    const group = samples.filter((sample) => sample.byteLength === byteLength);
    const sample = group[0]!.index;
    const fields: DraftField[] = [];
    const possible = candidates.flatMap((candidate) => {
      const evidence = candidate.evidence.find(
        (entry) => entry.sample === sample,
      );
      return evidence
        ? [{ candidate, start: evidence.start, end: evidence.end }]
        : [];
    });
    const unambiguous = possible
      .filter(
        ({ start, end }, index) =>
          !possible.some(
            (other, neighbor) =>
              neighbor !== index && start < other.end && other.start < end,
          ),
      )
      .sort((left, right) => left.start - right.start);
    let offset = 0;
    function appendBytes(end: number) {
      if (offset < end)
        fields.push({
          id: `bytes_${offset}`,
          kind: "bytes",
          byteOffset: offset,
          width: end - offset,
        });
    }
    for (const { candidate, start, end } of unambiguous) {
      appendBytes(start);
      fields.push(draftField(candidate, start));
      offset = end;
    }
    appendBytes(byteLength);
    const definition = { version: "1" as const, byteLength, fields };
    compileProtocolFields(definition);
    return { samples: group.map(({ index }) => index), definition };
  });
}
