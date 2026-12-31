import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import { useHost } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { protocolAccess, type ProtocolContext } from "./modbus-access";
import {
  sessionToolKey,
  useToolDevice,
  useWorkbenchToolAccess,
} from "./use-workbench-tool-access";

const Registers = lazy(() => import("./modbus-register-tool"));
const Timeline = lazy(() => import("./modbus-timeline-tool"));
const Server = lazy(() => import("./modbus-server-tool"));

export default function ModbusPage({
  page,
  context,
  onReady,
  cancel,
}: {
  page: "master" | "slave";
  context: ProtocolContext;
  onReady?: (root: HTMLDivElement | null) => void;
  cancel: Parameters<typeof protocolAccess>[4];
}) {
  const host = useHost();
  const { t } = useI18n();
  const tools = useWorkbenchToolAccess(host);
  const { label } = useToolDevice(
    host,
    context.target?.hostId,
    context.session?.deviceId,
  );
  const access = protocolAccess(host, context, tools, label, cancel);
  const session = access.protocolSessionAccess(true);
  const timeline = access.timelineAccess(session);
  const slave = access.slaveAccess(session);
  const available =
    page === "master" ? access.hasMaster : access.hasModbusSlave;
  const key = JSON.stringify([
    sessionToolKey(tools.attachmentKey, context.target),
    context.session?.readOnly,
  ]);
  // 寄存器工具按设备清除写入草稿和旧读数，保留读取设置与确认框的焦点落点。
  const deviceKey = JSON.stringify([key, context.session?.deviceId]);
  return (
    <div
      className="app-scroll-region h-full min-w-0 overflow-auto px-(--workbench-inset) pb-(--workbench-block-inset)"
      data-tool-page={page}
    >
      <h2 className="sr-only">
        {t(page === "master" ? "nav.modbusMaster" : "nav.modbusSlave")}
      </h2>
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <div className="modbus-stage" tabIndex={-1} ref={onReady}>
          {page === "slave" ? (
            <Server key={deviceKey} access={slave} initiallyExpanded />
          ) : timeline && (timeline.available || timeline.followOnly) ? (
            <div className="modbus-master-stage" key={key}>
              <Registers access={timeline} initiallyExpanded />
              {!timeline.followOnly && (
                <Timeline key={deviceKey} access={timeline} />
              )}
            </div>
          ) : !available && host.state.status === "ready" ? (
            <p className="p-2 text-sm">
              {t("workbench.modbus.unavailable")}{" "}
              <Link to="/plugins" className="underline underline-offset-4">
                {t("workbench.framing.openPlugins")}
              </Link>
            </p>
          ) : (
            <p className="p-2 text-sm text-muted-foreground">
              {t("workbench.modbus.connect")}
            </p>
          )}
        </div>
      </Suspense>
    </div>
  );
}
