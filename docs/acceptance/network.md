# 网络传输与系统身份验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[串口网络桥](#串口网络桥net-07) · [签名插件传输](#签名插件传输) · [UDP](#udpnet-02) · [WebSocket 设备](#websocket-设备net-03conn-12) · [WSS 服务器证书指纹](#wss-服务器证书指纹net-08)

[专用 CA 证书导入](#专用-ca-证书导入net-08) · [Windows 系统客户端身份](#windows-系统客户端身份net-08sec-05) · [macOS 系统客户端身份](#macos-系统客户端身份net-08sec-05) · [Linux 系统客户端身份](#linux-系统客户端身份net-08sec-05) · [系统身份回环](#系统身份回环net-08sec-05)

[工作台原生 WSS 证书与诊断](#工作台原生-wss-证书与诊断net-08) · [RFC 2217](#rfc-2217net-06)

## 串口网络桥（NET-07）

[#1737](https://github.com/YanChao001/serial-workbench/pull/1737) [受控监听复验](../../e2e/browser/serial-bridge.spec.ts)。按住启停时模拟外部停止、启动和更换监听地址。鼠标与空格松开后均无反向请求，焦点还在启停按钮，显示重新核对提示。仅有客户端加入时，原按压仍可停止当前监听一次。

按住启动后改地址、允许的 IP 或写入许可，均不提交。按住写入许可时改允许列表，松手后不勾选，焦点留在编辑框。重新授权后只启动一次，核对新地址、允许列表和写入标志。配置变化使已聚焦的许可失效时，焦点回到状态。

[#1644](https://github.com/YanChao001/serial-workbench/pull/1644) 区分当前消息会话只读、没有可写字节流与所选对端只读。对端暂不可写时保留名称并撤销确认，恢复可写后须重新勾选。展开期间换设备，菜单收起，焦点回到目标栏。原设备再出现也不自动选中。重选并确认前无启动请求，确认后仅提交一次指向指定对端的桥接请求。中文 420 像素与英文 1100 像素窗口下，监听故障和发送权限说明可同时完整查看。

[#1550](https://github.com/YanChao001/serial-workbench/pull/1550) 用[受控会话](../../src/features/workbench/serial-bridge-tool.test.tsx)核对发送许可。普通会话修订不影响已选范围。更改监听地址、允许的 IP、配置或会话可写性后重新确认，停止后地址保留，再次启动默认只读。定向撤权后保留两行地址，键盘焦点回到状态。停止结算中仅展示实际地址，不从草稿补出权限或客户端状态。

[浏览器实操](../../e2e/browser/serial-bridge.spec.ts)按住 Enter 启动或停止，按钮切换后焦点保留，每次只提交一次。已监听且允许列表为空时显示仅本机回环。查询失败后标明上次确认的目标，隐藏客户端和撤权操作，允许停止。恢复后重新显示已核实状态。消息会话双向转发需另行确认。

`lan-write` 专项运行 `dispatch::serial_bridge::tests::serial_bridge_tcp_clients_share_rx_and_use_host_write_arbitration`。隔离 Host 通过真实本机控制套接字启用桥接，两条独立 TCP 连接读回 Virtual Echo 的二进制 RX。核对两条连接不同的发送主体、独占租约持有人先写、释放后竞争写入执行、定向撤权时所选客户端仍能读，以及停止桥时队列中未执行写入的接纳与未知区间均为空。再经 IPv6 启用只读桥，核对网络输入不会产生写入，关闭串口结束监听。允许列表测试覆盖环回以外的显式授权与 IPv4 映射地址。

无头工作台覆盖英文深色宽窗与中文浅色窄窗。从连接工具菜单进入，核对未打开串口时的入口状态、键盘启停、对端地址与权限、启停后对话框和底栏的位置及关闭回焦。模拟状态查询失败，确认禁止启动、仍能停止。恢复为已停止时，提示和关闭按钮完整可见，关闭提示后焦点回到状态栏。物理验收使用采集端明确批准的 USB 串口回环和两台独立机器，核对原始收发、定向撤权、断线及停止后的实际端口回收。 [操作入口](../development.md#局域网共享)

2026-12-09，候选 `c05ca3ca` 在 Windows x64、Linux x64、macOS Apple Silicon 和 Intel 上通过定向验收。逐一核对七个 Host 用例、Host 严格 Clippy 和 CLI 编译收据。两条真实 TCP 连接分别收到同一会话的 RX，停止桥接时排队写入的已发送和未知区间均为空。IPv6 只读监听随会话关闭。Linux 的契约和 Tauri 绑定重新生成检查通过，生成输入与候选一致。无头 Chromium 在 1100 px 英文深色和 420 px 中文浅色窗口通过启停坐标及 Esc 回焦检查。物理双机、USB 串口回环和正式发行待验。 [四目标日志](https://github.com/YanChao001/serial-workbench/actions/runs/48202035784) · [绑定一致性](https://github.com/YanChao001/serial-workbench/actions/runs/48199788757/job/147948869739) · [交付 PR #336](https://github.com/YanChao001/serial-workbench/pull/336)

## 签名插件传输

[#1912](https://github.com/YanChao001/serial-workbench/pull/1912) 在受控对端按住连接，修改 [TCP 地址、UDP 广播接口、WebSocket 查询参数、RFC 2217 波特率、本地管道路径或通用插件参数](../../e2e/browser/plugin-transport.spec.ts)，另测 [MQTT 发布主题](../../e2e/browser/mqtt-transport.spec.ts)和 [BLE 串口选择](../../e2e/browser/ble-simulator.spec.ts)。松手时请求数不增加，焦点和新值保留在编辑处。重新确认后只提交新参数。

先按[签名运行时](./extensions.md#签名运行时与-sdk)准备固定 Node、设置 `SWB_NODE_RUNTIME_TEST_ROOT`。共用命令覆盖 TCP、UDP、WebSocket 和 RFC 2217 的签名 Host 与工作台。按需执行共用命令及下列协议专项。

```sh
pnpm plugin-sdk:fixture
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_transport_ -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/plugin-transport.spec.ts --workers=1
```

用例安装实际签名参考包，通过标准 Host IPC 对批准的插件设备执行打开、写入和关闭。独立本机 TCP 对端核对实际二进制字节，Raw 核对 Host 实例、会话代次和来源。未经授权的打开不能到达对端，撤销用户读取授权终止其 Raw 交付。显式关闭、重新打开的新会话代次和停用后的实际对端断开分别核对。故障用例单独签名测试包装，实际写入后在返回线路回执前退出所属 Node 进程。TCP 对端核对已到达的字节和关闭，Host 核对派发区间仍为 `unknown`、卸下设备目录条目并拒绝过期操作。四目标 CI 的原生运行时检查运行主动连接、侦听与进程退出三种用例。桌面参数输入、跨机适配和发行候选证据沿用各阶段的专项。

在同一原生传输测试集合中，`native_node_dynamic_transport_keeps_message_boundaries_in_raw_and_recording` 安装仅用于验收的签名消息插件。独立 UDP 回环对端发送 UTF-8 文本、零字节数据报和跨 16 KiB 的二进制消息。核对会话语义、原 Raw 字节、消息标识、偏移和录制读取。空消息有事件而不推进字节水位，部分写入结算为未知，输入结束更新实际会话状态。运行 `node --test scripts/node-message-transport.test.mjs` 核对私有线路上的等待、空消息、EOF、超限、未声明类型及传统字节流回执。WebSocket 与 UDP 产品提供方仍各自按协议验收。

工作台用例核对显式提交、失败保留输入及成功清理草稿。TCP 的参数校验和独立对端由签名 Host 用例核对。

`remote-serial` 专项在选定目标分别使用独立套接字复验三个协议。TCP 运行签名产品的两种角色和参考包侦听回归。RFC 2217 直接运行随包签名提供方的波特率应答、参数拒绝、线路回执、Raw 和停用回收。WebSocket 运行签名产品的两种角色、消息边界、正常断开和隔离 CA。协议脚本还检查 TCP 半关闭和取消、Telnet 帧分段及 WebSocket 帧上限。各目标的通过记录随 `remote-serial-*.log` 保存。 [专项入口](../testing.md#rust-与生成)

2026-12-09，候选 `69a31fa0` 在 Windows x64、Linux x64、macOS arm64 和 macOS x64 各通过 20 项协议检查、4 项原生 Host 测试和 Host 全目标严格 Clippy。每个目标都验证了随包 TCP、RFC 2217 和 WebSocket 的独立对端。RFC 2217 核对不同波特率的拒绝回执、已提交控制线超时后的未知结果、实际断线和下一代会话。结合已交付的工作台证据及独立 ser2net 互通，`CONN-12`、`NET-01`、`NET-03` 和 `NET-06` 的软件验收通过。 [四目标专项](https://github.com/YanChao001/serial-workbench/actions/runs/48191705629) · [ser2net 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48191246034/job/147919468120) · [交付 PR #334](https://github.com/YanChao001/serial-workbench/pull/334)

首轮 Intel macOS 的 WebSocket 取消用例在 TCP 返回 `ECONNRESET` 时提前报错。复验用例在收到 FIN 后结束测试对端的写入侧，收到重置时仍等待 `close`，并保留其他错误。Intel macOS 的定向协议日志复核为 20 项通过。物理串口服务器、两台设备之间的传输和正式发行继续取证。 [首轮 Intel 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48189741876/job/147914259001) · [Intel 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48191705629/job/147921088878)

TCP 参考包兼容原有的端口参数。添加 `role` 选择 `client` 或 `server`，可用 `host` 指定目标地址或要侦听的本机 IP。默认 `127.0.0.1`。侦听用例先核对未授权的请求未占用端口、无对端写入的回执无接纳或未知区间，再由独立对端核对双向二进制字节、Raw 会话代次、重开和停用。运行 `node --test scripts/reference-transport.test.mjs` 复验端口占用、取消打开和读取、不会接纳第二位对端以及先交付半关闭前已收到的字节。

首方 `swb.builtin.tcp` 0.1.1 与参考包共用 TCP 实现，归档摘要进入 Host 组件清单。隔离启动核对首次自动登记与同一 profile 重启。通过设备目录打开两种角色后，以独立 TCP 对端核对零字节、FF 和其他二进制字节及关闭。工作台 TCP 表单另以无头 Chromium 核对中英、明暗、宽窄、键盘、无效配置不提交、Host 拒绝保留草稿及唯一错误提示。

```sh
cargo test --locked -p serial-workbench-host --lib native_node_bundled_ -- --ignored --test-threads=1 --nocapture
node --test scripts/reference-transport.test.mjs scripts/components-build.test.mjs
```

重建包时以 esbuild 针对 Node 26 打包 `reference-transport/builtin.ts`，使用 `sign_builtin_tcp <编译入口> <32 字节版本种子文件> <新归档> swb.product <版本专用 key ID>`。收到验签结果后登记归档、入口、清单摘要与来源公钥。正式发行与跨设备收发继续按 T11 和 T14 验收。

### UDP（NET-02）

SDK、签名 Host 与工作台命令见[共用传输检查](#签名插件传输)。

首方 `swb.builtin.udp` 0.1.1 随 Host 登记。从工作台选择「UDP 数据报」，在连接表单选择地址族、模式、目标地址与端口。单播的本机地址和端口可留空，由系统绑定。IPv4 广播使用明确输入的限域广播地址，或选择本机接口 IP 后输入该网段的定向广播地址。组播用通配地址在目标端口入组，可填写独立本机端口。IPv4 组播接口填写本机 IPv4 地址，IPv6 填写数字接口索引。链路本地 IPv6 单播地址附 `%索引`。

```sh
node --test scripts/udp-transport.test.mjs scripts/components-build.test.mjs
cargo test --locked -p serial-workbench-host --lib native_node_bundled_protocol_registers_on_first_start_and_restart -- --ignored --nocapture
```

运行 `pnpm test:ui e2e/browser/plugin-transport.spec.ts --grep UDP --workers=1`。打开前核对本机绑定、目标和组播接口。单播与广播未指定本机端口时显示自动，组播默认使用目标端口，手动改端口后仅更新本机一侧。IPv6 组播首段应为四位且以 `ff` 开头，工作台对 `ff::1` 和 `ff1::1` 拒绝提交。Host 在打开内置 UDP 会话前按 IPv6 地址位校验组播目标。隔离接口联测从公开客户端提交 `ff::1`、`ff1::1`、`00ff::1` 和 `0FF1::1`，四次均应返回 `INVALID_ARGUMENT`，随后能用同一端口加入有效组。内置包 0.1.1 自身的文本前缀判断仍需在下次签名时同步修正。本机 Mac 的打开按钮应能读出本地网络设置路径和交付限制。模拟拒绝后检查原错误和端点仍在，解除拒绝后仅在手动重试时提交同一配置。Linux 表单不显示 Mac 指引。实际系统授权另验。

**交互复验。** [#1585](https://github.com/YanChao001/serial-workbench/pull/1585) 在[受控连接表单](../../e2e/browser/plugin-transport.spec.ts)核对以下场景。

- 从单播按住 Enter 打开模式列表，方向键移到广播，重复按键和组字空格都不选择。Esc 回到单播后，重新打开并单独按 Enter 才切到广播，零连接请求。
- 360 × 300 下填定向广播 `192.0.2.255` 和端口 `42000`。本机地址为空时聚焦该字段，零请求。填写 `192.0.2.21` 并回到目标地址，本机绑定、目标和提交按钮仍可见。明确打开仅提交一次。
- 420 像素中文深色窗内模拟限域广播连接被拒。原按钮仅显示约 5%，现错误和两项操作无需预先滚动便可见。端口改为 `42001` 后改回 `42000`，旧错误不再出现，仍只有一次请求。Esc 放弃后回焦连接栏。

独立 UDP 对端核对 IPv4、IPv6 单播收发和错误来源过滤、IPv4 定向回环广播及组播的显式接口。Windows 在回环接口 1 验证 IPv6 组播，其他平台在支持组播的隔离接口上设置 `SWB_UDP_IPV6_MULTICAST_INDEX` 后复验。通过实际签名 Host 分别打开 IPv4 和 IPv6 单播，核对拒绝未授权打开、对端实收、空数据报的事件水位、20,001 字节数据报的同 ID 分片、会话换代和关闭后端口回收。打开表示本机套接字就绪。写入成功表示本机套接字接纳单个数据报，对端收据单独核对。

`udp-interfaces` 定向专项选择隔离 runner 的双栈非回环接口。参考套接字与真实签名 Host 分别核对 IPv4 限域及定向广播、IPv4 与 IPv6 组播、双栈与链路本地单播。定向广播通过选择的本机地址发送并接收独立对端的单播应答，限域广播接收和组播使用对应地址族的通配地址。Host 专项检查不匹配的广播目的地址或无效接口索引会使打开失败，正确配置随后能使用同一端口。每个场景确认实际发送地址和端口、空报文与非空报文的独立 ID 及字节边界，以及关闭后的端口回收。结果见 `udp-interfaces-node.log` 和 `udp-interfaces-host.log`。

NET-02 已通过软件验收。[候选 `86d65f6b` 四目标专项](https://github.com/YanChao001/serial-workbench/actions/runs/50176581623)在 Windows x64、Linux x64 和 macOS 两种架构各通过九项参考用例与七种签名 Host 模式。四个非法 IPv6 组播目标均被拒绝，随后可用同一端口入组收发。单播的 20,001 字节报文分为两片，空报文单独记录。当时的三项工作台 UDP 用例通过，覆盖接口选择、广播草稿及模拟拒绝后的手动重试。

macOS 隔离虚拟以太网的限域广播会产生额外副本。[原生套接字对照](https://github.com/YanChao001/serial-workbench/actions/runs/48217241663)与签名 Host 各收到两条空报文、两条四字节报文。逐份核对独立 ID 和连续字节范围，不合并重复内容。Windows 和 Linux 各收到一条空报文和一条四字节报文。

macOS 专项在隔离 runner 建立测试专用虚拟以太网对和目的地址路由。普通账户编译测试，系统账户只运行指定的原生网络、签名 Host 和参考用例。结束后移除临时路由和网卡。托管 runner 的普通账户用例曾以系统服务和本机 SSH 启动，仍复现网络操作被系统拒绝。桌面包声明中英本地网络用途，权限交互按以下步骤单独验收。 [Apple 本地网络权限说明](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)

`macos-offline-installer` 在独立 runner 从实际 DMG 复制 `.app`，从包内 `Info.plist` 和 `zh-Hans.lproj/InfoPlist.strings` 核对两种用途说明，收据在 `install.log`。正式签名包的弹窗和权限行为用普通桌面账户复验。

2026-12-09，Apple Silicon 候选 `472a48da` 的离线 DMG 安装及随包参考用例通过。已下载 `install.log` 与 `source.txt`，核对从挂载映像复制的 `.app` 中英文与简体中文用途文本均与仓库一致。作业用 `--no-sign` 构建，普通桌面授权留在正式签名候选上复验。 [实际 DMG 证据](https://github.com/YanChao001/serial-workbench/actions/runs/48218746011)

1. 在有独立对端的 macOS 15 或更新系统中，使用干净的普通桌面账户或安装前的虚拟机快照。从 Finder 启动用 Apple 签发身份签名的候选 `.app`，在工作台实际发起本地 UDP 操作。核对系统弹窗显示应用名和当前语言的用途说明。中英各复验一次首次弹窗。
2. 拒绝后重试发送，核对独立对端没有收到数据，并记录工作台提示、写入终态和保留的连接配置。区分套接字已打开和对端已收到报文。
3. 在「系统设置 → 隐私与安全性 → 本地网络」允许该应用，再次打开原配置，核对单播、广播和组播的实际收发。重启桌面应用后复验权限保留。收据记录系统版本、架构、候选包、所选接口、应用提示和独立对端结果。

重建归档运行 `pnpm plugin-sdk:fixture`，将 `.cache/plugin-sdk/examples/reference-udp/builtin.js` 交给 `sign_builtin_udp <编译入口> <32 字节版本种子文件> <新归档> swb.product <版本专用 key ID>`。核对公钥、归档、编译入口与清单摘要，验证首次登记及同一 profile 重启。双机上复验实际网卡的限域及定向广播、IPv4 和 IPv6 组播、独立端口和选错接口时的反馈，然后记录适用平台与发行套件证据。

### WebSocket 设备（NET-03、CONN-12）

SDK、签名 Host 与工作台命令见[共用传输检查](#签名插件传输)。

工作台选「WebSocket 设备」打开连接窗。主动连接使用 `ws://` 或 `wss://` URL，侦听指定本机 IP、端口及握手路径。回环场景可以用独立浏览器作为对端，在连接窗填该页面的 HTTP 来源。每个侦听会话接纳一个对端。主机的配对页面继续通过原配对控制通道工作。两种角色分别保留二进制或 UTF-8 文本的发送类型。预览显示规范化后的地址和当前帧类型，查询参数简写成 `?…`。参数值可回到原输入框核对。

**连接表单。** [#1586](https://github.com/YanChao001/serial-workbench/pull/1586) 使用[受控请求](../../e2e/browser/plugin-transport.spec.ts)验证。

- 360 × 280 窗口填写带用户名的 URL，应回焦并拒绝提交。改用 `wss://DEVICE.example:443/test/../events?channel=sample`，预览显示 `wss://device.example/events?…` 和二进制，确认后仅一次请求，提交地址保留完整查询参数。
- 客户端填服务器指纹，切到监听后选 UTF-8 文本。原表单会同时改掉客户端发送类型。现在切回客户端仍是二进制，指纹保留。再回监听端确认路径、浏览器来源与文本类型，监听请求不夹带客户端字段。
- 中文窄窗模拟拒绝后，修改路径再改回，旧错误不再出现。保留两枚服务器指纹和所选 CA，按 Tab 依次到取消和连接，明确重试后才有第二次请求。另用模拟平台核对 Windows、macOS、Linux 客户端指纹和失败回显，不接触系统证书库。

```sh
node --test scripts/websocket-transport.test.mjs scripts/components-build.test.mjs
```

独立套接字验证消息分片、空消息、128 KiB 上限、错误路径和浏览器来源、取消握手、正常与异常断连以及再次绑定。独立 Chromium 用浏览器原生 WebSocket 和设备侦听互发文本及二进制。签名 Host 的双角色用例用独立 Rust WebSocket 对端，核对未授权打开被拒、实际线上的发送类型、Raw 数据与同消息标识、旧会话终态和端口回收。先准备固定 Node，再按签名启动用例核对首启、重启及准确归档。WSS 可用本机专用测试证书验证，默认信任配置拒绝未授权证书，仅将测试证书设为一轮隔离 Node 进程的额外信任根后验证文本交换。

首方 `swb.builtin.websocket` 归档由 `sign_builtin_websocket <编译入口> <32 字节版本种子文件> <新归档> swb.product <版本专用 key ID>` 生成，编译入口位于 `.cache/plugin-sdk/examples/reference-websocket/builtin.js`。归档内的 `third-party/ws.LICENSE` 对照锁定依赖随产品分发。独立设备与网络上的运行、客户证书及正式发行按相应专项继续验收。

### WSS 服务器证书指纹（NET-08）

从受信任的途径取得对端叶证书的 SHA-256 指纹。在 WebSocket 主动连接窗输入 `wss://` 地址和指纹，可用连续的 64 个十六进制字符或冒号分隔的 32 字节。轮换期间以逗号分隔两枚不同的指纹。对端换证后关闭原会话，用新指纹重新连接，然后复验只允许新证书。字段留空时采用现有信任链和主机名检查。

用固定 Node 运行 `node --test scripts/websocket-transport.test.mjs scripts/components-build.test.mjs`。独立回环 TLS 对端在同一地址轮换两张测试叶证书。核对不受信任、主机名不符、指纹不匹配和明文地址被拒，匹配时可交换字节。测试信任根只装入本次 Node 测试进程。用 `pnpm test:ui e2e/browser/plugin-transport.spec.ts --workers=1` 核对中英宽窄窗、错误聚焦、原输入保留、明文校验及提交的指纹。用 Windows 固定 Node 运行签名 Host 的 `native_node_dynamic_transport_opens_bundled_websocket_and_preserves_frames`，核对带指纹的明文请求在对端零连接，同时复验原有不带指纹的双角色收发。`node_packages::product::tests` 核对同 profile 从 0.1.0 升级时保留已启用、停用或主动卸载的决定。验证日志放在 `.cache/device-tls/`。

Windows 本机收据为 `.cache/device-tls/fixed-node.log`、`browser.log`、`windows-signed-websocket.log` 和 `windows-product-upgrade.log`。无头 Chromium 宽窄截图位于 `.cache/device-tls/ui/`。首方 0.1.1 归档 SHA-256 为 `de8a5591fb614dcf3c78d3ba9a3ee17ab3e1a0184ffd9f7c1a479df3c786550e`。严格 Clippy 在与 `main` 一致的 `node_backend/owner.rs` 报 `clippy::enum_variant_names`。临时忽略该项后 Host 和 `client_parity` 的 Clippy 通过，原始与定向日志均在同一证据目录。

合入候选以 `main@c9eb3f40` 为基线。14 项固定 Node、14 项无头 Chromium、8 项 TLS Host 库、8 项归档升级和两项签名 Host 专项通过。签名 IPC 核对明文地址带指纹、失去 CA 授权、CA 源变化和未获系统身份时的零新增连接，正向场景用独立对端核对 `00 FF` 与 Raw 文本回传。双向认证专项核对 CNG、会话关闭后换证、两个隔离 Host 的公开配置重建、录制导出和错误凭据在持久接纳前拒绝。当前首方 0.1.2 归档经复核，SHA-256 为 `e4243f80099b17d30f8120e1977157c7ad220935e59cfd114a8cf1cbf3cd4cbb`。从 `.cache/device-tls/main-sync-evidence-path.txt` 定位候选收据与日志。 [交付 PR #125](https://github.com/YanChao001/serial-workbench/pull/125)

### 专用 CA 证书导入（NET-08）

在本机桌面的 WSS 连接窗选择 PEM 或 DER CA 文件。可选择单张 DER 证书，或包含至多八张证书的 PEM 文件，文件上限为 32 KiB。选择后显示文件名，显式连接时才读取信任根。选用的 CA 仅用于此连接，常规证书链、主机名和已填指纹均须通过。清除文件重新连接时使用默认信任根。更换源文件内容后需要重新选择，旧引用应拒绝并保留连接草稿。

固定 Node 使用测试 CA 与独立回环 TLS 对端，核对选中 CA 时连接成立、未选时拒绝、叶证书无法充当 CA，以及下一次连接的默认信任未受影响。原生签名 Host 的 `native_node_dynamic_transport_opens_bundled_websocket_and_preserves_frames` 运行实际 `file.register`、Control IPC 与独立 TLS 对端。CA 内容不得进入普通连接参数，操作者必须具有选定文件的内容和元数据读取权限。分别复验无权限、撤权和修改源文件时的对端连接数，以及授权后准确收发。用 `pnpm bindings:check` 核对原生选择器契约，用无头传输用例核对中文窄窗选取、失败保留和明文地址聚焦。

本机签名 Host 的初始夹具回了 WebSocket 关闭帧，但仍持有 TLS 写端，复现了 `CONTROL_UNKNOWN`。夹具增加 TLS 关闭通知后，Host 主动关闭正常结算，两次复验均通过。`.cache/device-tls/` 保留 `ca-signed-websocket-before-tls-shutdown.log`、`ca-signed-websocket.log`、`ca-signed-websocket-retest.log`、`ca-input.log`、`ca-product-upgrade.log`、`ca-fixed-node.log`、`ca-browser.log`、`ca-keyboard.log` 和 `ca-bindings-check.log`。窄窗按 Tab 到达连接按钮，按 Enter 再次提交同一证书绑定。0.1.2 归档 SHA-256 为 `e4243f80099b17d30f8120e1977157c7ad220935e59cfd114a8cf1cbf3cd4cbb`。

隔离原生窗口、实际 TLS 对端、跨平台产品及正式发行按对应环境取证。 [Node.js 证书验证](https://nodejs.org/api/tls.html#tlscheckserveridentityhostname-cert)

### Windows 系统客户端身份（NET-08、SEC-05）

```sh
cargo test --locked --offline -j1 -p serial-workbench-host --lib device::websocket_tls
```

隔离夹具使用仅在内存打开的合成 PFX。通过公开指纹选择客户端叶证书，由 Windows CNG 完成 TLS 1.3 签名。回环服务端要求并校验客户端证书链，记下实际叶证书指纹，核对收到 `00 FF` 并返回 `ACK`。分别覆盖 ECDSA P-256、P-384、RSA-PSS，并确认三个密钥句柄都拒绝明文导出。夹具在握手之前关闭外层证书库句柄，验证签名器保有该证书上下文。 [Windows 临时证书库](https://learn.microsoft.com/en-us/windows/win32/api/wincrypt/nf-wincrypt-pfximportcertstore)

拒绝场景覆盖找不到指纹、服务端专用证书、服务端名称错误、证书解析后撤回授权，以及客户端未提供身份证书。名称错误时应在请求 CNG 签名之前拒绝。当前用户的个人证书库以只读方式检查不存在的指纹，测试身份留在隔离库。

Windows 本机四项定向测试通过，收据为 `.cache/device-tls/windows-client-identity.log` 和 `windows-client-identity-retest.log`。前期收据 `windows-client-identity-initial.log`、`windows-client-identity-cache.log` 和 `windows-client-identity-curves.log` 保留了临时 CNG 密钥获取和 Windows 对 EC 密钥的算法命名差异。最终复验沿用同一夹具。

Host 全 target 的严格 Clippy 命中与 `main` 一致的 `node_backend/owner.rs` 枚举命名告警。排除 `clippy::enum_variant_names` 后通过。收据为同目录的 `windows-client-identity-clippy.log` 和 `windows-client-identity-clippy-retest.log`。

在独立 Windows 环境给当前用户个人证书库配置可签名的 CNG 客户端证书。用公开叶证书 DER 取得 SHA-256。打开工作台的 WebSocket 主动连接窗，填写 `wss://` 端点和客户端证书指纹，按服务端信任配置选择专用 CA 或系统根。服务端须请求客户端证书，并按独立配置校验证书链。使用真实端点核对客户端指纹、Raw 收发和关闭回执。换证时关闭原连接并填写新指纹，移除旧证书后复验旧指纹。换机重建需要在目标机器重新配置证书和信任，导出与日志中应只出现公开引用。

本机自动化使用上述 Host 库命令，并沿用固定 Node 运行 `native_node_dynamic_transport_opens_bundled_websocket_and_preserves_frames`。产品 Host 通过正常 IPC 验证普通身份不能颁发使用授权、修改端点会失去授权、已授权但查不到系统证书时零新增对端连接。隔离内存证书库测试经同一 Windows WSS 后端收发实际 WebSocket 帧，核对 TX 范围、RX 消息分片及零长度消息、关闭、错误服务端指纹和未发出客户端挑战。后两种在 WebSocket 升级前拒绝。无头浏览器用 `pnpm test:ui e2e/browser/plugin-transport.spec.ts --workers=1` 核对本机 Windows 表单。真实原生窗口使用安装的系统证书、实际跨机重建、桌面诊断包和发行候选仍待独立取证。

Windows 本机 7 项定向 Host 测试、固定 Node 26.13.0 签名 IPC 专项和 12 项无头 Chromium 复验通过。后端实测发送 `00 FF`，接收文本 `ACK OK` 和空二进制消息。签名 IPC 的三类身份拒绝场景合计对端零新增连接。短窗核对了键盘提交，以及提交失败后错误和重试按钮同时可见。收据位于 `.cache/device-tls/` 的 `windows-wss-host-test.log`、`windows-wss-signed-ipc.log` 和 `windows-wss-browser-retest.log`，最终宽窄图在 `windows-wss-ui/`。

最终源码的常规 Host 库复验因 LLVM 内存不足中止。待前端构建完成，在同一命令增加 `--config profile.test.package.serial-workbench-host.debug=0` 后七项均通过，见 `windows-wss-host-retest.log` 与 `windows-wss-host-low-debug-retest.log`。Host 全 target Clippy 排除既有枚举告警后通过。Host 契约、Tauri 绑定、TypeScript 和桌面前端构建已核对，收据为 `windows-wss-host-clippy.log`、`windows-wss-contracts-check.log`、`windows-wss-bindings-check.log`、`windows-wss-typecheck-final.log` 和 `windows-wss-desktop-build-final.log`。

设置固定 Node 的 `SWB_NODE_RUNTIME_TEST_ROOT`，运行正向签名 IPC 专项。夹具使用两个隔离的 Host profile，沿用签名包注册、Control 授权、设备和 Raw 接口。客户端证书查询由 Windows 内存证书库提供。

```sh
cargo test --locked --offline -j1 --config profile.test.package.serial-workbench-host.debug=0 -p serial-workbench-host --lib signed_host_wss_identity_survives_rotation_with_public_receipts_and_export -- --ignored --nocapture
```

独立对端收到 `00 FF`，Host Raw 核对对应发送回执、文本和空二进制消息，封存录制后以正式动作导出 JSONL。证书换为 P-384 时，未关闭的 P-256 会话拒绝替换。关闭并移除旧证书后，旧指纹导致零新增对端连接，新指纹在同一端点实际建立第 2 代会话。第二个 Host 通过公开输入重建连接，拒绝原 Host 的 CA 引用。重新登记 CA 后，系统身份缺失仍导致零新增对端连接。为第二个 Host 配置内存证书后重新握手成功。

旧候选接受了误填在客户端指纹中的合成私钥标记，标记出现在隔离 SQLite 中。修复后，分别复验错误指纹、私钥字段和错误 CA 引用，三者均在接纳前拒绝，按请求编号查不到操作。关闭 Host 后核对 SQLite、公开连接输入和 JSONL 导出中的合成私钥、PFX 及测试密码标记。收据位于 `.cache/device-tls/` 的 `windows-wss-credential-admission-before.log`、`windows-wss-credential-admission-before-sqlite.log` 和 `windows-wss-credential-admission-after.log`。

同一候选的七项 TLS 库测试和原有签名 IPC 回归通过。回归核对普通 WebSocket 双角色、专用 CA 和系统身份拒绝，使用生产证书查找入口。收据为 `windows-wss-credential-lib.log` 和 `windows-wss-credential-signed-regression.log`。Host 全 target Clippy 排除既有枚举告警后通过，见 `windows-wss-credential-clippy.log`。

Windows 系统库回环可在独立 Windows 用户环境运行。从 [合成夹具](../../scripts/test-fixtures/device-websocket-windows-client.json)的 `identities.p256.pfx`、`identities.p384.pfx` 和 `identities.rsa.pfx` 解码测试 PFX。将 `$fixturePath` 设为解码后的文件路径，逐一导入，再运行[系统身份回环](#系统身份回环net-08sec-05)。测试密码为 `loopback-test-only`。PFX 包含共用中间证书，须保留以供 Host 构造客户端证书链。客户端系统证书库无需信任合成根证书。临时 PFX 和证书库随隔离环境清理。 [Certutil 导入参数](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/certutil#importpfx)

```powershell
certutil.exe -user -p loopback-test-only -csp 'Microsoft Software Key Storage Provider' -importPFX My $fixturePath 'NoExport,NoRoot'
```

本机查询 Windows 可选功能时系统要求管理员权限，且没有可执行的 Windows Sandbox 或 `.wsb` 文件关联。使用已安装身份的原生回环保留为独立 Windows 环境取证。

### macOS 系统客户端身份（NET-08、SEC-05）

在独立 macOS 用户环境，将测试客户端身份装入当前用户文件型钥匙串搜索列表，并允许候选 Host 在无交互下使用签名密钥。源证书的叶 DER SHA-256 即连接参数。复用 Windows 专项的回环对端、Raw、录制和两机重建步骤。分别核对 P-256、P-384、P-521 和 RSA-PSS 的握手与发送回执。增加已锁钥匙串、未获密钥访问、证书仅用于服务端、过期证书以及缺少客户端证书挑战的用例。拒绝时观察钥匙串提示窗、对端连接与 WebSocket 升级次数。默认系统信任和专用 CA 各连接一次，再替换服务端叶指纹复验拒绝。真机改用已签名的候选程序和分别配置身份的机器，记录证书轮换、公开配置导入和诊断包中有无私钥材料。 [Apple 钥匙串 API](https://developer.apple.com/documentation/Technotes/tn3137-on-mac-keychains)

本机通过 8 项 TLS 库测试和正向签名 Windows Host WebSocket 专项。合成证书解析核对 CA 标志、客户端用途、有效期和截短拒绝。13 项无头 Chromium 覆盖 Windows 和 macOS 用户代理下的宽窄窗对齐、WSS 指纹规范化、拒绝明文端点、保留草稿与键盘提交。TypeScript 检查通过。收据位于 `.cache/device-tls/` 的 `macos-shared-wss-windows.log`、`macos-shared-wss-windows-signed.log` 和 `macos-shared-wss-ui.log`。

Windows Host 库全量检查通过 298 项，82 项按测试标记跳过，见 `macos-shared-wss-host-lib.log`。Host 全 target Clippy 排除既有枚举命名告警后通过，见 `macos-shared-wss-clippy.log`。本轮修改的 TypeScript 和文档通过 ESLint、格式及需求账本检查。

Windows 上运行 `cargo check --locked --offline -j1 --target aarch64-apple-darwin -p serial-workbench-host` 时，Clang 在编译 `ring` 时报告缺少 Apple SDK 的 `TargetConditionals.h`，见 `macos-host-cross-check.log`。随后用 `.cache/device-tls/macos-identity-check/Cargo.toml` 引用产品的钥匙串认证与 DER 筛选模块，使用相同版本的 Security.framework 包装和 Rustls 类型。修正 FFI 的 Boolean 转换后局部类型检查与 Clippy 通过，见 `macos-identity-cross-retest.log` 和 `macos-identity-cross-clippy-retest.log`。完整 Host 目标构建、macOS 钥匙串访问及 TLS 握手、隔离原生窗口、实际跨机重建和正式发行仍待验。

本轮使用 Zig 0.15.2 的 Darwin C 头文件通过 `aarch64-apple-darwin` 的 Host 全 target 交叉 Clippy。交叉工具链设置沿用 Linux 专项，目标 C 编译器为 `zig cc -target aarch64-macos.14.0`，并指定 `MACOSX_DEPLOYMENT_TARGET=14.0`，收据为 `.cache/device-tls/macos-host-cross-clippy-zig.log`。原生链接、实际钥匙串及握手仍在待验范围。

### Linux 系统客户端身份（NET-08、SEC-05）

在独立 Linux 用户环境，通过系统 p11-kit 配置软件或硬件令牌提供方。用 `p11-kit list-modules` 核对模块及令牌已出现。令牌需要可公开查询的 X.509 证书对象，以及相同对象 ID 的签名私钥。所用密钥应支持会话级认证。需要软件 PIN 的令牌可在已解锁的当前用户 Secret Service 登记 PIN。令牌制造商、型号和序列号采用去除末尾填充空格的原值，证书指纹采用小写十六进制。以下命令在终端提示输入 PIN。 [p11-kit 模块配置](https://p11-glue.github.io/p11-glue/p11-kit/manual/pkcs11-conf.html) · [secret-tool 手册](https://manpages.debian.org/trixie/libsecret-tools/secret-tool.1.en.html)

```sh
secret-tool store --label="Serial Workbench PKCS#11 PIN" \
  application serial-workbench purpose pkcs11-pin \
  certificate-sha256 "$cert_sha256" token-manufacturer "$manufacturer" \
  token-model "$token_model" token-serial "$token_serial"
```

Linux 产品验收再验证硬件受保护认证、锁定或缺少 PIN 条目、插拔、令牌上两条并行连接、默认系统信任与专用 CA 切换及证书轮换。复用 [Windows 签名 Host 的场景](#windows-系统客户端身份net-08sec-05)，检查从公开配置跨机重建以及录制、诊断包与日志中的凭据边界。原生令牌、桌面与发行候选须按实际环境取证。

Windows 工作区使用 SHA-256 校验过的 Zig 0.15.2 提供 Linux C 工具链。将 `CC_x86_64_unknown_linux_gnu` 设为 `zig cc -target x86_64-linux-gnu.2.35`，归档器使用 LLVM，设置 `CRATE_CC_NO_DEFAULTS=1` 及目标 CFLAGS `-fPIC` 后运行 `cargo clippy --locked --offline -j1 --target x86_64-unknown-linux-gnu -p serial-workbench-host --all-targets -- -D warnings -A clippy::enum_variant_names`。静态检查通过，收据为 `.cache/device-tls/linux-pkcs11-host-clippy-final.log`。14 项无头 Chromium 通过，其中 Linux 工作台验证指纹字段、宽窄窗、拒绝明文端点、输入保留和键盘提交，见 `linux-pkcs11-ui.log`。

共享 TLS 代码在 Windows 复验通过 8 项库测试与两项固定 Node 的签名 Host 专项。正向用例对端实际收到 `00 FF`，日志记录第 2 代会话、重新配置后的第二 Host、公开引用和录制导出。不合法输入与测试私钥标记均未留在操作库。接纳回归复验普通 WebSocket 双角色、专用 CA、仅限本机 Control 发放授权、修改端点导致授权失效和缺少系统身份时对端零连接。收据位于 `.cache/device-tls/` 的 `linux-pkcs11-windows-tests.log`、`linux-pkcs11-windows-signed.log` 和 `linux-pkcs11-windows-admission.log`。

### 系统身份回环（NET-08、SEC-05）

在隔离用户环境装入 [合成测试身份](../../scripts/test-fixtures/device-websocket-windows-client.json)的 P-256、P-384 与 RSA 证书和对应密钥。Windows 使用当前用户的个人证书库，由 CNG 软件提供方持有密钥。Linux 令牌中的每对证书和密钥使用不同对象 ID。macOS 钥匙串应允许正在运行用例的进程签名。用例经真实平台适配器和共享 WSS 后端核对对端收到预期证书和 `00 FF`，以及 Host 收到文本分片、空消息并完成关闭。错误服务端指纹和未发客户端证书挑战均应在签名及 WebSocket 升级前拒绝。

```sh
cargo test --locked --offline -j1 -p serial-workbench-host --lib installed_system_identity_wss_exchanges_frames_and_releases_socket -- --ignored --nocapture
```

Windows 通过 8 项普通 TLS 库测试与固定 Node 签名 Host 回归。Host 测试首次在 LLVM 阶段内存不足，关闭增量构建并为 Host 设置 `debug=0` 和 `codegen-units=64` 后复验通过。收据位于 `.cache/device-tls/` 的 `tls-installed-fixture-windows.log`、`tls-installed-fixture-windows-retest.log` 和 `tls-installed-fixture-windows-signed.log`。Linux x86_64 与 macOS Apple arm64 的 Host 全目标交叉 Clippy 通过，收据为同目录的 `tls-installed-fixture-linux-clippy.log` 和 `tls-installed-fixture-macos-clippy.log`。其时使用系统已安装身份的回环仍待验。

里程碑候选选择完整四目标检查并开启 `device_tls_e2e`，在隔离托管 runner 上运行同一个库用例。Windows 使用当前用户 CNG 证书库。macOS 使用临时钥匙串，只授权当前候选的测试程序并在结束时恢复搜索列表。Linux 在独立 D-Bus 会话与临时用户目录中使用 p11-kit、SoftHSM 与 Secret Service，核对软件令牌 PIN 查找与真实 TLS 签名。每个目标保留候选 SHA、三种合成客户端证书的 WSS 帧收发与关闭结果、错误指纹及缺少证书挑战的拒绝记录。适用原生桌面、物理令牌、独立跨机和正式发行继续按上面的步骤验收。 [Apple 钥匙串命令](https://github.com/apple-oss-distributions/Security/blob/main/SecurityTool/macOS/security.c) · [p11-kit 用户配置](https://p11-glue.github.io/p11-glue/p11-kit/manual/pkcs11-conf.html)

候选 `c319a9f0` 的四目标运行通过。四份收据分别确认 P-256、P-384 和 RSA-PSS 已通过 TLS 1.3 双向认证，独立对端收到预期叶指纹与 `00 FF`，Host 收到文本分片、空消息并完成关闭。错误服务端指纹与服务端缺少客户端证书挑战均在签名前拒绝。Linux 使用实际 SoftHSM 令牌和 Secret Service，macOS 来自隔离文件型钥匙串，Windows 来自当前用户 CNG 证书库。四个平台的原生桌面基线与中断恢复均有同一候选收据。工作台的证书选源、握手及诊断导出的原生端到端场景继续取证。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/artifacts/15840741744) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/artifacts/15832257093) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/artifacts/15840682424) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/artifacts/15834986427) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/attempts/2) · [交付 PR #210](https://github.com/YanChao001/serial-workbench/pull/210)

同一候选的 Windows 固定 Node 签名 Host 另通过两项专项。换证回归覆盖公开连接引用、录制导出和第二个独立 Host 的引用重建。传输回归覆盖自定义 CA、默认信任拒绝及无授权时零连接。 [本机专项结果](https://github.com/YanChao001/serial-workbench/pull/210)

### 工作台原生 WSS 证书与诊断（NET-08）

完整四目标候选启用 `desktop_e2e` 与 `device_tls_e2e`。工作台从系统文件对话框导入专用 CA，先确认导入前拒绝连接，再验证旧新服务端指纹重叠时接受新证书、移除旧指纹后拒绝旧证书。独立 WSS 对端核对系统客户端证书、三次二进制收发和关闭。

原生保存对话框关闭后检查焦点归还，并逐字节比较落盘文件与当前预览。测试检查合成客户端 PFX、私钥文本与测试 PIN 未进入报告。验收制品保留报告字节数与 SHA-256 摘要。

候选 `c396990` 经四目标门禁通过，与 `main@77387d30` 的提交树一致。Windows 首轮签名终端回归在撤权后的重新启用阶段超时，第二轮原生桌面定向复验通过。Windows 收据取自第二轮，其余原生桌面和四目标系统身份收据沿用首轮。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/artifacts/15885269932) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/artifacts/15877838502) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/artifacts/15879681240) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/artifacts/15880266047) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/attempts/2) · [Windows 首轮](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/job/145286250592) · [交付 PR #212](https://github.com/YanChao001/serial-workbench/pull/212)

物理令牌在具备相应系统提供方的独立环境复验。先核对令牌及公开证书，再用令牌持有的私钥完成双向认证和实际收发，随后覆盖拔出、认证拒绝和恢复。记录平台、提供方、令牌型号、公开证书指纹、对端握手及帧收据。证据使用公开引用、状态码和摘要。

独立跨机复验仅转移公开配置。在目标机通过当地系统提供方重新选择客户端身份，核对缺少绑定时拒绝连接，重新绑定后完成实际握手与收发，报告仍通过脱敏检查。两端证据记录各自的 Host 实例、平台、公开指纹和收发摘要。

正式发行使用目标平台的最终安装候选，在隔离的支持系统实际安装，从已安装的工作台复验 CA 导入、双向认证、轮换与诊断导出。收据记录候选提交、签名范围、安装器摘要、系统版本和场景结果。 [安装与发行验收](./release.md#安装与发行验收)

### RFC 2217（NET-06）

SDK、签名 Host 与工作台命令见[共用传输检查](#签名插件传输)。

参考包 `reference.rfc2217` 使用独立设备贡献 `reference.rfc2217.transport`。通过已有插件参数入口指定 `host`、`port` 与整数 `baudRate`。默认 8N1、无流控，可显式提交 `dataBits`、`parity`、`stopBits`、`flowControl`、`dtr`、`rts`。停止位取字符串 `1`、`1.5`、`2`，1.5 适用于 5 数据位。选用硬件流控时由流控管理 RTS。 [RFC 2217](https://www.rfc-editor.org/rfc/rfc2217)

```sh
node --test scripts/rfc2217.test.mjs scripts/reference-transport.test.mjs
cargo run --locked -p serial-workbench-host --example sign_reference_rfc2217 -- .cache/plugin-sdk/examples/reference-rfc2217/main.js <32字节种子文件> <新归档> <可信来源ID> <keyID>
```

用独立本机对端验证七项串口设置、确认值不同、拒绝选项、取消、超时、Telnet 分段、控制通知隔离和流控暂停。签名 Host 场景请求 115200 波特率并由对端应答 9600，核对打开失败及实际断连。重新协商成功后核对线路上的八个 Telnet 字节和 Host Raw 中的七个原始字节，末尾验收撤权、重开和停用。

首方 `swb.builtin.rfc2217` 0.1.2 随 Host 登记。工作台从设备下拉选择「RFC 2217 远程串口」，输入远端地址、端口与波特率。展开线路设置以修改串口格式、流控和控制线。在实际宽窄窗口核对输入高度、字段对齐、短窗滚动、错误全文和焦点。选用硬件流控时，RTS 由对端流控接管，表单保留切换前的手动选项。Host 使用同次已确认的波特率、数据位、校验位、停止位和流控构建会话，调用方设置的本地等待和退避时间继续生效。签名场景故意提交不同的会话线路参数，通过 `session.get` 核对实际协商值。主按钮显示协商等待，失败保留草稿供重试。

**网关与线路确认。** [#1587](https://github.com/YanChao001/serial-workbench/pull/1587) 在[受控表单](../../e2e/browser/plugin-transport.spec.ts)核对。

- 远端地址填 `serial-gateway.local:2218`，端口另填 `2217`。原表单会同时提交两份端口。现在回焦地址，零请求。改为 `fe80::1%2`，预览显示 `[fe80::1%2]:2217`、波特率和 `8N1`。
- 选择 1.5 停止位，收起线路设置再提交。未切到 5 数据位时展开并回焦停止位。改成 5 数据位后预览显示 `5N1.5`。选 RTS/CTS 后保留 DTR，提交省略手动 RTS，会话控制区显示占用原因。
- 模拟请求 57600、对端回报 9600。只显示一条不一致提示。改为 9600 再改回 57600，旧错误不再出现，仍只有一次请求。360 × 300 中文短窗聚焦长网关地址，预览与连接按钮可见。手动重试后才出现第二次请求并显示新回报，取消放弃回到连接栏。

```sh
cargo test --locked -p serial-workbench-host --lib native_node_bundled_protocol_registers_on_first_start_and_restart -- --ignored --nocapture
node --test scripts/rfc2217.test.mjs scripts/reference-transport.test.mjs scripts/components-build.test.mjs
```

生成首方归档时以 esbuild 针对 Node 26 打包 `reference-rfc2217/builtin.ts`。使用 `sign_builtin_rfc2217 <编译入口> <32 字节版本种子文件> <新归档> swb.product <版本专用 key ID>`，登记并核对归档、入口、清单摘要和来源公钥。原生首启重启用例以实际归档摘要核对来源、激活状态和设备登记。

打开失败继续报告 `PLUGIN_TRANSPORT_OPEN_FAILED`。当前请求的终态可附带 `details.protocol = rfc2217`、`reason` 和具体 `field`。参数不符时提供 `requestedValue` 与 `reportedValue`。无效应答只保留可核验的请求值。工作台按字段显示可读值，例如波特率用 bit/s，流控和控制线复用已有名称。未识别的故障继续显示通用提示。

再次使用签名参考包场景。独立对端回报不同波特率和完全静默时，分别核对 `different_value` 与 `timeout` 终态、确切值和实际断连，再建立新会话核对 Raw。窄窗复验错误全文、重复提示、重试和还原焦点。

进入已打开连接的「控制线与回执」。在宽窗核对两组等高按钮同行，在窄窗核对 DTR 和 RTS 各自同排。等待时显示当前操作。若线路由硬件流控接管，保持该组禁用并显示原因。回执保留请求值、实际值和确认状态。

独立对端复验 DTR 请求置位但回报复位，以及 RTS 确认置位。发送 Raw 字节后再回复 DTR，检查 Host 的回执前 Raw 已推进。无权限的命令不得上网，流控暂停期间超时的待提交命令可明确结算未发送。发出后静默则观察未知终态、实际断连和新一代会话。用 `cargo test --locked -p serial-workbench-host --lib known_predecessor_upgrades_and_preserves_the_profile_decision` 复验 0.1.0 的启用、停用和卸载意图能正确迁移。

Linux 的 `linux-ser2net` 专项以随包签名的 RFC 2217 提供方连接独立 ser2net 进程。ser2net 直接打开内核 PTY。在本机回环先核对未经授权的请求不建立连接，随后核对 Host 与 PTY 均读到协商后的波特率。两端互发含 `00`、`FF`、CR 和 LF 的不同字节，校验发送回执与原始接收。关闭首代后检查对端套接字释放，以新波特率重开并核对代次，再结束 ser2net 检查 Host 检测到断开。物理串口服务器、跨机网络及正式发行分别取证。 [专项入口](../testing.md#rust-与生成) · [ser2net 配置](https://manpages.ubuntu.com/manpages/jammy/man5/ser2net.yaml.5.html)

2026-12-09，候选 `05230f2a` 在 Ubuntu 22.04 x64 通过 ser2net 4.3.4 专项。随包签名提供方 `0.1.1` 的两次会话分别将串口设置为 115200 和 38400 bit/s，Host 与 Linux `termios` 的读回一致。两代均通过含 `FF` 的独立双向收发。拒绝请求未建立连接，首代关闭释放连接，第二代在服务端退出后进入断开状态，侦听端口也已回收。同次通过参考 RFC 2217 的参数拒绝和控制线回执、随包 UDP 和 WebSocket，以及 Host 全目标严格 Clippy。`ser2net.log` 的 SHA-256 为 `fbffd4bf6fb12905fd479ccc7013ca87b38e153ad0882e245faf7250a2c52d1d`。 [实测作业](https://github.com/YanChao001/serial-workbench/actions/runs/48188486076/job/147909884046) · [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48188486076/artifacts/16230536610) · [交付 PR #333](https://github.com/YanChao001/serial-workbench/pull/333)
