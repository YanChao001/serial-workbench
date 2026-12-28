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
  cancel,
}: {
  page: "master" | "slave";
  context: ProtocolContext;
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
    context.session?.deviceId,
    context.session?.readOnly,
  ]);
  return (
    <div
      className="app-scroll-region h-full min-w-0 space-y-3 overflow-auto p-3"
      data-tool-page={page}
    >
      <h2 className="text-base font-semibold">
        {t(page === "master" ? "nav.modbusMaster" : "nav.modbusSlave")}
      </h2>
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        {page === "slave" ? (
          <Server key={key} access={slave} initiallyExpanded />
        ) : timeline && (timeline.available || timeline.followOnly) ? (
          <div className="space-y-3" key={key}>
            <Registers access={timeline} initiallyExpanded />
            {!timeline.followOnly && <Timeline access={timeline} />}
          </div>
        ) : !available && host.state.status === "ready" ? (
          <p className="text-sm">
            {t("workbench.modbus.unavailable")}{" "}
            <Link to="/plugins" className="underline underline-offset-4">
              {t("workbench.framing.openPlugins")}
            </Link>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("workbench.modbus.connect")}
          </p>
        )}
      </Suspense>
    </div>
  );
}
