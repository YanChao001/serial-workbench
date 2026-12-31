import { SingleTokenInput } from "./single-token-input";
import {
  Children,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { XMODEM_FILE_MAX_BYTES } from "@serial-workbench/contracts";
import { WorkbenchFileField } from "./workbench-file-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Translate } from "@/i18n/translate";
import type { SelectedFileResource } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import {
  type FileProtocolProps,
  type FileProtocolMode,
  useFileProtocolTask,
  xmodemReceive,
  xmodemSend,
} from "./file-protocol-actions";
import {
  FileProtocolBlockSize,
  FileProtocolForm,
  FileProtocolDirection,
  type ProtocolDirection,
  type ProtocolBlockBytes,
} from "./file-protocol-controls";

// 定位和键盘选择只移动页签栏，翻看其它协议时保留表单、选择和焦点。
function revealMode(list: HTMLDivElement, tab: HTMLElement | null) {
  if (!tab || !list.clientWidth) return;
  const left = tab.offsetLeft;
  const right = left + tab.offsetWidth;
  if (left < list.scrollLeft) list.scrollLeft = left;
  else if (right > list.scrollLeft + list.clientWidth)
    list.scrollLeft = right - list.clientWidth;
}

// 整屏翻动可能把同一协议截在两屏边缘。让边缘跨页的标签在下一屏完整出现。
function pageModes(list: HTMLDivElement, left: boolean) {
  const width = list.clientWidth;
  const edge = list.scrollLeft + (left ? 0 : width);
  for (const tab of list.querySelectorAll<HTMLElement>('[role="tab"]')) {
    const start = tab.offsetLeft;
    const end = start + tab.offsetWidth;
    if (start < edge && end > edge && tab.offsetWidth < width) {
      // 边框与整数偏移取整相差一像素时，直接抵达端点。
      const next = left ? end - width : start;
      list.scrollLeft =
        next <= 1
          ? 0
          : next + width >= list.scrollWidth - 1
            ? list.scrollWidth
            : next;
      return;
    }
  }
  list.scrollLeft += left ? -width : width;
}

function TransferModeTabs({
  t,
  children,
}: {
  t: Translate;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState<"fit" | "left" | "right" | "middle">("fit");
  const count = Children.toArray(children).length;
  useLayoutEffect(() => {
    const list = ref.current;
    const rail = list?.parentElement;
    if (!list || !rail || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      // 按整栏宽度判断，避免收起按钮后再次溢出。
      const width = list.scrollWidth + list.offsetWidth - list.clientWidth;
      setEdge(
        width <= rail.clientWidth
          ? "fit"
          : list.scrollLeft <= 0.5
            ? "left"
            : list.scrollLeft + list.clientWidth >= list.scrollWidth - 0.5
              ? "right"
              : "middle",
      );
    };
    const observer = new ResizeObserver(() => {
      revealMode(
        list,
        list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'),
      );
      measure();
    });
    observer.observe(rail);
    observer.observe(list);
    for (const tab of list.children) observer.observe(tab);
    list.addEventListener("scroll", measure);
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", measure);
    };
  }, [count]);
  function scrollButton(side: "left" | "right") {
    if (edge === "fit") return null;
    const left = side === "left";
    const Icon = left ? ChevronLeft : ChevronRight;
    return (
      <WorkbenchIconButton
        label={t(
          left ? "workbench.xmodem.scrollLeft" : "workbench.xmodem.scrollRight",
        )}
        disabled={edge === side}
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const list = ref.current;
          if (list) pageModes(list, left);
        }}
      >
        <Icon aria-hidden="true" />
      </WorkbenchIconButton>
    );
  }
  return (
    <div className="flex min-w-0 shrink-0 items-center">
      {scrollButton("left")}
      <TabsList
        ref={ref}
        className="supports-[animation-timeline:scroll()]:scroll-fade-x [--scroll-fade-size:1rem] focus-within:[--scroll-fade-size:0px] [&>button]:px-1"
        style={{ flex: "1 1 0%", minWidth: 0 }}
        overflow="scroll"
        aria-label={t("workbench.xmodem.modes")}
        onFocusCapture={(event) => {
          if (event.target.getAttribute("role") === "tab")
            revealMode(event.currentTarget, event.target);
        }}
      >
        {children}
      </TabsList>
      {scrollButton("right")}
    </div>
  );
}

