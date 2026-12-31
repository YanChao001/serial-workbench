# 浏览器配对与局域网验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[MQTT 发布订阅](#mqtt-发布订阅net-04) · [单批 HTTP 推送](#单批-http-推送net-05) · [配对浏览器与 LAN](#配对浏览器与-lan) · [配对浏览器](#配对浏览器) · [真实配对工作台专项](#真实配对工作台专项) · [双 Host](#双-host) · [IPv6 链路本地地址](#ipv6-链路本地地址net-09)

[多客户端写入仲裁](#多客户端写入仲裁net-11) · [固定版本录制共享](#固定版本录制共享) · [从 A 发起 B 端录制](#从-a-发起-b-端录制) · [LAN 远端完整回放](#lan-远端完整回放) · [LAN 同样本字段与图表](#lan-同样本字段与图表)

[LAN 签名分帧与独立定时发送](#lan-签名分帧与独立定时发送) · [COM5 实机封存录制与 LAN 回放](#com5-实机封存录制与-lan-回放) · [LAN MCP 断线恢复与串口回环](#lan-mcp-断线恢复与串口回环) · [LAN 慢读者的 Raw 缺口](#lan-慢读者的-raw-缺口) · [LAN 文件发送](#lan-文件发送)

[本机接管](#本机接管)

## MQTT 发布订阅（NET-04）

**软件验收通过。** [四目标账号中继](https://github.com/YanChao001/serial-workbench/actions/runs/50581747417)与[共享 CA 校验复验](https://github.com/YanChao001/serial-workbench/actions/runs/50583542942)覆盖 Windows x64、Linux x64 和两种架构的 macOS。Aedes 只监听随机 IPv4 环回端口，使用合成账号，未连接真实设备或云服务。

- [Host 账号认证](../../packages/plugin-sdk/README.md)使用 `node scripts/test-mqtt-auth.mjs` 联测。真实适配器在本机线路发送一次性票据，Rust 测试注入合成账号，Aedes 只在 TLS 连接收到该账号。核对 QoS 2 订阅、双向二进制消息、正常断开不发布遗嘱、连接释放。在 TLS 完成后、发送账号前撤权，代理认证次数应为零。另用 `node_backend::mqtt::` 和 `device::plugin_transport::tests::` 核对握手中途断开、越界帧、换主题、重复 CONNECT、关闭收据及关闭后禁止新发布。测试不读取系统密码。使用专用账号时，另验 CLI 入库、重启、换 Host 或用户名拒绝、实际代理 ACL、失败恢复与重装。
- `node --test scripts/mqtt-transport.test.mjs` 核对未受信证书、错误主机名、仅连接内生效的私有 CA、地址与主题限制、QoS 0/1/2、异常断链遗嘱、读取消及 128 KiB 边界。设置遗嘱后，在代理已接受连接时分别拒绝订阅、主动取消订阅。两次打开均应失败，代理不发布遗嘱，恢复授权后可重新打开。直接切断已建立的连接，核对订阅端收到约定的遗嘱主题与内容。
- [连接表单](../../e2e/browser/mqtt-transport.spec.ts) [#1588](https://github.com/YanChao001/serial-workbench/pull/1588) 在宽窗核对订阅和发布两栏，各自的开关跟随主题。1100 × 750 下遗嘱字数提示完整可见。中文窄窗勾选来源标记，操作栏仍可见。参数有效时核对服务器和 QoS。选择 Host 账号后改用明文地址，回焦地址，保留勾选，隐藏预览，零请求。
- 390 像素中文窄窗从多行遗嘱按 Tab 依次到取消和连接。模拟忙时焦点保留在连接按钮上，原按钮会完全滚出视口。现在检查错误、取消和连接的实际可见范围，再缩至 360 × 300，错误和连接仍可见。持续按键只产生一次请求，解除忙状态后单独按 Enter 才按原参数重试。
- 遗嘱消息支持多行，回车插入 LF，不触发连接。粘贴的换行在编辑框内统一为 LF。按适配器限制最多 256 个 UTF-16 码元，超限不得截断或连接。用 `mqtt-transport.spec.ts` 检查空行和缩进，再由环回代理断开连接，逐字节比对订阅端收到的 UTF-8 遗嘱。
- 先发布保留消息再订阅，默认能收到旧值。勾选「忽略订阅时的保留消息」后只跳过带保留标记的投递，两次内容相同的实时更新都应收到。用 128 KiB 加 1 字节的旧值复验。默认拒绝，开启忽略后可读到下一条实时消息。订阅后实时投递的超限消息即使发布时设置保留，也必须拒绝。
- 0.3.0 起，勾选「使用 SWB v1 来源标记过滤回送」。向发布主题写入 128 KiB，在订阅主题依次回注原消息、两条相同正文但来自另一连接的消息、带对端标记的空正文。应只读到后面三条。无标记、版本错误或正文超限时连接终止。普通模式仍按原始字节收发。
- 准备受管 Node 和 `SWB_NODE_RUNTIME_TEST_ROOT`，运行 `node scripts/test-mqtt-host.mjs`。隔离 Host 分别使用明文和 TLS，通过插件向 `swb/tx` 发两条二进制消息，对端转发到 `swb/rx`，核对原始字节、消息标识和边界。TLS 用例预置旧值，启用 `ignoreRetained` 后首条 RX 应为本轮对端转发的消息。
- 同一脚本的第三组为带来源标记的 TLS。代理先原样回送，再以对端标记发送两条相同读数、20,001 字节正文及末条确认样本。每次打开均应读到 4 条消息、5 个 RX 事件和 20,011 字节。重复读数 ID 不同，长消息两片 ID 相同，第二片偏移 16,384。撤权重装后核对新旧连接标记不同，代理日志含 `MQTTS tagged verified connections=2 distinct_origins=2`。[候选 `a46cb84d`](https://github.com/YanChao001/serial-workbench/actions/runs/50165550380) 的 Windows、Linux 和两种 macOS 架构均逐连接通过这些断言，另核对了撤信、旧会话拒写与重新授权。该候选只验证 MQTT 端。

- 双向联测在带标记的 TLS 场景中使用内置 TCP 字节流和本机非回显对端。每次连接先核对上述 20,011 字节完整到达，再从 TCP 送入 `5C`，代理先原样反射再以对端来源回复 `33`。TCP 只能读到 `33`。从 MQTT 端停止后核对 TCP 侧已停止、关会话无尾随字节，重装后重复。日志应含两次 `mqtt bridge stream_received=20011 reverse=1 stopped=true`。[四目标复验](https://github.com/YanChao001/serial-workbench/actions/runs/50174435045)均出现两次完整回执。物理串口另验。
- `pnpm test:ui e2e/browser/mqtt-transport.spec.ts` 验证中英文表单、窄窗和连接请求。填写 mqtts 地址只验证请求参数。

隔离 Host 使用测试来源签名包，核对安装来源、执行确认、启用和运行时归档摘要一致。TLS 会话收发后撤销该包的执行信任，旧会话再发应返回 `EPOCH_MISMATCH`，缓存与刷新目录均不再列出该设备，代理端在该连接只应收到撤权前的两条消息。[四目标结果](https://github.com/YanChao001/serial-workbench/actions/runs/49982083442)覆盖到此步骤。明文组单独覆盖正常关闭。

在同一隔离配置中继续验证卸载重装。共享进程持有代码时，卸载应返回可重试的 `HOST_BUSY`，安装清单及修订号不变。仅在该临时测试配置中停用其他包释放进程，卸载后重装原归档，须重新确认执行并启用。设备和会话 ID 保持，代次递增。新会话授权前拒发，获得授权后可完整收发，旧会话仍拒发。清理代理前按连接分别核对两条消息及断开事件。

在工作台选择消息会话与串口，核对两端会话 ID 和串口参数。确认后只更新普通快照，勾选应保留。将波特率从 115200 改为 9600，或变更任一端设备、会话代次、配置修订号，启动应禁用，切回原设备也须重新确认。以 `serial-bridge-tool.test.tsx` 复验，确认前只允许查询状态。

用户系统凭据库、实际服务端与正式市场分发另验。双向桥接从桌面「串口网络桥」或 CLI `serial-bridge --params-json` 请求 `link`，参数 `target` 和 `peer` 都要带会话代次。用 `cargo test --locked -p serial-workbench-host --lib dispatch::serial_bridge::` 核对分片重组、相同内容重复两次、反向转发、双端状态、自连和重复反向桥拒绝、停止与关会话。[四目标桥接](https://github.com/YanChao001/serial-workbench/actions/runs/50170428707)每目标通过 6 项。后续 Linux 分别通过[撤权](https://github.com/YanChao001/serial-workbench/actions/runs/50173892786)和[空报文](https://github.com/YanChao001/serial-workbench/actions/runs/50177217728)回归。双向排队后撤销一端写权限，两个操作均被拒绝，设备零写入。两条相同的 20,001 字节消息之间插入完整空报文，仍只有两次正向写入，反向收发正常。实际串口联动另验。

**双向桥接确认。** 用 `serial-bridge-tool.test.tsx` 验证同一会话暂时不可写、状态查询失败或对端重开时清除未使用的确认。查询失败后若恢复转发，清除临时错误。若返回已停止，保留上次错误供查看。连续轮询不启动新桥。

**桥接端点关闭。** 在设备线程退出前先结束一端的 Raw 数据源。正常关闭时从另一端查询应得到已停止，剩余会话仍打开。再给后端故障注入相同的 `EPOCH_MISMATCH`，应保留失败。两次均不产生写入。写入已接纳时仍须等待真实结算。用 `session_link_distinguishes_normal_source_end_from_backend_failure_before_owner_exit` 固定上述时序，并与双向收发后关口的场景一起复验。

**故障后的两端状态。** 用 `bridge_failure_` 两项 Host 测试模拟消息端断开和监听任务结算失败。消息端结束后，先在无关会话上启动 TCP 监听。用新代次查询不应看到旧错误。原消息端与字节流端各自首次查询均应取得断开错误，再查均为已停止。字节流端仍能独立启动监听，全程无写入。单独的 TCP 监听失败后，第二次查询也应恢复为已停止，面板保留可关闭的故障提示。覆盖临时 Host 与受控数据源，真实代理掉线另验。

**TCP 对端断流。** [四目标专项 `7cad371b`](https://github.com/YanChao001/serial-workbench/actions/runs/50195938807) 在 Windows x64、Linux x64、macOS Intel 和 Apple Silicon 各通过 8 项桥接测试。每个平台的隔离 Host 在主动停桥后，将同一 MQTT 会话与第二条 TCP 流桥接。由对端关闭发送方向，确认 TCP 已断开，MQTT 侧桥接自行停止。若读取端先报告 `BACKEND_DISCONNECTED`，下一次状态查询应为已停止。原 MQTT 会话仍可独立发送 `6D`，代理逐连接核对该消息只收到一次，TCP 无尾随数据。重装前后均应出现 `stream_eof=true mqtt_open=true`。

## 单批 HTTP 推送（NET-05）

[#1911](https://github.com/YanChao001/serial-workbench/pull/1911) [接收端权限参数](../../e2e/browser/http-push.spec.ts)在 390、880 像素下展示完整地址。使用前 120 个字符相同、末尾不同的地址，按住导出授权或撤销参数期间切换地址，松手不生成文件。主动回车导出的参数只指向当前会话、代次和接收地址。授权与撤销都只生成文件，未修改权限或推送数据。[延迟生成参数](../../src/features/plugins/http-push.test.tsx)，换地址或关闭详情后旧结果不得启动保存。

[#1910](https://github.com/YanChao001/serial-workbench/pull/1910) [失败后重新确认](../../e2e/browser/http-push.spec.ts)。中文 390 和英文 930 像素下模拟 HTTP 503，按住发送，Shift+Tab 回到确认框，按两次空格取消再勾选。此前松手曾多提交一次。修复后焦点留在确认框，警告与发送按钮同时可见，仍有一条回执，游标为 1。主动按 Tab、Enter 后才向同一地址、会话和批次提交一次，模拟 HTTP 204 后游标推进到 3。[撤权](../../src/features/plugins/http-push.test.tsx)时焦点回到预览，恢复权限仍需重新确认。

[#1832](https://github.com/YanChao001/serial-workbench/pull/1832) [选词与批次确认](../../e2e/browser/http-push.spec.ts)。受控浏览器曾把未确认的地址送入预览，取消选词也会清掉原确认。现按住预览后确认新地址再松手，零调用。已复核的地址、起点或终点选词时按住发送并撤销候选，保留焦点、范围与勾选，零提交。重试次数从 0 确认改为 1 后清除勾选，再次确认只提交一次。窄窗直接核对目标、范围、数量、字节和重试次数，批次摘要与回执标识按需展开。系统输入法与真实接收端另验。

[#1606](https://github.com/YanChao001/serial-workbench/pull/1606) [无头回归](../../e2e/browser/http-push.spec.ts)在 390 像素窗口核对 2048 字符地址和最大事件号，再各追加一位。超限、跨行、倒置区间及重试次数 `30` 必须定位到相应字段，不得按合法前缀预览或推送。到达范围末尾时仍提示其他字段错误。只改重试次数可沿用批次，须重新确认。改地址或事件范围则重新预览。

**软件验收通过。** [四目标受控预检](https://github.com/YanChao001/serial-workbench/actions/runs/50583542942)对应代码候选 1f1ed972，覆盖 Windows x64、Linux x64 和两种架构的 macOS。匿名推送通过独立 Host 连接 HTTP 和 HTTPS 对端。Bearer 模式分别验证插件预检、失效批次拒绝和 Host 向 TLS 接收端实际提交。真实账号、实机及发行安装另验。

[HTTP Push](../../packages/plugin-sdk/examples/reference-http-push/) 是按需市场插件。当前用合成字节和本机服务联测，未随应用安装。由操作者在启动 Host 前将 `SWB_HTTP_PUSH_URL` 设为接收地址，例如 `http://127.0.0.1:8765/rx`。只接受规范的 HTTPS 地址或环回 IP 的 HTTP 地址，不带用户信息、查询、片段或密钥。地址必须与配置逐字一致。

**内网 HTTPS（0.8.0）。** 接收端使用私有 CA 时，在启动 Host 前设置 `SWB_HTTP_PUSH_CA_DER_BASE64`，值为单张 CA 公共证书的 DER 单行标准 Base64，解码后最多 32 KiB。仅对 `SWB_HTTP_PUSH_URL` 指定的 HTTPS 服务使用此 CA，仍校验主机名。变量不接受私钥、叶证书或整段 PEM。更换证书后重启 Host。要恢复默认信任请移除该变量，使用旧插件前也须移除。

运行 `node scripts/test-http-push-host.mjs`，在独立进程分别验证匿名 HTTP、指定 CA 的 HTTPS 和 Host Bearer 预检。两个匿名接收端各收 4 次请求，核对空报文、重试正文与幂等键、429 后零追加和无认证头。Host 的 `authenticated_post_is_bounded_and_does_not_disclose_reply_content` 用合成令牌验证 TLS 认证请求、503 后按原批重试、204 后拒绝重发、撤权、重定向和回执范围。系统凭据库和实际服务按账号另验。

**本机接收端配置（0.7.0）。** 匿名模式不设置 `SWB_HTTP_PUSH_AUTH_REF`。需要 Bearer 认证时，先准备 `receiver.json`，只写 `{"url":"https://receiver.example/rx","name":"batch"}`，替换为实际规范地址和引用名。由本机受信任的凭据管理程序通过标准输入管道向下列命令提供一行 1–256 字节的 token68 并关闭管道。不要包含 `Bearer ` 前缀，也不要把令牌写进文件、环境、命令行或终端历史。

```text
serial-workbench-cli http-push-credential --profile <本机目录> --params-json receiver.json
```

凭据写入当前用户的系统凭据库，按 Host、完整地址和引用名隔离。更新时换新名称，旧项按本机凭据管理流程移除。以同一配置目录、相同的 `SWB_HTTP_PUSH_URL` 和 `SWB_HTTP_PUSH_AUTH_REF=batch` 重新启动 Host。预览只显示认证方式，不能证明凭据可用。核对接收地址与认证提示后再勾选。匿名与认证使用同一接收端授权，切换前复核已授权的客户端。地址变更须重新配置凭据并另行授权。

**单独授权发送。** 仅授予 `content.read` 时预览应成功，提交应被拒绝。填写接收地址，展开「接收端发送权限」，导出授权和撤销参数。核对文件中的客户端或操作者、Host、会话、代次及地址摘要。导出不发送请求或更改授权。本机操作者核对后按需执行对应命令，保留撤销文件供后续使用。

```text
serial-workbench-cli --profile <绝对目录> authorize --params-json http-push-authorize.json
serial-workbench-cli --profile <绝对目录> revoke --params-json http-push-revoke.json
```

授权后提交应成功。撤销后同一批次仍可预览，不能提交。重授后再验限流。其他客户端、不同地址、不同会话或新代次均需单独授权。已发送的请求不能撤回。

**键盘确认（UX-02）。** 用 [HTTP 推送用例](../../e2e/browser/http-push.spec.ts)勾选本批确认，将焦点放在预览摘要。按住 Enter，用 Tab 经过丢弃和确认框移到发送按钮。重复回车时只应有预览记录，松开再按才提交一次。按住 Enter 丢弃预览后，焦点回到预览按钮，不能自动重读。

**停止等待。** 提交由 Host 接纳后，可按 Tab 移到「停止等待」并按 Enter。后台任务仍可继续，焦点返回状态提示，起始事件不变，发送确认和预览清空。展开最近提交，导出一条送达未知的回执。先用幂等键与接收端对账。支持范围复核的版本可重新预览原批次，复核不会发送。用 `stopping the wait for an accepted POST` 场景核对上述流程，另用组件测试让旧任务在新预览期间返回成功，核对新预览仍可停止，回执和游标不变。

**找回待核对任务。** 用 `a detached HTTP submission` 在等待结果时按 Esc 退出。重开面板应提示填写原地址，地址栏为空。其他地址不提供入口，原地址匹配后用回车查看，焦点落在「复查原任务结果」。预览与勾选不恢复。先查到运行中，再让原任务返回 204 并手动复查，游标不变，总计只提交一次。用[组件测试](../../src/features/plugins/http-push.test.tsx)覆盖切换会话前后收到接纳、换包和换连接。旧任务在重新勾选后才接纳时，撤销勾选。即使最近提交已满，同批预览仍要提示核对。

**复查原任务结果。** 对当前面板保留的未知回执点「复查原任务结果」。每次只查询一次原操作，未结束时可稍后再查。任务已过期、权限被撤回或结果不匹配时保留未知状态。用 `checking the original HTTP result` 核对迟到的 204、503 和范围不符的 204。只更新匹配的原回执，不重发、不推进游标，不影响另一批次的预览。同一批次需重新勾选才能发送。旧导出文件不会改写，需重新导出。内部任务信息不写入文件，导入回执只能复核范围。

**检查起点。** 预览失败或积压较久时，点「检查起点」。工作台按当前会话读取一个事件，最多 64 KiB。检查会取消预览和发送确认，不会推送数据。起点已过期时核对提示的缺失区间。只有确认可以跳过这段历史，才点「改从 … 开始」，再重新预览。整个范围已过期时请重新选择范围，工作台不会延长终点。起点可读只代表该事件仍在，不保证整批连续。

用 `expired push history` 场景核对起点 1、Host 已移除至 9,007,199,254,740,993。终点为下一序号时不能跳过，终点再增 1 后可手动选择新起点。核对范围变化清除建议、跨会话游标被拒、检查和采用建议均无插件提交。Host 的 `expired_raw_read_and_subscription_resume_at_the_same_retained_boundary` 核对读取和订阅返回同一恢复边界。

**检查范围内积压。** 填写结束序号或点「截至当前」后再检查。只调用预览，最多读 8 页，按实际检查的范围列出 RX 条数、原始字节和非空接收批次数。空报文计条和批，纯 TX 页只占页数。手填终点超过当前末尾或已到页数上限时，单列尚未检查的事件序号数。这里统计所选范围，可能包含已送达的批次。检查不移动起点、不自动发送，也不沿用之前的勾选。中途停止、撤权或遇断档时丢弃本轮统计。实际发送仍需逐批预览、确认。

**固定本轮范围。** 点击「截至当前」只读取所选会话的游标。结束序号取最后事件序号加一，之后到达的数据留到下一轮。空会话从 1 开始时应提示已到末尾。剩余范围按结束序号减起始序号计算，包含 TX 等事件，不能据此推算待发送的 RX 条数或字节数。重新固定后需重新预览和确认。读取失败或游标不属于该会话时保留原范围，取消发送勾选。旧版插件不显示范围操作。

打开面板时若只有一个会话，默认选中该代会话。新增会话不清空当前批次。来源关闭或换代后须重新选择。编辑地址后即使改回原值也要重新预览。

1. 在已验证并激活的插件详情选择打开的会话，输入地址和起始事件序号。授予会话 `content.read`，点击「预览本批」。核对会话、代次、完整接收地址、左闭右开的事件范围、接收条数、字节数和请求正文 SHA-256。预览不发 HTTP 请求。取得发送权后勾选确认并发送本批。每页最多读取 16 个事件和 64 KiB，仅发送当前页的 RX。请求体包含 Host、Host 实例代次、会话、会话代次和各事件的序号、字节范围及 Base64 内容。
   自 0.6.1 起，在同一字节偏移接收两条完整的零长度报文，应显示 2 条 RX、0 B。明确确认后才可提交，正文保留两个事件序号和空 Base64。首次 503 后重试正文、幂等键均不变，收到 204 后推进游标。导出和导入回执时保留条数和实际字节数。混合页保留空报文前后的数据。零字节事件缺少报文信息、分片偏移或报文长度非零时仍按断档处理。

2. 从仅有发送事件的页开始预览。工作台应跳过无 RX 的页，显示跳过的范围，停在首个有 RX 的页，确认框未勾选。连续 8 页无 RX 时显示下一起点，再次预览才继续。扫描中点「停止预览」，或在后续页撤权、制造断档，原起点不变，无 HTTP 请求。停止只结束等待和后续扫描，不撤销已接纳的只读任务。
3. 核对 2xx 回执和下一事件序号。预览若提示后续仍有事件，下一页需单独预览和确认。未收到 HTTP 响应时核对尝试次数，游标应保持不变。断档时先复查来源。地址或起点变化后重新预览。更改重试次数时保留预览，重新勾选确认。
4. 每次请求限时 3 秒。仅接收端按 `Idempotency-Key` 去重时启用重试，最多 3 次。重试前重读原页，撤权或数据变化时不再发送。并发任务忙时不排队，失败不推进游标。取消或网络中断时服务可能已经收件，再次手动发送前先核对接收端。保留原预览重发时，服务先返回 503，再向来源追加一条 RX，核对第二次请求正文及幂等键不变，新增数据留到下一批。原批次已淘汰、来源实例代次变化或重读游标不一致时不得继续发送。模拟 Host 重启并复用相同会话、序号与字节，旧批次必须零请求，重新预览后摘要应改变。若已尝试发送后才发现缺口，工作台撤销本批确认、保留原游标，显示尝试次数和原幂等键供接收端查账。放弃预览后再取新页可能改变幂等键。

本机接收端按幂等键保存请求，首次入账后断开连接，不返回响应。自动重试一次，应收到两份相同请求，只保存一份。第二次收到 204 后才推进游标。此结果只适用于实现了相同去重约定的接收端。

在「最近提交」按从新到旧核对最近 8 次提交的事件范围、接收量、幂等键和结果。未收到响应不能当作未送达。只有预览、忙碌或限流且尚未尝试发送时不新增记录。重新预览同一批次时，有过 2xx 仍提示重复提交风险。其余已尝试或结果未知的批次均提示核对接收端，包括返回 503 和重试中途遇到缺口。若新批次的幂等键不同但事件范围与最近提交重叠，提示原范围，仍须手动确认。相邻的半开区间不重叠。切换会话、编辑地址或关闭面板后清空当前列表。原连接另保留最多 8 条待核对任务，找回时按面板剩余名额追加。地址原文和接收正文均不写入恢复记录。

**重新预览原批次。** 使用支持结束序号的插件，展开「最近提交」，对未确认送达的记录点「重新预览原批次」。即使已有新事件，预览也只读原范围。起止序号、接收条数、字节数和正文摘要全部相符才恢复该范围。数据变化、断档或停止时保留输入的范围，撤销当前预览和发送勾选。复核不发送 HTTP 请求，不新增提交记录。核对接收端的幂等键后再决定是否重新确认，限流期间仍不能发送。

连续手动提交同一批九次，每次模拟未收到响应。最近提交应仅显示第 2 至 9 次，提示已移出 1 条。导出后再提交一次，当前范围变为第 3 至 10 次，上次文件仍覆盖第 2 至 9 次，新增 1 条。提交次数独立于 RX 事件序号和单次请求的重试次数。保存期间新增的提交不写入本次文件。取消保存保留上次范围，浏览器只报告已请求下载。更换地址或关闭面板清除计数。

清空前可点「导出最近提交（JSON）」。核对 `http-push-receipts.json` 按界面顺序保留最多 8 次结果，v2 文件包含来源代次、插件归档摘要、接收地址摘要、事件范围、接收条数、字节数和幂等键，不含地址原文或正文。未获响应时 `httpStatus` 为 `null`，结果未知时 `attempts` 也为 `null`。保存不改变游标或确认状态，不追加请求。

**从文件复核。** 导出未获确认的提交，关闭面板，等新数据到达后在原会话重新输入接收地址。点「打开提交记录（JSON）」，选择不超过 16 KiB 的 v2 文件。旧文件、来源代次或插件归档不匹配、接收地址不同、记录损坏时均不读取会话数据。导入撤销已有预览和勾选，保留游标。同一幂等键只列最近一次未确认的范围，任一次确认送达即不列出。例如事件 1 为 TX、2 为 RX，先后提交 `[1, 3)` 和 `[2, 3)` 都未获确认时，只复核 `[2, 3)`。手动预览同一幂等键时，应提示导入记录中有成功响应。换键后范围重叠仍提示重复风险，编辑地址清除提示。文件中的成功记录只作提示，不推进游标、不计入最近提交、不代替本次确认。选择批次后只预览原范围，逐项核对条数、字节数和摘要。确认限流仍生效，未新增提交或 POST。用 [工作台用例](../../e2e/browser/http-push.spec.ts)和[解析测试](../../src/features/plugins/http-push-receipts.test.ts)复验。

5. 插件自 0.5.0 起遇可重试响应中的 `Retry-After` 时，若仍需等待，结束本次发送、释放发送锁并提示等待秒数。用 429 加 60 秒和 503 加未来的 GMT 日期分别核对只有一次请求、原游标和预览保留、确认已取消。当前表单对该地址显示剩余秒数，等待期间无法勾选或发送，调整重试次数或重新预览不清除等待。到期不自动发请求，核对接收端后再手动确认。关闭表单或切换会话后，在同一插件实例中重新预览，核对剩余等待时间。若另一会话在预览后触发限流，提交应返回 `cooldown`，请求数和游标不变。重启插件会清除内存中的期限。无效等待值停止自动重试，零秒或已过期的日期沿用原有退避。

6. 从 0.6.0 起可填「结束事件序号（不含，可选）」。起始为 1、结束为 3 时只处理事件 1 和 2。后续事件即使已经到达，也不得进入本批。空页扫描到边界或成功提交到边界后停止预览，修改范围清除确认。留空沿用原行为。旧包未声明该参数时隐藏结束序号，仍可按原方式推送。

**发送前核对。** 在「预览本批」按回车，核对摘要中的接收端、事件范围和发送权限。等待读取期间切到其他控件，结果到达时保留焦点。放弃后应回到预览按钮，游标不变。预览期间撤回发送权，应清除勾选并禁用发送，重授后仍须再次确认。更换地址或会话后旧结果失效。权限状态只反映 Host 对当前批次的授权，不代表接收端可用或已经送达。

运行 `node --test scripts/http-push.test.mjs`，用实际回环 HTTP 服务核对重试、重定向、取消和重复请求。运行 `pnpm test:ui e2e/browser/http-push.spec.ts --workers=1`，以模拟 Host 核对授权与撤销参数导出、来源绑定、逐批确认、跨页查找、停止后重启和成功及失败游标。接纳前权限拒绝不新增提交记录，已接纳但无法核实结果则保留未知回执。

**SDK 本地包。** [候选 `67fa30f9`](https://github.com/YanChao001/serial-workbench/actions/runs/50493706862) 在 Windows x64、Apple Silicon 和 Intel Mac 上安装 SDK 生成的 ZIP，回执摘要与归档一致。三目标均验证 503 后重试正文和幂等键不变，429 后不再提交。Linux 准备固定运行时遇到 Ubuntu 旧包 404，未执行该候选的联测。[修复候选 `5268bd7b`](https://github.com/YanChao001/serial-workbench/actions/runs/50494795310/job/155805190695) 改从 Ubuntu 官方快照获取相同材料，签名索引和摘要不变。Linux 通过同一 ZIP 安装与 HTTP 联测。两次候选在各自通过的平台均记录两条 `mqtt bridge stream_received=20011 reverse=1 stopped=true stream_eof=true mqtt_open=true`。

**真实 Host 与本机接收端。** [四目标专项 `7cad371b`](https://github.com/YanChao001/serial-workbench/actions/runs/50195938807) 均通过下列读写授权、撤销、重授与限流场景。准备固定 Node 运行时，将 `SWB_NODE_RUNTIME_TEST_ROOT` 指向其资源根目录，在仓库根目录运行 `node scripts/test-http-push-host.mjs`。脚本打包当前样本，使用临时配置安装本地未签名包，匿名场景仅为本次子进程设置环回地址。接收端只监听 `127.0.0.1` 的随机端口。

[0.6.1 的 Windows 受控复验](https://github.com/YanChao001/serial-workbench/pull/1119)先由脚本设备向独立 Host 注入两条空报文和一条非空尾标。以尾标序号为结束边界，确认未授权时不能提交，授权后接收端只收到两条同偏移的空报文。核对正文摘要及 204 后的游标。此场景不涉及物理设备或 MQTT、UDP 适配器。另启 Host 验证以下回显流程。

- 安装后撤回 Host 级内容读取。确认未授权会话不能预览，授予该会话的 `content.read` 后再测。生成 Virtual Echo 合成回显后撤回写权限，通过同一条 Raw 连接核对数据和结果。
- 对以下地址、会话及授权组合先调用 `action.check`，权限不足应返回 `allowed: false`，正确授权返回 `true`。只查不提交，接收端请求计数不变，执行时重新核对。
- 取得读取权后，改动预览路径应被拒绝。对正确地址预览后撤回读取权，提交应被拒绝。仅恢复读取权仍不能发送。另授予该接收端的 `http.push` 后，改动提交路径仍应返回 `PERMISSION_DENIED`。
- 向原地址发送，接收端依次返回 503、204。核对只收到两个正文和幂等键完全一致的 POST，解码后恰为 `SWB-HTTP-test`，成功游标与预览末端一致。撤销发送权，确认提交被拒绝而预览仍返回相同批次。重新授予发送权，再提交原批次，让服务返回 429 和 60 秒等待。重新预览后再次提交应为零次尝试，服务总共只收到三次请求。
- 认证场景另起进程，在 `https://receiver.invalid/rx` 上只做预览和发送预检。缺少认证标记、批次或发送权限时应拒绝。仅提交摘要不匹配的批次，核对断档、零次发送、起点不变。
- 用 `cargo test --locked -p serial-workbench-host --lib node_actions::http_push::` 核对合成请求头、正文、重复发送限制、撤权及禁止跳转。回环测试使用固定测试值，不读系统凭据。真实 HTTPS 服务、系统凭据读写、签名安装和积压策略另验。

## 配对浏览器与 LAN

### 配对浏览器

[#1627](https://github.com/YanChao001/serial-workbench/pull/1627) [首次配对页](../../e2e/browser/browser-pairing.spec.ts)在工作台快捷键范围之外。用模拟回调检查 320 px 中文深色和 390 px 英文浅色，组字回车不提交，分行和超长输入保留原有分隔或后缀，格式问题回到输入框。等待时不能编辑或重复提交。主机暂不可用时保留焦点，松开再按才重试，收到无效码回执再提示重新获取。真实配对和撤权另见下方专项。

**键盘退出插件。** 在终端正文或图表采样值控件按 Esc，确认只关闭当前视图，焦点回到打开入口，原会话、未发送草稿和采样保留。停止读取后对保留的表格再验一次。重复按键、修饰键、输入法组合和控件已处理的 Esc 不关闭视图。用 `plugin-view.spec.ts` 验证隔离帧，用 `browser-plugin-view.test.tsx` 核对来源、焦点与回收。

配对浏览器定向验证先运行 `pnpm exec playwright install --only-shell chromium` 和 `pnpm e2e:build --with-node-runtime`。从 `src-tauri/target/e2e/build.json` 的 `components` 取同候选的 Host、CLI、MCP 路径，保留 Host 相邻的固定 Node 资源布局。该构建也为 macOS Host 设置匹配的运行时镜像。用当前构建生成的 `dist/`，运行 `node e2e/paired-browser.mjs <Host> <CLI> dist <新证据目录> <MCP>`。脚本包含签名规则、命令序列及首方 TCP 注册检查。脚本经本机继承管道启动独立 Host，显式授权临时浏览器身份。无头 Chromium 验证错码拒绝、虚拟串口回显、保存布局及刷新后的会话代次，CLI 对照工作区与共享设置。传入 MCP 程序时，同一场景用两组命名身份和两个窗口复验跟随范围、查询轮询、暂停及草稿保留。实际设备查询在草稿编辑期间等待，离开输入框后只在绑定窗口打开目录指定面板，查询轮询不重新打开。暂停期间从实际 MCP 发送并经 Virtual Echo 回显。浏览器发起接管后从 CLI 核对等待确认的客户端与串口。关闭请求窗口后核对清理及原写入权。失败时 WebSocket 诊断记录消息类型、动作和结果码。

[Windows 候选 `8901ba37`](https://github.com/YanChao001/serial-workbench/pull/1330) 使用正式构建、临时 Host、Virtual Echo 和无头 Chromium，复用 [CI 存档](https://github.com/YanChao001/serial-workbench/actions/runs/50163369962)的签名终端 0.1.3 与图表 0.1.5。迁移归档时只在收据副本中更新 `archive` 绝对路径，保留原摘要和来源审批。只读配对后在工作台输入多行草稿。从停止读取后的终端正文和采样中的图表按 Esc，焦点均返回打开按钮。返回工作台仍选中原会话，草稿原样保留。浏览器收据中 `escapeFocusReturned`、`draftPreserved` 均为 true，`sendRequests` 为 0。Host 核对重开补读、采样来源及撤权后原会话回显。旧终端归档未包含后加的「暂停显示」，该功能待新包复验。

签名终端使用同源正式工作台资源、签名归档与固定 Node，并按上文先安装 Chromium headless shell。在无头 Chromium 配对只读身份后，从「插件」页打开实际签名终端。设置 `SWB_TEST_BROWSER_ASSETS` 为 `dist/`、`SWB_TEST_BROWSER_NODE_BIN` 为固定 Node 程序、`SWB_TEST_SIGNED_TERMINAL_RECEIPT` 为签名收据、`SWB_NODE_RUNTIME_TEST_ROOT` 为准备好的 runtime 目录、`SWB_TEST_BROWSER_TERMINAL_OUTPUT` 为新的证据目录。使用绝对路径，运行 `cargo test --locked -p serial-workbench-host --test browser_pairing paired_chromium_opens_and_retires_a_signed_terminal_view -- --ignored --nocapture`。测试核对包摘要、opaque frame、实际 Virtual Echo 的原始回显、关页后焦点和读取者回收、重开补读、实测撤销执行信任和原会话继续运行。当前终端在关闭视图前还需用空格键停止读取。配对浏览器确认独立 Raw 和 Control 连接均关闭，工作台连接仍在。此时由 Virtual Echo 回显一行，确认原视图保留的文本未变。重新打开后确认补读该行。再直接关闭正在读取的视图并核对回收，关页后另回显一行，第二次重开时核对两行按顺序补读。对照 Host 收据的 `whileStopped` 和浏览器收据的 `stoppedReader`。Host 逐字节核对第二次重开的四段 RX 回显及顺序，并核对目标和包摘要。旧包的 `SWB_TEST_BROWSER_LEGACY_VIEW=1` 只验原路径，不能作为主动停止的证据。浏览器签名终端支持相对路径的预构建普通脚本和样式。

**只读配对的语言同步。** [桌面测试端](../../crates/host/tests/browser_pairing/signed_terminal.rs)按当前修订保存共享语言。[配对浏览器](../../e2e/paired-browser-terminal.mjs)核对语言按钮已禁用，加载插件帧时切换一次，打开后再往返切换。检查页面和视图语言、读取连续性、Esc 回焦及原草稿。浏览器回执中的 `sharedSettingsWrites` 和 `sendRequests` 均应为 0。Windows 受控回环复用了[同一批 CI 样本](https://github.com/YanChao001/serial-workbench/actions/runs/52970600391)，终端和图表均通过。

签名图表复用同一配对夹具。按[后台采样](./extensions.md#图表参考包后台采样)准备签名图表与固定 Node，另设 `SWB_TEST_SIGNED_CHART_RECEIPT` 和新的 `SWB_TEST_BROWSER_CHART_OUTPUT` 绝对路径，运行 `cargo test --locked -p serial-workbench-host --test browser_pairing paired_chromium_reads_and_retires_a_signed_chart_view -- --ignored --nocapture`。用已签名的视图接收 Virtual Echo 派生样本，核对专属 Raw 页面确认、关页后采样继续并重开补读、浏览器与本机 Host 的样本及源字节范围一致。最后撤销执行信任，检查旧视图释放且原工作台连接与串口会话仍可用。

[浏览器读页回归](../../src/features/plugins/browser-view-derived.test.ts)用模拟 Host 和实际契约校验延迟确认。先交付第 1–32 点，确认前让留存窗口推进到 65–128。第 32 点获确认后，旧游标过期，按 `after=64` 补读并保留 `previousPosition=32` 标明缺口。仅确认第 96 点才继续读末页。错误、重复和关页后的确认均不得触发读取。

重开图表时让旧会话的授权检查延迟，期间将同一会话换代。旧回复无论允许复用还是报告采样结束，都不得打开旧视图或补发旧请求。其他会话换代不影响当前视图。关页只结束等待，已接纳的独立采样仍由 Host 结算。[视图生命周期回归](../../src/features/plugins/plugin-view-launcher.test.tsx)

参考图表 0.1.4 的配对场景另核对持续接收、语言切换和重开后的均值与缺点分母。浏览器无头用例 `pnpm test:ui e2e/browser/chart-view.spec.ts e2e/browser/replay-layout.spec.ts e2e/browser/framing-tool.spec.ts --workers=1` 核对过期派生序号、无效样本、工作台校验失败、固定宽度回放缺帧和筛选后的统计口径。

首方 `swb.builtin.chart` 由 Host 按完整归档摘要登记。隔离 profile 的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 用例检查自动激活、无会话授权时拒绝、授权后跨块采样及 SVG 文件，并核对重启后归档摘要与安装 revision 保持。浏览器夹具覆盖共享视图的统计计算。正式离线安装需另从插件页打开「Voltage Chart」，核对随包来源、实际采样、统计和桌面 SVG 保存。

视图契约变更时，运行 `node --test scripts/generate-host-contracts.test.mjs scripts/product-chart.test.mjs`。无关 RPC DTO 的变更应保留视图生成字节，实际接收的 DTO 变更应反映在构建中。视图的 Raw 与派生通道分别用 `pnpm test:ui e2e/browser/plugin-view.spec.ts e2e/browser/chart-view.spec.ts --workers=1` 核对。随包图表 0.1.3 按现行会话快照契约支持文件协议任务租约，保留 0.1.0、0.1.1 和 0.1.2 的签名前驱，用 `known_predecessor_upgrades_and_preserves_the_profile_decision` 验收启用、停用和卸载后的更新结果。

参考包使用 [view.ts](../../packages/plugin-sdk/examples/reference-chart/view.ts)，按页只更新留在表格中的有效电压样本，最多 128 行。统计值未变时保留原文本节点。用[隔离图表](../../e2e/browser/chart-view.spec.ts)选中最小值，跨页追加到 128 个有效点，核对选区不变。切换到中文再淘汰该最小值，核对表格、统计和缺点率同步更新。

另分两页输入 `0.000001` 和 `0.000002` V。在英文宽窗和中文窄窗核对样本、极值与五个纵轴刻度。两端读数必须不同，刻度从 1 到 2 µV 递增，标签左边缘可见。恒定电压居中显示一个刻度。相邻浮点数无法再细分时，仅标注两端。

运行 `node --test scripts/reference-chart-window.test.mjs scripts/product-chart.test.mjs`，核对跨页淘汰、无效点、缺点率与统计，并检查随包归档摘要。0.1.3 用[原始视图](../../packages/plugin-sdk/examples/reference-chart/builtin-view-0.1.3.ts)、[原样式](../../packages/plugin-sdk/examples/reference-chart/builtin-view-0.1.3.css)、原消息通道及当时的四种租约重建，逐字节核对 ZIP 内的清单、后台、HTML、CSS 和视图脚本。新版另按下方输出路径和无路径配置在内存构建两次，比较摘要并确认 `sample-window.ts`、`voltage-scale.ts` 均参与输出。这一步不签名，安装包仍使用 0.1.3。

下次升级随包版本时，使用 `builtin.ts` 和新版 `view.ts` 从仓库根目录构建同目录的后台和视图，然后按 `sign_builtin_chart <main.js> <32 字节种子文件> <新归档 ZIP> swb.product <版本专用 key ID>` 调用 `cargo run -p serial-workbench-host --example sign_builtin_chart --`。将签名收据的归档摘要和来源审批写入 `crates/host/resources/node-packages/chart.json`，同时记录后台、清单、HTML、CSS、视图脚本的 SHA-256。将 0.1.3 归档登记为升级前驱。新版通过 `node --test scripts/product-chart.test.mjs` 和升级验收后，移除 0.1.3 视图副本及其专用入口判断，保留前驱验证。

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-chart/builtin.ts --bundle --platform=node --target=node26 --format=esm --charset=utf8 --legal-comments=none --outfile=.cache/builtin-chart/main.js
pnpm exec esbuild packages/plugin-sdk/examples/reference-chart/view.ts --bundle --format=iife --minify --charset=utf8 --legal-comments=none --outfile=.cache/builtin-chart/view.js
```

`cargo test --locked -p serial-workbench-host --test browser_pairing` 启动独立测试 Host 与 profile，验证本机配对、只读授权、撤销和接管。撤销后确认两个浏览器连接关闭，再在同一串口会话核对桌面发送的终态。接管用实际 WebSocket 发起，核对浏览器不能自行批准，拒绝及断开后原写入权保留，批准后只有所选 MCP 失去当前串口写入权。

#### 桌面配对与撤权恢复

[#1792](https://github.com/YanChao001/serial-workbench/pull/1792) 用模拟时钟验证配对有效期。桌面从发起配对起最多展示 5 分钟，可能因请求耗时提前收起，实际有效期与单次使用由 Host 判定。到期撤下旧码、复制和打开入口，复查监听，保留当前权限和停用操作。重新配对会断开已连接的浏览器，单纯过期不会。

- 定时器未执行时模拟休眠恢复，按回车复制或打开，模拟剪贴板和外部链接均无请求。
- 复制回执晚于到期和重新配对时，新码不继承旧结果。若另一窗口已停用，到期复查后显示已停用，清除过期提示。

[Linux 浏览器访问](https://github.com/YanChao001/serial-workbench/actions/runs/50878201449)已验证旧窗口不能覆盖新配对，撤权后原会话保持可用。[Windows 原生双窗口](https://github.com/YanChao001/serial-workbench/actions/runs/50906480515)在 `bcb5be99` 复验访问变更、旧码清除与原会话保持。局域网共享的同指纹重配见下文。

用 `pnpm test:ui e2e/browser/browser-access.spec.ts --workers=1 --retries=0` 核对中英文、宽窄窗、键盘焦点及接管时的端口、客户端和确认编号。受控服务先执行配对或停用，再丢弃操作回执和首次状态查询回执。

- 320 × 360 大字号下核对授权选择、配对码和复制入口。焦点停在复制时，另一窗口替换监听，旧码应消失，焦点回到权限选择框。若焦点已在仍可用的停用按钮上，应保留原位。变更原因和重新配对会断开现有浏览器的说明在弹窗内可读，停用和重新配对均不被通知遮挡。
- [#1688](https://github.com/YanChao001/serial-workbench/pull/1688) 延迟模拟剪贴板，按 Enter 后再按 Enter 和空格只提交一次。等待时按钮保留焦点，失败可重试。停用后返回的旧结果不得覆盖当前状态。复制时切到工作台填写草稿，再回设置不重开弹窗。手动打开后应显示当前权限，旧码和复制状态已清除，原草稿保留且零发送。
- 状态未确认时，旧配对码、复制、打开和生成入口都应消失。长按回车不会自动查询或重试停用。
- 配对结果未知时，可重新查询当前权限，焦点回到权限选择框，配对码保持隐藏。也可直接停用。
- 停用结果未知时，焦点仍在停用按钮。重试成功后显示已关闭，权限选择回到「仅查看」。若查询已确认监听停止但撤权报错，仍允许重试以完成清理。

**跨窗口更新。** 窗口 A 打开配对页，窗口 B 改成仅查看。A 按原权限配对或停用时应提示变更、刷新权限且不自动重试。地址和权限不变时也要识别新的监听。切回窗口、复制或打开前发现旧码已失效，应移除旧码和入口。停用失败后 B 重新配对，A 的重试不能停用新入口。状态完全未知时，用户仍能直接停用当前访问。

**接管确认。** [受控请求](../../e2e/browser/browser-access.spec.ts)的端口按主机和设备标识匹配。设置两个同名目标，请求指向第二项。同一主机时补设备标识，跨主机时补主机标识。唯一名称不加后缀。窄窗应能读全当前客户端和端口，确认按钮不自动获焦。目标缺失时只允许拒绝。第一次提交失败后，保持按住 Enter，核对没有自动重试。焦点移入拒绝按钮时，原来按住的 Enter 也不能替用户决定。松开后可用新按键确认或拒绝。

查看 `connection-presets/browser-revision.log`。Host 端用 `browser_pairing` 中的 `local_user_control_revokes_browser_access_without_closing_the_serial_session` 检查旧请求冲突、只读配对码仍可使用、有效撤权后原会话仍可发送，以及停用后旧请求不能再次打开监听。

在 Windows 虚拟设备预检中，主窗口生成「查看与操作」配对码，副窗口改成「仅查看」并重新配对。主窗口获焦后确认旧码和链接消失，再停用访问。副窗口获焦后也应移除入口，显示已关闭。检查 `native_browser_access`、原会话标识与代次、未发送草稿和零写入。测试只检查输入框是否可见，失败截图隐藏配对码。

正式桌面验收从实际设置页生成配对码，用同一候选的安装资源打开浏览器，再从桌面窗口确认接管和撤权。核对浏览器连接退出后，原桌面仍能在同一会话收发。

Windows 托管原生作业复用同一 E2E 构建，准备 Chromium headless shell 后运行 `pnpm test:e2e --interactive --skip-build --browser-takeover`。本机只在独立环境或约定的前台时段运行。原生设置页选「查看与操作」并生成配对码，无头 Chromium 使用该入口及实际资源加入。原生确认后检查浏览器收到终态、所选 MCP 失去写入权及另一客户端仍可发送。关闭浏览器访问后核对连接退出和原会话的真实回显。`artifacts/e2e/browser-takeover-*` 保留同源构建收据、原生确认截图、权限与会话结果及日志，截图隐藏配对码。

#### 四目标浏览器工作台验收（FUT-08）

配对前置测试失败时先查 `artifacts/fut-08-host.log`。它只记录失败用例名和可识别的仓库内 Rust 源码位置，不保留断言正文、配对信息或原始通信内容。没有用例名时核对 Cargo 编译或进程退出日志。后续浏览器测试未执行时不得计为通过。

在 `ci.yml` 的手动运行中选择 `paired_workbench=true`，一次提交覆盖 Windows x64、Ubuntu x64 和两种架构的 macOS。各作业先执行现有 Host 配对与授权测试，再构建本平台实际使用的桌面和组件。四目标脚本使用 `--manual-recording`，在配对会话内同时复验[手工录制](./automation.md#手工发送录制auto-04)。`paired/receipt.json` 必须包含 `manualRecording`。单独传 `--fut-08` 只测配对链路，不作为录制证据。

首轮 Ubuntu 和 Apple Silicon 在 Host 交接前退出。Unix 上 Node 启动子进程时的默认流基于 socketpair，而 Host 只通过实际继承管道交接凭据。夹具在自己的私有目录创建 FIFO，打开读写句柄后移除路径，再启动 Host。`node --test e2e/host-startup-handoff.test.mjs` 核对 stdout 的实际类型、完整帧交付和提前退出。

浏览器与 HTTP 验收先解析系统临时目录的真实路径再建隔离 profile，沿用原生桌面验收的做法。macOS 的 `/var` 别名由此在启动前解析，与 Host 逐级检查私有目录的规则一致。启动失败收据保留阶段、退出状态和允许公开的错误码。

配对页先按浏览器语言显示，连接后改用 Host 的共享设置。主窗口用英文环境输入配对码，另开中文环境复用旧码应被拒绝。

[安装版配对](./release.md#安装版配对)使用 `--installed` 和安装材料。用 `node e2e/paired-workbench-acceptance.mjs <当前 Rust 目标> <新证据目录>` 验证同源 E2E 构建。验收绑定 Git 提交、原生目标、Host、CLI、MCP、固定 Node 和实际服务的浏览器资源。无头浏览器保持工作台页面打开，由 CLI 更新共享设置。分别核对在线更新和断开期间更新，恢复 Control 和 Raw 后核对原 Host、原授权身份、会话代次及 Virtual Echo。专项要求 MCP 跟随、暂停、编辑保护与接管断开清理都有成功回执。

Windows 原生作业在同一份构建上运行桌面配对及撤权，再用相同命令附加 `--verify-native` 复核原生收据。取证归档保留摘要、明确的断言结果和脱敏诊断。一次性码、重连凭据与测试配置目录只用于隔离运行。

[主线 `ce9cd27a` 的四目标复验](https://github.com/YanChao001/serial-workbench/actions/runs/49168681655)中，四个平台各断开两条连接，由 CLI 在断开期间将共享设置从修订 2 更新到 3。浏览器在原页面恢复原身份、Host 和会话代次，读到修订 3。已复核浏览器收据摘要、独立 Raw 收发、绑定窗口跟随和草稿保留。Windows 原生设置页另验接管与撤权，停用浏览器后，另一 MCP 仍能在原会话收发。该候选使用 `--fut-08`，跨事件选区写入按[独立内存对端场景](./display.md#接收区右键操作ux-08)核对。

[上轮收据](https://github.com/YanChao001/serial-workbench/actions/runs/48950993535) · 本轮收据 · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/49168681655/artifacts/16698379209) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/49168681655/artifacts/16699213657) · [Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49168681655/artifacts/16700271194) · [Apple 芯片 Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49168681655/artifacts/16698817985)

### 真实配对工作台专项

在独立环境从仓库根运行 `pnpm exec playwright install --only-shell chromium` 和 `pnpm build:web`。这些用例用 `dist-web/` 启动隔离 Host，再从无头 Chromium 实际配对。按所验场景把表中的输出变量指向新的绝对目录。字符映射和 MicroPython 设备文件需按签名运行时专项准备固定 Node，并设置 `SWB_NODE_RUNTIME_TEST_ROOT`。运行 MicroPython 用例前还需构建其独立签名入口。 [签名运行时与 SDK](./extensions.md#签名运行时与-sdk) · [设备文件配对准备](./transfer.md#micropython-设备文件真实配对xfer-06)

| 场景                                                          | 输出变量                               | 通过时的非空收据                              |
| ------------------------------------------------------------- | -------------------------------------- | --------------------------------------------- |
| [文件交接](./transfer.md#文件拖放发送io-18)                   | `SWB_TEST_BROWSER_TRANSFER_OUTPUT`     | `browser-transfer-receipt.json`               |
| [实验包交换](./clients.md#复现实验包sess-09)                  | `SWB_TEST_EXPERIMENT_BROWSER_OUTPUT`   | `host-receipt.json`                           |
| [字符重映射](./io.md#字符重映射line-10)                       | `SWB_TEST_MAPPED_CAPTURE_OUTPUT`       | `host-receipt.json` 和 `browser-receipt.json` |
| [按住连发](./io.md#一键与热键发送io-08)                       | `SWB_TEST_HOLD_SEND_OUTPUT`            | `host-receipt.json` 和 `browser-receipt.json` |
| [设备文件](./transfer.md#micropython-设备文件真实配对xfer-06) | `SWB_TEST_DEVICE_FILES_BROWSER_OUTPUT` | `host-receipt.json` 和 `browser-receipt.json` |

例如在 PowerShell 中为按住连发指定唯一的本机输出目录。

```powershell
$env:SWB_TEST_HOLD_SEND_OUTPUT = Join-Path ([System.IO.Path]::GetTempPath()) ("serial-workbench-hold-" + [guid]::NewGuid())
```

选择对应命令，顺序运行需要复验的场景。

```sh
cargo test --locked -p serial-workbench-host --test browser_pairing browser_file_upload_sends_the_selected_range_once_and_returns_quota_after_revocation -- --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_api_host experiment_browser::paired_browsers_exchange_experiment_between_two_hosts -- --ignored --exact --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_api_host mapped_capture_browser::paired_browser_maps_signed_tcp_bytes_and_keeps_raw_recording_and_receipts -- --ignored --exact --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_api_host hold_send_browser::paired_browser_held_send_settles_two_writes_and_stops_on_release -- --ignored --exact --test-threads=1
cargo test --locked -p serial-workbench-host --test client_parity paired_browser_uses_signed_micropython_device_file_actions -- --ignored --test-threads=1
```

确认每条命令命中一个用例、通过且有对应收据。实验包场景另保留浏览器生成的 `browser-receipt.json`，用于复查实际操作。文件交接在缺少输出变量时仍可完成 Host 交接断言，实际 Chromium 场景以浏览器收据为准。保留脱敏日志、收据和必要截图。Windows CI 的 `paired-workbench-x86_64-pc-windows-msvc` 制品保留三条用例已生成的日志、收据和实验包界面截图，失败时也归档。 [里程碑工作流](../../.github/workflows/ci.yml)

### 协作调试（FUT-06）

从工作区菜单或快速操作打开局域网连接。连接信息框一获得焦点，按一次 Esc 应关闭窗口并返回工作区菜单。长按产生的重复按键和输入法组字期间的 Esc 不应关闭窗口。

共享方从设置进入「局域网共享」，按当前会话查看已保存的对端 ID、只读或操作权限及录制授权。核对 Host、会话和代次，排除旧会话与独立录制。名单按显式会话共享列出对端。在线人数按已连接的控制客户端身份去重，按当前有效权限分为只读和可操作。人数不代表订阅数或正在发送的人数。租约另按持有者和会话代次匹配，区分持有与收回中。

运行 `pnpm test:ui e2e/browser/lan-access.spec.ts --grep "LAN session permissions|desktop LAN sharing manages|LAN sharing rejects|two sharing windows"`。分别配对观察者和操作方，直接编辑操作方并降为只读。检查切换对端不沿用录制草稿、列表不展示指纹。按住 Enter，用 Tab 切到配对、保存、解除配对或启停监听按钮。重复按键不能提交变更，松开再按只能触发一次。解除配对还须在确认框中独立确认。

**解除配对。** [窄窗回归](../../e2e/browser/lan-sharing.spec.ts)使用两台 ID 仅末位不同的已配对电脑，一台仅共享录制，一台暂无权限。没有活动串口时，两者仍可独立编辑。第一次点击只预览影响，焦点落在取消。按住 Enter 移到确认不能提交，Esc 返回原按钮。确认后仅向所选对端的原配对版本提交一次，另一台仍能编辑。页面和确认框均不展示指纹。

**两窗口编辑。** 窗口 A 准备授予操作权，B 先取消录制、解除配对或抢先完成首次配对。A 保存时应提示变更、清空旧选择，焦点回到配对信息框。编辑中启停监听也不能让旧选择继承新版本。同一对端解除后重新配对，即使修订号相同，A 也不能解除新配对。重新选择时应显示最新权限。

[#1254](https://github.com/YanChao001/serial-workbench/pull/1254) 的[四目标双 Host 回环](https://github.com/YanChao001/serial-workbench/actions/runs/50882852478)使用候选 `5b1ab7dc`。在 `lan-write-sharing.log` 核对以下结果。客户端上线和写入后仍能按原版本合法撤权，旧草稿不能恢复共享，同指纹重新配对后旧操作被拒，新连接仍可用。

[#1922](https://github.com/YanChao001/serial-workbench/pull/1922) 在 [Windows 双窗口](https://github.com/YanChao001/serial-workbench/actions/runs/52973386427/job/164014633654)核对同一会话和对端。副窗改为只读，主窗旧草稿不能恢复写入或录制。副窗解除并重新配对，主窗旧确认不能解除新配对。`lan-owner/receipt.json` 还确认接管只撤回选中客户端的写权限，读取和本机回环保持可用。`484c17a3` 的副窗截图暴露了会话列表迟到时误提示开串口。[中英文回归](../../e2e/browser/lan-access.spec.ts)核对保存的会话授权先于串口出现时的提示，列表到达后显示原权限，不触发保存。

在「活动」选择已登记的 MCP 客户端，按当前端口发起接管。等待中禁用重复提交，Host 成功结算后显示发起时选定的客户端、端口和受影响操作数。核对 `affectedOperationIds` 数量，不把它当作已取消的发送量。切换客户端、会话代次或连接后，不显示其他对象的回执。失败时不得显示已收回权限。

监听开启且名单可见时，每次查询完成约 3 秒后再刷新。编辑期间暂停，查询失败隐藏旧人数和租约，保留已保存权限。用 `LAN session permissions track` 验证刷新失败、恢复及代次隔离。双 Host 回环核对同一对端两个客户端在接管重连和重新授权后的权限分组。

在实时接收区右键原始记录，打开「会话标注」。操作方输入最多 512 个 UTF-8 字节并共享，等待 Host 结算后回读列表。另一客户端点击「刷新标注」查看创建者、事件序号和正文，点击事件返回原记录。只读方可查看，不可添加。列表只在打开、手动刷新或添加成功时读取。共享结果不明时先刷新核对，避免重复添加。

**刷新与回读。** [#1697](https://github.com/YanChao001/serial-workbench/pull/1697) 用 `pnpm test:ui e2e/browser/receive-context.spec.ts --grep "annotation"` 核对中英窄窗。刷新已有列表时按钮位置与焦点保持不变，旧正文消失，输入保留。填满 64 条后，草稿暂停定位，按 Shift+Tab 从编辑区进入列表，按 End 可见最早一条，Tab 回编辑区。共享成功后回读失败应同时显示两种结果，确认只写一次标注，串口零发送。另见[实时诊断与样本](./host.md#日志诊断fut-02)。

**共享前核对目标。** [#1556](https://github.com/YanChao001/serial-workbench/pull/1556) 在宽窗核对主机、会话、代次和原事件。在 385 × 460 窄窗输入草稿后按 Esc，焦点应落在「取消」。按住不跳过确认，松开再按或点击「取消」返回编辑。按住 Enter 换行后移到共享按钮，重复键不能提交。重新按下只共享一次，关闭后焦点回接收区。组字时不关闭或共享，同一会话换代后关闭旧窗口，没有标注请求和串口写入。另验脚本重连确认显示新目标。

标注只在所属 Host 当前会话内存中保留，最多 64 条。原事件过期后不再返回，关闭会话清空。切换会话或撤权时移除旧内容。活动回执仅含事件序号，录制和串口均不写入标注。运行 `pnpm test:ui e2e/browser/receive-context.spec.ts --grep "session annotations"`，核对定位、只读、撤权、字节上限与刷新失败保留草稿。下文 S12 双 Host 用例另核对同一请求重复提交、跨客户端读取与只读拒写。

在「会话权限」展开对端的客户端名单。核对完整客户端标识，确认接管，等待完成后所选客户端仍可读取，另一客户端仍可操作。对已接管的客户端选择「恢复操作权」并确认。只恢复该会话中该客户端的操作权，不再执行之前的发送。只读共享不能借此恢复写权限。

FUT-06 通过软件验收。Windows 本地运行双 Host 虚拟回环 4 项和无头 LAN 16 项，覆盖同对端双客户端、断线重连、选择与取消、接管或恢复失败、旧修订、错误代次、重复确认及整项撤权。结合[共享标注](https://github.com/YanChao001/serial-workbench/pull/703)验证共享视图、写入仲裁和原事件定位。实机双机、跨平台候选与发行环境另验。

### 共享设置与邀请复制

[#1693](https://github.com/YanChao001/serial-workbench/pull/1693) 运行 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN route"`。在 340 × 480 中文和英文大字号下核对 128 字符主机 ID 与 IPv6 地址。延迟连接回执，检查进度和只读地址，按 Esc、空格并按住回车跨过失败回执，仍只发一次切换请求。焦点回到关联原因的地址框，重选对端后不留旧身份。取消离开保留原草稿和会话。模拟断线回收远端连接，保留对端标识并显示不可用，保存草稿后可返回本机。若切换前已建立新连接，原请求被拒绝，保留当前目标。核对各路径均无串口发送。

[#1692](https://github.com/YanChao001/serial-workbench/pull/1692) 运行 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN client review"`。在同一对端的两个客户端中选第二个，分别测试接管和恢复操作权。展开二次确认，切页再返回，须重新选择操作。确认后延迟权限核对，切页往返或重开会话，放行旧查询后接管和恢复请求均应为零。再延迟已提交的请求，按回车和空格、切页编辑草稿，放行后核对只提交一次且未发串口数据。返回时聚焦包含端口、对端和客户端的结果，无结果时聚焦标题。340 × 520 中文大字下，仅所选行显示操作进度，结果出现后原按钮仍完整可见。

[#1690](https://github.com/YanChao001/serial-workbench/pull/1690) 用[共享设置回归](../../e2e/browser/lan-sharing.spec.ts)分开延迟提交前核对和实际写入。核对期间离页再返回，保留输入、提示未提交，旧查询返回不产生授权，重新确认只提交一次。已提交的配对或解除在后台成功，返回后显示对应电脑的新状态。模拟失败时保留输入，焦点落在行内原因，Tab 到完整可见的重试按钮。按 Enter 再试只增加一次请求。用[会话与录制选择](../../e2e/browser/lan-access.spec.ts)核对保存成功后再次修改立即撤下旧提示。若另一窗口先完成同一对端的配对，只显示一次冲突，重新读取后清除旧选择并保留新版本。中英窄窗检查无浮层遮挡，工作台草稿保留且没有串口发送。

[#1689](https://github.com/YanChao001/serial-workbench/pull/1689) 用[共享设置回归](../../e2e/browser/lan-sharing.spec.ts)延迟首次读取，切页后改变模拟监听地址。返回时不重开旧弹窗，手动打开显示新地址。若启动已提交，切页后接到成功回执，再返回应显示实际监听地址并允许停止。分别在中文窄窗和英文常规窗口核对。启停等待中保留焦点，按钮名称与进度一致、文字不降低透明度，连续按 Enter 和空格不重复调用。启动后聚焦地址，Tab 到停止按钮。停止失败时仍可重试，成功后回到地址输入框，已移到关闭按钮时不抢焦点。验证草稿保留、零串口发送。

[#1795](https://github.com/YanChao001/serial-workbench/pull/1795) 用同一回归在启停期间切离设置，模拟另一窗口把监听端口从 8022 改到 9137。返回时先查状态，等待期间不能复制旧邀请，读取完成后只能复制当前地址。启停回执丢失也要查询，读取失败时聚焦“重新读取”，重试只查状态。两条路径都不重复启停，用户已移走焦点时不抢回。

[#1607](https://github.com/YanChao001/serial-workbench/pull/1607) [连接窗](../../e2e/browser/lan-access.spec.ts)和[共享设置](../../e2e/browser/lan-sharing.spec.ts)使用模拟邀请。第 769 个字符不得被丢弃，超限时保留掩码并阻止后续操作。允许排版换行的 JSON，主机 ID 和地址中的分行不得拼接。有效邀请显示主机 ID，隐藏指纹。监听允许通配地址和端口 0，远端连接须指定目标和非零端口。输入无效时不切换、不监听、不配对。

用[共享弹窗回归](../../e2e/browser/lan-sharing.spec.ts)延迟首次状态查询。在等待时按 Esc，焦点回到管理共享。重新打开后应以最新监听地址为准。读取失败显示原因，重新加载只查状态，未开启监听时焦点回到地址输入框。320 px 大字号下检查中英文按钮无横向溢出。复制期间再次按 Enter 不追加请求，关闭重开后旧的成功或错误提示不能出现在新弹窗。

### 双 Host

[#1723](https://github.com/YanChao001/serial-workbench/pull/1723) [连接栏选择远端设备](../../e2e/browser/lan-access.spec.ts)从带长别名的本地 COM99 切到受控共享端。新鲜目录无匹配时仍显示原端口与未匹配。刷新得到过期目录后显示过期，恢复后用键盘选择长路径设备，焦点回选择器。中英文大字号下核对 320–800 像素窗口，收起仍可辨认局域网来源和 `UART-09`，完整路径及远端地址可从辅助说明读取。680 像素中文过期状态下，当前会话名曾看不见工位号 `08`。现在尾段自身空间不足时从左侧省略，保留末尾编号。1、1.25、2 倍显示密度下复核尾号。没有打开设备、发送、写工作区或从远端读取本机设置。原生窗口缩放另验。

LAN 进程验收使用同源且相邻的 Host、CLI 和 MCP 程序，运行 `node e2e/lan-route.mjs <Host> <CLI> <MCP> <新证据目录>`。脚本启动两份独立 Host，在 B 打开 Virtual Echo 并共享。A 的实际 CLI 验证授权前拒绝、跨进程读写 B 的会话与原操作回执，实际 MCP 验证 B 对命名客户端的独立归属。撤销 A 的 CLI 路由权后 MCP 仍可读取，A 解除配对后确认原 MCP 路由失效，B 本地会话仍可读。收据和命令日志用于软件验收。跨机网卡、USB 设备和控制租约恢复各按相应场景验收。

同机双栈角色模拟运行 `node e2e/lan-route.mjs <Host> <CLI> <MCP> <新证据目录> --loopback-roles`。runner 直接启动并持有同一对 Host，给两份独立 profile 各开一个 Virtual Echo。双方在 IPv4 和 IPv6 回环地址轮流作发起端与会话所属端，逐次核对配对身份、Host 和会话代次、CLI 写入终态以及本地与远端读回的 Raw 来源、游标和字节。每轮停用监听并确认端口释放、客户端收到连接不可用，再从原监听地址重新连接。核对同一配对 actor、Host 实例、会话代次、旧 TX 回执及原 Raw 游标，恢复后仅比较显式发起的新写入，并确认两个自有进程正常退出。四目标原生 Rust 作业复用该脚本。原始事件、程序摘要及进程日志保留在场景证据目录。

CLI 授权或撤权后按操作 ID 读到 `authorization_changed` 终态，再打开设备或验证路由。授权切换时被拒绝的只读终态查询可继续等待，授权和撤权各提交一次。CI 失败时从 `rust-failures-<target>` 取回场景收据、命令结果与独立 Host 日志。

### IPv6 链路本地地址（NET-09）

[#1607](https://github.com/YanChao001/serial-workbench/pull/1607) [地址边界](../../src/features/lan/lan-pairing.test.ts)覆盖未指定地址、端口范围、IPv4 和 IPv6、缺失或无效的接口索引。对端所给的索引合法时仍提示核对本机索引。

在本机监听和远端路由输入中，IPv6 端点使用方括号和端口。链路本地地址须包含这台机器使用的数字接口索引，例如 `[fe80::1%12]:8022`。在接收端填写监听网卡的索引，在发起端填写通往对端的本地网卡索引，两台机器的索引可以不同。先核对缺失或为零的索引被拒绝，再使用各机实测索引检查端点和配对指纹。普通 IPv6 回环、ULA 和 IPv4 继续沿用现有格式。 [IPv6 区域索引](https://datatracker.ietf.org/doc/html/rfc4007#section-11) · [Rust 套接字地址](https://doc.rust-lang.org/std/net/struct.SocketAddrV6.html)

同机链路本地专项运行 `node e2e/lan-route.mjs <Host> <CLI> <MCP> <新证据目录> --link-local '<本机 IPv6 地址%数字接口索引>'`。使用可用网卡的链路本地地址，由系统分配端口。恢复步骤通过停用并重开本轮 Host 的监听完成。Windows 的两种角色均通过，实际监听地址保留作用域，停用后套接字和 CLI 路由都拒绝连接，重开后沿用原配对身份、会话代次、TX 回执和 Raw 游标。两份本地 Raw 与相应远端 Raw 一致，两个自有进程正常退出。候选使用 `main@1dbb7d1b` 的同源应用程序，证据在 `.cache/ipv6-link-local/windows-scoped-initial/receipt.json`。

同源 Windows 应用程序用 `--loopback-roles` 复验 IPv4 和 IPv6 的四种家族与角色组合。四个场景及两个进程的退出均通过，收据在 `.cache/ipv6-link-local/windows-loopback-roles/receipt.json`。

`lan-addresses` 专项在隔离 runner 上分别运行 `--loopback-roles` 和 `--link-local`。后者省略地址时先探测实际可达的本机链路本地地址及数字接口索引。Host 和 CLI 使用数字索引。独立 Node 探测在 Unix 上把数字索引解析为系统接口名，用实际套接字核对监听停止后的连接拒绝。两种模式分别保存 `receipt.json`。同一地址用于复验签名 TCP 双角色、RFC 2217 协商和 UDP 单播。 [Node 接口信息](https://nodejs.org/download/release/v26.13.0/docs/api/os.html#osnetworkinterfaces)

2026-12-09，候选 `40614d5c` 的 Windows x64、Linux x64、macOS Apple Silicon 和 Intel 专项通过。每个目标核对四个双栈回环场景和两个链路本地角色，复查监听停止后重开、同一配对身份、会话代次、Raw 游标和两个自有进程退出。签名 TCP 0.1.1、RFC 2217 0.1.2、UDP 0.1.1 在同一个有作用域的地址上与独立套接字实际通信。四目标复验旧签名包升级保留 profile 的启用和信任决定。双物理机的纯 IPv6 链路、实际 USB 串口、物理断网及正式发行待验。 [四目标收据](https://github.com/YanChao001/serial-workbench/actions/runs/48206923781) · [交付 PR #337](https://github.com/YanChao001/serial-workbench/pull/337)

签名 TCP 和 RFC 2217 专项可用 `SWB_TEST_LINK_LOCAL_IPV6=fe80::…%<数字接口索引>` 指定独立对端的本机 IPv6 地址。按[签名运行时与 SDK](./extensions.md#签名运行时与-sdk)准备固定 Node 和参考包夹具，再运行以下用例。

```sh
cargo test --locked --offline -j1 -p serial-workbench-host --lib native_node_bundled_tcp_opens_both_roles_and_sends_exact_bytes -- --ignored --nocapture
cargo test --locked --offline -j1 -p serial-workbench-host --test client_parity native_node_dynamic_transport_rfc2217_requires_confirmed_serial_settings -- --ignored --nocapture
```

`1fa4ff32` 的[四目标 RFC 2217 预检](https://github.com/YanChao001/serial-workbench/actions/runs/49070074719)覆盖参数不匹配、静默超时、拒绝时无线路请求、DTR 请求与实际值不同、RTS 回读和未确认后新代次重开。[Linux ser2net 与 PTY](https://github.com/YanChao001/serial-workbench/actions/runs/49070070859/job/150941402409)分别用 115200 和 38400 核对内核参数，逐字节核对 `00 ff 0d 0a 11` 与独立回复 `13 ff 00 0a fe`。这里确认的是系统参数和传输内容，物理线速留给仪器验证。

在 Windows 上，随包签名 TCP 的客户端与服务端均和独立对端逐字节核对 5 字节，关闭会话后对端读到 EOF。RFC 2217 使用签名参考包，核对波特率不匹配及静默对端会关闭连接、协商成功后读回 7 字节、重开后取得新会话代次。两项的链路本地和默认 IPv4 回归均通过。日志在 `.cache/ipv6-link-local/` 的 `windows-scoped-tcp.log`、`windows-loopback-tcp.log`、`windows-scoped-rfc2217-retry.log` 和 `windows-loopback-rfc2217.log`。

在两台独立机器上互换角色，检查纯 IPv6 环境中的实际串口和链路本地地址。断开链路后核对未确认写入及旧会话的实际状态。链路恢复后显式打开同一配对路由，校验当前 Host 与会话代次，再从已知游标恢复观察。通过 TCP 和 RFC 2217 连接的 IPv6 收发分别保留对端和 Raw 证据。同机回环、作用域解析和独立 IPv6 套接字用例提供软件证据。两台 Windows 实机、USB 串口及安装验证继续按 M6 执行。

活动跟随核对两个 Host 所见的活动编号和操作者一致。A 只能订阅获准会话的活动，B 收回共享后终止订阅。工作台按所选客户端定位共享会话和配置面板。

S12 软件用例运行 `cargo test --locked -p serial-workbench-host --lib stopped_caller_host_loses_its_interactive_lease_but_owner_settles_independent_tx`。B 共享尚未打开的 Virtual Echo 设备。A 经真实 TCP 请求打开、发现新会话并使用其收发。测试时钟只推进 B 的租约时间，派发屏障控制断线或撤权的时机。核对 B 的原始 TX/RX、旧请求回执、独立任务和 A 重启后重连。B 人工接管选中的客户端时，核对已接纳写入取消、同一对端另一客户端与 B 本机继续写入、所选客户端继续读且重连仍拒绝写入。B 重新授权后试读旧回执并发送新 TX。最后撤销整项共享，核对 A 独立任务在派发前取消而 B 本机写入继续。

桌面 LAN 桥的无窗口检查在准备 `dist` 后运行 `cargo test --locked -p serial-workbench --lib desktop_lan_switch_uses_remote_business_and_local_management`。两份真实 Host 以 TCP 相连。用例核对失败切换保留本机代次，成功切换使用 B 的普通身份收发。窗口的原本机连接继续读取 A 的共享设置，配对管理也落在 A。随后验证远端重连沿用所选身份，返回本机沿用原代次并释放远端连接，B 的会话继续运行。

桌面 LAN 界面用 `pnpm test:ui e2e/browser/lan-access.spec.ts --workers=1` 验证设置中的配对、监听、授权与撤销，以及工作台的连接重试、收发显示、草稿和设置归属。真实 TCP、授权及收发由桌面桥和 LAN 用例验证。

受控双页用例 `two sharing windows` 在两个页面间同步 Host 快照，保留各自表单。先在副页降为只读，再用同一对端重新配对。主页的旧保存和旧解除都应被拒绝。

Windows 原生用例复用桌面 CI 的同源构建，在隔离桌面运行 `pnpm test:e2e --interactive --skip-build --lan`。运行器持有两份 Host 和配置，依次启动 B 和 A 的桌面。B 在启用监听前用两个窗口复验上述冲突，通过 CLI 核对配对标识、修订和共享范围。检查 `lan-owner/receipt.json` 中的 `staleSaveRejected` 和 `staleUnpairRejected`。B 重新授予操作权后共享已打开的串口，接管实际转发的一个 MCP 客户端，验证其他客户端和 B 本机继续收发。A 从工作台连接并打开同一会话，通过桌面收发，跟随命名 MCP 客户端的参数动作，再回到本机 Host。收据、截图、进程日志和构建信息保存在 `artifacts/e2e/lan-desktop-*`。全量四目标 CI 的 Windows 原生作业执行该用例。物理机和实际 USB 串口按 M6 矩阵验收。

候选 `a34739fa` 的 Windows x64 原生双 Host 收据已核对。A 与 B 指向同一 B 端会话。B 接管时只移除选中客户端的写权，读取权限和 B 的回显继续有效。A 从桌面收发，保留本机草稿并跟随 MCP 的参数操作到 19200 波特，B 的会话保持打开。两端进程退出记录与启动进程一致。 [Windows 原生收据与截图](https://github.com/YanChao001/serial-workbench/actions/runs/47229809655/artifacts/15787246801)

### 多客户端写入仲裁（NET-11）

**共享广播目标。** 用 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN broadcast"` 检查读取撤权。勾选共享会话并输入字节，收回读取权限。面板内标明失效目标和原因，保留字节并禁止发送。手动移除失效选择时不提交请求。两路同时发送见[多端口广播](./io.md#多端口广播io-17)。

**共享会话的自动化任务。** 运行 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN scheduled"`。分别打开定时发送、日历定时任务、命令序列、测试套件和规则触发，延迟首条插件授权答复。规则使用带延时的串口自动应答。先收回写权限再恢复，或直接收回读取权限。检查中断后仍可编辑字节或定义，窗口内显示未提交或用例已跳过的原因，窄窗也能直接看到。放行原答复，核对任务提交和直接写入均为零。恢复写权限后需要重新启动。失去读取权限时不再叠加遮挡表单的通知。

**共享发送历史。** 按[发送历史专项](./io.md#发送历史io-06)核对仅有会话权限时的回执列表、预览、逐条重发和断线重连。

**共享文件选择。** 运行 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN file selection"`。在快速发送选择文件时收回读写权限或切换视图。原选择迟到只释放一次，无文件交接。传输面板在已选文件和等待选择时分别收回读取权限，核对原文件、样本和发送资格失效，窗口内显示原因。仅收回写权限再恢复，应能重新选文件，旧选择不能继续发送。已接纳任务仍以主机终态为准。

**共享串口收发。** 用 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN shared editor"` 复验。只读会话允许本地编辑，不发送草稿预检。已明确拒发后改稿，按发送快捷键不能抢在新预检前写入。权限恢复不补发，再次显式发送只写入修改后的字节。收回读取权限后，标签及草稿区显示权限状态，接收视图清空，通知说明清空原因。核对发送及文件发送按钮禁用，保留草稿，全程无新增发送请求。

**断线重试。** 用 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN retry identifies"` 核对中英文。共享主机断线时，通知指明对端，设备栏显示断开。原标签仍可编辑草稿，发送禁用。按住 Enter 只重试一次，等待与失败均保留焦点。恢复主机连接后，手动重新打开同一共享会话，核对离线修改仍在，全程无发送请求或字节。

**共享目标与焦点。** [权限列表与编辑页](../../e2e/browser/lan-access.spec.ts)应按同一设备目录区分重名端口，录制权限也使用相同标识。窄窗核对主机、在线计数和操作。确认行按 Esc 或取消，返回原客户端。按住 Esc 不关闭共享窗口。接管或恢复完成后焦点留在原行。焦点所在客户端消失时，先回到该组的客户端按钮，整组消失时回到窗口标题。用户已移到其他输入框时不抢焦点。

**共享会话确认。** 在会话权限列表选中一个客户端，按住 Enter 进入接管或恢复确认。松开前不应提交。重新按键后只提交一次，核对目标会话、客户端和恢复时的限制修订。保持会话、客户端和限制修订不变，在另一窗口重新配对或修改权限。后台刷新后应退出原确认，提交前复查才发现变化时应提示并停止。另一个客户端始终在线时，原客户端离开再返回也必须重新确认。用 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN session permissions|LAN client"` 复验。

**单 Host 的读写切换。** 沿用[受控重连环境](./connections.md#自动重连conn-07)，将 `SWB_TEST_ACCESS_BROWSER_OUTPUT` 设为独立收据目录的绝对路径。运行 `cargo test --locked -p serial-workbench-host --test device_runtime_host paired_browser_reconnect::paired_browser_observes_read_only_takeover_and_revocation -- --ignored --exact --test-threads=1`。使用真实配对浏览器，CLI、MCP 和本机确认端由临时 IPC 客户端承担。独立产品进程与跨机传输在下方另验。

四目标 `connection-presets` 专项在 `access/` 留存两端回执。中文浏览器配对后应切到 Host 的英文界面。在只读状态选中草稿，按住 Ctrl+Enter（macOS 用 ⌘↵），恢复写入后先松开修饰键，再松开 Enter。核对 `browser-receipt.json` 的 `heldShortcutIgnoredAfterUnlock`，重复键不得覆盖选区或触发发送。重新按快捷键才允许写一次。主机侧接纳量见下方回执。

[三目标预检 `1138abe4`](https://github.com/YanChao001/serial-workbench/actions/runs/50959969407)和[同一提交的 Apple Silicon 补测](https://github.com/YanChao001/serial-workbench/actions/runs/50962419199) 在 Windows、Linux 和两种 Mac 上各通过 95 项连接与配对测试。两端回执确认只读拒发、保留草稿、解锁后忽略长按、接管后拒绝旧端写入、撤权后保持原会话。每个平台的受控对端都只打开一次。跨窗口撤权与重新配对另用受控双页复验。[早期分平台记录](https://github.com/YanChao001/serial-workbench/pull/1250)

2026-12-13 在 Windows 上切到只读后，浏览器保留草稿并继续接收，Host 拒绝写入。恢复写入后显式发送，经确认接管后，指定 MCP 角色仍可读，不能再写。撤回浏览器访问后，CLI 角色可继续写。内存对端只打开一次，按顺序收到 `WEB`、`MCP`、`CLI`，会话代次未变。[联测源码](../../crates/host/tests/support/paired_browser_access.rs)

2026-12-14 在 Windows 复验 UX-06。对照 `host-receipt.json` 的 `beforeBrowserRevoke` 和 `afterBrowserExit`，均从同一 Host 实例、同一会话与代次查询。浏览器撤权前接收 29 B，已接纳发送 6 B。浏览器两条连接关闭后，CLI 角色再写 3 B。待浏览器测试进程正常退出，接收仍为 29 B，已接纳发送累计 9 B，两次未知发送量均为 0。只读拒绝与接管后被拒的写入未计入成功量。该场景不覆盖进程崩溃、所有客户端同时退出、协议帧数或线路错误。

在上述双 Host S12 场景中，A 的两个独立客户端从同一个 Raw 游标开始读，各自确认已收到的批次。一个读者暂不授予流量额度，另一个持续读取。持有独占租约的客户端写入含 `00` 和 `FF` 的数据后，持续读者收到完整回显，竞争写入仍在排队。暂停的读者取得额度后，核对同一份字节、源事件和会话代次。释放独占租约后，核对竞争者的写入结果和两个读者的回显。回执还核对租约持有人、两笔写入的操作者和定向接管的本机操作者。

`lan-write` 专项同时验证按操作者轮转且单笔写入完整、定向接管等待已下发写入且保留另一客户端的租约、BREAK 清理结果未知时的保护，以及租约、排队和写入的独立期限。物理复验使用两台机器互换角色和已获准的 USB 串口回环，沿用同样的原始字节、授权变更和操作回执检查。 [运行方式](../testing.md#rust-与生成)

2026-12-09 候选 `8867f893` 在 Windows x64、Linux x64、macOS Apple Silicon 和 macOS Intel 各通过五个定向用例及 Host Clippy。每个目标的 `lan-write-route.log` 记录独立读者、独占释放、事务过期、定向接管和共享撤销的结果。物理双机、USB 串口回环和正式发行继续验收。 [四目标作业与原始日志](https://github.com/YanChao001/serial-workbench/actions/runs/48196261755) · [验收 PR #335](https://github.com/YanChao001/serial-workbench/pull/335)

### 固定版本录制共享

[#1694](https://github.com/YanChao001/serial-workbench/pull/1694) 运行 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN directory|workbench commands follow|desktop workbench opens shared recordings|desktop replays a fixed LAN"`。检查工作区菜单、命令面板和打开回放入口。中英文大字窄窗下核对主机、地址和只差末位的长录制 ID。延迟刷新后旧条目立即消失，重新读取按钮位置和焦点不变，回车或空格不重复查询。依次返回错误、空列表和正常条目，均可原位重试。按住回车跨过版本更新并移焦，不能打开或回放。32 条录制从末行反向移焦，名称和版本应与焦点一起可见。关闭重开后拦截异主机和过期结果，断线隐藏目录，撤权清除已显示的内容。

[#1691](https://github.com/YanChao001/serial-workbench/pull/1691) 运行 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN scope"`。从已保存和刚勾选的录制许可分别切到「不共享」，再选「仅查看」，界面与请求都应不含录制许可。直接切换查看和操作权限时保留独立勾选。恢复原值后无保存按钮。提交前核对期间重开串口，不提交旧代授权。编辑或核对期间模拟录制从版本 2 更新到 3，原行显示失效版本和改选说明。取消该项或明确选择版本 3 后，检查请求只含预期授权，其他编辑保留。

已封存录制可从 B 端本机控制的 `lan --params-json` 配置共享。将 B 的录制发布回执 `captureRef` 的 Host 和 ID 用作 `target`，设 `target.kind = "capture"`、`access = "readOnly"` 和 `captureRevision` 为回执的固定版本。提交的 `setShares` 同时保留该对端其余授权项。A 由获准客户端通过原 LAN 路由提交 `capture.verify`、`capture.tail` 或 `replay.open`，传完整固定引用。撤销录制共享后复查现有回放读者和录制引用，并对照 B 的独立本地会话。

B 的桌面在「设置 → 局域网共享」中选择录制及版本，A 连接 B 后从工作台菜单打开「共享录制」。授权、打开和回放使用完整录制 ID。用末八位和版本均相同的两条录制，核对窄窗下每个选择框对应的 ID、授权请求只含所选录制，以及打开按钮的无障碍描述包含完整 ID 和版本。`pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/capture-tail.spec.ts --workers=1` 用桌面 IPC 夹具验证窄窗授权、同一对端的串口授权保留、A 打开指定版本的只读录制、焦点返回、撤权后清除已显示内容及重开目录后不再列出记录。录制页复用最多 100 条、256 KiB 的验证尾部。截图保存在 `artifacts/browser/`。双 Host 用例同时在真实 TLS 链路验证目录在授权前、撤权后以及旧版本失效时为空，重新授权后只列出获准新版本。

运行 `cargo test --locked -p serial-workbench-host --lib paired_host_reads_only_the_explicitly_shared_capture_revision -- --test-threads=1 --nocapture`。B 在 Virtual Echo 上录制 A 实际经 TLS 发送的二进制字节。录制封存后，A 从原 LAN 通道验证录制并读取回放，逐事件比对 B 的实时 Raw，覆盖两种方向、会话及实例代次、序号与源端时间。没有录制授权、请求中省略 revision、用操作权限共享录制或指定错误版本均被拒绝。撤销录制授权同时收回只读尾部与已打开的回放，B 的实时会话保持原样。B 续录发布第 2 版后，旧授权只能指向已失效的第 1 版。明确授权第 2 版才可读取，旧回放读者仍被拒绝。日志记录原始样本、指纹、已验证条数和代次。

### 从 A 发起 B 端录制

运行 `cargo test --locked -p serial-workbench-host --lib paired_client_starts_and_rejoins_an_owner_host_recording -- --test-threads=1 --nocapture`。用独立 Host profile、真实 TLS 和 B 的 Virtual Echo。B 保持串口共享并单独启用当前会话的 `recording`。A 用 `lan.recording.start` 以 B 的会话目标和 `independent` 接纳录制。拒绝缺少录制授权、错误会话代次及远端传入的路径。断开 A 的连接后用原 actor、requestContext 和 request ID 确认同一运行操作，再读取进度并调用 `capture.stop`。核对固定录制中结算的 TX、RX、B 的 Host ID 与会话代次。其他远端 actor 不能查看该录制回执或内容。移除录制授权后，正在运行的远端录制结算失败，已封存录制的内容访问收回，同一串口仍能正常收发。B 的录制作业查询在重连后返回同一运行回执，能读取终态，并按发起 actor 和原会话授权过滤。撤销会话共享后查询为空。

桌面用 `pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/capture-tail.spec.ts --workers=1`。B 在 420×780 深色窄窗中单独启停录制许可，核对同一串口和已封存录制的共享。A 从已共享会话的「录制」面板开始作业，核对授权前不可操作、目标为对端、未打开本机选址、重连后保留同一运行作业。比较停止后的等待提示和封存后的「打开录制」，确认对端固定引用通过 Raw 接口读取。模拟 B 端写入失败且保留录制引用，中英文各重开面板两次。核对失败原因已本地化，已同步 3 条、已验证 0 条，容器未完成。不得显示私有报错、重复通知或提供封存录制的打开入口。截图在 `artifacts/browser/`。无头测试走桌面 IPC 夹具，真实 TLS 和原始字节使用双 Host 用例验证。跨平台和物理双机按各自条件继续验收。

### LAN 远端完整回放

Windows 双 Host 用例沿用 `cargo test --locked -p serial-workbench-host --lib lan:: -- --test-threads=1 --nocapture`。由 A 以 B 的固定版本开启回放，逐记录比对与验证尾部和在线 Raw 的原始数据。核对同一对端的其他 actor 不能访问这个读者，暂停定位回执、单步、字节搜索和关闭有效。撤权后读取与既有控制回执均被拒绝。重新授予同一版本可重新读取。只授予续录版本时旧控制回执仍不可读。另一用例从 A 自己在 B 封存的录制回放，验证相同来源的控制和关闭回执。

桌面执行 `pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/replay-layout.spec.ts --workers=1`。从工作台「打开回放」选择共享录制固定版本，核对无本机文件选择器、原回放区加载、暂停和单步、撤权清除已显示记录。宽窗录制选择与窄窗回放的截图保存在 `artifacts/browser/`。实际 TLS 与源端授权由双 Host 用例验证。

### LAN 同样本字段与图表

本机从仓库根目录准备可写的 `.cache/`，将同一收据路径传给双 Host 和无头 Chromium。以下为 PowerShell 命令。

```powershell
$env:SWB_TEST_LAN_REPLAY_RECEIPT = Join-Path (Get-Location).Path '.cache/lan-replay-parity.json'
cargo test --locked -p serial-workbench-host --lib paired_host_reads_only_the_explicitly_shared_capture_revision -- --nocapture
pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/replay-layout.spec.ts --workers=1
```

2026-12-13 在 Windows 上通过两个本地双 Host 用例与浏览器联测。用例在回环地址通信，虚拟分支跳过系统设备扫描。两次 RX 相隔 68 ms，浏览器比对了本机与远端的相同来源、字段点和 CSV。Host 收据 SHA-256 为 `9d3bf970356bd2265fe9f753884a97efd41e3505e5b49d5b4af83bdbbc8fc96d`。

双 Host 用 Virtual Echo 发送两次 `00 FF 52 58 0D 0A`，等待 Raw 与写入回执后封存一次录制。在 B 本机和已配对的 A 分别打开同一固定版本，逐条对照来源、方向、序号、时钟与时间、字节范围和原始数据，核对源端两次 RX 的时间差为正。Host 收据保存两份实际回放响应及已核验的源录制指纹。

无头桌面将两份响应分别喂给本机活动定位和 LAN 共享录制入口。按起点 0、帧宽 2、大端无符号整数、倍率 0.5 与单位 V 解析，同样应得到 6 帧、数值 127.5／10540／1669 各两次、相同的曲线点和 CSV。第 6 帧的 `0D 0A` 定位到原录制第 5 条记录的字节区间 `[10, 12)`。撤权场景核对图表与 HEX 一并清除。无头用例在 `artifacts/browser/` 保存两张截图和 `sealed-replay-parity.json`。环境变量未设置时，日常浏览器测试仍覆盖远端的选区预填和撤权清除。物理双机、USB 串口及安装验证继续按 M6 执行。

Windows 候选 `c0021e4` 中 Host 局域网 7 项、前端定向 32 项、无头 LAN 与回放 16 项通过。用于无头对照的源录制指纹为 `0430d11f9448daf62f8fafca3270e24cdb397387c45b415a58ffbdeb39bee46c`，RX 源端时间差为 52 ms。机读对照摘要的 SHA-256 为 `18533d5177e63ec4908fdf6c73864e1f2211b11e450a6e91f01a7a8505b596e3`，本机复查目录为 `.cache/lan-replay-field-parity/0430d11f/`。 [交付 PR #200](https://github.com/YanChao001/serial-workbench/pull/200)

Windows 从 `main@98b5d6e8` 的代码单机复验 Virtual Echo。Host 封存 6 条记录，两次 RX 的源端时间差为 62 ms。本地与 LAN 的工作台对照得到 6 帧，相同曲线、CSV 和字节定位 `[10, 12)`。Host 与浏览器收据的 SHA-256 分别为 `22c5646dafcad3729743f2442c9764fde90647fdd409d17460a5b9219effb287` 与 `9f34abd31e45a095792592e202beac6e04867ab626f0c34bc28cb81d1ebff34f`。本机证据在 `.cache/lan-replay-parity-20261204-073346/`。

四目标里程碑的 Rust 作业在原有工作区测试中保存双 Host TLS 回放收据，复用已构建的工作台和同一收据运行 Chromium 对照。双栈角色互换和 MCP 原操作恢复共用该批次编译的 Host、CLI 和 MCP。每个目标保留 `lan-core-<target>`，内含回放 Host 与浏览器收据、双栈和 MCP 收据、截图及日志。 在同一作业进入运行时构建与故障用例前上传，以便后续阶段中断时仍能复查已取得的 LAN 证据。物理双机与正式安装仍按各自专项留证。

候选 `fffb7a62` 的四目标 Rust、原生桌面和质量门禁均通过。已核对同一封存录制的原字节、字段、曲线、CSV 与字节定位，以及 IPv4/IPv6 角色互换和 MCP 断线后的原操作、重复与冲突请求。候选与 `main@8bdb32bf` 的提交树一致。具体收据按目标查看。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15813116262) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15812386478) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15812921789) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15813162356) · [完整门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952)

Windows x64 原生桌面还核对了授权共享会话上的系统文件选择器、快捷发送、高级选区及关闭时的草稿确认。Windows 同机 COM5 证据覆盖设备和会话两级授权、源端异常重启、只读诊断、实际配对浏览器与 LAN 的写入顺序。正式 CLI 批次通过两个隔离 Host 核对会话引用、原操作恢复和失败后的零写入。独立物理双机、USB 拔插及正式签名安装继续按各自条件验收。 [Windows 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15810889424) · [交付 PR 与本机收据索引](https://github.com/YanChao001/serial-workbench/pull/208)

### LAN 签名分帧与独立定时发送

在当前目标准备已验证的 `SWB_NODE_RUNTIME_TEST_ROOT`，按签名 SDK 验收执行 `pnpm plugin-sdk:fixture`。用现有的 Host 客户端回归执行两个专项。

```sh
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_reference_framing_reads_real_session_and_preserves_ranges -- --ignored --test-threads=1 --nocapture
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_lan_repeat_remains_on_the_owner_while_caller_is_disconnected -- --ignored --test-threads=1 --nocapture
```

只读共享下，A 以 MCP 身份调用 B 本机已确认的签名分帧插件。B 的原始字节产生相同两帧和来源区间，文件引用属于 B 并经 Raw 读取。撤销共享后，旧引用读取被拒绝。

可操作共享下，A 发起由 B 的随包签名自动化接纳的独立定时发送，之后停止 B 的 LAN 监听。B 在断线期间完成三笔写入，逐笔核对终态并读回全部九字节。A 重新附着后查询原任务，核对输出中的三笔写入 ID 与 B 的 Raw 一致。按原请求上下文重试仍返回同一操作。Windows 本机两个用例已运行，四目标在已有签名 Node 动态验收步骤复验。

### COM5 实机封存录制与 LAN 回放

Windows 上已确认 COM5 为 TX/RX 短接回环并允许测试写入时，从仓库根目录运行。每次选用一个新的证据目录。

```powershell
$evidence = '.cache/lan-physical-replay-new'
New-Item -ItemType Directory -Path $evidence | Out-Null
$env:SWB_TEST_LAN_LOOPBACK_PORT = 'COM5'
$env:SWB_TEST_LAN_REPLAY_RECEIPT = Join-Path (Resolve-Path $evidence).Path 'host-replay-receipt.json'
cargo test --locked -p serial-workbench-host --lib paired_host_replays_physical_loopback_recording -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/replay-layout.spec.ts --workers=1
```

B 从系统枚举中选择明示端口，按 115200 8N1、无流控打开，在源侧启动原始录制。A 经实际 TLS 分两次发送 `00 FF 52 58 0D 0A`，逐字节核对回环，等待录制写入后封存一次。对照在线 Raw、固定版本验证尾部、B 的本机回放与 A 的 LAN 回放，核对原始数据、TX 接纳范围、记录号、Host 与会话代次、方向和源端时间。继续检查单步、搜索、撤权，以及只授权追加后的新版本时旧读者仍不能读取。完成后关闭实际串口。测试保存初版 `host-replay-receipt.swbr` 和通过全部检查后写出的机读收据。

无头工作台使用两条路径实际读出的响应，沿用同样本字段配置，检查 6 帧数值、曲线及 CSV 一致。最后一帧的 `0D 0A` 要定位到实际覆盖 `[10, 12)` 的原录制记录，允许该区间由多个 RX 记录组成。本次单机串口回环保留 LAN-01 和 LOG-01 可复查的实机证据。物理双机、故障注入、异常退出恢复与正式安装按对应范围继续验收。

Windows 候选 `6592950` 通过 Host LAN 7 项、显式 COM5 实机 1 项、使用实机回放响应的无头 Chromium 16 项，复用 Virtual Echo 收据的同样本用例另行通过。实机样本产生 6 条记录，两次首条 RX 的源端时间相差 123 ms。Host 和浏览器机读收据的 SHA-256 分别为 `74cef2e543de95fa27b48827f848c257aa5f5c8b0131566616368abaf1d3c916` 与 `d3d35f42c2e49de2b498b4380a9fa69403434e8791547895617f1acab79d7dc4`。原始目录、收据与两条路径的图表位于 `.cache/lan-physical-replay/2a0a44c5/`。 [交付 PR #202](https://github.com/YanChao001/serial-workbench/pull/202)

### LAN MCP 断线恢复与串口回环

[双 Host 配置回归](../../crates/host/tests/session_tx/lan_receipts.rs)（`db4a1f80`）在两个隔离 profile 中用真实 LAN 连接和受控串口后端验证部分配置。发起人申请取消时先看到 `CancelRequested`，最终回执仍包含拒绝字段与实际读回。显式断网重连后查询或重提原请求均未第二次改参，设备只打开一次。两端在待确认期间均不能写入。本地按最新修订确认后，远端新提交的发送只写一次，不能代取消本地请求。此处验证显式重连，设备重试次数与退避见[连接专项](./connections.md#自动重连conn-07)。

在仓库根目录用以下命令构建同源 Host、CLI 和 MCP，使用新证据目录运行生产协议上的双 Host 场景。

```powershell
cargo build --locked -p serial-workbench-host -p serial-workbench-cli -p serial-workbench-mcp
$bin = 'src-tauri/target/debug'
node e2e/lan-route.mjs "$bin/serial-workbench-host.exe" "$bin/serial-workbench-cli.exe" "$bin/serial-workbench-mcp.exe" .cache/lan-mcp-virtual
```

A 通过实际 MCP 进程写入 B，B 的本机活动和受限会话投影指向同一 actor、请求和操作。暂停 B 的监听以断开原链路，再在同一地址启用。保留同一 MCP 进程，查询原操作终态并以原请求号重复调用。相同内容返回原操作，冲突内容返回 `REQUEST_CONFLICT`。从写入确认后的 Raw 游标查询，检查额外原始事件为零。随后复验参数同步、撤销配对和 B 本机会话连续性。

Windows 已接线且明确允许 115200 8N1 的 TX/RX 短接回环时，可把证据目录改为新的目录并在末尾传入 `--serial-loopback COM5`。B 只打开明确指定的端口，使用 115200 8N1 且关闭流控。CLI 的 `00 41 0D 0A FF` 和 MCP 的 `5A` 必须逐字节回读。收据保存实际配置、原始事件、进程和二进制摘要。此场景使用一台电脑上的两个隔离 Host。

工作台无头场景运行 `pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/host-unavailable.spec.ts e2e/browser/replay-layout.spec.ts --workers=1`。保持已选择的 MCP 跟随对象，断开并在离线期间产生一条新的会话活动。显式重试后定位到新活动及原会话，已有活动不再打开旧面板，观察行为不得提交设备操作。回本机后继续检查原工作区设置与草稿。完整物理双机、USB 拔插、跨平台及发行取证依各自范围继续。

Windows 候选 `6030b6f` 通过 Host LAN 7 项、MCP Rust 17 项及无头 Chromium 23 项。Virtual Echo 和 COM5 的进程测试均用实际 TLS，COM5 还确认两个隔离 Host 正常退出。收据 SHA-256 为 `c304dee5282c2cdeda94cdbc54a909b3a39cdfef33ecc45938fc5d875fe4e0a9`。本机日志和截图保存在 `.cache/lan-mcp-reconnect/`。 [交付 PR #201](https://github.com/YanChao001/serial-workbench/pull/201)

LAN 写入故障专项运行 `cargo test --locked -p serial-workbench-host --test session_tx lan_receipts::mcp_route -- --test-threads=1`。两份隔离 Host 通过实际 TLS 连接，A 以 MCP 客户端身份使用正常路由。B 的测试传输只接纳五字节中的两字节，分别返回部分写入和尾部结果未知。断开监听后以原地址重新连接，A 核对同一操作、已接纳区间 `[0, 2)` 和各自的未知区间。保留原接纳上下文重试时，B 在整个场景仅调用一次写入后端。

独立进程故障用例等 B 的写入已下发、范围仍未知时终止该测试进程。B 使用原配置重启后，A 查询到原操作为 `unknown`，保留 `[0, 5)`、原请求和调用者。旧 Host 代次的请求被拒绝，新实例零后端打开和零写入。两项场景均已在 Windows 本机运行，适用平台复验随 LAN-01 里程碑取证。

### LAN 慢读者的 Raw 缺口

运行 `cargo test --locked -p serial-workbench-host --test stream_budget small_raw_reader_can_deliver_exact_gap_after_zero_credit_backlog -- --exact`。订阅使用 64 KiB 队列与零初始授信，源端生成 24 组发送意图、终态回执和回显。恢复授信后，核对缺口、已发送记录和游标按源序号无重叠地覆盖原范围，RX 与 TX 缺失区间分别匹配源字节偏移。源端可读取全部记录，同一订阅仍可继续接收。读者内存与授信沿用原预算。

### LAN 文件发送

Windows Host 专项运行 `cargo test --locked -p serial-workbench-host --test session_tx lan_file_handoff -- --test-threads=1`。两端经实际 TLS 连接。只读配对、直接本机 IPC 和其他 Host 目标的上传均被拒绝。暂停或撤权前只存在临时上传时，后续分块和旧上传编号无法继续使用。有效连接封存五字节并发送区间 `[1, 4)`，B 的传输端只收到 `02 03 04`。写入接纳后断开 B 的监听，重连以原请求上下文查询到同一操作和三字节回执，未发生第二次写入。

Windows 桌面桥接运行 `cargo test --locked -p serial-workbench --lib desktop_lan_switch_uses_remote_business_and_local_management -- --test-threads=1`。A 的桌面原生服务读取 65,553 字节的本机文件，通过两个上传分块交接给 B。测试拒绝用另一窗口、另一连接代次或同一票据重领文件。B 的原操作终态为成功，Raw TX 逐字节等于来源文件的选定区间，未知字节为零。前端定向测试核对取消选择和会话切换后不提交。

Windows 里程碑复用原生双 Host 桌面场景。在 A 的已授权共享会话点击「发送文件」，先取消系统选择并核对 B 的接纳和未知字节计数，再通过同一选择器打开中文文件名的样本。B 的接纳数只增加样本字节数，A 读到回显，选择器回焦。该场景在隔离 Windows CI 中保存截图和回执。物理双机用同一入口复验实际串口。

Windows 上使用已明确授权的 TX/RX 短接端口，通过 `SWB_TEST_LAN_FILE_COM` 指定端口，再运行 `cargo test --locked -p serial-workbench --lib desktop_lan_file_approved_com_loopback -- --ignored --nocapture --test-threads=1`。两份独立 profile 经 TLS 连接，只有 B 打开串口。COM5（CH340）在 115200 8N1、无流控条件下，两次均接纳 513 字节并逐字节回读 513 字节，未知为零。来源文件 SHA-256 为 `c2525d534358baf2020a2560015aa2adbd23d94eeec6455c24092aafdd8cf1b5`。本机复查收据在 `.cache/lan-file-com5-20261204-085353/com5-receipt.json`，产品候选为 `74f8e0b`，收据同时保留测试源码和实际测试程序的摘要。M6 的独立物理双机与正式安装继续验收。

Windows 双 Host 还用 65,553 字节文件核对「传输选项」。预览从 A 的已选句柄读取，最长 16 字节，未接纳发送。B 按偏移 `37`、长度 `65497`、分块 `4096`、每秒 `512000` 字节和 `2` 毫秒分块间隔发送。Raw TX 逐字节等于选区，首笔回执保留原文件偏移并与第一个发送块一致，未知字节为零。前端用例覆盖修改范围和速率、换会话时释放票据。 候选 `43456119` 的无头预检复现了共享会话中源文件无法选择。修复后从生产工作台菜单打开共享会话的传输选项。无头夹具只替换原生命令，核对选区 HEX、一次发送请求及其偏移、长度和速率，并验证 Provider 继续隔离本机文件登记与可信脚本入口。隔离 Windows 场景安排系统选文件、预览未发送及实际选区回显，随四目标里程碑运行。 [已取消的四目标批次](https://github.com/YanChao001/serial-workbench/actions/runs/47243528732)

候选 `9d3f6242` 的 Windows 原生取证已观察到系统选择器发送后的回显，但 B 的会话指标漏计分块写入。Host 回归复现了回执已接纳 3 字节、未知 1 字节而会话接纳量仍为 0。修复后运行 `cargo test --locked -p serial-workbench-host --test file_transfer`，14 项通过。测试核对分块和普通发送累加、未知范围单列、速率计数与取消后的已知前缀。双 Host 桌面桥接额外检查 B 的计数增量等于传输回执。COM5 修复后再次逐字节回读 513 字节，会话接纳量增加 513，未知量增量为 0。本机复查日志为 `.cache/lan-milestone-ci-47246506731/com5-bridge-metrics.log`。原生窗口继续按相同增量断言复验。 [失败的 Windows 原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/47246506731/job/144751019111) · [候选 PR #208](https://github.com/YanChao001/serial-workbench/pull/208)

候选 `cab42667` 的 Windows 原生场景核对了整文件回显和 B 端累计字节，随后高级面板因快捷发送只留有接纳回执而持续显示排队。上层继续按原操作 ID 读取至终态。定向回归覆盖关闭提交界面后保留观察，生产构建的无头工作台用例核对排队时禁用、终态后启用选源、选区预览阶段零新增发送及最终精确参数。Windows Rust 同批在 10 秒等待多块传输结束时超时。桌面桥复验改用与工作台相同的查询和 250 毫秒轮询，在资源竞争的运行器上保留 45 秒总限并输出最后观察到的进度，原始字节、偏移及未知量断言不变。 [Windows 原生失败](https://github.com/YanChao001/serial-workbench/actions/runs/47249522486/job/144774999686) · [Windows Rust 超时](https://github.com/YanChao001/serial-workbench/actions/runs/47249522486/job/144777657130)

候选 `d41349a4` 的 Windows 原生截图确认整文件已经完成，B 接纳 32 字节且未知为零。高级面板的选源仍禁用。用真实双 Host 查询确认配对客户端的目录缺少普通 `transfer.file`，同时当前共享会话的 `session.tx` 可用且授权通过。原生交接入口改用当前会话的发送授权；浏览器路径继续核对其独立交接所需的动作目录。回归先按真实目录缺项复现，然后核对拒绝时禁用、允许时可选文件与精确预览、提交前零写入。 [Windows 定向复验现场](https://github.com/YanChao001/serial-workbench/actions/runs/47258160144/artifacts/15805874542)

候选 `4a4f3f0d` 的 Windows 原生验收通过取消选择、32 字节整文件发送、选区预览以及 14 字节高级发送的回显和累计计数。测试随后在关闭面板时停在未保存设置的确认窗。验收脚本现显式放弃本次临时选项并继续，核对关闭后仍为同一共享会话、接纳计数与未知计数保持结算值。 [Windows 高级发送现场](https://github.com/YanChao001/serial-workbench/actions/runs/47260576280/artifacts/15806244255)

同机以 WLAN IPv4 和带作用域的 IPv6 分别连接两个隔离 Host。Host、CLI 和 MCP 的可执行文件摘要一致，B 使用 CH340 COM5 驱动 `4.0.2026.2`（wch.cn），按 115200 8N1 逐字节回读两条测试载荷。每种地址的断线前后各记录 32 次已附着的只读会话查询，保留本机 IPC、网络转发与 Host 处理的合计往返，以及按 1 毫秒墙钟粒度计算的偏移区间。两次均验证恢复原操作和重复请求不新增 Raw。本机收据在 `.cache/lan-milestone-ci-47258160144/com5-dual-stack-local-summary.json`。独立物理双机的链路 RTT、载荷一致性、时钟偏移误差及升级继续按 M6 取证。

### 本机接管

**接管期间切换。** [#1791](https://github.com/YanChao001/serial-workbench/pull/1791) 在下方中英文场景延迟接管结果。同一连接仍有请求时，切换客户端或重新连接串口，接管按钮保持可见并禁用，等待提示标明原客户端和端口。收到回执后，只在原客户端和会话代次显示结果。关闭活动面板后发送草稿可继续编辑，重新打开时保留内容。切换与等待期间零发送。

[工作台组件测试](../../src/features/workbench/workspace-layout.test.tsx)另验连接代次更新、卸载后重新挂载。前一个请求迟到时不能解除新请求的等待或替它报告成功。窗口卸载结束本地等待，主机侧权限变化仍以实际回执为准。

[#1625](https://github.com/YanChao001/serial-workbench/pull/1625) 打开「活动」，[加载中关闭并重开](../../e2e/browser/workbench-startup.spec.ts)应看到活动记录状态，Esc 返回入口。无记录、所选客户端暂无活动和[只有后台操作](../../src/features/workbench/activity-panel.test.tsx)分别提示。可选客户端存在时，[选择前说明自动跟随](../../e2e/browser/activity-takeover.spec.ts)，切换后核对跟随状态、原接管回执消失且不新增接管请求。

[#1544](https://github.com/YanChao001/serial-workbench/pull/1544) 用 `pnpm test:ui e2e/browser/activity-takeover.spec.ts` 验证 420 px 中文深色和 1240 px 英文浅色。选择客户端，按住回车再用 Tab 移到接管，模拟主机收到零次接管请求。暂停跟随也不修改写权。独立按下回车仅向选中客户端和当前串口代次发起一次请求。等主机结算后核对影响数量，再选另一客户端，原回执消失。

[#1915](https://github.com/YanChao001/serial-workbench/pull/1915) 在「活动 → 详情」点「查看操作输入」才读取参数。用[受控对端](../../e2e/browser/operation-input.spec.ts)在 420 × 640 中文深色和英文浅色窗口检查 BREAK 时长与单位同排，回车展开「完整参数」，Tab 进入高亮原文，Esc 回到详情按钮。只查询一次，无发送。[组件测试](../../src/features/workbench/operation-input.test.tsx)核对串口配置、完整 TX 文本与 HEX、四种隐藏原因、拒绝重读清空旧值和切换目标丢弃晚结果。粘贴和协议样本超过 256 字节时标明预览范围，完整参数按需展开。

FUT-03 由外部客户端把意图转换为已登记动作。工作台在「活动」选择 MCP 客户端，只有绑定窗口跟随。编辑草稿时暂缓跳转，并发活动按开始顺序定位，轮询不重复打开工具。暂停跟随后客户端仍可执行已授权动作。要收回写权，选择当前串口和对应客户端发起接管，等在途操作结算后再看终态。

- [四目标配对验收](https://github.com/YanChao001/serial-workbench/actions/runs/49680623795)核对 `mcpFollow` 的窗口隔离、草稿、活动顺序和暂停期间的 Virtual Echo 回显。[Windows 原生审批](https://github.com/YanChao001/serial-workbench/actions/runs/49680623795/job/153036075813)只撤销选中 MCP 的写权，浏览器看见接管终态，随后撤销浏览器仍保留原会话。双 Host 跟随至 19200 波特的参数操作见[原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47229809655/artifacts/15787246801)。
- [Host 与桌面桥测试](https://github.com/YanChao001/serial-workbench/actions/runs/49662939135/job/152970219915)分三组。用 `cargo test --locked -p serial-workbench-host --test control_state takeover` 核对在途结算、重新授权和无法确认的控制结果。另用 `cargo test --locked -p serial-workbench-host --lib takeover_waits_for_the_selected_admission_but_not_another_serial_port` 确认等待接纳中的请求不会阻塞另一个串口。准备 `dist/` 后用 `cargo test --locked -p serial-workbench --lib desktop_takeover_revokes_the_selected_actor_and_keeps_the_session` 核对撤销范围和原会话代次。
