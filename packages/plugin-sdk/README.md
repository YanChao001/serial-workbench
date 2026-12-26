# Node 插件 SDK

工作区私有包，采用 Apache-2.0。Node 后台通过 `import type` 从 `@serial-workbench/plugin-sdk/node` 导入类型，正式包无需加载 SDK 运行时代码。公共参数、结果和任务意图复用 [Rust 生成契约](../contracts/src/generated/types.ts)。

[本机脚本](#本机用户脚本) · [后台入口](#插件后台) · [子动作](#调用子动作) · [文件结果](#文件传输与结果) · [数据流](#原始流与派生流) · [连接](#连接与消息传输) · [验证示例](#验证示例)

[Node 扩展契约](../../docs/contracts/node-extension-v0.md)定义清单、来源和执行信任。专业设备和芯片适配由独立签名包提供，Host 持有文件、串口和任务。

签名串口配方从 SDK `"0.4"` 起可声明 `firmwarePaddingAlignment`。它必须是能整除擦除扇区的 2 至 4096 字节二次幂。Host 在用户确认的范围内以 `0xff` 补齐原始二进制的尾部，并在回执中保留原文件的长度和摘要。Arduino Due 的 BOSSA 参考包声明 256 字节对齐。 [参考清单](./examples/reference-bossac/manifest.json) · [配方契约](../../docs/contracts/node-extension-v0.md#外部工具与配方)

## 本机用户脚本

在桌面[打开 `virtual:echo`](../../README.md#不接硬件试收发)，再用「运行脚本」试下面的 TypeScript 模块。它会向当前会话发送 `00 FF`，运行前先确认选中虚拟设备。入口为默认导出函数，也支持 JavaScript。固定 Node 会在执行前擦除类型导入。

```ts
import type { TrustedScriptApi } from "@serial-workbench/plugin-sdk/node";

export default async function run({ serial, delay, log }: TrustedScriptApi) {
  const receipt = await serial.send(new Uint8Array([0, 255]));
  if (receipt.outcome !== "accepted") {
    throw new Error(`Serial write ended with ${receipt.outcome}`);
  }
  await delay(30);
  const page = await serial.read("1");
  log(`Read ${page.events.length} events`);
  return { operationId: receipt.operationId, nextEventSeq: page.nextEventSeq };
}
```

示例记录的是从序号 `1` 读到的事件数，其中可能有更早的收发。`delay(30)` 只延后读取，确认响应时还要核对 RX 方向和实际字节。

用 `await serial.followSession("1", hooks)` 跟随确认时的会话代次。`hooks` 与后台的 `SessionHooks` 相同，必须提供 `onError`。每个脚本同时只跟随一次。回调可以等待串口读写，连接、接收或发送回调可调用 `stop()`，本次回调返回后释放读取器。跟随结束后可以再次跟随。只消费真实事件，从中途开始不会补造连接。在工作台「运行脚本 → 会话事件」选择事件即可生成可编辑的 JS/TS 示例。

`serial.read` 从显式事件序号读取已授权会话的留存页。续页使用 `nextEventSeq`，并按真实缺口处理过期或换代。每次等待当前串口请求结束后再发起下一项。写入返回真实 TX 回执，任务不会自动重试。日志用 `log` 收集纯文本，函数返回可序列化 JSON。运行前核对目标会话和脚本 SHA-256，仅从明确的本机控制确认启动。 [脚本运行架构](../../docs/architecture.md#用户脚本运行auto-01)

## 插件后台

后台模块必须导出 `register(context)`，返回可异步执行的清理函数。处理器 ID、目标和权限先在正式 manifest 中声明，worker 文件随签名包提交；安装不会运行代码。下面假定 manifest 声明了相应动作、查询，包内含有 `dist/worker.mjs`。

```ts
import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";

export const register: NodeRegister = (context) => {
  let completedJobs = 0;

  context.queries.register("example.terminal.status", (query) => ({
    targetId: query.target.id,
    completedJobs,
  }));

  context.actions.register("example.terminal.compute", async (call, task) => {
    task.signal.throwIfAborted();
    task.progress.report({ completed: "0", total: "1", unit: "jobs" });
    const worker = context.workers.start("dist/worker.mjs");
    const { exitCode } = await worker.finished;
    if (exitCode !== 0) throw new Error("Worker did not finish the job");
    completedJobs += 1;
    task.progress.report({ completed: "1", total: "1", unit: "jobs" });
    return { targetId: call.target.id, completedJobs };
  });

  return async () => {
    // 等待插件自有资源的实际清理完成。
  };
};
```

worker 入口是包内普通 Node 模块。`finished` 等待实际退出，`terminate()` 无参数并返回同样的 `{ exitCode }`；动作内启动的 worker 随所属任务取消，注册和查询中的 worker 按包管理。`context.onDispose(cleanup)` 可追加清理函数，执行时按登记逆序等待。`actions.register`、`queries.register` 与 `parsers.register` 会同步选择其处理器 ID。`contributions.register` 接收完整生成的 `NodeContributionSelection`，其余贡献可在对应数组中选择。

协议解析器在签名清单的 `contributes.parsers` 中声明为会话动作，并通过 `context.parsers.register(id, handler)` 注册。处理器沿用 `NodeActionHandler` 与 `task.streams`，客户端从常规目录选择它，并按 Operation 和来源会话读取派生页。 [协议解析器契约](../../docs/contracts/node-extension-v0.md#协议解析器)

### 调用子动作

动作可通过当前任务提交子动作，SDK 持有递增子键并处理接纳回执；不要自行构造根请求或更换未知结果的身份。例如，已声明并获授权的处理器可调用另一个包的动作：

```ts
context.actions.register("example.terminal.forward", async (call, task) => {
  const child = await task.actions.invokeChild({
    actionId: "example.graph.compute",
    target: call.target,
    params: call.params,
  });
  const current = await task.operations.get({ operationId: child.operationId });
  return { childOperationId: child.operationId, state: current.state };
});
```

`invokeChild` 返回接纳状态，`operations.get` 返回当前 Operation，结果保留生成契约的 `kind/value` 结构。处理器返回后关闭新接纳，Host 等待已接纳子项结算。进度报告计数为十进制字符串，按实际完成工作递增；报告合并为最新快照。查询处理器只接收 `Query`，没有任务第二参数。

### 文件传输与结果

传后校验使用会话动作 `swb.builtin.file-protocol.verify-readback`，输入类型为 `TransferReadbackParams`。父任务在会话上声明 `metadata.read` 和 `content.read`，两个操作 ID 指向当前调用者的已确认 Kermit 发送和之后保存的设备回读。选择 `md5`、`sha256` 或 `crc32`。可选的 `swb.builtin.file-protocol.verify-readback-retry` 使用 `TransferReadbackRetryParams`，额外声明会话的 `device.modify`。只有用户明确确认设备等待接收且允许同名覆盖后，才传入原始的 `overwriteName`。

通过 `task.operations.get` 等子操作真实结算，调用方在 `operation.result.kind === "reference"` 时取 `operation.result.value.resultRef`，经 Raw `file.read` 获取 `TransferReadbackResult` 或 `TransferReadbackRetryResult`。调用及读报告都取决于当前会话和原文件授权。可参考[传后校验包](./examples/reference-transfer-verification/main.ts)的子动作接线。重传完成后另行接收设备的新副本进行二次比对。

[MicroPython 设备文件参考包](./examples/reference-device-files/manifest.json)通过同一会话的独占租约提供目录与读取动作。调用方先确定串口设备处于空白的普通 REPL，取得 `stream.cursor`，并在调用时提供当前代次、下一事件序号 `startEventSeq`、`idleConfirmed: true` 和设备内绝对路径。目录使用 `ordinal` 与 `limit`，按设备顺序返回下一页起点。读文件使用 `offset` 与 `length`，单次最多 4096 字节，结果包含 Base64 内容和续读标记。固件异常和控制台状态通过该次报告分别读取。

签名动作可以在 `outputSchema` 声明 `type: "string"`、`contentEncoding: "base64"` 和 `x-swb-file-result`。支持的媒体类型为 `image/svg+xml`、`image/png`、`text/csv` 及 `application/x-asam-mdf`。PNG 和 MDF4 需带对应格式的文件标识，CSV 采用 UTF-8，这三种格式解码后最多 64 KiB。处理器返回 Base64，Host 验证并将解码后的字节保存为结果文件。客户端通过引用终态的 `operation.result.value.resultRef` 和 `file.read` 获取同一份内容，读取仍需要来源权限。图表参考包的 `swb.reference.chart.exportSvg`、`swb.reference.chart.exportPng` 和 `swb.reference.chart.exportCsv` 均可在无窗口环境运行。

### 录制格式导出

参考 SQLite 插件在 manifest 声明格式，在处理器里用 `task.files.captureExport` 打开快照并读取记录。示例展示跨块拼接 JSON 行、分批写入暂存库，以及收到 `end` 后关闭文件并返回 `true` 交由 Host 发布。 [参考声明](./examples/reference-sqlite-log/manifest.json) · [处理器](./examples/reference-sqlite-log/main.ts) · [字段与授权契约](../../docs/contracts/node-extension-v0.md#录制格式导出)

### 原始流与派生流

动作处理器通过 `task.streams.read(params)` 分页读取 Host 留存的原始事件。参数和返回值分别沿用生成的 `StreamReadParams` 与 `StreamReadResult`。插件需声明会话上的 `content.read`，Host 同时校验当前调用者授权以及父任务的会话和代次范围。

```ts
const { sessionId, sessionEpoch } = call.target;
if (sessionId === undefined || sessionEpoch === undefined)
  throw new Error("This action requires a session");
const page = await task.streams.read({
  sessionId,
  sessionEpoch,
  startEventSeq: "1",
  maxEvents: "32",
  maxBytes: "262144",
});
```

后续页从 `page.nextEventSeq` 开始。`CURSOR_EXPIRED` 返回最早可读游标，解析状态须在缺口处重置。最多同时等待四个 Raw 请求，额度用完返回 `HOST_BUSY`。任务取消后停止等待，实际读取工作和页内存随 Host 结算释放。

后台动作也可以等待 `task.streams.followSession(params, hooks)`。参数沿用 `StreamReadParams`，同一任务一次只能跟随一个精确会话代次，占用四个 Raw 名额中的一个。SDK 按事件序号逐一等待回调。`onConnect` 只在所读历史中遇到实际打开边界时调用。`onReceive` 接收 RX 事件，`onSend` 接收带已接纳及不确定范围的 TX 结算。来源终态会在最后一批事件之后送达 `onDisconnect`。`onError` 接收来源缺口、留存游标过期、已丢失的 TX 结算证据或后端断连错误。解析器须在缺口时重置，留存过期则在回调完成后从 Host 安全游标接续。任务取消、权限失效或回调异常会停止跟随和释放读取器。跟随只观察事件。

需要等到首个匹配事件时，在 `onConnect`、`onReceive` 或 `onSend` 中调用第二参数的 `stop()`。回调完成、读取器释放后，后台动作可继续运行。下例收集首个 RX 的事件序号，遇到缺口时放弃本次等待，避免把缺口后的数据当作首个回包。

```ts
let received: string | undefined;
await task.streams.followSession(params, {
  onReceive(event, { stop }) {
    received = event.eventSeq;
    stop();
  },
  onError(issue) {
    throw new Error(issue.kind);
  },
});
```

会话可能先结束，此时 `received` 仍为空。再次跟随须明确指定起始序号，沿用原起点会重读留存事件。

从原始数据生成的值可用 `task.streams.publishDerived({ sources, quality, unit, value })` 发布。`sources` 记录同一会话代次的实际事件区间，可附方向和字节区间。Host 核对区间并填入本次执行的处理器版本和配置摘要。发布最多四个在途请求，独立于 Raw 读取。回执的 `operationId` 和 `position` 可用于定位已留存样本。客户端通过 `stream.derivedRead` 按自己的游标接续，仍需来源会话的 `content.read`。

包内 Web UI 可以从 `@serial-workbench/plugin-sdk/web` 调用 `connectReadOnlyView({ onSession, onBatch, onLocale, onError })`。壳交付本次打开操作所绑定的会话快照，以及带生成类型的 `RawBatch`。SDK 在 `onBatch` 完成后确认批次。快照与语言通知不阻塞批次确认。校验失败，或 `onSession`、`onLocale`、`onBatch`、`onPage` 抛错或返回被拒绝的 Promise 时，SDK 会先请求壳停止本页读取，再调用 `onError`。视图关闭后忽略晚到的异常。插件负责显示错误和清理自行安排的绘制等任务。页面卸载时释放消息端口。`view.close()` 仅关闭本地端口。要在保留页面的同时停止读取，调用同一入口导出的 `stopViewReading(view)`。它同时关闭本地端口并通知壳停止本页的独立读取，不关闭会话，也不取消后台任务。此方法同样适用于 `connectDerivedView`。返回值提供当前 `locale` 和打开时的 `dark`。可选的 `onLocale` 接收 `en` 或 `zh-CN`，用于重绘已打开视图的标签。旧壳或省略回调时，`locale` 使用打开时的值。语言变化与批次确认独立，设备数据应使用文本节点或相应的安全绘制接口。

声明 `feed: "derived"` 的视图使用 `connectDerivedView({ onSession, onPage, onLocale, onError })`。`onPage` 收到打开动作所发布的留存样本，第二个参数在游标跨越缺口时提供 `previousPosition` 和 `skippedThrough`。SDK 在回调完成后确认读页，订阅语言的方式与 Raw 视图相同。生命周期、授权和预算见 [Node 扩展合同](../../docs/contracts/node-extension-v0.md)。

### 连接与消息传输

连接扩展在 manifest 的 `contributes.transports` 声明设备目标及权限。后台使用 `context.transports.register(actionId, open)` 登记，`open({ params, signal })` 返回实际连接。Host 为连接管理会话代次、收发及 Raw 游标。处理器按 `maxBytes` 与 `waitMs` 拉取输入，空数组表示本次等待没有数据，`null` 表示输入结束。写入返回已确认接纳的连续前缀字节数。关闭函数应可重复调用，并等待底层资源实际关闭。[TCP 参考包](./examples/reference-transport/)支持连接或监听单个对端。

[本机管道参考包](./examples/reference-pipe/)只连接已有对端。加载后在工作台选择「本机管道」，输入 Host 所在计算机的端点，不需要填写 JSON 或串口参数。调用 `reference.pipe.transport` 时仅传 `endpoint`。Windows 填管道短名（如 `swb-demo`），最长 128 个字符，由插件添加本机管道前缀。Linux 和 macOS 填 Unix 域流套接字绝对路径（如 `/tmp/swb-demo/peer`），UTF-8 编码后 Linux 最长 107 字节，macOS 最长 103 字节。使用自己控制的对端。插件不创建监听器，也不删除对端文件。

在仓库根目录执行以下命令，可在不安装插件的情况下分别验证源码和独立入口。

```sh
node --test scripts/reference-pipe.test.mjs
pnpm plugin-sdk:pipe
node scripts/reference-pipe.test.mjs --bundle
```

将 `.cache/plugin-sdk/examples/reference-pipe/main.mjs` 放到[清单](./examples/reference-pipe/manifest.json)指定的 `dist/main.mjs`。`pnpm plugin-sdk:fixture` 也会生成这份独立入口。仅运行 `tsc` 生成的 `main.js` 仍引用其他模块，完整构建才会覆盖它。请使用上述 `.mjs` 入口，避免误取中间产物。组包时附上清单、LICENSE 和 NOTICE。传输提供器还需按[扩展契约](../../docs/contracts/node-extension-v0.md)完成受信签名。

连接可通过可选的 `lineControls` 声明确实支持的 DTR 和 RTS。 `lineControls.set({ line, value, waitMs, signal })` 在对端应答后返回确认的实际布尔值。能证明命令尚未提交时返回 `not_applied`。提交后失去应答时抛出错误，由插件确保旧连接的控制应答无法归给下一条命令。Host 继续管理控制权限、会话代次、读写与关闭。 [RFC 2217 参考包](./examples/reference-rfc2217/)

消息提供方实现 `TransportMessageConnection.readMessage`。新版 Host 按完整消息接收 `{ bytes, messageType }`，类型可取 `binary`、`text` 或 `datagram`。`maxBytes` 是单消息硬上限，文本使用有效 UTF-8。返回 `undefined` 表示等待内没有消息，`null` 表示输入结束。零字节消息仍返回对象。消息超过上限时抛出错误。

消息连接的 Raw 事件保留 Host 分配的消息标识、总长度、偏移和类型。写入一次提交一个完整消息。返回输入长度表示全部接纳，返回零表示未接纳，入口无法确认时抛出错误。取消与关闭沿用同一资源清理约定。

### 导出离线开发目录

在已安装锁定依赖的仓库根目录运行 `pnpm plugin-sdk:export ../swb-sdk`，目标目录必须尚不存在。将整个目录复制到同平台、同架构且有相同版本 Node.js 的电脑。进入目录，按[随附指南](./offline.md)创建和打包 BLE 模拟连接、分帧、终端、图表或主题。示例命令 `node scripts/create-sdk-plugin.mjs chart lab.demo.voltage "台架电压"` 创建独立项目并同步清单、注册名和视图引用。自建 BLE 项目附带 UART A、B 的通用连接参数。图表示例包含派生数据解析与只读视图，桌面 CSV、SVG、PNG 导出另受包身份限制。无需复制仓库、pnpm 缓存或 Rust 工具链。更换平台时在对应平台重新导出。

### 打包本地插件

从仓库根目录执行 `pnpm plugin-sdk:pack <暂存目录> <新包.zip> [附加文件...]`。暂存目录内按清单路径放好编译产物和许可文件。以下命令用 HTTP 推送示例生成可本地安装的 ZIP。

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-http-push/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/http-demo/dist/main.mjs
node -e "const {copyFileSync:copy}=require('node:fs');for(const f of ['LICENSE','NOTICE'])copy(f,'.cache/http-demo/'+f);copy('packages/plugin-sdk/examples/reference-http-push/manifest.json','.cache/http-demo/manifest.json')"
pnpm plugin-sdk:pack .cache/http-demo .cache/http-demo.zip
```

工具读取 `manifest.json`、后台入口、Web UI 入口、声明的许可、单文件依赖、平台资源与主题。HTML 引用的脚本、样式等需逐个追加，例如 `pnpm plugin-sdk:pack stage chart.zip ui/view.js ui/chart.css`。使用相对暂存目录的路径和 `/`，目录依赖请先打包为单文件。未列出的文件不会加入，链接和已有输出会被拒绝。

命令生成 `integrity.json` 并输出整个 ZIP 的 SHA-256。以本地来源安装后，在「信任此插件 → 核对归档 SHA-256」中粘贴该摘要，比对已安装归档并核对权限，再决定是否信任并启用。Host 仍会检查权限、清单语义与签名要求，本地包不能替代受信来源。

### 参考插件

[首方 UDP 传输](./examples/reference-udp/)用同一消息接口实现 IPv4、IPv6 单播和组播以及 IPv4 广播。示例展示按地址族绑定、限制接收队列、交付空数据报和等待套接字释放。 [UDP 专项验收](../../docs/acceptance/network.md#udpnet-02)

[首方 WebSocket 传输](./examples/reference-websocket/)实现设备客户端与单对端侦听，交付独立文本和二进制消息。示例使用固定消息预算与有界握手，等待套接字实际关闭。 [WebSocket 设备验收](../../docs/acceptance/network.md#websocket-设备net-03conn-12)

[串口监听参考包](./examples/reference-terminal/) 提供带精确会话代次的只读视图，显示已连接串口的收发数据。核对会话代次与设备后，可暂停显示以保留选区，后台仍在读取。「显示最新」切到缓冲末尾。「停止读取」会保留已收到的内容供复制，重新打开视图可继续读取。编译、签名与原生管理验证见[终端参考包验收](../../docs/acceptance/extensions.md#终端参考包验收)。

[图表参考包](./examples/reference-chart/) 的签名解析器从调用方选定的事件游标读取 LF 或 CRLF 结尾的 ASCII 电压值，要求游标从完整样本边界开始。默认从事件 1 采集 3 个样本。每条记录最多 64 字节，每个任务最多 128 个样本。发布使用实际 RX 事件区间和半开字节范围，带单位 `V`。遇到缺口、超长帧或无效值时停止任务，已发表的样本仍可按生产 Operation 读取。桌面视图绘制成功任务的留存样本。离线示例可暂停显示，按原始样本序号切换通道分组，缩放时显示实际范围。暂停期间后台仍可接收数据，恢复后显示最新窗口。当前随包 0.1.3 的样本表最多显示五位小数，微伏值可能显示为零。签名与验收见[图表参考包后台采样](../../docs/acceptance/extensions.md#图表参考包后台采样)。

[自动化参考包](./examples/reference-automation/) 在精确的会话代次依次发送最多八步。每步等待实际发送回执，再对照相应发送意图之后的 RX 字节。成功结果保留发送子动作和匹配的来源区间。应答不符、超时、来源变化、发送未确认或取消都会停止后续步骤。

可用 `rounds` 将同一序列执行一至八轮，默认一轮。两轮之间由当前任务的 worker 等待三秒，端口事务租约已释放。进度按全程完成的步骤计数。以 `executionMode: "independent"` 接纳后，发起客户端可以离开并重新附着查结果。显式取消会停止当前 worker 及剩余步骤。签名与验收见[自动化参考包后台应答](../../docs/acceptance/extensions.md#自动化参考包后台应答)。

[签名主题示例](./examples/reference-theme/)通过 `context.configuration.registerQuery` 登记 manifest 声明的配置查询，再选择主题 ID。资源 JSON 只提供 `accent` 的六位十六进制颜色。选择、保存、深浅配色和缺失时回退由工作台处理。验证签名、真实查询及撤权见[专项验收](../../docs/acceptance/desktop.md#签名主题)。

### SQLite 事件记录

[SQLite Rule Journal](./examples/reference-rule-sqlite/) 作为独立插件安装。先为 Host 准备专用可写目录，将 `SWB_RULE_SQLITE_DIR` 设为该目录的绝对路径后启动 Host。执行以下命令构建后台模块，按本地插件流程将产物作为 `dist/main.mjs`，随包提供清单、LICENSE 和 NOTICE。

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-rule-sqlite/main.ts --bundle --platform=node --target=node26 --format=esm --outfile=.cache/plugin-sdk/examples/reference-rule-sqlite/main.mjs
```

启用后在「规则触发」载入 SQLite 示例。监听动作 `swb.market.rule-sqlite.watch` 接受规则定义和接收游标，只能转交 `swb.market.rule-sqlite.append`。写入参数为 `{"label":"ALARM","value":72}`，标签最多 128 个字符，数值须有限。目录、文件名和 SQL 均不接受规则参数。首次写入创建 `rule-events.sqlite`。表 `rule_events` 记录 UTC 时间、标签、数值、Host、会话、代次、调用者和请求标识。新行返回 `inserted: true`，同请求重复写入返回 `inserted: false`。数据库由操作者保管，卸载插件不清除记录。

### Linux BLE UART

在仓库根目录安装锁定依赖，用 Node 26 运行 `pnpm plugin-sdk:bluez bluez-uart.zip`。输出文件须不存在。将 [BlueZ 插件](./examples/reference-bluez/)作为本地 ZIP 安装到 Linux Host。核对来源和命令打印的 SHA-256，确认执行信任并启用。这是未签名的可选包。启用后随 Host 注册，用户查询时才访问系统总线。

1. 在 Host 的蓝牙设置中连接外设，等待服务就绪。Host 需要能访问系统 D-Bus 上的 BlueZ。插件不扫描、配对或连接系统设备。
2. 在工作台「无线串口」选择 `BLE UART · swb.market.bluez-uart`，打开参数窗口，点「选择 UART 服务」。查询需要 `metadata.read`。目录仅显示已连接、服务解析完成并且同一服务支持通知和写入的设备。
3. 按适配器和设备地址区分同名外设，再选择服务、通知特征、写入特征和模式。打开需要 `device.modify`。按外设协议选择写入方式，无响应写入不能证明设备已处理数据。
4. 同一插件一次打开一台外设。关闭会话会释放订阅，系统蓝牙连接仍由操作者管理。两分钟未打开、断开、服务变化或重新连接后，点「刷新服务」重新选择。发送结果不明时先核对对端，插件不自动补发。

协议依据见 [BlueZ 设备状态](https://bluez.readthedocs.io/en/latest/device-api/)和 [GATT 接口](https://bluez.readthedocs.io/en/latest/gatt-api/)。当前验证范围见[无线串口验收](../../docs/acceptance/connections.md#linux-ble-uartbluez)。

### MQTT 发布订阅

[MQTT](./examples/reference-mqtt/) 使用 MQTT 3.1.1。运行 `node scripts/build-mqtt-transport.mjs`，从本地安装 `.cache/plugin-sdk/examples/reference-mqtt/mqtt.zip`。启动 Host 前将 `SWB_MQTT_URL` 设为指定的 `mqtts://主机:端口` 或本机测试地址（如 `mqtt://127.0.0.1:1883`）。打开 MQTT 连接，填入相同地址，分别订阅和发布到不同主题，例如 `line/1/rx` 与 `line/1/tx`。选择 QoS 0–2。插件 0.2.0 起可勾选「忽略订阅时的保留消息」（`ignoreRetained: true`），跳过服务器在订阅时下发的保留值。0.2.1 起，忽略的旧值不再触发接收队列的大小限制。默认接收保留值。实际接收的每条消息仍限 128 KiB。过滤依据为投递的 RETAIN 标记，不按内容去重，也不能阻止实时消息回环。可选遗嘱需另设主题，内容会发给订阅者，勿填口令。传输不自动重连、补发或转发其他会话。

**可选来源标记（0.3.0）。** 仅在对端支持时设置 `originTag: true`。数据主题的每条消息以 `53 57 42 01`（十六进制）和 16 字节随机连接标识开头，随后是最多 128 KiB 的原始正文。每次打开重新生成标识。原样中继应保留前缀，对端自己的消息使用自己的标识。接收时忽略本连接标识，其他消息去头后逐条交付。缺少完整头或版本不符会断开连接。独立遗嘱主题仍用原文。标记不用于认证，不能识别重新封装的回送或旧连接的保留消息。

**Host 账号认证（0.4.0）。** 在本机准备 `broker.json`，仅包含 `{"url":"mqtts://broker.example:8883","username":"sensor","name":"line1"}`，将示例替换为实际地址、账号与引用名。由受信任的本机程序将单行密码通过标准输入管道送入下面的命令并关闭管道。密码为 1–256 字节，空格保留。不要把密码放进文件、URL、环境变量或命令行。

```text
serial-workbench-cli mqtt-credential --profile <本机目录> --params-json broker.json
```

启动同一配置目录的 Host 前，设置 `SWB_MQTT_URL`、`SWB_MQTT_USERNAME` 和 `SWB_MQTT_AUTH_REF`，分别对应文件中的 url、username 和 name。打开时勾选「使用 Host 账号认证」（`hostAuth: true`）。该账号供已获准打开 MQTT 设备的客户端使用，请在代理上限制可用主题。更换密码请使用新引用名，旧项按系统凭据管理流程移除。恢复匿名模式时移除账号和引用变量，重启 Host 并取消勾选。

匿名 MQTTS 默认使用 Node 的受信根，Host 认证使用系统信任。私有服务器可在启动 Host 前将 `SWB_MQTT_CA_DER_BASE64` 设为一张 CA 公共证书的 DER 单行标准 Base64（解码后最多 32 KiB），仅该插件的指定服务器改用这张 CA，仍校验主机名。更改后重启 Host。勿填私钥、服务器叶证书或 PEM 文本。使用明文环回时须取消此变量。

npm 开发依赖 mqtt 5.18.0 与 Aedes 2.1.0 均为 MIT，前者随可选插件打包并附依赖许可，后者仅用于[本机测试](../../docs/acceptance/lan.md#mqtt-发布订阅net-04)。Node 26 构建的本地包约 175 KiB，默认应用不加载。接收队列最多 256 条、合计 1 MiB，单条最多 128 KiB，超限断开。

### HTTP 单批推送

[HTTP Push](./examples/reference-http-push/) 预览需要会话 `content.read`。提交还需要本机操作者为客户端授予 `http.push`。目标 `kind` 为 `swb.market.http-push:receiver`，保留来源的 `hostId`、`sessionId`、`sessionEpoch`，`id` 为完整规范 URL 的 UTF-8 字节的 SHA-256 小写十六进制。已有读取授权的客户端也需要[单独授权发送](../../docs/acceptance/lan.md#单批-http-推送net-05)。

**私有 HTTPS 接收端（0.8.0）。** 支持[指定单张私有 CA](../../docs/acceptance/lan.md#单批-http-推送net-05)。`SWB_HTTP_PUSH_CA_DER_BASE64` 仅供启动 Host 时配置，匿名和 Bearer 模式均适用。启用后只信该 CA，保留主机名校验，不修改系统信任。配置错误时停止，旧版插件无法使用此设置。

**HTTPS Bearer 认证（0.7.0）。** 先按[本机接收端配置](../../docs/acceptance/lan.md#单批-http-推送net-05)保存凭据，再用相同的 `SWB_HTTP_PUSH_URL` 和非秘密引用名 `SWB_HTTP_PUSH_AUTH_REF` 启动 Host。预览结果为 `preview` 时，核对 `authMode: "host_bearer"`，确认后把它和 `batch` 一起传入 POST。任一缺失都会拒绝提交。处理器通过 `task.httpPush.post(batch)` 请求 Host 代发。接口仅供已绑定的 HTTP Push 动作使用，不接收地址、请求头或任意正文。没有该接口时应升级 Host，禁止改用匿名请求。

从 0.6.1 起，完整的空报文也算一条 RX，`bytesBase64` 为空字符串，`byteStart` 与 `byteEnd` 相等。接收端按来源和事件序号区分连续空报文。预览可能返回 `byteCount: 0`，仍需按正常批次确认和提交。

`swb.market.http-push.preview` 接受 `{"url":"http://127.0.0.1:8765/rx","startEventSeq":"1"}`，只读指定会话的一页。若结果为 `preview`，将返回的 `batch` 原样加入相同参数，按需加 `retries` 后调用 `swb.market.http-push.post`。只有发送成功或本页没有 RX 事件才推进游标。仅匿名模式下，旧客户端省略 `batch` 时仍按调用时的页面发送，不能据此保证多次调用内容一致。

0.5.0 在可重试响应要求等待时返回 `failed` 和可选的 `retryAfterSeconds`。插件接受十进制秒数和标准 GMT 日期，遇到无法解析的等待值时停止重试并省略秒数。同一插件实例的所有会话共用这个期限。等待期间 `preview` 可返回 `retryAfterSeconds`，`post` 返回 `cooldown` 和剩余秒数，尝试次数为零。到期后需手动确认，插件不排队、不持久化期限。

0.3.0 的 POST 正文新增十进制字符串 `instanceEpoch`，参与正文摘要和 `Idempotency-Key`。接收端按 Host、实例、会话和会话代次区分来源。升级前先核对旧批次的送达情况，升级后重新预览，避免已送达的数据因摘要变化被重复处理。

运行 `pnpm exec tsc -p packages/plugin-sdk/tsconfig.fixture.json`，将 `.cache/plugin-sdk/examples/reference-http-push/` 下的 `main.js` 作为 `dist/main.mjs`，同目录保留 `endpoint.js`。清单与许可材料按市场包流程提供。见[作用域、输入和回执](../../docs/acceptance/lan.md#单批-http-推送net-05)。

### 离线固件符号

在工作区内从 `@serial-workbench/plugin-sdk/firmware-symbols` 导入纯字节解码器。构建 Node 插件时将它打入入口模块。此入口不读取路径，不连接设备，也不提供文件授权。

```ts
import { decodeFirmware } from "@serial-workbench/plugin-sdk/firmware-symbols";

export async function locate(elf: Uint8Array, archivedSha256: string) {
  const result = await decodeFirmware(elf, archivedSha256 + " 0x1014 0x1040");
  if ("error" in result) return result;
  return result.rows.map(({ address, symbol, source }) => ({
    address,
    functionName: symbol?.name,
    line: source?.line,
  }));
}
```

传入完整 ELF 的 `ArrayBuffer`、`Uint8Array`（含 Node Buffer 切片）或 `Blob`。可变输入按调用时的范围取快照。记录必须使用故障构建归档的摘要。核对失败时没有地址映射，行表不可读时函数符号仍可能有效。输入限制、样本与复验见[固件解码](../../docs/acceptance/firmware.md#离线固件解码diag-07)。

### Lua 和 Python 编解码

[Lua Codec](./examples/reference-lua-codec/) 使用 SDK `0.5` 的受管 Worker 消息端口。运行 `node scripts/build-lua-codec.mjs my-codec.lua my-codec.zip` 将可信源码打成未签名本地包。输出文件须是新路径。省略两个参数可构建[默认样本](./examples/reference-lua-codec/codec.lua)。自定义包沿用示例 ID，在独立配置中安装，修改后重新核对归档与执行信任。

**离线调试。** 在仓库根目录用与打包相同的解释器检查可信脚本。按顺序给出源码、方向、十六进制输入和逗号分隔的断点行号。调试不会安装包或连接设备。示例用传感器帧核对温度和电压。

```sh
node scripts/debug-lua-codec.mjs packages/plugin-sdk/examples/reference-lua-codec/sensor.lua decode a5011efbe40ca9 19,21
```

第 19 行暂停后，输入 `step` 进入校验函数，`next` 步过，`out` 返回调用者，`continue` 继续到下一断点或结束。第 21 行应有 `t=-1250`、`v=3300`。输入 `quit` 或关闭输入可在暂停时取消。断点只在执行到对应源码行时生效。连续运行 5 秒未暂停或结束，控制进程终止 worker。

每行输出一个 JSON 对象。`paused.frames` 按当前帧到调用者排列，最多 24 层，每层最多 24 个局部变量。二进制字符串显示前 64 字节十六进制和完整长度，表及函数仅显示类型。调试器不求值表达式。`result.hex` 为完整输出，取消仅返回 `cancelled`。输入、源码片段和变量可能含敏感内容，请用合成样本。

提供全局函数 `encode(bytes)` 与 `decode(frame)`，输入和返回值均为 Lua 二进制字符串。UTF-8 源码上限 64 KiB，构建时只检查语法。解释器为 Fengari 0.1.5，使用基础、string、table、math、utf8 库，移除 load、loadfile、dofile 和 print。每次调用新建状态，不提供文件、网络、串口、包加载或跨帧状态。仅使用可信脚本。

**MicroPython 断点和异常定位。** 在仓库根目录运行以下命令，检查末字节校验失败的合成帧。把最后的 `a8` 改为 `a9` 可核对正常结果。

```sh
node scripts/debug-python-codec.mjs packages/plugin-sdk/examples/reference-python-codec/sensor.py decode a5011efbe40ca8
```

使用与打包相同的 MicroPython WASM 和转换逻辑，仅运行可信脚本。返回 `exception` 时退出码为 1，`phase` 区分加载、调用和输出校验，`frames` 从出错位置向外显示最多 24 层脚本调用，每行截取前 240 个 UTF-16 代码单元。示例应指向 `decode` 第 26 行。输出校验器抛出的错误不归到用户代码行。成功时 `result.hex` 为完整字节。持续运行超过 5 秒会终止。诊断输出可能含源码和异常文本，不向 Host 发送。省略断点时直接执行原稿。

在十六进制输入后追加逗号分隔的行号进入交互调试。例如：

```sh
node scripts/debug-python-codec.mjs packages/plugin-sdk/examples/reference-python-codec/sensor.py decode a5011efbe40ca9 25,28
```

第 25 行暂停后，依次输入 `step` 进入校验、`next` 查看累加器、`out` 回到解码函数、`continue` 停在第 28 行查看温度与电压，再次 `continue` 输出结果。`quit` 或输入结束会取消任务。等候命令时暂停计时。

交互模式在普通顶层同步函数的独立语句前暂停。每帧显示最多 24 个参数及能确定已赋值的局部变量，二进制预览最多 64 字节。分支内新增名称只在分支内展示。请将函数体分行书写，避开 `_swb_` 前缀、装饰器、类、嵌套定义、生成器、异常捕获和动态作用域修改。只在本地可信源码上使用，调试结果可与无断点运行对照。

[Python Codec](./examples/reference-python-codec/) 使用 `node scripts/build-python-codec.mjs my-codec.py my-codec.zip` 打包，省略两个参数构建[默认样本](./examples/reference-python-codec/codec.py)。输出路径、信任、语法检查及源码大小限制同上。两个同名函数接收 `bytes`，返回 `bytes` 或 `bytearray`。每次调用启动独立的 MicroPython 1.29 WebAssembly 实例，离线运行。仅使用 MicroPython 支持的语法和模块，不依赖系统 CPython。解释器具有 JavaScript 桥接能力，Worker 不能隔离不可信脚本。

Host 动作 `swb.market.lua-codec.convert` 和 `swb.market.python-codec.convert` 接受 `direction` 和规范的 `bytesBase64`，输入输出各限 16 KiB。成功返回 `ok` 与结果，输入错误返回 `invalid`，执行失败、缺函数、返回类型错误或超长结果返回 `scriptError`，超过 1.5 秒则停止 Worker 并返回 `timeout`。任务取消按 Host 终态处理。见[安装与调用示例](../../docs/acceptance/protocols.md#脚本帧编解码proto-06)。

### ESP 回溯转换

[参考包](./examples/reference-esp-backtrace/)注册 Host 动作 `swb.market.esp-backtrace.convert`。输入 `elfSha256` 为原始构建的完整小写 SHA-256，`trace` 为一行 ESP-IDF 回溯。输出为按序的 `pc` 和 `sp` 字符串对及原摘要，不能完整解释时返回 `invalid`。不依赖工具或设备。运行 `pnpm plugin-sdk:fixture` 后以 `.cache/plugin-sdk/examples/reference-esp-backtrace/main.js` 为清单入口 `dist/main.mjs`。组包另含清单和许可材料，按市场流程交付。见[输入样本和验收](../../docs/acceptance/firmware.md#esp-回溯转换diag-07)。

## SCPI 仪器识别与 AT 状态回放

[SCPI Identity](./examples/reference-scpi-identity/) 是按需市场包。动作 `swb.market.scpi-identity.inspect` 在资源 Host 仅用会话 `content.read`。传入十进制字符串 `startEventSeq`（TX 回执）和 `configurationRevision`。最多读取 32 个事件、64 KiB，要求 `*IDN?` 与首个应答都用 LF 或 CRLF 结尾。应答含换行最多 512 字节，四个逗号分隔字段均为可打印 ASCII，去除两端空格后各为 1～128 字节。返回 `identified` 和字段及 RX 事件闭区间，无法识别时返回 `unavailable`。不发送命令。

0.2.0 新增 `swb.market.scpi-identity.measure`，输入与权限相同。按 [SCPI 直流测量命令](https://www.keysight.com/us/en/assets/9921-01870/miscellaneous/SCPI-99.pdf#page=799)识别独立的 `MEAS:VOLT:DC?` 和 `MEAS:CURR:DC?`，支持长名称和可选前导冒号。只取紧随其后的首行单个十进制或科学计数读数。结果为 `measured`，包含 `quantity`（`voltage` 或 `current`）、原精度字符串 `reading` 和 RX 事件范围。多值、附带单位、超过 48 个字符、下溢到零或绝对值达到 `9.9e37` 的结果返回 `unavailable`。

[AT 状态回放](./examples/reference-at-state/) 使用同样的只读权限和参数。动作 `swb.market.at-state.inspect` 读取至多 32 个事件、8 KiB 和 64 个非空应答行。仅处理文本应答，返回 `trace` 和逐行状态、代码与事件范围，无法归因时返回 `unavailable`。

```sh
node --test scripts/scpi-identity.test.mjs scripts/at-state.test.mjs
pnpm exec esbuild packages/plugin-sdk/examples/reference-scpi-identity/main.ts --bundle --platform=node --target=node26 --format=esm --outfile=.cache/plugin-sdk/examples/reference-scpi-identity/main.mjs
pnpm exec esbuild packages/plugin-sdk/examples/reference-at-state/main.ts --bundle --platform=node --target=node26 --format=esm --outfile=.cache/plugin-sdk/examples/reference-at-state/main.mjs
```

将产物作为 `dist/main.mjs`，随包提供清单、LICENSE 和 NOTICE，按市场包流程安装。见[诊断步骤](../../docs/acceptance/connections.md#设备信息来源diag-03)。

## UART 同步串测量

`pnpm plugin-sdk:fixture` 将[可选插件](./examples/reference-baud-sync/)打包到 `.cache/plugin-sdk/examples/reference-baud-sync/main.mjs`，对应清单入口 `dist/main.mjs`。动作 `swb.market.baud-sync.measure` 只读用户选定的波形文件，沿用 UART 波形输入，另传通道名 `channel` 和反相标记 `inverted`。见[测量与验收](../../docs/acceptance/connections.md#同步串波特率测量line-13)。

`swb.market.baud-sync.observe` 使用会话的 `content.read` 权限，接收配置回执的 `boundaryEventSeq` 和 `configurationRevision`，返回 `matched`、`insufficient` 或 `interrupted`。租约和改参由工作台管理，插件不持有写权限。

## BLE UART 模拟器

`pnpm plugin-sdk:fixture` 将 [模拟器](./examples/reference-ble-simulator/) 打包到 `.cache/plugin-sdk/examples/reference-ble-simulator/main.mjs`，对应清单入口 `dist/main.mjs`。它只提供内存回显，不使用本机蓝牙。目录和打开参数共用版本；修改固定服务时同步更新版本和工作台校验。请求写在同一次调用内逐片确认，无响应写批量排队。队列满或分片间取消时只返回已接纳的连续前缀。Host 将短写记为部分写入，不自动重发。每连接最多保留 128 条通知。见[验收步骤](../../docs/acceptance/connections.md#ble-uart-模拟net-12conn-13)。

## 验证示例

从仓库根目录运行 `pnpm plugin-sdk:fixture` 检查类型和误用约束，编译[验收示例](./examples/native-parity.ts)。[原生夹具](../../crates/host/tests/client_parity/node_plugins.rs)会替换占位 ID，把动作或查询入口导出为 `register`，再签名、安装并通过 CLI 和 MCP 调用。权限、重放和结果读取按[运行时验收](../../docs/acceptance/extensions.md#签名运行时与-sdk)验证。