export function FileTransferModes({
  t,
  protocol,
  batch,
  resumable,
  kermit,
  readback,
  textFile,
  deviceFiles,
  firmware,
  initialMode = "raw",
  children,
}: {
  t: Translate;
  protocol?: ReactNode;
  batch?: ReactNode;
  resumable?: ReactNode;
  kermit?: ReactNode;
  readback?: ReactNode;
  textFile?: ReactNode;
  deviceFiles?: ReactNode;
  firmware?: ReactNode;
  initialMode?: "raw" | "deviceFiles" | "firmware" | FileProtocolMode;
  children: ReactNode;
}) {
  const modes = {
    xmodem: protocol,
    ymodem: batch,
    zmodem: resumable,
    kermit,
    readback,
    ascii: textFile,
    deviceFiles,
    firmware,
  };
  if (!Object.values(modes).some(Boolean)) return children;
  return (
    <Tabs
      className="h-full"
      defaultValue={
        initialMode !== "raw" && modes[initialMode] ? initialMode : "raw"
      }
    >
      <TransferModeTabs t={t}>
        <TabsTrigger value="raw">{t("workbench.xmodem.raw")}</TabsTrigger>
        {protocol && <TabsTrigger value="xmodem">XMODEM</TabsTrigger>}
        {batch && <TabsTrigger value="ymodem">YMODEM</TabsTrigger>}
        {resumable && <TabsTrigger value="zmodem">ZMODEM</TabsTrigger>}
        {readback && (
          <TabsTrigger value="readback">
            {t("workbench.readback.tab")}
          </TabsTrigger>
        )}
        {kermit && <TabsTrigger value="kermit">Kermit</TabsTrigger>}
        {textFile && <TabsTrigger value="ascii">ASCII</TabsTrigger>}
        {deviceFiles && (
          <TabsTrigger value="deviceFiles">
            {t("workbench.deviceFiles.tab")}
          </TabsTrigger>
        )}
        {firmware && (
          <TabsTrigger value="firmware">
            {t("workbench.firmware.tab")}
          </TabsTrigger>
        )}
      </TransferModeTabs>
      <TabsContent
        value="raw"
        forceMount
        className="min-h-0 data-[state=inactive]:hidden"
      >
        {children}
      </TabsContent>
      {protocol && (
        <TabsContent
          value="xmodem"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {protocol}
        </TabsContent>
      )}
      {batch && (
        <TabsContent
          value="ymodem"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {batch}
        </TabsContent>
      )}
      {resumable && (
        <TabsContent
          value="zmodem"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {resumable}
        </TabsContent>
      )}
      {readback && (
        <TabsContent
          value="readback"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {readback}
        </TabsContent>
      )}
      {kermit && (
        <TabsContent
          value="kermit"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {kermit}
        </TabsContent>
      )}
      {textFile && (
        <TabsContent
          value="ascii"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {textFile}
        </TabsContent>
      )}
      {firmware && (
        <TabsContent value="firmware" className="min-h-0">
          {firmware}
        </TabsContent>
      )}
      {deviceFiles && (
        <TabsContent
          value="deviceFiles"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {deviceFiles}
        </TabsContent>
      )}
    </Tabs>
  );
}

export function XmodemTransfer(props: FileProtocolProps) {
  const { t, target } = props;
  const id = useId();
  const [direction, setDirection] = useState<ProtocolDirection>("send");
  const [blockBytes, setBlockBytes] = useState<ProtocolBlockBytes>("1024");
  const [expected, setExpected] = useState("");
  const [file, setFile] = useState<SelectedFileResource>();
  const task = useFileProtocolTask(props, "xmodem");
  const { busy } = task;
  const sending = direction === "send";
  const maxBytes = BigInt(XMODEM_FILE_MAX_BYTES);
  const length = parseU64(expected);
  const invalidLength =
    !sending && expected !== "" && (length === undefined || length > maxBytes);
  const tooLarge =
    sending && file && (parseU64(file.length) ?? maxBytes + 1n) > maxBytes;
  const startLabel = t(
    sending ? "workbench.xmodem.startSend" : "workbench.xmodem.startReceive",
  );

  function start() {
    if (!target || !file || busy || invalidLength || tooLarge) return;
    task.start(
      sending ? xmodemSend : xmodemReceive,
      sending
        ? { sourceRef: file.reference, blockBytes }
        : {
            targetRef: file.reference,
            maximumBytes: String(XMODEM_FILE_MAX_BYTES),
            ...(length === undefined ? {} : { expectedBytes: String(length) }),
          },
    );
  }

  return (
    <FileProtocolForm
      props={props}
      task={task}
      label={startLabel}
      parameters={[direction, blockBytes, expected]}
      onStart={start}
      disabled={busy || !file || !!invalidLength || !!tooLarge}
    >
      <FileProtocolDirection
        t={t}
        value={direction}
        disabled={busy}
        onChange={(value) => {
          setDirection(value);
          setFile(undefined);
        }}
      />
      <WorkbenchFileField
        label={t(
          sending ? "workbench.tools.source" : "workbench.xmodem.destination",
        )}
        actionLabel={t(
          sending
            ? "workbench.tools.selectSource"
            : "workbench.xmodem.pickDestination",
        )}
        filename={file?.name}
        ariaDisabled={busy}
        onChoose={(event) =>
          task.chooseFile(
            sending ? "source" : "protocolTarget",
            event.currentTarget,
            setFile,
          )
        }
      />
      {tooLarge && <p role="status">{t("workbench.xmodem.fileTooLarge")}</p>}
      {sending ? (
        <FileProtocolBlockSize
          t={t}
          value={blockBytes}
          disabled={busy}
          onChange={setBlockBytes}
        />
      ) : (
        <div className="workbench-form-row">
          <label htmlFor={id + "-length"} className="text-balance">
            {t("workbench.xmodem.expectedBytes")}
          </label>
          <div className="grid min-w-0 gap-1">
            <SingleTokenInput
              id={id + "-length"}
              inputMode="numeric"
              value={expected}
              disabled={busy}
              aria-invalid={invalidLength}
              aria-describedby={id + "-hint"}
              onValueChange={setExpected}
            />
            <p
              id={id + "-hint"}
              className={
                invalidLength ? "text-destructive wrap-anywhere" : undefined
              }
            >
              {invalidLength
                ? t("workbench.xmodem.invalidLength", {
                    max: XMODEM_FILE_MAX_BYTES,
                  })
                : t("workbench.xmodem.padding")}
            </p>
          </div>
        </div>
      )}
    </FileProtocolForm>
  );
}
