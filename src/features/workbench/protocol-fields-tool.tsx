import type { WorkspaceChartBinding } from "@serial-workbench/contracts";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { useI18n } from "@/providers/i18n";
import type { FramingFrame } from "./framing-model";
import type { LiveFieldInput } from "./live-field-table";
import type { FramingInspection } from "./framing-anomalies-model";
import type { ModbusTransactionAccess } from "./modbus-transaction";
import { ModbusShortcut, type OpenModbus } from "./modbus-navigation";
import type { OperationInputReader } from "./operation-input";
import type { ProtocolDefinitionFileAccess } from "./protocol-definition-file";
import type {
  ChartSourceReveal,
  ChartSourceSelection,
} from "./stream-chart-selection";

const ProtocolFieldPreview = lazy(() => import("./protocol-field-preview"));
const FrameTemplateTool = lazy(() => import("./frame-template-tool"));
const CrcRecognitionTool = lazy(() => import("./crc-recognition-tool"));
const ModbusFrameTool = lazy(() => import("./modbus-frame-tool"));
const ModbusTraceTool = lazy(() => import("./modbus-trace-tool"));
const EscapedFrameTool = lazy(() => import("./escaped-frame-tool"));
const ProtocolCatalog = lazy(() => import("./protocol-catalog"));
const ChannelFrameTool = lazy(() => import("./channel-frame-tool"));
const MidiTool = lazy(() => import("./midi-tool"));
const NmeaTool = lazy(() => import("./nmea-tool"));
const AtTool = lazy(() => import("./at-tool"));

export function ProtocolToolGroup({
  children,
  live = false,
}: {
  children: ReactNode;
  live?: boolean;
}) {
  return (
    <div
      className={
        live
          ? "workbench-protocol-tools workbench-framing"
          : "workbench-protocol-tools"
      }
      onKeyDownCapture={(event) => {
        // 从目录跳到工具后，按住的回车不能再次折叠目标。
        if (
          event.target instanceof HTMLElement &&
          event.target.matches("summary")
        )
          guardActionEnter(event);
      }}
    >
      {children}
    </div>
  );
}

function ChannelPanel({
  protocol,
  frames,
}: {
  protocol: "dmx" | "sbus";
  frames: readonly FramingFrame[];
}) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState(false);
  return (
    <details
      data-protocol-tool={protocol}
      className="border-t pt-3"
      onToggle={(event) => {
        if (event.currentTarget.open) setLoaded(true);
      }}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t(`workbench.channels.${protocol}`)}
      </summary>
      {loaded && (
        <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
          <ChannelFrameTool protocol={protocol} frames={frames} />
        </Suspense>
      )}
    </details>
  );
}

export function ProtocolFieldsTool({
  frames,
  inspection,
  liveFields,
  workspaceChart,
  draftOperationId,
  readOperationInput,
  fileAccess,
  modbusTimeline,
  slaveAvailable,
  onOpenModbus,
  sourceSelection,
  onRevealSource,
}: {
  frames: readonly FramingFrame[];
  inspection?: FramingInspection;
  liveFields?: LiveFieldInput;
  workspaceChart?: WorkspaceChartBinding;
  draftOperationId?: string;
  readOperationInput?: OperationInputReader;
  fileAccess?: ProtocolDefinitionFileAccess;
  modbusTimeline?: ModbusTransactionAccess;
  slaveAvailable?: boolean;
  onOpenModbus?: OpenModbus;
  sourceSelection?: ChartSourceSelection;
  onRevealSource?: ChartSourceReveal;
}) {
  const { t } = useI18n();
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [loadedMidi, loadMidi] = useState(false);
  const [loadedEscapes, loadEscapes] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  return (
    <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
      <details
        onToggle={(event) => {
          if (event.currentTarget.open) setCatalogLoaded(true);
        }}
      >
        <summary className="cursor-pointer text-sm font-medium">
          {t("workbench.catalog.title")}
        </summary>
        {catalogLoaded && (
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <ProtocolCatalog
              onOpenModbus={onOpenModbus}
              access={{
                session: !!modbusTimeline,
                readOnly: !!modbusTimeline?.followOnly,
                raw: !!modbusTimeline?.feed?.sourceKey,
                master: !!modbusTimeline?.available,
                slave: !!slaveAvailable,
              }}
            />
          </Suspense>
        )}
      </details>
      <ProtocolFieldPreview
        draftOperationId={draftOperationId}
        readOperationInput={readOperationInput}
        frames={frames}
        workspaceChart={workspaceChart}
        fileAccess={fileAccess}
        inspection={inspection}
        liveFields={liveFields}
        sourceSelection={sourceSelection}
        onRevealSource={onRevealSource}
      />
      <FrameTemplateTool />
      <CrcRecognitionTool />
      <ModbusFrameTool />
      {modbusTimeline?.feed?.sourceKey && (
        <details
          className="rounded-md border p-3"
          data-protocol-tool="trace"
          key={modbusTimeline.feed.sourceKey}
          onToggle={(event) => setTraceOpen(event.currentTarget.open)}
        >
          <summary className="cursor-pointer text-sm font-medium">
            {t("workbench.trace.title")}
          </summary>
          {traceOpen && (
            <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
              <ModbusTraceTool
                source={{
                  items: modbusTimeline.feed.items,
                  target: modbusTimeline.target,
                  configurationRevision: modbusTimeline.configurationRevision,
                  instanceEpoch: modbusTimeline.feed.instanceEpoch,
                }}
              />
            </Suspense>
          )}
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        <ModbusShortcut tool="registers" onOpen={onOpenModbus} />
        <ModbusShortcut tool="server" onOpen={onOpenModbus} />
      </div>
      <details
        data-protocol-tool="escape"
        className="border-t pt-3"
        onToggle={(event) => {
          if (event.currentTarget.open) loadEscapes(true);
        }}
      >
        <summary className="cursor-pointer text-sm font-medium">
          {t("workbench.escape.title")}
        </summary>
        {loadedEscapes && (
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <EscapedFrameTool frames={frames} />
          </Suspense>
        )}
      </details>
      <details
        data-protocol-tool="midi"
        className="border-t pt-3"
        onToggle={(event) => {
          if (event.currentTarget.open) loadMidi(true);
        }}
      >
        <summary className="cursor-pointer text-sm font-medium">
          {t("workbench.midi.title")}
        </summary>
        {loadedMidi && (
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <MidiTool frames={frames} />
          </Suspense>
        )}
      </details>
      <ChannelPanel protocol="dmx" frames={frames} />
      <ChannelPanel protocol="sbus" frames={frames} />
      <NmeaTool />
      <AtTool />
    </Suspense>
  );
}
