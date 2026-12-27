import { useId, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { WorkbenchLabels } from "./labels";
import {
  interpretStreamNumber,
  NUMBER_WIDTHS,
  type NumberWidth,
  type StreamNumberSample,
} from "./stream-number";

export function StreamNumberInspector({
  sample,
  labels,
}: {
  sample: StreamNumberSample;
  labels: WorkbenchLabels;
}) {
  const id = useId();
  const widths = NUMBER_WIDTHS.filter((width) => width <= sample.bytes.length);
  const [width, setWidth] = useState<NumberWidth>(widths.at(-1) ?? 1);
  const [order, setOrder] = useState("big");
  const unused = sample.bytes.subarray(width);
  const values = interpretStreamNumber(sample.bytes, width, order === "little");
  return (
    <>
      <div className="workbench-number-controls">
        <label htmlFor={id + "-width"}>{labels.numberWidth}</label>
        <Select
          disabled={widths.length === 1}
          value={String(width * 8)}
          onValueChange={(value) => {
            const next = widths.find((option) => String(option * 8) === value);
            if (next) setWidth(next);
          }}
        >
          <SelectTrigger
            id={id + "-width"}
            size="sm"
            className="w-full"
            aria-describedby={id + "-sample"}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="data-closed:animate-none!">
            {widths.map((option) => (
              <SelectItem key={option} value={String(option * 8)}>
                {option * 8}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label htmlFor={id + "-order"}>{labels.checksumOrder}</label>
        <Select value={order} onValueChange={setOrder} disabled={width === 1}>
          <SelectTrigger id={id + "-order"} size="sm" className="w-full">
            <SelectValue>{width === 1 ? "—" : undefined}</SelectValue>
          </SelectTrigger>
          <SelectContent className="data-closed:animate-none!">
            <SelectItem value="big">{labels.checksumBigEndian}</SelectItem>
            <SelectItem value="little">
              {labels.checksumLittleEndian}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div
        id={id + "-sample"}
        className="grid gap-1 border-y py-2"
        aria-live="polite"
        aria-atomic="true"
      >
        <p className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
          <span>
            {labels.offset}{" "}
            <code className="select-text">{sample.offset.toString()}</code>
          </span>
          <span>
            {labels.copySelection} {sample.bytes.length} B
          </span>
        </p>
        <dl key={width} className="workbench-number-values">
          <dt>{labels.numberSourceBytes}</dt>
          <dd>{formatHex(sample.bytes.subarray(0, width))}</dd>
          {unused.length > 0 && (
            <>
              <dt>{labels.numberUnused}</dt>
              <dd className="text-muted-foreground">{formatHex(unused)}</dd>
            </>
          )}
        </dl>
      </div>
      {/* 位宽或端序改变后，旧结果上的文本选区不能跟着变成另一个数。 */}
      <dl key={width + order} className="workbench-number-values">
        <dt>{labels.numberUnsigned}</dt>
        <dd>{values.unsigned}</dd>
        <dt>{labels.numberSigned}</dt>
        <dd>{values.signed}</dd>
        <dt>HEX</dt>
        <dd>{values.hex}</dd>
        <dt>BIN</dt>
        <dd>
          {values.binary.match(/.{8}/g)?.map((byte, i) => (
            <span key={i} className="inline-block not-last:me-1">
              {byte}
            </span>
          ))}
        </dd>
        <dt>OCT</dt>
        <dd>{values.octal}</dd>
        {values.float !== undefined && (
          <>
            <dt>
              {labels.numberFloat} {width * 8}
            </dt>
            <dd>{values.float}</dd>
          </>
        )}
      </dl>
    </>
  );
}
