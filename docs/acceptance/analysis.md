# 数据分析与导出验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[高级统计窗口](#高级统计窗口viz-05) · [专业频谱、瀑布图与直方图](#专业频谱瀑布图与直方图viz-04) · [专业跨源 XY 与李萨如](#专业跨源-xy-与李萨如viz-06) · [离线 UART 波形包](#离线-uart-波形包diag-08) · [字段图表 CSV](#字段图表-csvviz-13)

[MDF4 专业导出](#mdf4-专业导出viz-13)

## 高级统计窗口（VIZ-05）

[#1914](https://github.com/YanChao001/serial-workbench/pull/1914) [中英文对比表](../../e2e/browser/plugins.spec.ts)在 400 像素宽窗选第 14 个窗口，展开后核对 `[39, 40)` 和裁剪状态。横滚到 P99 后，点第 13 行，按 ↑ 到第 12 行，再从下拉回第 1 行。核对行号、焦点、完整时间与横向位置。与[总线负载](./protocols.md#总线负载viz-10)共用[当前行定位](../../src/lib/reveal-current-table-row.ts)。

[#1631](https://github.com/YanChao001/serial-workbench/pull/1631) [统计窗口键盘回归](../../e2e/browser/plugins.spec.ts)分别用中文深色和英文浅色输入样本。样本框内回车换行。在窗口长度和步长内用回车结束组字，继续按住不得启动插件或产生报告。松开再按提交一次，对照首个区间、三次显式调用及后续时间窗报告。

[#1614](https://github.com/YanChao001/serial-workbench/pull/1614) [中英文表单](../../e2e/browser/plugins.spec.ts)核对 65 字符时钟标识和 21 位时间原点。保留完整输入，定位第一个有误的设置并选中超长部分。分行步长未更正前不能发起计算。提示紧邻错误字段。样本超过 524288 字符时禁用分析，改成数组后提示需要 JSON 对象，恢复样本后核对高位时钟。

高级统计扩展的动作是 `swb.reference.statistics.windows`，作用目标为 Host。输入包含 `firstPosition`、`expectedSlots`、`samples` 和 `window`，可附 `unit`。样本值可用安全整数或十进制字符串传输，小数用字符串。以下输入声明 5、6、7 三个计划槽位，提交其中两个值。

```json
{
  "firstPosition": "5",
  "expectedSlots": 3,
  "unit": "V",
  "samples": [
    { "position": "5", "value": "1.25" },
    { "position": "7", "value": 2 }
  ],
  "window": { "kind": "count", "length": "2", "step": "1" }
}
```

前两窗分别覆盖 `[5, 7)`、`[6, 8)`，两窗的缺值率均为 1/2。最后一窗裁剪为 `[7, 8)`，缺值率为 0。时间窗使用 `kind: "time"`，并声明 `clockId`、`originMonoNs` 和 `periodNs`，窗口长度和步长用纳秒。单次上限为 8192 个计划槽、512 个样本及 128 个窗口。

运行 `node --test scripts/reference-statistics.test.mjs`，验证输入和报告 schema、半开边界、高位整数、尾窗、全缺样、无计划采样点及取消。对照[图表样本](./charts.md#有效样本横轴viz-01)检查相邻读数的总体标准差和正负抵消后的均值。缺样计入缺点率，不参与均值或方差的分母。准备验收包时，使用 `pnpm exec esbuild packages/plugin-sdk/examples/reference-statistics/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/reference-statistics/main.js`，再调用 `sign_reference_statistics` 示例签名。安装后按来源信任流程登记，并通过 Host 动作读回报告文件。

四目标原生检查复用实际 Host 的 `native_node_dynamic_statistics_reads_windows_from_signed_package`。用 `pnpm plugin-sdk:fixture` 编译时纳入同源窗口扩展，测试按真实包清单和临时密钥签名。核对来源验证、显式执行信任、启用、Host 调用和有界结果读取，同时检查高位时间边界及两类空窗。

插件详情在统计包已启用并获得执行信任后显示「高级统计窗口」。样本区接收计划槽位和已有样本的 JSON。载入示例与样本标签同区，窄窗在输入前换行。时间窗才显示时钟标识、原点和采样周期。宽窗左侧放样本区，右侧放窗口条件。窄窗按样本、条件、计算、报告纵排。

```text
宽窗                                         窄窗
样本 JSON   [载入示例] │ 窗口条件            样本 JSON   [载入示例]
计划槽位与数据说明     │ 类型 [按样本 ▾]      计划槽位与数据说明
[可编辑的样本 JSON]    │ 长度输入   步长输入   [可编辑的样本 JSON]
                      │ 单位、可选时钟参数    窗口条件
[计算] 运行状态或失败                        类型、长度、步长、可选时钟参数
报告摘要                                    [计算] 运行状态或失败
选择窗口 ▾                                  报告摘要
序号与时间边界、有效及缺值 │ 统计值          选择窗口 ▾
展开对比表（表内滚动）                       序号与时间边界、有效及缺值
                                            统计值、展开对比表（表内滚动）
```

长度和步长同组，标签允许换行，输入沿底边对齐。类型下拉铺满窗口条件区，与输入用相同的共享控件高度。长度、步长和所有纳秒输入以十进制文本保留完整精度。计算区紧接表单，等待期间在操作旁显示状态，输入不合法时把焦点移到出错字段。失败后保留输入。

报告摘要显示声明的采样范围、窗口参数及时钟。下拉按编号查看明细，展开对比表后也可用首列单选或方向键切换。时间窗在表中按相对时钟原点的纳秒偏移对齐，明细保留完整时间戳。明细宽窗按范围与覆盖、统计值两组并排，窄窗按同一顺序换行。技术值和数字沿用等宽字和等宽数字。对比表固定表头和编号列。切换行只在表内纵向定位，保留正在查看的列。全缺样显示缺值率 100%，没有计划采样点时显示缺值率不可用。尾窗保留实际结束边界和裁剪说明。修改条件后清理旧报告。运行 `pnpm test:ui e2e/browser/plugins.spec.ts --grep "professional window statistics" --workers=1`，核对中英、明暗、宽窄表单与结果、长时钟、64 位纳秒、不同分母、尾窗、两种空窗和报告一致性拒绝。签名 Host 用例用十进制字符串输入 4.25 并从实际结果文件读回。

## 专业频谱、瀑布图与直方图（VIZ-04）

[#1614](https://github.com/YanChao001/serial-workbench/pull/1614) 合法样本补空格至 524288 字符再加非法尾字符。保留尾字符、标明上限并禁用计算。更正后核对频谱、瀑布与直方图。

通过签名统计扩展调用 Host 动作 `swb.reference.statistics.spectrum`。声明 `clockId`、`firstPosition`、`expectedSlots` 和 `periodNs`，提交带十进制字符串位置及数值的 `samples`。遗漏槽位即缺样。在 `window` 选 8 至 512 点的二次幂长度，设定不大于长度的 `hop`，选择矩形或周期 Hann 窗、保留均值或去均值，以及缺样跳过（`skip`）或补零（`zero`）。跨越末尾的不足窗保留尾部数量。每次最多 4096 个计划槽及 32 个完整窗。

已知金样用 1 ms 间隔输入 `0, 2, 0, -2, 0, 2, 0, -2`，选 8 点矩形窗。核对 1000 Hz 采样率、250 Hz 主峰和约 6.021 dB 幅度。直方图范围选 0 至 2、分两箱，低于范围的计数为 2，范围内依次为 4 和 2。另接八个缺样槽时，瀑布图第二行仍保留起止位置、相对时间与空窗标记。用混合正弦和周期 Hann 窗对照逐频点直接 DFT。相关命令为 `node --test scripts/reference-statistics.test.mjs`。签名 Host 用例在同一包中实际调用频谱动作并读回报告。

启用受信统计扩展，在插件详情展开「频谱与分布」，载入频率示例并计算。核对首窗 250 Hz、第二窗 500 Hz、第三窗全缺样，以及两端在内的分箱计数和上下溢出。手选 250 Hz，瀑布图应标出固定频列。聚焦时间窗游标，方向键切窗，End 到缺样末窗，Home 回到首窗。核对选频不变、缺样不沿用旧幅度、返回后恢复 6.021 dB。选择「自动选主峰」后再到第二窗应显示 500 Hz。切窗只读取当前报告。运行 `pnpm test:ui e2e/browser/plugins.spec.ts --grep "professional spectrum" --workers=1`，以模拟 Host 的有界结果读取验证界面和选窗。设备实录和市场发行分别保留独立证据。

## 专业跨源 XY 与李萨如（VIZ-06）

[#1662](https://github.com/YanChao001/serial-workbench/pull/1662) [专业 XY 图](../../e2e/browser/plugins.spec.ts)在连线上按住 Enter，用 → 移焦到散点，连线仍保留。松开后按空格切换为散点，鼠标可切回连线。该路径在[分段控件](../../src/components/ui/toggle-group.tsx)统一处理按键前后均通过。

[#1614](https://github.com/YanChao001/serial-workbench/pull/1614) XY 与统计、频谱共用样本输入和错误关联，保留 49152 字符限制。核对超限、无效 JSON 对象、重载样本及高位坐标的微小变化。

通过高级统计签名扩展调用 Host 动作 `swb.reference.statistics.alignXY`。`x` 和 `y` 都要提供 `sourceId`、`clockId` 和按时间非递减的 `samples`，每轴最多 128 点。样本包含十进制字符串 `monoNs` 和 `value`，空值使用 `null`。已知采集中断在之后的第一个样本标记 `gapBefore: true`。以 X 的样本为输出位置，设置 `method: "exact"` 仅配对同一时刻，或用 `method: "linear"` 在同一连续区段的两个 Y 样本间插值。`maxGapNs` 为 X 时钟上的最大 Y 点间隔，超限也会断开连续曲线。

共享时钟使用同一 `clockId` 并省略 `anchors`。两个时钟分别读到同一同步事件时，传入 `{ "xMonoNs": "18000000000000000000", "yMonoNs": "100" }` 作为一对锚点。第二次同步事件定义漂移斜率。以上述锚点及 `{ "xMonoNs": "18000000000000000003", "yMonoNs": "102" }` 为例，Y 的一个纳秒对应 X 的 1.5 纳秒。Y 的 `100`、`101` 分别取值 `0`、`6` 时，X 时间 `18000000000000000001` 的插值为 `4`，权重为 `2/3`。报告保留两端时间和数组索引。连续图形按 `breakBefore` 断线。缺值、无精确匹配、区段断开、多个同刻 Y 候选或超过 Y 两端时核对报告原因。

**[来源核对与选点](https://github.com/YanChao001/serial-workbench/pull/1494)**　在李萨如示例中键入 33 后点击首尾重合点，仍应显示第 33 点的原始时间。400 像素宽时，结果顶部能同时看到图和序号。用 `10¹⁷`、`10¹⁷ + 16`、`10¹⁷ + 32` 核对中点居中且两端标签可区分。粘贴超过 49,152 个 UTF-16 码元的 JSON，末尾应保留，且不能提交。即使文件完整，来源、时钟、锚点或报告引用的原始样本不符时也不能展示结果。

运行 `node --test scripts/reference-statistics.test.mjs`，核对高位时间、比例、间隙、范围外和取消。使用相位差四分之一周期的正弦、余弦样本，比对两路时钟校准后的李萨如单位圆。四目标 CI 的 `native_node_dynamic_statistics_reads_windows_from_signed_package` 在相同签名安装上用真实 Host 验证插值报告。在工作台「插件」页展开已经启用且获得执行信任的统计窗口与 XY 包，打开「跨源 XY」。载入李萨如示例并对齐通道，核对 33 个配对点、两个时钟、同步锚点、比率和散点切换。用样本序号选择第二点，核对两条原始 Y 记录和权重。运行 `pnpm test:ui e2e/browser/plugins.spec.ts --grep "professional XY" --workers=1`，覆盖完整插件入口、结果摘要、键盘定位和非法 JSON 的焦点。

在实时分帧或只读回放的「字段曲线」绘制当前范围，选择字段后分别「暂存为 X 轴」和「暂存为 Y 轴」。打开跨源 XY，载入暂存通道，核对原始十进制值、帧末接收时间和缺口。相同采集时钟可直接对齐，独立时钟先录入锚点。在结果中选点，核对暂存帧号、事件、字节范围和回放录制序号。撤回回放权限后，核对已载入的 JSON 与来源定位清除，重新授权时旧暂存不会恢复。实时与回放入口分别在 `framing-tool.spec.ts` 和 `replay-layout.spec.ts` 复验。独立设备和发行继续专项验收。

## 离线 UART 波形包（DIAG-08）

[#1820](https://github.com/YanChao001/serial-workbench/pull/1820) [时间轴缩放与换样](../../e2e/browser/uart-waveform.spec.ts)在 410 像素窄窗导入 RX/TX 重叠的 CSV。每刻度精确显示为 500 ns。展开位详情并校时，按 1×、2×、4×、8×、16× 放大时间轴。方向标签固定，左右键平移时起止刻度随视口更新，两路共用游标。取消选择文件应保留 16×、查找时间和展开的位详情。改选另一份 VCD 后，旧游标、校时和位详情消失，重新解码从 1× 开始。核对 TX 首帧的偶校验和采样点 `0 @ 1313`。

[#1615](https://github.com/YanChao001/serial-workbench/pull/1615) [波形对齐](../../e2e/browser/uart-waveform.spec.ts)核对串口时间锚点保留分行分隔，位置查找关联范围说明。错误时不标出估算点，更正后高位时间仍映射到原 RX、TX。另验[被动 Modbus 跟踪](../../e2e/browser/framing-tool.spec.ts)分行超时回焦并保留旧结果。

**通道与时钟。** 在[波形用例](../../e2e/browser/uart-waveform.spec.ts)导入有 A.rx 和 B.rx 的数字 CSV。采样率填 153600 Hz，回车读取通道，多匹配的方向须选择或明确跳过。两路全跳过或重复选择同一路时不能测量或解码。选 B.rx 后，115200 波特超出上限，仍可测量。38401 不可解码，38400 正好每位四点，回车仅解码 B.rx。采样率上限为 10¹² Hz，两个输入均不截短粘贴。时间戳 CSV 同时受源时钟和声明采样率约束，VCD 使用源时钟。另验同步帧测得 9600 后须手动应用，解码得到两个 0x55。

**与串口日志对齐（FUT-09）。** 解码 VCD 或数字 CSV 后展开“与串口日志对齐”。在同一会话、同一代次和同一时钟下选两个两边都能识别的事件，填入时钟 ID、波形 tick 和对应的 `sourceMonoNs`。不要混用墙钟、跨重连或跨时钟回退取点。检查串口时长与波形标称时长之差，RX/TX 仅在两点之间按线性插值显示起始时间估值。原始 tick 保留，换文件清空校时。串口缓冲延迟会影响结果。

展开 RX 或 TX 事件，用“起点标为 A”或“起点标为 B”填入起始 tick。未观察到起点的 BREAK 不提供此操作。用按钮标记起点时自动展开对齐区，焦点移到对应的串口时间，快照不足两项时移到 tick 输入框。手动编辑 tick 时保留输入焦点。两种方式只要改变刻度，就清除该点的手填时间与快照选择，保留另一点和时钟 ID。删除后填回原刻度也须重新配对才显示估值。重复标记同一刻度保留配对。用超过 JavaScript 安全整数的刻度核对原值。

**校验第三个事件。** A、B 对齐后，可用同一时钟下的独立事件 C 复核。把波形起点标为 C，再填入日志时间或从至少三条事件的快照中选择。两项均须严格位于 A、B 之间。差值为串口时间减去估算时间，正值表示串口记录较晚。用同一条 TX 复验正负偏差、零差和端点拒绝，A、B 估值应保持不变。更改或清空已用的时钟 ID 时保留刻度，清空三个点的手填时间，重新输入原 ID 也不恢复旧估值。

**提前保留事件。** 持续收数时，在导出波形前点「提取会话事件」。核对数量和时钟，再选择文件。解码后展开对齐区，手动为 A、B 选择对应事件。也可在解码后提取。TX 时间来自写入回执，不能据此确定线路边沿时刻。

- 「提取会话事件」只取当前连续段最近 64 条 RX 或已确认的 TX，遇缺口、配置切换、时钟变化或回退即停止。再注入 65 条事件，旧快照仍可选原事件。重新提取时整体替换，重新选点。
- 解码前「清除快照」后焦点返回提取按钮。取消选文件可重试，替换文件、切换 Host、会话或代次时清空快照，切回也不恢复。解码后切回手动填写保留原时钟输入。

**按通知命中找校时点。** 连续接收两条相同的报警报文，由受控规则回执指向第一条。提取会话事件，在「事件」中选「最近命中」，校时点应只列出第一条的序号和完整时间。切回 RX 后可选另一条，原点保留。跨读块命中列出覆盖该范围的各个 RX 块。若原始字节已淘汰、范围跨缺口或会话已换代，不能用相同内容推断来源。无完整命中时不显示此选项。用 `uart-waveform.spec.ts` 的 `UART last match` 验证零发送。

**命中已移出最近 64 条。** 在 410 px 窗口连续接收 65 条同文报文，通知只指向 #44。普通快照范围为 #45–#108。聚焦「提取命中附近事件」并按 Enter，范围变为 #44–#107，焦点留在按钮。切换「最近命中」，只能选 #44，时间为 `9007199254740993` ns。快照最多 64 条，优先保留完整命中，两侧尽量均分余量。命中已淘汰、超出上限或与最新事件之间不连续时，提示并保留原快照、筛选和校时点。用 `UART recovers` 和 `session marker search` 复验，核对未发送字节。

**按报文找校时点。** 提取快照后，可选 RX、TX 或两者，在 HEX 前缀中输入事件开头的字节（如 `4F 4B` 或 `4f4b`）。选框按事件显示前 12 字节，省略号表示还有后续数据。匹配以单条事件为单位，不跨事件拼接，也不自动配对。先为 B 选 RX，再切换到 TX 查找 A。核对两点的序号和完整纳秒时间。无匹配或输入不完整时保留原点，修正后再选。重新提取快照时清空筛选和配对。

用 `pnpm test:ui e2e/browser/uart-waveform.spec.ts -g "session marker"` 在 410 px 窄窗核对长报文、时间精度和零发送。导出的校时记录应保留锚点，不含字节预览、原始报文或筛选条件。

**分段回看。** 每路每段最多 48 个事件。用“上一段”和“下一段”往返，校时点、反查输入、异常筛选与按键焦点应保留。回看按原通道和起点重解，已结束的通道不在续段从头读取。翻页失败保留当前段，换文件或重新解码从首段开始。用 `pnpm test:ui e2e/browser/uart-waveform.spec.ts` 核对实测 VCD 往返 48、8、48、8 帧，第二次前进的起始 tick 与首次一致。

**按串口时间反查。** 校准 A、B 后，在时间轴下输入同一时钟的 `sourceMonoNs` 或选择快照事件。仅在两点之间（含端点）按最近整数 tick 估算位置，不外推。游标和各通道的命中结果针对当前解码页，事件包含起点、不含终点。实测重叠 CSV 的 `9007199254961993` ns 应落在 tick 500，RX 为 `0x10`，TX 为 `0x7E`。在 tick 674 时不再命中该 TX。换会话、重取快照或切回手动均清空反查。反查不修改校时点或导出报告。

**导出校时记录。** A、B 有效时可导出 `uart-alignment.json`。只有两个点时省略 `check`。填写 C 后须补全两项并满足区间限制，或将两项清空。核对波形 SHA-256、时间刻度、采样率（CSV）、选中通道、UART 参数及原始标记。tick 和纳秒均用十进制字符串。手动模式不附会话，快照模式只记录来源 Host、实例、会话及代次和已选事件序号、方向。报告不含文件路径、波形内容和串口正文。

**恢复校时记录。** 重新打开同一份波形，按原参数解码后，在“与串口日志对齐”中导入已导出的 JSON（第 1 版，最多 64 KiB）。预览时核对时钟、tick 和纳秒。确认后替换校时点并清空反查，无需再次解码。取消、文件摘要或通道不符、解码参数变化、校时结果不一致时保留原输入。首次输入时钟 ID 可逐字追加，替换或清空原 ID 须解除旧时间配对。

会话记录按 A、B 的事件序号在当前连续段取快照。两点仍能放入同一份 64 条快照时，即使已移出最近 64 条，也应核对原始锚点和可选的 C 点。Host、实例、会话及代次、时钟、事件序号、方向和时间全部匹配时恢复快照。无法核对时可选“按手动时间应用”，重新导出不带会话或事件标识。导入不请求原会话，也不启动采集。

用重叠 CSV 样本核对 C 的估值 `9007199254961993` ns 和偏差 `+7` ns。修改标记后上次保存提示应消失，取消保存、上次请求晚返回或切换会话不能显示为本次成功。桌面确认保存结果，浏览器核对下载请求。

[浏览器用例](../../e2e/browser/uart-waveform.spec.ts)用实测 CSV 和构造的纳秒值验证两路共轴、区间外不外推和反序清除。具体仪器 API、串口事件触发采集与实机误差仍待验。

**Windows 原生选取。** 在隔离的 Windows 原生预检中用[系统对话框](../../e2e/specs/terminal-automated.spec.mjs)选择由 1 MHz 的 8N1 样本生成的 VCD。核对窗口归属和返回焦点，读取通道后按默认 115200 解码。应有 42 帧，首帧 `0x48` 位于 50–919 tick，末帧在 35640–36500 tick 截断。结果写入测试目录的 `uart-picker.json`。此项使用已有采样，不连接采集仪器。

**按段定位异常。** 帧摘要直接显示错误原因。开启「仅列出本段异常」后，列表保留错误帧、BREAK 和毛刺，每个事件只计一次，时间轴仍显示全部事件。用[双向 CSV 和 VCD](../../e2e/browser/uart-waveform.spec.ts)核对 17 个事件中只列出 RX 末尾截断帧，展开可查第 1781 个采样点。切换筛选不重新解码。无异常时仍可翻段，按原游标从 48 帧继续到余下 8 帧。

`swb.reference.uart-waveform.inspect` 接收 `format` 和原文件的 `captureBase64`。选 `csv` 时另传十进制字符串 `sampleRateHz`。支持 VCD 的一位数字变量、分层作用域、位索引和 `s` 至 `fs` 的 timescale，以及带表头的数字 CSV。按样本导出时首列用 `Sample Number`、`Sample Index` 或 `Sample`。按数字状态变化导出时首列用 `Time [s]`，支持精确十进制秒。保留 CSV 采样编号缺口、VCD 停止采集区间及 `X/Z`。单次输入上限为 384 KiB。

`swb.reference.uart-waveform.decode` 在相同输入上增加 `rx`、`tx` 中至少一个通道名，以及 `uart`。`baud` 为十进制字符串，数据位可选 5–8，校验支持无、奇、偶、mark、space，停止位支持 `"1"`、`"1.5"`、`"2"`，`inverted` 控制极性。结果按方向报告起始位、数据位、校验位和停止位的采样 tick，并区分 BREAK、毛刺、校验或停止位错误、未知和截断。时钟描述中的每 tick 时长是 `tickFs / tickDivisor` 飞秒。每路最多返回 48 个区间，续页向同一输入传相应的 `rxAfter` 或 `txAfter`，值为上一页的 `nextTick`。

工作台以所选 `file` 为动作目标，在 `sourceRef` 提供带修订的原文件引用。Host 校验该文件引用及字节，再交给签名动作。已有报告及操作回执的读取随原文件的读取授权生效或撤销。历史保存文件引用和分析参数，完整样本正文只用于本次执行。SDK 可用 `host` 目标直接提供样本，读取权限限定在调用目标。

运行 `pnpm plugin-sdk:fixture` 构建入口并准备[固定 Node 资源根](./extensions.md#签名运行时与-sdk)。Host 用例在隔离 profile 中以固定测试种子签发参考归档。复验独立签发时，可调用 `sign_reference_uart_waveform`，参数依次为 `.cache/plugin-sdk/examples/reference-uart-waveform/main.mjs`、32 字节测试种子文件、新 ZIP、来源 ID 和密钥 ID。隔离测试使用 `test-source`、`test-key` 及 32 个值为 7 的字节。将 `SWB_TEST_SIGNED_UART_WAVEFORM` 设为该归档的绝对路径。

首方 `swb.builtin.uart-waveform` 使用同一分析代码。用 esbuild 对 `reference-uart-waveform/builtin.ts` 加 `--bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none` 构建，再以 `sign_builtin_uart_waveform <编译入口> <32 字节版本种子文件> <新归档 ZIP> swb.product <版本专用 key ID>` 生成归档和收据。更新 `crates/host/resources/node-packages/uart-waveform.json` 中的归档、入口摘要及来源公钥，随同 ZIP 登记到 Host 内嵌列表。发行组件清单登记相同归档摘要。专项目标检查从空 profile 预置首方归档，启动固定 Node 并等待动作目录发布，再按动作依赖核对实际归档摘要。

```sh
node --test scripts/reference-uart-waveform.test.mjs
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_uart_ -- --ignored --test-threads=1 --nocapture
pnpm exec vitest run src/features/workbench/uart-waveform-tool.test.tsx
pnpm test:ui e2e/browser/uart-waveform.spec.ts
```

**软件验收通过。** 从工作台菜单打开「离线 UART 波形」。选择数字 CSV 时先填实际采样率。读取通道后选择 RX、TX 和串口参数，再解码。核对两路时间轴、位中心、原始范围、异常和续页。取消选择应保留当前输入，关闭返回触发按钮。用 410 px 中文和 1240 px 英文窗口复验。

- **已知字节与时钟。** [原生基准与文件授权](https://github.com/YanChao001/serial-workbench/pull/123)覆盖 VCD 字节 `0x53`、偶校验、位中心 8 和 108、BREAK `115..247`，以及 CSV 范围 `9007199254740998..9007199254741158`。拒绝倒序采样、错误目标和同长度不同内容的文件。撤销读取权后，报告和回执都应拒绝访问。
- **实测波形回放。** [sigrok 样本与来源](../../scripts/test-fixtures/uart/README.md)覆盖 1 MHz 下的 115200 baud。8E1 的 56 字节和 8N1 的 41 个完整字节均与基准一致。2 MHz 双路采样核对 9 个完整 RX 字节、7 个完整 TX 字节和重叠区间。8N1 和双路样本分别在 `[3564,3650)`、`[1617,1786)` 保留末帧位观察并标记截断。
- **四目标签名参考包。** `3ffc1985` 的 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874187)、[Linux](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874178)、[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874155) 和 [Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874260) 均实际执行并通过 `native_node_dynamic_uart_waveform_decodes_signed_vcd_and_csv`。
- **系统对话框。** [Windows 原生工作台](https://github.com/YanChao001/serial-workbench/actions/runs/49644541983/job/152900255599) 的 `a2b4c04b` 通过上述 VCD 导入。下载 `desktop-e2e-x86_64-pc-windows-msvc`，核对 `uart-picker.json` 中的 Open、焦点返回、42 帧及首尾位置。该结果只覆盖 Windows 系统对话框。其他平台对话框、现场仪器采集及发行仍需分别验证。

## 字段图表 CSV（VIZ-13）

在实时分帧或回放字段图表绘制数值字段，点击「导出 CSV」。打开压缩曲线后核对 CSV 行数仍与当前范围的帧数一致。再选择「最近 32 帧」及 XY，核对 CSV 从原图表帧序号开始，包含同一帧的 X 和 Y、原始码值以及各自来源。已确认的采集缺口保留缺失帧数，校验失败和无法确认来源的帧标为无效。对跨收块样本检查事件和字节半开区间、录制序号及原始 HEX。取消系统保存对话框时界面不显示保存成功。

运行 `pnpm exec vitest run src/features/workbench/field-chart-model.test.ts` 和 `pnpm test:ui e2e/browser/replay-layout.spec.ts` 检查精确偏移、压缩及筛选、同帧配对与保存入口。另见[离屏 PNG 验证](./extensions.md#图表参考包后台采样)和 [MDF4 导出与读回](#mdf4-专业导出viz-13)。真实系统保存对话框按对应场景验收。

## MDF4 专业导出（VIZ-13）

专业动作 `swb.pro.mdf4.exportMdf4` 接收 `startTimeNs`（UTC 起点）、1 至 16 个 `channels` 和至多 256 个 `samples`。每个样本含 `elapsedNs` 及与通道顺序对应的 `values`。时间、浮点和整数均以十进制字符串提交，`null` 标记该通道缺值。输出为有序 MDF 4.10，保留秒主通道、精确纳秒列、单位和无效位。帧的事件和字节范围沿用半开区间，首末录制序号均包含对应记录。

文件头链接到文件历史块，保存创建工具及插件版本。历史时间取自快照最后一个样本的 UTC 时间。同一快照在不同机器或导出入口得到相同字节。独立读回同时核对历史块与测量数据。

签名包的原生无窗口用例还会封存虚拟串口录制，打开只读回放，在桌面桥接与实际 stdio MCP 上分别导出同一快照并比较字节。仅有实时会话授权时，MCP 回放导出被拒绝。撤回原录制的读取授权后，MCP 无法读取已生成的文件和操作回执。桌面在保存选择返回前撤回同一授权时不落盘。

运行 `node --test scripts/mdf4-export.test.mjs` 核对格式标识、上下界、倒退时间和取消。可将 `asammdf==8.8.33` 安装到独立目录，将 `SWB_MDF4_READER_ROOT` 设为其绝对路径后复验。读取器检查三个不等间隔样本、UTF-8 单位、缺值过滤、超安全整数的定位及有符号 64 位边界。用 `pnpm plugin-sdk:fixture` 准备专业包入口，再用 `sign_reference_mdf4` 对编译后的 `.cache/plugin-sdk/examples/reference-mdf4/main.js` 签名。工作台在已启用专业包时显示「导出 MDF4」。运行 `pnpm test:ui e2e/browser/replay-layout.spec.ts` 核对最近 32 帧的双轴、原始时间、录制序号、缺口、回放代次与保存取消。四目标 CI 和离线安装场景运行 `native_mdf4_saved_bytes_match_the_signed_mcp_export`。它用独立 profile 安装并启用签名包，拒绝无会话授权的调用，再从桌面和实际 stdio MCP 用同一快照发起两次操作。核对取消保存、已签名归档摘要和文件逐字节相等。运行后保留验收文件及 SHA-256 日志。 [ASAM MDF](https://www.asam.net/standards/detail/mdf/) · [asammdf](https://pypi.org/project/asammdf/8.8.33/)

候选 `de931df5` 在四个隔离桌面完成系统保存和取消，核对焦点回到工作台。SVG、PNG 和 MDF4 各自逐字节一致。CSV 核对样本值、事件半开区间和原始字节位置。两种 macOS 架构的实际选择路径指向已验签的归档和未改动的回放副本。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16010718012) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16009728361) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16009908471) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16010004059)

四个目标均用同一快照核对桌面与实际 stdio MCP 的四种格式输出，并复验撤回读取授权后文件无法读取。四个目标的回放 MDF4 逐字节一致。 [Windows Host/MCP](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16011544538) · [Ubuntu Host/MCP](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16014576618) · [macOS ARM64 Host/MCP](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16012000645) · [macOS Intel Host/MCP](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16011829411)

MATLAB R2025b Update 7 与 Vehicle Network Toolbox 25.2 读回 Ubuntu 的系统保存文件和桌面与 MCP 使用同一快照导出的文件。收据记录两份原始文件的摘要，验收核对纳秒时间、无效样本、64 位数值和录制来源。 [质量门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/job/146286350267) · [MATLAB 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16015050654)

图表导出使用固定的实时样本与封存录制核对精度，采集设备的专用验收归对应的接入与采集需求。正式发行需在发布方签发的公开 HTTPS 目录安装 MDF4，并用正式签名应用复验四格式导出和 MATLAB 读回。
