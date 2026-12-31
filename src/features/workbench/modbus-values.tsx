import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { useI18n } from "@/providers/i18n";
import { StructuredFieldTable } from "./structured-field-table";

type Reading = {
  address: string;
  value: string;
  hex?: string;
  editLabel?: string;
};

/** Consecutive banks let wide displays show more addresses without stretching a single row. */
export function ModbusValues({
  caption,
  readings,
  selected,
  disabled,
  onEdit,
}: {
  caption: string;
  readings: Reading[];
  selected?: string;
  disabled?: boolean;
  onEdit?: (address: string, cell: HTMLButtonElement) => void;
}) {
  const { t } = useI18n();
  const group = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string>();
  // 从并排切为纵排时，浏览器不会自动跟随仍持有焦点的格子。
  useEffect(() => {
    const banks = group.current;
    const pane = banks?.closest(".modbus-content");
    if (!banks || !pane || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      banks.querySelector(".modbus-value:focus-visible")?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    });
    observer.observe(banks);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  const tabStop = readings.some((cell) => cell.address === active)
    ? active
    : readings[0]?.address;
  const groups =
    readings.length <= 8 ? 1 : Math.max(2, Math.ceil(readings.length / 16));
  const bankSize = Math.max(1, Math.ceil(readings.length / groups));
  return (
    <div ref={group} className="modbus-banks">
      {Array.from({ length: Math.ceil(readings.length / bankSize) }, (_, i) => {
        const bank = readings.slice(i * bankSize, (i + 1) * bankSize);
        return (
          <StructuredFieldTable
            key={i}
            caption={caption}
            selectedId={selected}
            showUnit={false}
            showQuality={false}
            nameLabel={t("workbench.fields.role.address")}
            detailsLabel={bank[0]?.hex === undefined ? undefined : "HEX"}
            rows={bank.map(({ address, value, hex, editLabel }) => ({
              id: address,
              name: address,
              quality: "",
              details: hex,
              value:
                editLabel && onEdit ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    className="modbus-value"
                    title={editLabel}
                    aria-label={editLabel + " · " + value}
                    tabIndex={tabStop === address ? 0 : -1}
                    onFocus={() => setActive(address)}
                    disabled={disabled}
                    onKeyDown={(event) => {
                      guardControlActivation(event);
                      if (
                        event.defaultPrevented ||
                        event.altKey ||
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.nativeEvent.isComposing
                      )
                        return;
                      const cells =
                        group.current?.querySelectorAll<HTMLButtonElement>(
                          ".modbus-value",
                        );
                      if (!cells?.length) return;
                      const at = Array.from(cells).indexOf(event.currentTarget);
                      let next: number;
                      switch (event.key) {
                        case "ArrowDown":
                          next = at + 1;
                          break;
                        case "ArrowUp":
                          next = at - 1;
                          break;
                        case "Home":
                          next = 0;
                          break;
                        case "End":
                          next = cells.length - 1;
                          break;
                        default:
                          return;
                      }
                      event.preventDefault();
                      cells[next]?.focus();
                    }}
                    onClick={(event) => onEdit(address, event.currentTarget)}
                  >
                    <span>{value}</span>
                    <Pencil aria-hidden="true" />
                  </Button>
                ) : (
                  value
                ),
            }))}
          />
        );
      })}
    </div>
  );
}
