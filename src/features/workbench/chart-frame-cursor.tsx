import { useSessionAnnouncement } from "./use-session-announcement";
import { useId, useState, type Ref } from "react";
import { isImeKey } from "@/commands/shortcuts";
import { useI18n } from "@/providers/i18n";

type FrameCursorProps = {
  min: number;
  max: number;
  value: number;
  readout: string;
  onSelect: (value: number) => void;
} & (
  | { mode: "field"; locked: boolean }
  | {
      mode: "range";
      origin?: string;
      inputRef: Ref<HTMLInputElement>;
      total: number;
    }
);

export function ChartFrameCursor(props: FrameCursorProps) {
  const { t } = useI18n();
  const { min, max, value, readout, onSelect } = props;
  const cursorId = useId();
  const [focused, setFocused] = useState(false);
  const locked = props.mode === "field" && props.locked;
  // 键盘移动时由滑块报读完整数值。通过图形或翻页选择时由下方文本报读。
  const announcement = useSessionAnnouncement();
  const live = focused && !locked ? "off" : announcement;
  return (
    <>
      <div className="grid gap-1">
        <label htmlFor={cursorId}>{t("workbench.fieldChart.cursor")}</label>
        <input
          ref={props.mode === "range" ? props.inputRef : undefined}
          id={cursorId}
          type="range"
          min={min}
          max={max}
          value={value}
          disabled={locked}
          aria-valuetext={readout}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => onSelect(event.currentTarget.valueAsNumber)}
          onPointerUp={(event) => {
            if (props.mode === "field")
              onSelect(event.currentTarget.valueAsNumber);
          }}
          onKeyDown={(event) => {
            if (props.mode === "range") {
              if (
                event.defaultPrevented ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                isImeKey(event.nativeEvent)
              )
                return;
              // 页内仍由原生滑块操作，只在边界接续相邻帧。
              if (
                value === max &&
                value + 1 < props.total &&
                (event.key === "ArrowRight" || event.key === "ArrowUp")
              ) {
                event.preventDefault();
                onSelect(value + 1);
              } else if (
                value === min &&
                value > 0 &&
                (event.key === "ArrowLeft" || event.key === "ArrowDown")
              ) {
                event.preventDefault();
                onSelect(value - 1);
              }
              return;
            }
            if (event.key === "Enter" && !event.nativeEvent.isComposing)
              onSelect(value);
          }}
        />
      </div>
      {locked && (
        <p className="text-muted-foreground">
          {t("workbench.fieldChart.selectionLocked")}
        </p>
      )}
      {props.mode === "range" ? (
        <div
          className="grid min-w-0 gap-1 wrap-anywhere tabular-nums"
          aria-live={live}
        >
          <span>{readout}</span>
          {props.origin && (
            <span className="text-muted-foreground">{props.origin}</span>
          )}
        </div>
      ) : (
        <p role="status" aria-live={live} className="wrap-anywhere">
          {readout}
        </p>
      )}
    </>
  );
}
