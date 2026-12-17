# 流与操作

本文使用 [Host 1.0](./host-v0.md) 的 U64、Target、ObjectRef、Call、Query、Operation 与错误信封。所有新增字段遵守其编码规则；本文的范围/序号均是十进制字符串，区间统一左闭右开 `[start,end)`。

## 会话与租约

设备按 `{hostId,deviceId}` 定位。每台物理设备对应一个持口锁和一个 sessionId。Rust 持有系统串口句柄，插件 TransportProvider 可持有自身后端句柄。Host 管理逻辑连接、租约、发送仲裁与关闭。

两个客户端同时调用 `device.open` 时，Host 在同一把锁下检查并只打开一次。配置相同则附着已有会话，配置不同则保留原配置，返回 `CONFIGURATION_CONFLICT`。已打开会话的冲突只在 `details.revision` 返回冲突发生时的会话修订号（U64）。同键重查沿用该修订号，读取回执仍检查当前权限。克隆标签只复制视图配置，同端口复用会话。脱离视图后连接继续。

Session 投影包含 `sessionId,deviceId,sessionEpoch,revision,configurationRevision,state,configuration,readOnly,txGate,controlState,capabilities,reconnect?,lease?`。`state=closed|opening|open|disconnected|closing`；打开成功进入 open 并发布新 sessionEpoch，失败回 closed/disconnected 且保存稳定错误。连接重开先完成上代关闭/清线结算，再递增代次，不自动重放旧队列。`txGate=ready|configuration_pending|control_unknown|closing|disconnected`；gate 非 ready 拒绝新 TX。capabilities 按真实后端声明字段配置、信号、队列、drain、purge、有限 BREAK、流控、时间精度与报文语义；不支持的能力返回 UNSUPPORTED_CAPABILITY，不伪造成功。

普通发送也经过仲裁，但无需独占持有整个观察会话。Host 为单次普通动作创建内部 `ordinary` 调度占用，确保一次 TX 提交的字节不与其他发送穿插；其余调用者只能观察/排队。显式租约类型为 `transaction`（发出至响应/超时全过程）、`exclusive`（传输/工具任务全过程）、`file_protocol`（文件协议全过程）和 `configuration_trial`（临时配置）。显式租约彼此互斥，阻止普通 TX、配置和控制线插入。观察者和 reader 不获得写权。

`Lease={leaseId,sessionId,sessionEpoch,actorId,ownerOperationId,kind,state,executionMode,expiresAtMonoNs}`，kind 为 `ordinary|transaction|exclusive|file_protocol|configuration_trial`，state 为 `active|revoking|released|expired`。`expiresAtMonoNs` 是资源 Host 的单调时钟 U64，不可拿 A 的时钟比较 B 的期限。Lease 由 Host 创建，不能客户端自造。

| 动作 ID            | params                                                                        | 结果/语义                                                                                    |
| ------------------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `device.open`      | `configuration: SerialConfiguration`，可选 `binding,transportParams`          | `sessionId,sessionEpoch,revision,reused: boolean,recentError?`；相同资源/config 并发只开一次 |
| `session.close`    | 空对象                                                                        | 等待句柄、在途写入及清线结算后返回最终 session 状态                                          |
| `lease.acquire`    | `kind: transaction\|exclusive\|file_protocol\|configuration_trial,ttlMs: U64` | Lease；需要 device.modify；目标 epoch 与 txGate 检查                                         |
| `lease.renew`      | `leaseId,ttlMs`                                                               | 当前 Lease；只允许同 actor/owner 与 active 租约，不能续活已失效租约                          |
| `lease.release`    | `leaseId`                                                                     | 先结算在途工作，再 released；未完成清线不释放为可写                                          |
| `session.takeover` | `actorId,reason: user`                                                        | 由有控制管理权限的用户操作，撤销指定 actor 对该会话的修改权并返回结算状态                    |

临时配置租约要求 `lease.acquire` 携带当前 `expectedRevision`，仅用于支持在线改参的会话。取得活动租约后重新读取会话修订，每次 `session.configure` 携带该修订与租约 ID。租约不能用于发送。调用方须等待改参终态，按完整字段读回和 `txGate` 判断实际效果。

释放、取消、到期或撤权时，Host 等待该租约的在途操作结算，再恢复同一代会话的原配置。未改参时跳过恢复。恢复的配置边界引用原 `lease.acquire` 操作。调用方需核对租约终态和会话快照；恢复无法确认时为 `unknown`，并以 `control_unknown` 隔离发送。设备断开后不对新代次补写。

接管撤销指定 actor 对该 session 代次的 `device.modify`，取消并等待其排队、执行和持租操作真实结算，其他 actor 的任务继续。接管按已认证的 actor 寻址。对于 LAN 转发身份，B 保留同一配对内的客户端级撤权，重连仍按该规则验权。B 可在共享操作权限内向该附着返回的 `clientId` 明确重新授权。重新获准后用新编号发起写入。重复提交已接纳的旧编号返回原回执。

显式 acquire 自身 operation 成为 ownerOperationId，并在持租期间 running；释放/过期完成后才结算。普通动作 operation 为自己的 owner。独立任务 handler 可在内部申请租约，ownerOperationId 固定任务 ID。租约 TTL 与操作 deadline 分别控制控制权和业务时限。续租 TTL 必须受 Host 协商上限约束，租约既在入队也在真正提交后端前检查，权限/epoch 同时复核。

文件协议租约仅由受监督的 Node 子动作申请。同一根任务内的子动作使用活动 `leaseId` 调用 `session.tx`，参数只接受 `bytesBase64`、`writeWaitMs` 和可选的 `queueWaitMs`，协议字节直接进入原始 TX。续租和释放也校验根任务归属。租约在当前发送真实结算后取得，持有期间冲突动作得到 `FILE_PROTOCOL_CONFLICT`。取得租约之前已接纳的冲突队列和会话写任务在释放后也不能继续，用户需用新操作明确启动。原始观察与捕获持续读取同一 RX/TX 流。

