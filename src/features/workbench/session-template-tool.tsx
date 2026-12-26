import {
  lazy,
  Suspense,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type {
  DeviceDescriptor,
  SerialConfiguration,
  SessionSnapshot,
} from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { CONFIG_FIELDS, formatSerialLine } from "./serial-configuration";
import { SampleProject, type ExampleTcp } from "./sample-project";
import { sessionTemplates } from "./session-templates";
import type { ModbusSlaveAccess } from "./modbus-server-tool";

const AtTool = lazy(() => import("./at-tool"));
const ModbusServerTool = lazy(() => import("./modbus-server-tool"));

export type SessionTemplateConnection = {
  device?: DeviceDescriptor;
  eligible: boolean;
  canOpen: boolean;
  opening: boolean;
  open: (configuration: SerialConfiguration) => void;
  exampleTcp?: ExampleTcp;
  resumeModbus?: boolean;
  close: (entryKey: string) => void;
};

export default function SessionTemplateTool({
  connection,
  configuration,
  session,
  error,
  modbusAvailable,
  modbusAccess,
  beforeReplace,
}: {
  connection: SessionTemplateConnection;
  configuration: SerialConfiguration;
  session?: SessionSnapshot;
  error?: string;
  modbusAvailable: boolean;
  modbusAccess?: ModbusSlaveAccess;
  beforeReplace: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const id = useId();
  const [selected, setSelected] = useState<keyof typeof sessionTemplates>(
    connection.resumeModbus ? "modbus" : "stm32",
  );
  const template = sessionTemplates[selected];
  const missing = selected === "modbus" && !modbusAvailable;
  const matches =
    session &&
    session.configuration.baudRate === template.line.baudRate &&
    session.configuration.dataBits === template.line.dataBits &&
    session.configuration.parity === template.line.parity &&
    session.configuration.stopBits === template.line.stopBits &&
    session.configuration.flowControl === template.line.flowControl;

  const canOpen = connection.canOpen && !missing;
  const { device } = connection;
  const requested = { ...configuration, ...template.line };
  const destination = JSON.stringify([
    device?.hostId,
    device?.deviceId,
    device?.systemName,
    device?.fingerprint,
    ...CONFIG_FIELDS.map((field) => requested[field]),
  ]);
  const templatePicker = useRef<HTMLButtonElement>(null);
  const openRevision = useRef(0);
  const confirming = useRef<number | undefined>(undefined);
  // 确认绑定实际提交的配置。设备、等待参数或资格一度改变后，旧点击失效。
  useLayoutEffect(
    () => () => {
      openRevision.current++;
    },
    [canOpen, destination, selected, location.key, missing],
  );

  async function openTemplate() {
    const revision = openRevision.current;
    if (!canOpen || confirming.current === revision) return;
    confirming.current = revision;
    try {
      if ((await beforeReplace()) && revision === openRevision.current)
        connection.open(requested);
    } finally {
      if (confirming.current === revision) confirming.current = undefined;
    }
  }

  function openPlugins(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    const revision = openRevision.current;
    void beforeReplace().then((allowed) => {
      if (!allowed || revision !== openRevision.current) return;
      connection.close(location.key);
      navigate("/plugins", { state: { sessionTemplate: "modbus" } });
    });
  }

  function lineDetails(label: string, line: typeof template.line) {
    return (
      <div
        data-surface="reading"
        className="grid min-w-0 content-start gap-1 rounded-md border p-3"
      >
        <dt className="text-sm font-medium">{label}</dt>
        <dd className="grid gap-1 text-sm wrap-anywhere">
          <code className="font-mono tabular-nums">
            {formatSerialLine(line)}
          </code>
          <span className="text-muted-foreground">
            {t("workbench.tools.flowControl")} ·{" "}
            {t(`workbench.tools.${line.flowControl}`)}
          </span>
        </dd>
      </div>
    );
  }

  return (
    <section
      className="grid min-w-0 gap-3"
      onKeyDownCapture={guardControlActivation}
    >
      <div className="grid gap-1.5">
        <OptionsSelect
          label={t("sessionTemplate.label")}
          triggerRef={templatePicker}
          value={selected}
          options={[
            { value: "stm32", label: t("sessionTemplate.stm32") },
            { value: "arduino", label: t("sessionTemplate.arduino") },
            { value: "at", label: t("sessionTemplate.at") },
            { value: "modbus", label: t("sessionTemplate.modbus") },
            { value: "modbusRead", label: t("sessionTemplate.modbusRead") },
          ]}
          disabled={connection.opening}
          onValueChange={(next) => {
            const revision = openRevision.current;
            void beforeReplace().then((allowed) => {
              if (revision !== openRevision.current) return;
              if (allowed) setSelected(next);
              // 确认框可能记住的是已卸载的菜单项，取消后回到模板选择框。
              else templatePicker.current?.focus();
            });
          }}
        />
        <p className="text-sm text-muted-foreground wrap-anywhere">
          {t(`sessionTemplate.help.${selected}`)}
        </p>
      </div>
      <dl
        id={id + "-lines"}
        className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2"
      >
        {lineDetails(t("sessionTemplate.templateLine"), template.line)}
        {session &&
          lineDetails(t("sessionTemplate.currentLine"), session.configuration)}
      </dl>
      {!session && connection.eligible && (
        <p
          id={id + "-waits"}
          className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-sm tabular-nums text-muted-foreground"
        >
          <span>
            {t("workbench.tools.readWait")} {requested.readWaitMs} ms
          </span>
          <span>
            {t("workbench.tools.writeWait")} {requested.writeWaitMs} ms
          </span>
          <span>
            {t("workbench.tools.reconnectBackoff")}{" "}
            {requested.reconnectBackoffMs} ms
          </span>
        </p>
      )}
      {missing && (
        <div className="grid gap-1 text-sm">
          <p role="status">{t("sessionTemplate.modbusMissing")}</p>
          <Link
            className="w-fit underline underline-offset-4"
            to="/plugins"
            onClick={openPlugins}
          >
            {t("sessionTemplate.managePlugins")}
          </Link>
        </div>
      )}
      {!connection.eligible && device?.systemName && (
        <p role="status">{t("sessionTemplate.ineligible")}</p>
      )}
      {session && (
        <p role="status">
          {t(matches ? "sessionTemplate.opened" : "sessionTemplate.closeFirst")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm wrap-anywhere text-destructive">
          {error}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p
          className="min-w-0 text-sm font-medium wrap-anywhere"
          id={id + "-target"}
        >
          {device?.systemName ?? t("sessionTemplate.chooseDevice")}
        </p>
        <Button
          aria-describedby={[
            `${id}-target`,
            `${id}-lines`,
            ...(!session && connection.eligible ? [`${id}-waits`] : []),
          ].join(" ")}
          size="sm"
          className="h-auto min-h-(--control-height) w-fit max-w-full py-1 whitespace-normal"
          disabled={!canOpen}
          aria-busy={connection.opening || undefined}
          onClick={() => void openTemplate()}
        >
          {t(
            connection.opening
              ? "sessionTemplate.opening"
              : "sessionTemplate.open",
          )}
        </Button>
      </div>
      {selected === "stm32" && (
        <div className="grid gap-1 border-t pt-3 text-sm">
          <p>{t("sessionTemplate.stm32Sample")}</p>
          <code>Boot OK</code>
        </div>
      )}
      {"project" in template && (
        <SampleProject
          key={template.project}
          project={template.project}
          exampleTcp={connection.exampleTcp}
          beforeReplace={beforeReplace}
        />
      )}
      {(selected === "at" || selected === "modbus") && (
        <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
          {selected === "at" ? (
            <AtTool initiallyExpanded />
          ) : (
            <ModbusServerTool
              key={JSON.stringify([session?.sessionId, session?.sessionEpoch])}
              initiallyExpanded
              access={matches ? modbusAccess : undefined}
            />
          )}
        </Suspense>
      )}
    </section>
  );
}
