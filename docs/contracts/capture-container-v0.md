# Capture 容器 0.1–0.5

本文定义原始及脱敏录制和只读回放的容器、验证与恢复格式；任务语义见[流与操作](./stream-and-operations-v0.md#录制验证与回放)，独立 reader 验证入口见[测试](../acceptance/logging.md#独立录制格式)。

## 目录与记录

容器目录包含 `manifest.json`、位置索引和从 `volume-000001.swbr` 开始的连续卷。0.1–0.3 及 0.5 脱敏录制使用同版本的 `index.json`。0.4 和 0.5 原始录制使用[分卷索引](#原始卷和分卷索引-04)。

| 卷头（7 字节 ASCII） | 每条记录的字段顺序              | SHA-256 覆盖范围 |
| -------------------- | ------------------------------- | ---------------- |
| `SWBR01\n`           | JSON 长度、JSON、摘要           | JSON             |
| `SWBR02\n`           | JSON 长度、录制时间、JSON、摘要 | 录制时间和 JSON  |

JSON 长度为小端 u32，录制时间为小端 u64。每条 `CaptureRecord` 的 UTF-8 JSON 最多 1 MiB，摘要占 32 字节。记录不跨卷。单卷默认 64 MiB，最长 60 分钟，先达到任一限制时从下一条记录换卷。

记录设备来源的新建录制使用 0.5。来源没有设备 ID 时，原始录制使用 0.4，脱敏录制使用 0.3。已有录制仍按原格式验证、读取及续录。录制时间从首批获准入队起计算，为非递减纳秒数。同一入队批次可以共享时间。0.2 及更新格式按录制时钟计算每卷经过的时间，跨日和系统时间回拨不会单独触发换卷。追加保留原格式，含录制时钟的格式从上一段的末尾继续计时，跳过两次录制之间未采集的时间，并记录对应源事件缺口。恢复保留已校验记录的原格式和录制间隔。

每条记录有从 1 开始的 `recordOrdinal` 和 `entry`。多源交错以录制序号记录，源内顺序仍由 eventSeq 决定。事件保留源 host/session/epoch、事件序号、配置、时钟与字节范围。TX 结算以 owner operationId、真实源 hostId/instanceEpoch/sessionId/sessionEpoch 和 byteStart/byteEnd 唯一关联一块 TX 意图。文件发送的多个块可属于同一 owner，同源同块的重复结算仍被拒绝。独立 `TxSettlement` 使用 `CaptureTxSettlement { hostId, instanceEpoch, receipt }`，来源须与 manifest.streams 中声明的 hostId、instanceEpoch、sessionId、sessionEpoch 一致。accepted 与 unknown 区间原样保存，未结算块在 `unsettledOperations` 按 operationId 去重聚合。ReaderGap 只使用录制序号，完整性报告将其覆盖范围计为源不连续。

索引列出每条记录的卷号、文件偏移和编码长度；卷清单列出起止序号、长度、摘要和前卷摘要。路径不从容器元数据取值，读取器根据 ordinal 生成固定卷名。未知格式返回 FUTURE_FORMAT，原件保持不变。

## 原始卷和分卷索引 0.4

数据卷以 `SWBR04\n` 起始，记录帧及摘要沿用 0.2。每卷有同序号文件 `index-NNNNNN.swbi`，以七字节 `SWBI01\n` 起始，随后每条记录对应一项 12 字节位置。前 8 字节为小端 u64 卷内偏移，后 4 字节为小端 u32 帧长度。卷和记录序号从文件名及清单中的记录起止范围确定。已提交索引的项数等于 `recordEnd - recordStart`。

检查点先同步数据卷，再追加并同步本卷新增索引，最后原子更新清单。写入失败不提高已提交水位。验证逐条比较已声明索引和实际数据帧。完整容器要求卷和索引在声明的结尾结束。意外退出留下的额外字节使该卷未完整结算，恢复可以保留此前匹配且已提交的连续前缀。新卷登记前中断可能留下超出清单的卷或索引。此时校验报告仍列出已提交前缀，先另存恢复副本，再从该副本续录。原容器中的额外文件保留供取证。已轮换的索引保持只读。

0.4 每容器最多 1,100,000 条。容器容量计入全部已写索引，磁盘余量检查计入尚待写入的索引。追加如需补写源缺口，会在创建新卷之前按已知帧大小检查容量。0.1–0.3 的上限为 100,000 条。

## 设备来源 0.5

0.5 的数据卷以 `SWBR05\n` 起始，继续使用 0.2 的录制时间帧及摘要。清单 `mode` 为 `raw` 时使用 0.4 的分卷索引及上限，为 `redacted` 时使用 0.3 的脱敏记录、`index.json` 及上限。

`streams` 各项保存 `deviceId`，它是在开始录制时从该会话快照取得的 Host 不透明设备 ID。源的 Host、实例代次、会话和会话代次仍用于把记录定位到唯一的源声明。0.5 恢复保留源声明和版本。续录校验设备 ID 与会话、配置、模式一致。历史格式续录保留原来的源声明及版本，历史设备身份保持未知。

## 完成与恢复

`watermarks` 的四项均表示跨卷完整连续的 recordOrdinal 前缀，初值为 `"0"`，满足 verified ≤ synced ≤ flushed ≤ written。

| 水位       | 含义                                                                                 |
| ---------- | ------------------------------------------------------------------------------------ |
| `written`  | 完整记录已由写调用接受，可能仍在应用缓冲。                                           |
| `flushed`  | 数据卷的应用缓冲已排到文件或操作系统。                                               |
| `synced`   | 数据卷、索引与清单所需的持久化同步成功。                                             |
| `verified` | 重新打开并读回已同步的记录，核对结构、长度、序号、摘要、卷链及索引后确认的连续前缀。 |

正常停止按上述顺序推进水位，全部一致且没有未声明的缺口时标为 complete。显式记录的 Gap 可以与 `containerComplete: true` 并存，并使 `sourceContinuous: false`。

活动录制的状态可在检查点期间显示新写入及新刷新的前缀。持久进度仅在卷、索引和清单都已另行同步后推进。同步失败时，状态保留已实际刷新的水位，恢复和独立验证仍以已经提交的清单为准。写盘等待留在捕获写入线程，其他原始读者沿用各自的队列和额度。

录制操作进度按已同步条数记录。封存时，首次独立扫描得到候选校验前缀。最终清单同步发布并回读一致后，状态才推进已验证水位。发布或回读失败时保留此前确认的水位，追加录制也遵循此规则。同一次失败只执行一次失败检查点，保留替换失败的候选文件供诊断。

verify 在首个缺失或损坏记录停止。报告的 `volumeResults` 使用 `volumeId`、`status: verified|missing|corrupt` 和 `verifiedPrefix`。源指纹覆盖被验证文件的身份、长度及内容摘要。恢复核对 verificationId 和源指纹，向独占临时目标写入已验证的连续前缀，同步验证后以无覆盖语义发布。发布前复核源身份、内容和当前授权。恢复副本为 incomplete，包含 recoveredFrom 与 verifiedPrefix。源变化返回 SOURCE_CHANGED，目标存在返回 TARGET_EXISTS。目标位于原录制目录内时返回 CAPTURE_RECOVERY_TARGET_IN_SOURCE，检查先于任何临时写入。action.check 仅预览已授权路径的目标冲突和嵌套关系，不读取整份录制或消费验证租约。失败保留原件、既有目标和可诊断的临时证据。

默认 create_new。append 仅接受同格式/来源/配置且整个已有前缀验证通过的容器，从新卷继续。Host 根据每个源的已录末序号与新订阅位置记录 `capture_paused` ReaderGap，保留停止期间未录入的真实事件范围；无法确定旧源位置时，在修改原容器前拒绝追加。replace 要求 expectedFingerprint；候选同步验证后先归档旧目标，再以不覆盖方式发布候选。失败保留归档和候选证据。

桌面新建录制使用系统保存对话框。追加和覆盖的选择器打开已有录制目录，两种选择器都沿用 `capture_target` 登记与本次所选目标的写入授权。目录选取只登记位置，格式、来源、原指纹与提交仍由各自的 Host 动作校验。

默认容量 1 GiB，保留磁盘余量 128 MiB。达到限制、慢盘导致订阅溢出或写盘失败只停止该 capture。raw 为默认。脱敏录制使用 `capture.start` 的 `mode: "redacted"` 和有序 `redactionRules`，支持创建、同源追加及按指纹替换。脱敏追加要求已有归档结算完整，来源身份、代次、配置及有序规则摘要一致。每次录制均由操作者提供规则。规则正文只留在本次执行内存，操作去重保留原请求摘要，历史输入省略规则。

## 文件引用与回放

文件登记仅接受可信用户选择或 CLI 显式登记，保存客户端登记与写入归属；读取按原授权 Target 当前的 metadata.read 或 content.read 权限判断，同作用域已授权的其他客户端可以读取，不自动获得 grant。业务动作使用 ObjectRef，固定文件必须携带 revision，正在录制的资源可省略 revision。metadata 不返回真实路径或文件正文。

回放读取独立文件 reader，不创建设备 Transport。`replay.open` 默认使用 `fastest`。`original_timing` 从 100% 开始，可在 25% 至 400% 间调整。可比的原始事件使用源时钟。0.2、0.4 和 0.5 的多时钟原始录制使用录制入队间隔。0.3 和 0.5 的脱敏录制始终使用录制时钟。0.1 的多时钟录制仍支持最快和单步，原时序返回 `REPLAY_CLOCK_UNAVAILABLE`。切换倍率保留当前播放进度，暂停时冻结进度。跳转增加 readerGeneration 并重置时序基点，保留速率和断点设置。

回放从逐条核验的卷记录构建本次会话的内存索引，沿用对应容器的记录上限，前端按页获取命中。已登记的固定内容、发布状态、卷链、卷摘要和记录摘要仍须校验。位置索引缺失、偏移错误或内容损坏时，有完整证据的卷仍能按原位置搜索与跳转。原目录保持只读，`capture.verify`、追加、恢复和导出继续检查原有索引。

回放搜索和文本导出都保留消息边界。除来源、方向、会话代次、配置和字节位置连续外，报文分片还要核对消息 ID、类型、总长度和分片偏移。仅同一报文的连续非空分片允许拼接。空报文独立保留原事件和零长字节区间。

JSONL 和 CSV 增量解码 UTF-8。遇到报文边界、缺口或流结束时结算未完成字符，非法字节明确标记替换。JSONL 保留接收时间、方向、原始字节范围、卷及记录偏移。已登记设备通过 `deviceId` 标识。原始事件有 `eventSeq`、`configurationRevision` 和完整的 `eventTime`。支持录制时钟的卷另有 `recorderMonoNs`，此字段与源时钟独立。跨记录文本通过 `sourceSpans` 逐段记录原始字节范围、记录位置及各段自己的序号、配置修订和时钟。

LOG-02 的纯文本格式沿用 `capture.export` 的已校验源与原子发布流程。连续的同源同方向收发块组装为逻辑行，保留所选时间基准、来源身份、录制序号及原字节范围。按记录逐行输出会拆开跨块的搜索词，整段无界拼接又会累积长时间连续数据，因此逻辑行有固定暂存上限，超长行明确标记续段。UTF-8、ASCII 和 ISO-8859-1 选择作用于原始记录。不可解码的字节按原值转义。每条空报文输出一行 `empty-message`，保留时间、录制序号和原字节位置。脱敏录制沿用已处理文本。收发范围、缺口与结束处的残行纳入同一验收。

`capture.export` 省略 `format` 时生成 JSONL，显式格式接受 `jsonl`、`csv` 或 `text`。`text` 生成 UTF-8 纯文本。可选 `textOptions` 选择 `encoding`（`utf-8`、`ascii`、`iso-8859-1`）、`timestamp`（`received` 或 `source`）及 `direction`（`rx` 或 `tx`）。缺省使用 UTF-8、接收时间和收发双向。源时间缺失时标明接收时间回退。0.5 的纯文本在文件头写入 `# source` 和已验证的设备来源 JSON，供正文中的源身份及录制序号查对。`textOptions` 仅用于 `text`。CSV 使用 UTF-8、固定列头、逗号分隔与 CRLF 换行，缺失字段留空。时间、方向和定位沿用 JSONL 的字段语义。`hostIdJson`、`sessionIdJson`、`textJson`、`sourceSpansJson`、`entryJson`、`deviceIdJson`、`eventTimeJson` 中的非空字段在读取 CSV 后再按 JSON 解码。外部来源的字符串通过 JSON 保留控制字符和前导符号，表格可按文本列导入。将记录号、代次、字节边界与偏移按文本导入可保留完整十进制精度。三种格式在源快照与输出摘要复核后提交，并在发布前重新核对本次操作取得的源读取与目标写入授权。撤权或目标冲突返回错误并清理未发布的临时输出。登记文件引用失败时按文件身份撤回本次输出，可在同一目标重试。目标父目录不能是源录制目录。

SQLite 等签名插件格式使用独立的[录制格式导出契约](./node-extension-v0.md#录制格式导出)。

已成功保存的文本导出文件由所选目的地授权管理。读取长期保存的 `capture.export` 操作回执仍检查当前录制来源和目标的读取授权。回放页、未发布的导出以及既有操作回执在读权撤销后重新校验。

回放回复中的 `records` 使用 `inline` 或 `reference` 项。0.5 中两种项都携带从已验证清单取得的 `deviceId`。它计入响应字节预算，并保留在外层记录项，引用正文的字节、摘要及授权维持原样。普通记录在 `inline.record` 中原样提供；无法放入当前有界回复的记录返回 `reference`，包含 `recordRef`、`recordOrdinal`、`jsonBytes` 与公开记录 JSON 的 `jsonSha256`。含录制时钟的卷按对应 `CaptureRecord` 生成引用正文，卷内计时字段由 reader 消费。引用类型为 `capture_record`，固定 revision 为 1，并继承原源的读取授权，不自动增加 grant。

统一 `file.read` 按 offset 分块读取引用，每次最多返回 64 KiB 解码后的字节，正文经 raw 连接发送。客户端按 offset 拼接后核对原 JSON 长度与 SHA-256，再解析为同一个 `CaptureRecord`；源 host/session/epoch、时钟、序号和最终 TX 区间保持不变。容器的 1 MiB 记录上限不会扩大 IPC 的 1 MiB 帧上限，也不会通过截断记录满足帧限制。每次分块读取都重新检查当前原源授权。

## 脱敏卷格式

格式 0.3 使用 `SWBR03\n` 和 0.2 的录制时钟帧。清单的 `mode` 为 `redacted`，`redactionDigest` 记录版本化规则定义的摘要。卷仅接纳 `redacted` 记录及原有 reader 缺口。每条变换记录保留来源身份、左闭右开的原始事件范围、收到末块的时间及可用的原始方向与字节范围。文字记录保存替换后的内容及替换次数。略过记录保存原因。TX 文本表示尝试发送的内容，最终发送结果仍从操作回执获取。

规则摘要取紧凑 UTF-8 JSON 数组的 SHA-256。数组首项是字符串 `"utf8-lines-1"`，第二项是有序规则数组，每条依次序列化 `pattern` 与 `replacement`。独立读盘可用录制前的合成规则核对摘要。

可续录的 0.3 清单包含可选 `redactionResume` 数组，顺序与 `streams` 一致。每项的 `eventPosition` 是该源已处理的最后事件序号。`rx` 和 `tx` 各可保存一条已变换完整行的 `byteEnd` 与 `configurationRevision`。序号、字节位置和配置修订均用十进制字符串。校验检查游标覆盖已写出的源事件，并用各方向的文字记录及后续缺口核对已保存的行末。已验证的旧 0.3 清单和恢复副本可以读取和回放，缺少可信续录位置时拒绝原地追加。失败或恢复清单省略该字段。

脱敏卷在录制状态、校验报告、尾部和回放结果中返回 `mode: "redacted"`。空页及只含缺口的页也保留该字段。原始卷沿用省略 `mode` 的响应，客户端按原始模式读取。

按同源同方向的连续字节拼接 LF 与 CRLF。起始字节非零、配置或偏移改变、源缺口后，下一段先略过至换行。单行暂存上限 8 KiB。超长、无效 UTF-8 或含 TAB 以外控制字符的行以及结束时残行保留略过记录。等待授权复核失败后丢弃剩余暂存。变换失败终止录制。记录校验、恢复和文本导出继续核对原有指纹及权限。

## 脱敏规则预览

`capture.redactionPreview` 是 Host 级查询，要求当前 `metadata.read`。请求携带 `rules` 与请求者提供的 `sample`，结果为替换后的 `text` 和十进制 `replacements`。查询不读取设备、抓取录制或创建 Operation。每个 Host 同时计算一份预览，等待方取消时计算仍持有名额至结束。

规则数量为 1–16，表达式上限为 256 个 UTF-8 字节，替换值上限为 128 个 UTF-8 字节并按字面使用。支持普通 Rust 正则表达式，匹配必须消耗文字。样例必须非空，上限为 8 KiB、64 行。样例行与替换值允许 TAB，拒绝其他行内控制字符。按逻辑行顺序处理并保留 LF 或 CRLF。单行替换上限为 1,024 次，完整输出上限为 32 KiB。表达式错误用 `INVALID_ARGUMENT` 和从 1 开始的 `details.ruleIndex` 定位。预算耗尽返回 `LIMIT_EXCEEDED`，反馈不携带样例或表达式原文。

## 无会话尾部查询

`capture.tail` 是经 `action.query` 调用的 Raw 正文查询，目标为 `file` 或 `capture`，按原授权目标检查当前 `content.read`。请求使用 `CaptureTailParams`：`captureRef`、缺省为 100 的 `maxRecords`（1–100）、缺省为 262144 的 `maxBytes`（1–262144），数值均为十进制字符串。预算包含整个 `CaptureTailResult` 的 JSON 编码。

结果返回实际 `captureRef`、本次 `sourceFingerprint`、`state`、`verifiedPrefix`、`containerComplete`、`sourceContinuous`、`firstRecord` 和 `records`。记录是已验证连续前缀的连续末段，按 ordinal 升序，保留 Gap、Unknown TX 和历史来源身份；空结果的 `firstRecord` 为 `verifiedPrefix + 1`。损坏容器可以返回首个坏记录之前的验证前缀，不跨越坏段。大记录使用上述 `capture_record` 引用，长度与摘要来自实际读取并验证的原始 JSON；包含引用的完整回复仍放不下时返回 `LIMIT_EXCEEDED`。

本代仍活动的 capture 返回 `CAPTURE_ACTIVE`，不读取尾部、不停止录制。已非活动且合法无 revision 的 capture 经目录、captureId 和指纹核验后读取快照；已发布时返回真实固定 revision。固定旧 revision 和源变化分别按既有 `REVISION_CONFLICT`、`SOURCE_CHANGED` 拒绝，不更新工作区引用、重新登记或自动授权。验证后绑定、读取和返回前发现源变化时整次失败，不交付部分记录。

本代无活动写入任务时，`capture.status` 和 `capture.tail` 将停留在 `recording` 或 `finalizing` 的快照报告为 `incomplete`。原清单保持原样。完全同步的验证前缀仍可满足 `containerComplete: true`，该值描述索引和数据的结构校验。另存恢复副本保留源指纹和自有索引。

该查询不创建 Operation、Replay Session 或 verification lease，不修改录制原件。每个 Host 同时接纳一个尾部扫描，忙时返回 `HOST_BUSY`；等待者取消后，扫描仍持有名额至实际结束。扫描在阻塞工作线程执行，仍需遍历并哈希容器；有界的是尾部物化、回复及并发数。局部文件句柄随请求工作完成释放。查询前后与 IPC 发送前复核授权，Raw 写入期间沿现有撤权路径中断。

`capture.status` 的活动写入摘要可携带 `storage`。其中 `volumeCount`、`capacityBytes`、`reserveBytes` 与实测 `availableBytes` 采用十进制字符串。第一次采样前省略 `availableBytes`。有预警时 `lowSpace` 为真，触及硬限制后 `stopReason` 为 `record_limit`、`capacity_limit` 或 `disk_reserve`。对应操作错误沿用 `CAPTURE_IO_FAILED`，详情保存同名 `stopReason`。卷数包括当前写入卷。状态是写入线程最近一次对目标文件系统的观察，归档扫描直接返回容器核验状态。保护拒绝的候选记录不进入已提交前缀。

## 引用、内容修订与队列预算

创建位置使用 `kind=file` 的授权位置引用。`capture.start` 创建独立 `kind=capture` 引用，其 id 与 manifest.captureId 一致；位置引用不会作为录制结果返回。Host 私有登记保存客户端与 parentRef，每次动作都重新验证原授权；派生引用不会自动获得读取权限。动作涉及的源会话和目标位置分别按 content.read 与 workspace.modify 检查。

正在录制的引用省略 revision，表示同一录制资源的活动状态。完成后发布固定内容 revision，追加前推进内容 revision，使旧固定引用明确冲突；替换创建新的 captureId。保留期内的历史 Operation 使用已保存的原授权归属复核当前读取权限，其查看不要求旧内容 revision 仍为当前值；实际内容读取仍检查固定 revision。旧引用遇到新容器必须返回 REVISION_CONFLICT，不能沿原路径静默读取新件。归档保留旧内容；引用和内部存储文档的 revision 分开维护，移动私有存放位置不冒充内容变化。

正常 finalize 的 sourceFingerprint 只取最后一次独立读回确认的内容。verify 的租约绑定扫描时的源身份、长度、真实指纹、连续前缀和逐记录摘要，不长期持有卷文件句柄。Host 最多保留 16 个租约，按创建顺序回收；过期 verificationId 返回 NOT_FOUND。恢复请求取用后消费租约，失败同样释放，Host 关闭时清理剩余租约。恢复和文本导出在消费快照时重开并核验卷身份与长度，在读取期间持有这些句柄，逐条比较实际读取 JSON 与验证快照摘要，发布前继续检查源身份和全量指纹。metadata 返回可用的固定引用与公开元数据，不返回路径或正文。

捕获队列为每个 capture 16 MiB、每个 Host 合计 64 MiB；配额包括上游订阅 reader 的预留、队列元数据、队列内容和正在写入的一批。交接入队内容前申请字节配额，直到写入或失败结算后释放。原始录制只有一条写线程，每次录制从两级预算中预留 64 KiB 活动帧空间。每批以 JSON 字节数的四倍加 8 KiB 计费，直接移交的 RX 正文扣除两倍 Base64 长度，最多扣 64 KiB。活动批次加上共用预留仍覆盖原额度。脱敏录制单独核算，沿用逐批全额计费。消息槽位仅作额外数量上限。任一预算不足停止该捕获并保留已写证据，不等待 RX 为磁盘或读者腾出空间。

实际创建、元数据提交与发布沿同一已核验目录能力执行：Unix 使用持有的父目录 dirfd，Windows 保留祖先目录句柄与 reparse 检查。正常 stop 在最终同步、独立读回或结果发布失败时返回原错误并公开 Failed 终态，不遗留 Recording。录制 owner 的运行进度只在 durable synced 水位增加后持久写入，单位为 records；进度写入失败也停止录制并保留证据。