交互执行 `executionMode=interactive` 依赖发起 Host 的续租；A Host 失联后 B 到期将 active→revoking，终结未开始 TX，为已开始的写入请求合作取消，结算后 expired。独立执行 `executionMode=independent` 在 B 接纳后由 B 的任务负责人续租，A 断网不取消；创建时向用户显示执行 Host 和断网行为。B 撤销共享/人工接管均停止该远端 actor 新修改并取消其在途独立任务，按真实取消点结算；B 本地独立任务继续。

租约过期或释放不是副作用回滚。清线/后端取消无法确认时，任务发布 unknown 并把资源置 control_unknown；租约可以完成账面结算，但 session 的隔离 gate 不开放，接管者不能立刻写入。关闭共享只释放远端权限，仍有本地使用者的连接/录制保持。恢复跟随和重新授予控制是独立动作，已终结旧队列不复活。

隔离后的显式 `device.open` 是新操作：控制线必须 clear，本进程存在旧 owner 时先确认实际清理和线程退出，再实际独占打开并完整配置新 sessionEpoch；持久隔离记录在新打开成功前保持。原未知操作仍为终态，历史与未知范围不改写，也不补发；后台自动重连不能借此解除隔离。

## 操作结算

Host 持久记录 Operation。客户端的 AbortSignal、传输超时和关闭标签只结束当前等待或订阅。`operation.cancel` 请求合作取消，由执行处理器或受监督的插件任务（owner）结算。插件停用时停止接单并结算所属任务。Rust 持有的原始采集可在插件 UI 关闭后继续。[父子任务结算](./host-v0.md#父任务与子动作)

| state              | 含义                                           | 允许后继                                                  |
| ------------------ | ---------------------------------------------- | --------------------------------------------------------- |
| `queued`           | 接纳记录已持久化，尚未进入副作用执行           | running、cancelled、interrupted                           |
| `running`          | 负责人正在执行，可能已有副作用                 | cancel_requested、succeeded、failed、interrupted、unknown |
| `cancel_requested` | 取消信号已交给负责人，尚未完成结算             | succeeded、failed、cancelled、interrupted、unknown        |
| `succeeded`        | 负责人取得可确定的领域结果                     | 无；仍须检查领域 outcome/接受范围                         |
| `failed`           | 已确定失败，结果保留此前已知副作用             | 无                                                        |
| `cancelled`        | 负责人已停止剩余工作并完成清理                 | 无；结果保留取消前的发送/写盘事实                         |
| `interrupted`      | 派发前中断或执行者退出，已知副作用均已记录     | 无；有未确定副作用必须用 unknown                          |
| `unknown`          | 执行已停止或失去负责人，至少一段副作用无法确定 | 无；追加核实证据，不能重新执行原请求                      |

后五种为结算终态。终态不可回 queued/running，复核作为关联的独立查询/操作记录，原历史保留。unknown 是已结算的不确定结果，不是可安全重试信号。cancel_requested 不提前释放句柄、租约或 worker 配额。取消与完成竞态以负责人的真实回执定终态；取消到达前已完成仍 succeeded。

排队时已接纳的线路配置在派发前复查修订。若另一操作已更新配置，本次以 `interrupted` 和 `REVISION_CONFLICT` 结算，没有开始时间或配置回执。客户端应读取当前配置并保留待改草稿。

进行中的 TX 可先持久化尚未知晓范围的恢复证据；即使此时 result 含 unknown 范围，queued/running/cancel_requested 仍未结算。客户端以 Operation 实际终态决定结果告警，不能提前把该恢复证据当作发送未知或失败。

Host 重启核对持久接纳/dispatch/回执记录，把未完成任务标 interrupted 或 unknown；自动发送不恢复运行。Node 主宿主崩溃终结其任务；Rust 原始采集继续。插件自持连接报告 disconnected，恢复产生新 sessionEpoch。完整退出 Host 先停止接纳、协商/结算各 owner 再退出；无法清理的状态持久记录，下一启动保持相应 gate 并提示恢复。

## 原始事件与独立 reader

`TransportSemantics=stream|message`。stream 后端读块只是采集块，不是协议帧/文本行；message 保留后端消息边界及类型。消息发生拆分时使用 `messageId,fragmentOffset,messageLength,messageType`，前三项分别 Id/U64/U64，messageType 为后端 schema 枚举；WebSocket 文本/二进制与 UDP 报文不能在传输中被混成无边界流。

Node 消息连接的入站类型为 `binary`、`text`、`datagram`。单条消息有共同的 ID 和总字节数，分片偏移从零开始。零字节消息有独立 Raw 事件，`byteStart` 与 `byteEnd` 相等，消息长度和偏移均为零。等待内没有消息时没有 Raw 事件。会话写入继续遵守现有最少一字节的规则，单次写入对应一个出站消息，回执按完整接纳、未接纳或未知结算。

`RawEvent={hostId,instanceEpoch,sessionId,sessionEpoch,eventSeq,configurationRevision,kind,time,payload}`。eventSeq 在 sessionEpoch 内从 `"1"` 连续递增。kind 由 [Rust RawPayload](../../crates/core/src/stream.rs#L178) 定义。configurationRevision 指事件采集或提交时最近完成的配置尝试 revision，即使结果不确定也推进，并在 boundary 中标明 uncertain。Session.configuration 保留最后完整确认的值。

`time={clockId,sourceMonoNs,sourceWallTime?,receivedWallTime,precision}`；clockId 为源 Host 的 instanceEpoch 时钟域 Id，sourceMonoNs 为 U64，sourceWallTime/receivedWallTime 为 Timestamp。precision 含 `source: host_read|device|line_capture|sample_clock,resolutionNs: U64,syncMethod: string`；可选 `offsetEstimateNs` 为有符号十进制字符串、`offsetErrorNs,rttNs` 为 U64。源/接收墙钟仅用于展示，顺序由源 eventSeq 决定；A 转发 B 事件不替换其源时间，可在副本元数据追加本机接收时间。离线波形另带 `sampleClockId,sampleStart,sampleEnd,sampleRateHz`，sampleRateHz 为 schema 校验的正十进制字符串，不伪装成主机读块精度。

设备时间轴使用两端已授权的 `session.metrics.observedMonoNs`。两次本机读取 A、B 夹住远端读取 R，偏移取 A + ⌊(B − A) / 2⌋ − R，远端源时间加偏移得到本机时间。估计误差为 ⌈(B − A) / 2⌉ 加 1 ms 读块量化误差，不含后续时钟漂移。仅适用于对应 Host 实例的 `clock-{instanceEpoch}`、`host_read`、`host_suspend_inclusive_quantized` 和 1 ms 分辨率。校准仅在当前视图生效 30 秒，投影范围为本机中点前后各 30 秒。时钟回退、估计误差达到 100 ms 或查询失败时拒绝校准，跨机游标的绝对时差加估计误差不得超过 100 ms。`offsetEstimateNs` 未标参照时仅作展示。

RX payload 为 `{bytesBase64,byteStart,byteEnd,message?}`，区间是当前 sessionEpoch、RX 方向的逻辑字节流位置，按完整后端接收长度推进。采集块拆为至多 16 KiB 的 RX 记录，完整保留尾部和 message 分片位置。

TX 意图 `tx_intent` 的 payload 为 `{operationId,bytesBase64,byteStart,byteEnd}`。Host 在持久接纳 New 前预留发送队列、最终字节及结算元数据容量，预留不占 eventSeq 或 TX offset；仅 New 后立即提交最终意图。合法预留遇到源终止仍保存不可变意图与最终审计回执，但不能恢复源、旧 epoch 或 I/O 权限；失败或重复请求释放预留。只有意图按完整字节长度推进 TX 方向 offset。最终 `tx` 的 payload 为 [发送回执](#发送回执)，按 operationId 关联意图，保留同一最终字节和区间并取得自己的后续 eventSeq；它不再次推进 offset 或重复计入发送字节。接受范围可以是意图的子集，未知范围不伪装成已发送。意图和回执均为不可变源事件，晚到回执不覆盖原序号，未结算意图不阻塞后续 RX。方向各自计数，不跨 RX/TX 混用 offset。

RawEvent 的源端 gap payload 为 `{reason,missingEventRange?,missingByteRange?,direction?,knownExtent}`。reason 为 `network_loss|backend_loss|purge|source_unknown|redacted`，表示源 Host 观察到的后端缺失、清空或按规则隐藏的 TX 区间；range 均为 `{start,end}`，byte range 还带 `direction: rx|tx`；knownExtent 为 boolean。可确定范围必须填写；设备只报告溢出但丢失量不可知时 knownExtent=false，不捏造序号/字节数。这条 gap 自身拥有正常的源 eventSeq，不为未观察到的后端字节虚构 RawEvent。

读者丢失使用独立 `ReaderGap={hostId,instanceEpoch,sessionId,sessionEpoch,reason,missingEventRange,missingByteRanges?}`，reason 为 `reader_overflow|capture_overflow|capture_paused|network_loss`，描述该 reader/capture/转发副本未得到的源事件；missingEventRange 必填且精确，missingByteRanges 如已知则为 `{direction: rx|tx,start,end}[]`。TX 字节损失归属于丢失的意图；仅缺少最终回执时记录事件缺口，不重复记录意图字节损失。省略字节范围表示无法确定完整字节损失，空数组表示已知没有丢失 RX/TX 字节。ReaderGap 不含 eventSeq、配置 revision 或虚构源时间，不写入其他 reader 或源权威流。源端 RawEvent gap 与 ReaderGap 都要求解析器重置连续帧状态，不跨缺口拼帧。

派生来源 `SourceRange={hostId,sessionId,sessionEpoch,eventStart,eventEnd,byteStart?,byteEnd?,direction?}`，范围左闭右开，字节范围存在时 direction 必填。`DerivedProvenance={sources: SourceRange[],parserId,parserVersion,configurationDigest,quality,unit?}`，quality 为 schema 注册的字符串数组，基座标记 `complete|gap|partial|unknown|transformed`。数字采样派生另携 sample clock 与区间，该专用格式随采样能力提供。任何降采样、过滤或脱敏保留来源与变换标记。

`stream.derivedRead` 使用独立 Raw 连接分页，目标为来源会话的精确代次，读取要求 `content.read`。入参为 `{operationId,after,maxSamples,maxBytes}`，返回 `{operationId,instanceEpoch,samples,nextPosition,hasMore}`；每个样本包含 `position`、`provenance` 和 `value`。每个生产 Operation 的 position 从 `"1"` 递增，读者从 `after="0"` 开始，此后沿用 `nextPosition`。源 Host 重启后以新 instanceEpoch 重新定位。过期时返回 `CURSOR_EXPIRED`，同一流仍有留存时附带 `oldestPosition`；读者可确认缺口后用 `oldestPosition - 1` 续读。

Host 最多留存 32 条派生流，每条最多 64 个样本和 1 MiB 计账内存。样本按序淘汰，满额时新发布者只能淘汰已结束的流；仍在执行的发布者占满名额时返回 `HOST_BUSY`。读页最多 64 个样本和 64 KiB JSON，输出使用独立的 8 MiB 内存预算，保留至写入完成或丢弃。留存与读页使用独立游标及内存，慢读者只影响自己的读页。授权在构造与交付页时复核。

`host.metrics` 的 `derived` 对象包含 `retained` 和 `reader`，均记录 `usedBytes`、`peakBytes`、`limitBytes`。留存字段按各流当前保留的样本预算合计，发布任务结束仍可留存样本，淘汰后当前占用下降。读页字段按实际并发输出租约计账，包含准备页与发送期间的预留。两项峰值按 Host 实例累计，以字节表示预算占用。新版 Host 在无派生数据时报告零占用和实际限额，客户端可接受旧快照省略整个 `derived` 对象。

`stream.read` 使用 Query，params=`sessionId,sessionEpoch,startEventSeq,maxEvents,maxBytes`；结果=`events: RawEvent[],nextEventSeq,hasMore`，两个最大值 U64，hasMore 为 boolean。读取范围已不在保留历史时返回 CURSOR_EXPIRED 与可用的 captureRef，不把读者缺失伪装成源 RawEvent。`stream.subscribe` params=`scopeId,after: Cursor,queueBytes: U64,initialCreditBytes: U64,overflowPolicy: drop_with_gap|stop|flow_control`，返回 subscriptionId；沿用快照/游标规则与 Host maxReaderQueueBytes/maxBatchBytes。当前公开订阅支持 `drop_with_gap` 与 `stop`。传入 `flow_control` 返回 `UNSUPPORTED_CAPABILITY`，设备配置中的硬件流控单独生效。每个 reader 的队列、游标、投递进度独立。一个 reader 丢弃不能推进另一 reader。GUI 通常使用 `drop_with_gap`，原始录制使用 `stop`。原始录制有独立写盘队列，慢视图不反压设备。控制、批量原始流、派生输出分别设有界队列，停止/状态通道保留独立容量，不能被原始流队列挤死。

推送批为 `RawBatch={subscriptionId,cursor,previousCursor,items: StreamItem[]}`，items 非空；`StreamItem` 是判别联合 `{kind:"source",event: RawEvent}` 或 `{kind:"reader_gap",gap: ReaderGap}`。原始流 scopeId 为 `raw:<sessionId>:<sessionEpoch>`，固定同一源 Host/sessionEpoch，Cursor 仍绑定 hostId/instanceEpoch，与状态 `session:<id>` scope 分开。客户端使用 Host 签发的 sessionId/sessionEpoch 构造初始 after 游标。Cursor.position 是该 reader 已覆盖到的最后一个源 eventSeq，初始为 `"0"`；一个 source 项覆盖该序号，一个 reader_gap 项覆盖 missingEventRange。投递项按源范围连续递增、不重叠，缺失范围必须先投递 reader_gap 才能继续后续 source 项。previousCursor 为上一次已发送批的 cursor（首批为订阅 after），cursor 为本批最后覆盖的源序号；只含 gap 的批也有可确认游标。例如 after=99 丢失 `[100,151)` 时，gap 批 cursor=150，后续源 151 的批 previousCursor=150、cursor=151。源端 RawEvent 的 eventSeq 始终不变。

单批 UTF-8 JSON 序列化的实际字节数不超过 maxBatchBytes，source 和 reader_gap 的全部载荷及批信封一并计费，不按缺失字节数收费；不计传输帧/TLS 开销，其他编码须先协商计费规则。initialCreditBytes 是初始可投递额度，可为 `"0"`；不得超过 queueBytes，queueBytes 不得超过 maxReaderQueueBytes。单个完整项连同批信封超过预算时停止并返回 LIMIT_EXCEEDED，不能截断原字节。待投递 Gap 也占队列预算，相邻未投递缺失范围可合并；已投递的批不可改写。组帧暂存与排队记录共用读者内存。仍有已发送未确认的批次时，Host 等待确认释放其内存。`drop_with_gap` 读者没有待确认批次时，若暂存申请受阻，Host 从未发送队首逐项移入缺口，直到可以在原预算内发送。源环和其他读者的游标不受影响。连一条缺口说明也无法有界保留时，以独立控制通道停止为 READER_OVERFLOW，不静默省略 Gap，不绕过数据 credit 发送。

`stream.credit` 是订阅控制 Query，params=`subscriptionId,ackCursor,grantedBytesTotal`；ackCursor 是本 reader 已完整处理的最后一批游标，grantedBytesTotal 为自创建以来累计批准投递字节数（包括 initialCreditBytes），均不得回退。服务端仅在 writer 完成整帧写入后推进 `sentBytesTotal` 与可 ACK 的完整批边界，进入 IPC 队列不算已发送。服务端记录 `sentBytesTotal`（累计已投递 U64）与 `acknowledgedBytesTotal`（根据已确认批边界累计的 U64），只在本批字节数不超过 `grantedBytesTotal-sentBytesTotal` 时发送；结果返回 `ackCursor,grantedBytesTotal,sentBytesTotal,acknowledgedBytesTotal`。包含 reader_gap 的批按相同边界 ACK，确认代表客户端已处理缺口说明，不宣称收到了缺失原字节。相同 subscriptionId/cursor 的同批重投保持内容不变，不重复增加 sentBytesTotal；客户端只应用一次，并可重复发送相同累计确认，不让重投或确认重试加倍额度。始终要求 `grantedBytesTotal-acknowledgedBytesTotal<=queueBytes`，包含未确认的在途数据，不能靠不确认却不断补额度制造无界队列；ackCursor 必须是订阅初始 after 游标或已发送完整批的边界，且不得回退或超过已发送游标。初始 after 的已确认字节数为 `"0"`，允许 initialCreditBytes=0 时先据此授予首批额度；旧/超前或批中游标拒绝 INVALID_ARGUMENT。credit 仅控制当前订阅投递，不能替代原始流读取授权或暂停设备采集。余额耗尽时保持有界排队，达到队列上限按 overflowPolicy 排入 ReaderGap/停止/授权流控；订阅重建后信用与计数重新开始，旧 subscriptionId 的确认不影响新订阅。

Host 默认源环预算为每会话 16 MiB、全 Host 128 MiB。reader 为每个最多 4 MiB、合计 128 MiB，最多 64 个，单批最多 256 KiB，RX 单条最多 16 KiB。内存预算包含载荷、元数据、待确认批、IPC 排队和编码暂存。共享字节在最后一个 Host 所有者释放时归还，重投共享同批内容。`stream.read` 的结果和暂存也计入 reader 总预算，预算随内部回包移交，写完、拒绝或断连时释放。内存预算与按 RawBatch 实际 JSON 字节计费的 credit 分开计算。队列容纳不了所需元数据时返回 `LIMIT_EXCEEDED`。准备批次按一份 Base64 正文长度预留，RX 取当前分片，TX 取整条意图或回执。元数据和临时空间另计。IPC 帧预留按带空 Base64 字段的 JSON 长度加上精确编码长度计算。帧上限和投递预算在编码正文前校验。 [Host 默认预算](../../crates/host/src/stream/mod.rs)

订阅保存创建时的授权代次和生命周期标记。撤权后再授权不能复活旧批，session epoch 改变后须重新取得游标并订阅；旧批尚未开始写入时丢弃，已开始写入时终止该物理连接，避免残帧与下一帧拼接。raw 连接依附自己的控制连接；只断 raw 不结束状态订阅，断控制连接会清理其 raw reader，同 actor 的其他连接独立。

## 发送回执

`session.tx` 的 params 为 `bytesBase64,writeWaitMs`，可选 `sourceInputRef: ObjectRef,sourceText: TxSourceText,transforms: [{id,version,configurationDigest}],queueWaitMs: U64,dispatchWindow: {earliestUnixMs: U64,latestUnixMs: U64}`。日历窗口为包含两端的 Unix 毫秒区间。提交字节已完成编码、字符映射、行尾和校验；协议/传输字节直接提交，不再走终端改写。单次最终字节长度为 1..131072（128 KiB），由 Rust `TX_MAX_BYTES` 统一约束 DTO、schema、源环接纳和生成的客户端常量；Host 验证后冻结最终字节及摘要。回执与原始 TX 记录该最终内容，例如 LF→CRLF 的 payload 是 `0D0A`。

终端映射发送可附带 `sourceText={utf8Base64,encoding,mapping}`。原稿是 0..131072 字节的 UTF-8，`encoding` 是映射后文本用来编码设备字节的编码。规则 JSON 按 `newline,backspace,letterCase,replacements` 顺序编码，每个映射行按 `source,replacement` 顺序编码。带 `sourceText` 时使用唯一变换引用 `terminal.character-remap`，版本为 `1`，配置摘要为上述紧凑 JSON 的 SHA-256 小写十六进制。规则最多 16 条，源为唯一的非 CR、LF、BS 单个 Unicode 标量，替换值最多 32 个 UTF-16 代码单元。Host 在接纳前校验 UTF-8、规则和摘要。原稿、规则和最终字节随操作输入一并保存，经 Raw 通道的 `operation.input` 按当前作用域读取。设备写入和 TX 录制使用已提交的最终字节与实际结算。

手动发送作为一次 Host 操作参与队列仲裁，客户端不拆成多次独立调用；128 KiB 的单条 TX 意图和最终回执分别适配默认 256 KiB Raw 批次，分页读取保留完整字节。源环、reader 和发送队列仍按既有预算接纳；更大内容使用文件传输。GUI 按编码和行尾后的最终长度检查，超限保留草稿与字节计数，明确提示上限，不提交无效操作或权限预检。

TX 结果为 `TxReceipt={operationId,sessionId,sessionEpoch,outcome,bytesBase64,byteStart,byteEnd,acceptedRanges,unknownRanges,backendError?,peerAcknowledged}`。outcome=`accepted|partial|rejected|unknown`；各 range 为相对于本次 bytes 的 `{start,end}` U64 区间，互不相交且不超长度。accepted 表示整个字节序列已被后端接受；partial 表示仅部分已接受、其余确定未接受；rejected 表示全未接受；unknown 表示至少一段无法判断，保留已知接受区间。peerAcknowledged 固定 false，只有上层协议另出应答证据可确认对端；驱动接受不表示线路已发完。工作台详情按 TX 流偏移显示，把已接纳和未知范围加上 `byteStart`。同一请求内既未接纳也未标为未知的范围显示为后端未接纳。

后端按顺序写入时 acceptedRanges 通常为前缀，但不强制所有 TransportProvider 假装具备前缀证明。没有回执的尾段进入 unknownRanges，不能填成零。应用排队期间取消、尚未 dispatch 时 outcome=rejected、accepted/unknown 均空；已写 3/5 后取消时保留 `[0,3)`，剩余若确定停止则 partial/cancelled；驱动仍不确定则 unknown/unknown。TX 日志先保存意图，后关联回执，不能因取消删除历史。

等待时长由执行 Host 单调时钟判定。显式 `dispatchWindow` 同时约束资源 Host 的墙钟和首次有效检查时冻结的单调截止点。窗口上下界倒置时拒绝输入。Host 在排队前、排队期间和设备实际派发前持续复核。超窗回执为 `rejected`，已接纳和未知字节范围为空，`backendError.code` 为 `TX_DISPATCH_WINDOW_MISSED`。U64 wire 值进入 JS timer 前须校验并转换为有界安全整数；v0 单次可配置时限范围 `"1"` 至 `"2147483647"` ms，`"0"` 仅按相应 schema 明确表示立即检查，不表示无限。更长任务使用截止时间和分段等待，不能把十进制字符串直接传 setTimeout。Rust 与 Node 使用相同单位及起算点。

| 字段                 | 起算点与范围                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `queueWaitMs`        | 接纳进入队列起，到获得仲裁；到期终结未开始部分，不更改已执行项                                                 |
| `readWaitMs`         | 从本次后端读调用起，Host 单轮上限 20 毫秒。允许提前返回和合批，空读后继续处理控制请求                          |
| `writeWaitMs`        | 本次后端写入开始起；到期记录已知接受/未知范围并结算                                                            |
| `idleTimeoutMs`      | 首方分帧比较相邻非空接收块的源时间差，达到阈值时分帧。精度取决于来源                                           |
| `responseTimeoutMs`  | 首方自动化和 Modbus 从完整写入回执计至匹配应答的末块。可选的 `lateResponseWaitMs` 只用于识别迟到，不能改写超时 |
| `reconnectBackoffMs` | 一次失败/断开已结算起，到下一身份核对与打开尝试；不包含旧队列重放                                              |
| `ttlMs`              | 执行 Host 接纳 acquire/renew 时起；续租不会延长已过期租约                                                      |

[跨端超时对照](../acceptance/connections.md#等待与超时line-17)列出各字段的单位、到期处理和取消结果。

客户端 RPC 的等待超时是传输层设置，与以上业务超时独立。传输超时后先查 operation，不提交新 ID 自动补发。

自动化参考包对每个请求单独获取 `transaction` 租约。以本次完整写入的 `tx` 回执原始事件为起算点，用执行 Host 的同一 `clockId` 比较应答最后一段 RX 的 `sourceMonoNs`。已在写入结算前到达的响应可按实际字节判定。SDK 用本地单调时钟限制轮询时间，到达轮询截止时间后补读有界的留存页。来源时钟决定应答是否越过截止点。超过补读预算仍无法核对完整来源时，结果为 `source_changed`。

可选 `lateResponseWaitMs` 默认 `0`，上限 3000 毫秒，用于在同一租约内继续观察。晚到且字节完全匹配的应答保留 `lateResponse` 源范围和原发送 `operationId`，结果仍为 `response_timeout`，后续步骤停止。误配数据、缺口、代次变化均不能作为匹配证据。确认应答或结束观察后等待租约释放再继续。其他发送的排队意图不表示实际写入，应答窗口内若出现其已接受或未知写入区间，则报告来源变化。任务取消由 Host 结算已接纳子动作和租约。

## 配置、控制线与队列

`SerialConfiguration={baudRate,dataBits,parity,stopBits,flowControl,readWaitMs,writeWaitMs,reconnectBackoffMs}` 是完整配置，所有字段必填；baudRate 为正 U64，枚举及正时限按生成 schema 校验。`session.configure` params=`requested: SerialConfiguration`，回执 requested 也保持同一完整类型，Call 必带 expectedRevision。Host 在持口端仲裁，保存请求值与逐字段结果：`ConfigReceipt={requested,fields,readback,revision,boundaryEventSeq,txGate}`。fields 项为 `{field,status: applied|rejected|unknown,actual?}`；actual 有值时必须是真实字段值，不接受 null，无法读回时省略；readback 是实际可读回字段对象，未支持读回的值不得填成请求值。配置只有部分字段 applied 或任一字段 unknown 时进入 configuration_pending，停止新 TX 和发送任务；不静默“回滚成功”。操作已知部分应用可 succeeded 且 txGate=configuration_pending，无法确认则 unknown。完成显式完整配置并核实全部必要字段后才恢复 ready。每次配置尝试的 confirmed、partial 或 unknown 结果都推进 configurationRevision，并用于随后的 RX；configuration 对象仅在完整确认时更新。owner 在配置结果返回后暂停 RX，直到该 receipt、边界和状态发布完成；失败保持 configuration_pending 并终止该源，不能放行未描述的新 RX。revision 在发布该结果时推进，boundaryEventSeq 指 `configuration_boundary` 原始事件，payload 含 `revision,certainty: confirmed|uncertain,receiptRef`，receiptRef 为 ObjectRef。不能回溯改写此前数据的配置。

`session.break` params=`durationMs`，由持口端单调计时执行有限 BREAK。controlState=`clear|asserting|asserted|clearing|unknown`；先持久登记清线责任，再 assert。到期、取消、错误、撤权和断连均进入 clearing；assert 和 clear 各有 `status: confirmed|failed|unknown,at: Timestamp,error?`，共同构成 BreakReceipt。clear confirmed 后才允许释放隔离并 ready；clear failed/unknown 时暂停 TX 与自动重连，保留清线责任和操作结果。手动恢复动作必须在源端确认线已清或已释放设备，不允许前端定时器假设成功。

控制线动作 `session.control` params=`line: dtr|rts,value: boolean`，结果记录请求值与可证实实际状态；流控占用相同线路时返回 `CONTROL_CONFLICT`。输入信号的边沿能力由 capabilities 声明；采样值不能冒充精确边沿。

| 动作 ID                   | params                                                     | 成功/未知边界                                                                                                         |
| ------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `tx.waitBoundary`         | `throughOperationId: Id,queueWaitMs`                       | 等该时刻之前应用队列项结算；新入队项不延长等待，不说明 OS TX 已空                                                     |
| `tx.queueStatus`（query） | 空对象                                                     | `pendingBytes: U64,observedAt: Timestamp` 或 UNSUPPORTED_CAPABILITY；只是驱动观测                                     |
| `tx.drain`                | `writeWaitMs`                                              | 驱动 drain 的确定结果/超时/未知；不确认对端已接收                                                                     |
| `session.purge`           | `direction: rx\|tx\|both,scope: application\|driver\|both` | `direction,scope,outcome: completed\|partial\|unknown,affectedOperationIds,ranges,unknownExtent`；按 backend 能力执行 |

purge 中 ranges 是带 direction 的字节区间，unknownExtent 为 boolean。application purge 终结指定方向应用未处理队列，不影响已进入驱动的发送；driver purge 只报告驱动提供的范围，未知时如实标记。仅清空驱动时先等发送仲裁，等待中取消则为 `cancelled`，不产生清空回执。若应用阶段已完成，等待驱动期间取消同样为 `cancelled`，保留应用阶段的 `partial` 回执和受影响的操作号。设备命令队列已满时，未投递的驱动清空以 `failed` 和 `HOST_BUSY` 结束，不报告驱动缺口。已执行的应用清空仍有对应的控制记录。已投递而结果未知时保留未知范围。停止等待、清空和超时均保留既有历史与回执。不能把 TX 队列空、drain、清空和收到对端响应视为同一状态。

领域 code：`CONFIGURATION_CONFLICT`、`CONFIGURATION_PENDING`、`CONTROL_CONFLICT`、`CONTROL_UNKNOWN`、`LEASE_CONFLICT`、`LEASE_EXPIRED`、`QUEUE_TIMEOUT`、`WRITE_TIMEOUT`、`BACKEND_DISCONNECTED`、`READER_OVERFLOW`、`CAPTURE_IO_FAILED`、`SOURCE_CHANGED`、`TARGET_EXISTS`、`CAPTURE_INCOMPLETE`、`CAPTURE_CORRUPT`。这些 code 采用 Host Error 结构；可重试也必须遵守原 requestId 的去重与结果查询。

## 录制、验证与回放

格式版本独立于协议版本。卷编码、验证水位和恢复副本见 [Capture 容器](./capture-container-v0.md)。录制视图按源字节范围合并 TX 意图与回执。B 的源录制保留权威序号，A 的副本须记录自身的网络缺口。

录制状态为 `recording|finalizing|complete|incomplete|failed`。正常停止进入 finalizing，按[容器完成条件](./capture-container-v0.md#完成与恢复)结算。写盘失败或满盘只停止本次录制订阅，回报 `CAPTURE_IO_FAILED` 并保留已写部分。其他 reader 继续采集。录制队列拒绝也使用 `CAPTURE_IO_FAILED`，由 `details.queueReason` 区分单录制预算（`capture_budget`）、Host 总预算（`host_budget`）、通道满（`channel_full`）和通道关闭（`channel_closed`）。预算拒绝另附十进制字符串 `requestedBytes` 与 `availableBytes`。后者在拒绝后采样，可能已包含并发归还的额度。已授权的操作详情只为 Host 独立执行且失败的 `capture.start`（文件）或 `lan.recording.start`（会话）保留上述字段。通道错误只含原因，预算错误还须有非零请求量与可用量。字段异常或多余时隐藏详情。操作摘要仍只带错误码。异常退出或缺尾的录制报告为 incomplete。

| 动作 ID           | params                                                                                                                   | 领域结果（非接纳回执）                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `capture.start`   | `sessionRefs: Target[],targetRef,overflowPolicy`；可选 `mode,writeMode,expectedFingerprint,storageLimits,redactionRules` | Host 按会话目标及代次录制；返回 `captureRef` 与 `summary`，目标位置必须已授权 |
| `capture.stop`    | `captureRef`                                                                                                             | 完成 finalizing 后返回 `captureRef` 与最终 `summary`                          |
| `capture.verify`  | `captureRef`                                                                                                             | 返回验证租约、源指纹、已验证前缀及逐卷结果，不修改原件                        |
| `capture.recover` | `verificationId,sourceFingerprint,targetRef`                                                                             | 成功返回新件的 `resultRef`；另存已验证前缀，不修补原件                        |
| `replay.open`     | `captureRef`；可选 `mode`                                                                                                | 打开只读会话，返回 `sessionId,sessionEpoch` 等会话信息，不发设备字节          |

`capture.start` 使用 `independent`，接受 1–16 个会话和 `overflowPolicy:"stop"`。脱敏模式必须提供 `redactionRules`，原始模式拒绝该字段。

`lan.recording.start` 复用同一录制器、原始流、默认磁盘预算和封存回执。输入为 B 的明确共享会话及可选模式、脱敏规则。B 分配新位置，录制只订阅该会话，满额或溢出以停止结算。连接断开后仍可由相同发起者使用原请求上下文与 ID 查询。撤销授权在录制批次边界阻止后续写入。见 [LAN 契约](./host-v0.md#权限客户端与-lan)。

Host 内部录制 reader 使用接纳后实际绑定的源会话读取规则和文件写入规则。追加与这两项规则无关的授权可以继续录制。绑定规则撤销、过期或被替换时结束录制，撤销后重授只允许发起新的录制。逐规则版本保留在当前 Host 的内存授权快照中。客户端 Raw 订阅仍按其自身的授权代次管理。

回放通过 `replay.read`、`replay.control` 和 `replay.close` 操作独立 reader。一次 `replay.open` 分配一个游标，其他已获准读取同一回放会话的客户端沿用该游标。每次读取和控制继续核查当前原源授权。

- `replay.read` 按现有记录数和字节预算显式读取。可选的 `singleStep: true` 读取至多一条验证过的记录并保持暂停。单步跳过时序等待和当前断点，大记录沿用有界文件引用。回复超出预算或源验证失败时保留原游标。
- `replay.control` 默认按原有 `paused` 和可选 `seekRecord` 控制读者。可选的 `playback` 用 `set_rate` 选择倍率或最快，用 `set_breakpoint` 指定从 1 开始的记录序号。省略 `set_breakpoint.record` 清除断点。设置速率和断点保留暂停状态，且单次请求只能选择播放设置或跳转。
- 每个 reader 独立保存一个断点。目标记录到达播放时刻后，在交付该记录前暂停。继续或单步可越过这次命中，后续记录按新的时序基点等待。重新跳转后可再次命中。旧读请求与所有持久回执保留原格式。`replay.read` 带 `reportPlayback: true` 时，回复附加当前速率、暂停和断点状态。带 `inspectPlayback: true` 时只返回当前状态和空记录页，游标保持原位。状态查询与单步不能合并。

参数与结果见[生成目录](../../packages/contracts/src/generated/catalog.json)。

发送式回放使用 `replay.transmit.preview` 读取并校验固定录制与目标，返回当前目标修订、线路配置、TX 最终字节、速率、逐段 SourceRange 和 `previewDigest`。调用者可选一段明确的源范围，省略范围时使用录制内唯一有已确认 TX 的来源。字节来自同一 TX 意图及其结算的 `acceptedRanges`，未知区间保留在原始录制证据。范围支持最多 512 段，最终字节上限沿用单次手动 TX，速率以 `bytesPerSecond` 正十进制字符串传递。

用户确认后用 `replay.transmit` 携带同一 `selection`、`previewDigest`、目标修订和独立执行方式。Host 重新校验文件指纹、当前源读取权、目标写入权和会话代次。在独占会话内分片发送。每片提交前在后台复核固定录制，校验通过后使用该片的预览字节。随后发生的源变更在下一片复核时拒绝。取消、撤权、会话换代和非完整写入会停止后续分片。结果借用传输回执，`sourceOffset` 从零定位预览最终字节，分片回执保存该片的 `replaySpans`，可沿 `outputOffset` 和 SourceRange 反查录制。被动回放只读取原数据，交互模拟复用自己的 `replay.peer.*` 动作。

## 可迁为测试的验收向量

每例需要独立后端计数器或文件检查确认副作用，单看 GUI toast 不满足验收。计时使用可控单调时钟；字节列用 HEX 仅便于阅读，wire 用 Base64。

| ID  | 输入前态                                                        | 动作                                                      | 可见结果与副作用                                                                                                                     |
| --- | --------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| S01 | 物理 P 未打开，配置 C，客户端 A/B 同时请求                      | A/B 各自 requestId 调 device.open(P,C)，B 再用 C2         | open 后端计数=1、同 sessionId/epoch；C2 CONFIGURATION_CONFLICT，配置未变                                                             |
| S02 | 输入 LF，变换 LF→CRLF；后端最多接受 1 字节                      | 提交 bytes=`0D0A`，查询 O                                 | outcome=partial、acceptedRanges=[0,1)、原始 TX 存 0D0A；线路只已知接受 0D，不能宣称完整 LF                                           |
| S03 | 已持久 dispatch；后端可能接受 3/5，落结果前崩溃                 | 重启 attach；按原 requestId 查询，再原请求 invoke         | O=unknown、已知范围保留、其余 unknownRanges；同请求不再 TX，重启不自动恢复队列                                                       |
| S04 | session epoch=2，事务排队，重开后 epoch=3                       | 旧 lease/epoch 实际准备写入                               | EPOCH_MISMATCH 或 LEASE_EXPIRED，后端写次数=0；新 epoch reader 正常                                                                  |
| S05 | config revision=8，baud=9600/parity=none                        | CAS8 请求 baud=115200/parity=even；后端只应用 baud        | 逐字段 applied/rejected，readback 真实，revision=9，uncertain boundary，txGate=configuration_pending；新 TX 拒绝，完整确认配置后恢复 |
| S06 | BREAK assert 已 confirmed，duration=10ms                        | 到期或取消时注入 clear 失败，再请求 TX/自动重连           | clear failed/unknown、O 失败或 unknown、control_unknown，TX/自动重连均停；责任未隐去，不向新持有者放行                               |
| S07 | 快 reader Q1、慢 reader Q2、capture Q3；Q2 满                   | 持续投递序号 100—200                                      | Q1/Q3 原字节 hash 一致，Q2 有准确 Gap/或停止；解析器跨 Gap 不拼帧，源采集不因慢 GUI 阻塞                                             |
| S08 | capture written=100/flushed=90/synced=80/verified=70            | 注入满盘，继续设备 RX                                     | capture failed/CAPTURE_IO_FAILED，水位不虚增，原件前缀保留；其他 reader 继续，停止通道可响应                                         |
| S09 | 卷1完整、卷2中段损坏、卷3存在                                   | `capture.verify` 后 `capture.recover` 至新目标            | verifiedPrefix 截止卷2首个损坏前的连续记录，不跳到卷3；新件 incomplete，原件字节不变                                                 |
| S10 | verify 得 fingerprint F、恢复边界 K                             | 修改任一源卷后另存；另一路目标已存在                      | 分别 SOURCE_CHANGED/TARGET_EXISTS；原源和既有目标均不被覆盖，验证证据保留                                                            |
| S11 | 应用队列含 O1/O2，O1 已进驱动；OS 尚有字节                      | waitBoundary(O1) 取消，再 purge(application,tx)，再 drain | 等待取消不撤 O1；仅未执行 O2 终结，历史 TX 保留；drain 自己报告完成/未知，不假装对端响应                                             |
| S12 | A interactive 租约及 B 接纳的 independent 任务 T；B 本地任务 L  | A Host 失联至租约到期，再 B 撤销 A 共享                   | 首步交互未执行写入终结、T/L 继续；撤销后 T 按取消点结算，L 继续；A 重连查旧 O，不复活队列                                            |
| S13 | transaction 等待应答，普通发送 N 排队                           | 到 responseTimeoutMs，注入迟到响应并释放事务              | 事务超时有终态，迟到响应标来源/归属；N 在租约结算后执行，不插入事务字节中                                                            |
| S14 | 浏览器插件 UI 正订阅、Host capture/任务运行                     | 关闭 UI/AbortSignal，再打开                               | 只释放 subscription，capture/任务继续；快照+cursor 重建状态；显式 cancel 才结算任务                                                  |
| S15 | capture 中 TX accepted [0,3)、unknown [3,5)                     | replay.open；再显式 preview/transmit                      | open 后端写计数=0；发送预览默认仅 3 字节，unknown 不自动重放；目标 epoch 改变则拒绝                                                  |
| S16 | recording 已停，全部卷 synced，索引缺失/错误                    | finalize 独立读回验证                                     | CAPTURE_INCOMPLETE/CAPTURE_CORRUPT，不能 complete 或提高 verified 越过索引可证前缀                                                   |
| S17 | UDP 两报文分别为 01、0203；WS 分片一消息                        | read/subscribe/capture/replay 往返                        | 原报文/消息边界、类型和片段 offset 保留；切块不变成协议帧，字节 hash 一致                                                            |
| S18 | 两机源时钟偏移 2s，B eventSeq 连续，A 接收乱序                  | 按来源读回并展示时间线                                    | 源序号/clockId 不改写，接收时间独立，偏移与误差可见；跨机不假设统一单调时钟                                                          |
| S19 | reader credit=1000，已发送800字节；另 reader正常                | 同一累计grant=1800确认发两次，再发旧确认/超前ack          | 两次结果仍grant=1800，剩余额度不翻倍；旧/超前拒绝，慢reader满队列按策略处理，其他reader和停止通道继续                                |
| S20 | Q1/Q3 完整接收源 100—151；Q2 after=99 丢失 `[100,151)`          | 给 Q2 足够 credit，解码只含 reader_gap 的批，再投源 151   | gap 无 eventSeq，cursor=150/previous=99；源151批 previous=150；Q1/capture 源 hash/seq 不变，解析器先重置再处理151                    |
| S21 | Q2 初始 credit=0，after=99；待投 gap 批 G 大小为 g、源批 E 为 e | 用 after 授额；投递 G/E 并重投 G，重复累计 grant 与 ACK   | 首批可起步且零额度不越额发 Gap；G 只应用/计费一次，ACK G 仅确认说明且累计 g，ACK E 累计 g+e；同 grant 不翻倍、批中游标拒绝           |
