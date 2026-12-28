import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";

export type ModbusTool = "registers" | "timeline" | "server";
export type OpenModbus = (tool: ModbusTool) => void;

export function ModbusShortcut({
  tool,
  onOpen,
}: {
  tool: ModbusTool;
  onOpen?: OpenModbus;
}) {
  const { t } = useI18n();
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={!onOpen}
      onClick={() => onOpen?.(tool)}
    >
      {t(tool === "server" ? "nav.modbusSlave" : "nav.modbusMaster")}
      <ArrowUpRight aria-hidden="true" />
    </Button>
  );
}
