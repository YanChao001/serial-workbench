# Host v1

GUI、CLI、MCP、Node 后台和远端转发共用业务处理器。客户端适配器负责认证、传输、呈现和本地系统交互。

[附着与版本](#附着版本与目录) · [调用与错误](#调用结果与错误) · [持久去重](#去重与持久状态) · [快照与订阅](#快照与订阅) · [客户端权限](#权限客户端与-lan) · [验收用例](#host-验收向量)

## Wire 基元与身份

JSON 字段统一 camelCase。DTO 声明为 `U64` 的计数、长度、偏移、序号、修订、代次及时间值，编码为 `0|[1-9][0-9]*` 的十进制字符串，范围 `0` 至 `18446744073709551615`。拒绝符号、小数、指数、前导零和 JSON number。接收端先校验字符串再转整数。JavaScript 可用 BigInt 计算，再以字符串序列化。计数器溢出返回 `COUNTER_EXHAUSTED`。`Timestamp` 是供展示和审计的 UTC RFC3339 字符串，期限使用单调时钟判定。

Host 的期限时钟在系统休眠期间继续前进，同一实例的时钟句柄共享时钟域。异步等待最多每 20ms 复查单调期限，期间只读取时钟。启动无法初始化时钟返回 `CLOCK_UNAVAILABLE`；运行期失去可信计时则终止 Host，下一次启动按持久接纳、dispatch 和清线证据恢复。平台来源与换算见[时钟实现](../../crates/host/src/clock.rs)。

`Id` 为非空、最长 128 个 ASCII 字符的不可解释标识，允许 `[A-Za-z0-9._:-]`；Host 生成的实体 ID 用小写 UUID，调用者生成的 `requestId` 也用小写 UUID。`Digest` 是小写 64 位十六进制 SHA-256。字节用标准带 padding Base64；二进制传输可替换载荷编码，但保留相同长度与摘要。缺失表示未提供，`null` 只在字段明确允许时使用。

| 字段              | wire 与作用域                                         | 生命周期                                                                                    |
| ----------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `hostId`          | Id；一个用户数据配置的 Host 身份                      | 持久保存并绑定身份密钥；复制配置到另一运行身份须重建 hostId/密钥，不能两机冒充同一 Host     |
| `instanceEpoch`   | U64；hostId 内的运行代次，从 `"1"` 起                 | 每次 Host 启动在对外服务前持久递增；无法保存则不接受副作用                                  |
| `protocolVersion` | string；本规范支持 `"1.0"`                            | 与发行版本分离，握手精确匹配                                                                |
| `catalogVersion`  | U64；当前 Host 注册表全局版本                         | 可用贡献或其契约变化时持久递增；权限过滤不另建业务目录版本                                  |
| `actorId`         | Id；执行 Host 认可的主体                              | 由认证绑定；转发保留始发身份及委托链，正文不能自行声明身份                                  |
| `requestId`       | UUID；同一执行 hostId、actorId、requestContext 内唯一 | 一个逻辑副作用永不换 ID 或上下文重试，也不复用旧 ID                                         |
| `requestContext`  | Host 签发的最长 2048 字节不透明 Base64URL 认证令牌    | 绑定 hostId、actorId、instanceEpoch 和接纳时限，客户端原样透传；作用见去重规则              |
| `operationId`     | Id；执行 Host 内唯一                                  | Host 接纳副作用时创建；跨重启查询不变                                                       |
| `taskContext`     | Host 签发的最长 2048 字节不透明 Base64URL 任务凭据    | 绑定当前实例、父 operation、actor 与执行 owner；只供该 owner 提交子动作，不是外部请求上下文 |
| `childKey`        | U64；同一 parentOperationId 内从 `"1"` 递增           | 一个子动作固定一个键；Host 持久水位阻止回收后的旧键再次接纳                                 |
| `sessionId`       | Id；所属 Host 内的逻辑连接                            | 同物理资源复用；删除后不复用 ID                                                             |
| `sessionEpoch`    | U64；sessionId 内实际打开代次                         | 每次重新取得句柄持久递增；旧代次工作不能进入新连接                                          |
| `revision`        | U64；单一目标资源或状态投影内的提交版本               | 原子提交递增，不能跨资源比较；同 ID 重建不得回退                                            |
| `cursor`          | `{hostId,instanceEpoch,scopeId,position}`             | scopeId 为 Host 分配的状态投影或原始流身份；position 为 U64，表示已消费到的位置             |

`Target={hostId,kind,id,sessionId?,sessionEpoch?}`。`kind` 是已登记的资源种类，内置值为 `host|device|session|operation|workspace|settings|capture|capture_record|file|transfer_receipts|plugin|client|plugin_result`；插件种类使用 `<pluginId>:<name>` 并注册 schema。操作现有会话必须同时传 `sessionId` 与 `sessionEpoch`，二者缺一拒绝。`id` 是 kind 的资源 ID，不接受任意系统路径；Host 本身以 hostId 作为 id。

`ObjectRef={hostId,kind,id,revision?}` 是授权范围内的对象引用，kind 使用 Target 的种类；大结果以 `file` 或业务注册种类返回。引用不携带访问令牌，不自动授予读取权。`RevealTarget={workspaceId?,sessionId?,pageId,panelId?,resultRef?}`：各 ID 是目录登记的 GUI 位置，`resultRef` 为 ObjectRef；`pageId` 必填。handler 校验或补全目录默认位置，客户端不能以定位字段扩大权限。

插件动作结果使用Host内建只读种类 `plugin_result`：id为所属operationId，revision固定为 `"1"`，正文保存schema校验后的JSON字节，允许结果schema支持的小数。`file.metadata`/`file.read`复用原有分块与Raw通道预算，读取绑定原动作Target的当前权限，并核对已保存长度和摘要；引用不代表任意磁盘路径或业务参数数值约束的改变。结果和Operation引用在同一事务提交，安装包停用不撤销历史证据，保留期及未来格式按持久操作边界处理。

## 附着、版本与目录

每个 profile 同时只有一个 Host 持有系统排他锁。发现记录提供连接地址，客户端仍需认证和握手。Host 暂忙时返回 `HOST_BUSY`，客户端继续附着同一实例。等待超时不抢锁，关闭 GUI 不释放 Host 锁。

桌面、CLI 和 MCP 经本机 IPC 附着，配对浏览器使用 WebSocket。CLI 和 MCP 可经本机 Host 路由到 LAN，本机程序也可通过 [HTTP](#本机-http-控制)接入。传输方法 `method` 与结果信封见 [Rust wire DTO](../../crates/core/src/wire.rs)。业务 ID `actionId` 和参数以当前身份的 `catalog.list` 为准。

本机 `ClientHello` 在身份挑战前拒绝无共同版本的连接。`host.attach` 在签发 `requestContext` 前执行同一检查。`PROTOCOL_UNSUPPORTED.details` 提供 Host 的 `supportedProtocolVersions` 列表与建议的 `upgradeTarget` 协议版本。客户端可据此选择支持目标协议的程序，再附着到原 Host。

| RPC                  | 输入                                                                                                                                                     | 成功结果                                                                                                                          | 特定错误                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `host.attach`        | `supportedProtocolVersions: string[]`、`clientKind: desktop\|browser\|cli\|mcp\|node\|peer`、`clientId: Id`、可选 `expectedHostId: Id`；认证凭据在传输层 | `hostId,instanceEpoch,protocolVersion,catalogVersion,actorId,clientId,limits,requestContext,requestContextAcceptUntil`            | `UNAUTHENTICATED`、`HOST_ID_MISMATCH`、`PROTOCOL_UNSUPPORTED`；后者含允许公开的支持版本与升级目标 |
| `catalog.list`       | Query 信封，params 为 `pageSize: U64,pageToken?: string,catalogVersion?: U64`                                                                            | `catalogVersion,items,nextPageToken?`                                                                                             | `CATALOG_CHANGED`、`INVALID_PAGE_TOKEN`                                                           |
| `action.query`       | Query 信封，以 actionId 选择已经登记的 query                                                                                                             | `QueryResult={kind,value}`，value 为该动作的具体领域结果                                                                          | 动作 kind、参数、目标或权限不符时拒绝                                                             |
| `action.invoke`      | Call 信封                                                                                                                                                | `operation: Operation`                                                                                                            | 接纳前稳定错误；接纳后通过 Operation 发布结果                                                     |
| `action.invokeChild` | ChildCall 信封，仅供 Host 已派发任务的执行 owner                                                                                                         | `operation: Operation`                                                                                                            | `OPERATION_NOT_RUNNING`、`REQUEST_CONFLICT`、`RESULT_EXPIRED`                                     |
| `operation.get`      | Query 信封，params 选择 `operationId,requestContext?`、`actorId,requestId,requestContext` 或 `parentOperationId,childKey` 之一                           | `operation: Operation`                                                                                                            | `NOT_FOUND`、`RESULT_EXPIRED`                                                                     |
| `operation.cancel`   | Call 信封，target 为 operation；params 为 `reason: user\|revoked\|takeover\|shutdown`                                                                    | 取消请求自身的 Operation。终态结果为 `{kind:"cancellation_requested",value:{operationId,state}}`，其中 `operationId` 为被取消操作 | `PERMISSION_DENIED`；已终态时返回现有终态，不改写                                                 |
| `state.snapshot`     | Query 信封，params 为 `scopeId`                                                                                                                          | `hostId,instanceEpoch,revision,cursor,state`                                                                                      | `NOT_FOUND`                                                                                       |
| `state.subscribe`    | Query 信封，params 为 `scopeId,after: Cursor`                                                                                                            | `subscriptionId: Id`，之后增量事件                                                                                                | `CURSOR_EXPIRED`、`EPOCH_MISMATCH`、`PERMISSION_DENIED`                                           |
| `subscription.close` | Query 信封，params 为 `subscriptionId`                                                                                                                   | `closed: true`                                                                                                                    | 未存在也返回 closed，不停止业务任务                                                               |

关停是业务动作：本地用户控制连接发送 `method: "action.invoke"`、`actionId: "host.shutdown"`，目标为 Host，参数为空。接纳返回 Operation，领域结果带 `instanceEpoch`；CLI 的 `host stop` 还会等待实例实际退出。

读取文件或插件结果引用使用 `action.query` 调用 `file.read`，传 `fileRef,offset,maxBytes`，并按返回的 `nextOffset` 分块读取。持有可作为插件结果来源的相应权限时，目录公布通用的 `file.metadata` 或 `file.read` 动作定义。实际查询核对具体引用及原动作目标的当前授权。wire DTO 虽保留 `object.read`，当前内置目录没有这个业务 ID，不应作为客户端读文件入口。

`limits` 必含 `maxRequestBytes,maxPageItems,maxBatchBytes,maxReaderQueueBytes,resultRetentionMs,maxLeaseTtlMs`（均 U64）。握手在 attach 前也受限流和长度限制，具体业务容量以 attach 返回值为准。maxLeaseTtlMs 不得超过 `"2147483647"`，时限单位、范围与计时器转换见[发送回执](./stream-and-operations-v0.md#发送回执)。`resultRetentionMs` 最小值为 `"604800000"`（终态后七天），在途 operation 不因保留期淘汰。超出接纳容量返回 `HOST_BUSY` 或 `LIMIT_EXCEEDED`，在产生副作用前拒绝请求。

目录项必含 `actionId,kind,inputSchema,outputSchema,targetKinds,executionLocation,permissions,stateScopes,eventTypes,cancellation,revealTarget`。`kind=query|action`；`executionLocation=resource_host|client`；`cancellation=none|cooperative`。各 schema 是 JSON Schema 对象，由生成契约/插件注册校验，不能用任意代码字符串替代领域动作。排序按 actionId 字节序；pageToken 是绑定 catalogVersion、actorId、授权版本和过滤条件的不透明字符串；翻页中注册或授权变化返回 `CATALOG_CHANGED`，重取第一页。未安装/停用或未授权的功能不出现在可调用清单中。已知 actionId 的直接调用仍重新校验。

目录 `outputSchema` 描述领域结果；`action.query` 的 `QueryResult` 另加 `kind/value` 判别包装，专用查询 RPC 直接返回领域结果。适配器按真实返回层级声明输出，不能用领域 schema 校验整个包装。`Operation.result` 使用生成的 `ActionResult={kind,value}`；没有任意 JSON 成功兜底。目录摘要变化时在 Host 存储事务内递增唯一 catalogVersion，attach 读取当前版本；相同目录重启不递增。

插件查询通过通用 `action.query` 返回 `QueryResult={kind:"extension",value}`，value直接符合登记的outputSchema，不再增加插件专用包装。Rust的QueryValue承载递归JSON结果及领域小数，params的JsonValue仍仅允许安全整数，所有U64字段继续按所属schema使用十进制字符串。

本地控制连接第一次 `catalog.list` 在读取目录前建立该连接唯一的变化监听：先监听授权变化，再计算当前 actor 经授权过滤、按 actionId 排序后的真实 ActionSpec 摘要。后续仅可见摘要或目录版本变化时投递 `{type:"catalogChanged",catalogVersion,visibilityToken: Digest}`，不携带 actor、授权规则或资源正文；授权变化不递增 catalogVersion。监听同时等待原授权的最早有效单调期限，到期重算；已过期期限不重复触发。通知使用有界单槽合并最新值，连接关闭即结束。MCP 初始化先真实读取目录建立监听，再将该通知转为工具列表变化通知。

`host.shutdown` 在完成持久接纳、派发和 `shutdown_requested` 结果结算后才请求停止接纳，并依次等待可归属任务、设备 owner 与数据库检查点完成，最后释放实例锁。回执表示已持久请求停止，不表示实例已经退出。CLI 等待原 hostId/instanceEpoch 实际结束后才报告该实例停止；已认证请求后的断连不能导致重发。原 profile 的 OS 锁释放可确认停止，发现新 epoch 也可确认旧实例结束，但新实例仍运行时不能报告整个服务关闭。

CLI `host stop` 在连接前先核验受保护的 OS 实例锁。已释放时返回 `{"stopped":true,"alreadyStopped":true}`，不启动 Host、不创建 profile、不读取用户控制凭据或伪造 Operation；旧发现记录保留。连接管道不可用时可再核验一次锁，仍持锁则保留 `HOST_BUSY`，认证及存储核验错误不得转换为成功。此结果属于 CLI 状态报告，不改变 `host.shutdown` 的接纳与实际退出契约。

## 调用、结果与错误

`Query={protocolVersion,hostId,instanceEpoch,actorId,requestId,actionId,target,params,revealTarget}`；`Call` 在 Query 上增加必填 `requestContext: string` 以及可选 `expectedRevision: U64,leaseId: Id,executionMode: interactive|independent,workspaceStartup: WorkspaceStartupSelection`（用于工作区签名启动）。actionId 为目录稳定 ID；params 为该动作输入 schema 的对象。外部副作用使用 Call，已接纳任务的子动作使用下述 ChildCall；查询的 requestId 只关联活动，不建立副作用去重。`expectedRevision` 属于 Call 信封，不是业务 `params` 的字段。`session.configure`、`session.setReadOnly` 以及设置、工作区保存要求它；普通 `session.tx` 不以 revision 为必填条件，仍须通过授权与会话代次检查。

未提供 executionMode 时规范化为 interactive。`capture.start`、`lan.recording.start`、`transfer.file` 和 `transfer.paste` 须显式传 independent，handler 对不支持的模式返回 INVALID_ARGUMENT。target.hostId 必须等于执行 hostId；target.kind=session 时 id 必须等于 sessionId，不能利用两个不同字段选择不同资源。

文件发送的源读取量通过 Raw `action.query` 调用 `transfer.readProgress`。查询的 `target` 与 `params.receiptsRef` 指向同一个 `transfer_receipts` 引用，Host 核对原源资源的 `content.read`。返回 `file_transfer_read_progress`，含当前 `receiptsRef` 和可选的十进制字符串 `read`。计数只纳入已校验并计入传输证据的源数据块。旧回执和粘贴传输省略 `read`。

`transfer.paste` 使用当前会话的设备修改授权，参数由目录的 `PasteTransferParams` 定义。`bytesBase64` 含 1 到 `TX_MAX_BYTES` 字节，`chunkBytes` 默认为 4096。`bytesPerSecond`、`interChunkMs`、`writeWaitMs` 约束 Host 的切片发送。Host 自行持有独占租约并按顺序结算，调用方不传 `leaseId`。结果沿用 `file_transfer` 及 `transfer.receiptsRead`，依请求中字节偏移和回执序号核对。读取粘贴输入和回执检查原会话的内容授权。停止等待后可以按原操作查询结果，显式停止发送使用 `operation.cancel`。

hostId/instanceEpoch 指执行 Host，不是入口转发 Host。执行端校验真实认证 actorId 后再校验信封；不一致返回 `ACTOR_MISMATCH`。若请求曾接纳，允许在当前实例以原 actor/request 查询旧结果；旧 epoch 的 action.invoke 始终拒绝，不能利用去重绕过代次校验。断线后的正确流程是 attach、operation.get，然后决定是否提出新的明确操作。

```json
{
  "protocolVersion": "1.0",
  "hostId": "11111111-1111-4111-8111-111111111111",
  "instanceEpoch": "7",
  "actorId": "22222222-2222-4222-8222-222222222222",
  "requestId": "33333333-3333-4333-8333-333333333333",
  "requestContext": "ZXhhbXBsZS1ob3N0LWlzc3VlZC10b2tlbg",
  "actionId": "session.tx",
  "target": {
    "hostId": "11111111-1111-4111-8111-111111111111",
    "kind": "session",
    "id": "44444444-4444-4444-8444-444444444444",
    "sessionId": "44444444-4444-4444-8444-444444444444",
    "sessionEpoch": "9007199254740993"
  },
  "params": { "bytesBase64": "DQo=", "writeWaitMs": "1000" },
  "executionMode": "interactive",
  "revealTarget": { "pageId": "workbench", "panelId": "terminal" }
}
```

示例 requestContext 仅为编码占位，真实调用须使用执行 Host 签发值。

`Operation` 必含 `operationId,executionHostId,actorId,requestId,admission,rootOperationId,childHighWatermark,actionId,target,executionMode,state,revision,revealTarget,acceptedAt,owner`。`admission` 是判别联合：根请求为 `{kind:"request",requestContextDigest: Digest}`，子动作为 `{kind:"child",taskContextDigest: Digest,parentOperationId: Id,childKey: U64}`，不能把 taskContext 摘要放进 requestContextDigest。根的 rootOperationId 为自己的 operationId；子动作沿用父的 rootOperationId。childHighWatermark 初值 `"0"`，记录该 operation 已接纳的最大 childKey。令牌本身不进入公开活动。`acceptedAt` 为 Timestamp；owner 是 `{kind: host|plugin, id: Id, version?: string}`，表示负责结算的 handler/插件版本；依赖用 `dependencies: [{id,version,digest}]` 固定。可选字段为 `startedAt,settledAt,resultExpiresAt`（Timestamp）、`progress`、`workerObservation`、`clientEffectReceipt`、`result`、`error`。`progress={completed: U64,total?: U64,unit: string}`。`result` 使用 `ActionResult` 的 `kind/value` 判别联合。文件或插件结果引用的形状为 `{kind:"reference",value:{resultRef: ObjectRef}}`。输入持久保存为受限记录或 ObjectRef，并记录参数摘要，不把敏感输入复制到公开活动。

state 的全部 wire 值与允许转移见 [操作结算](./stream-and-operations-v0.md#操作结算)。`partial` 是具体结果 outcome，不是 Operation 状态；已结算的部分 TX 可为 `succeeded` 且 outcome=partial。调用者必须读取领域结果，不能把 succeeded 解释为完整发送。

RPC 外层为 `{ok:true,result}` 或 `{ok:false,error}`。`Error={code,message,retryable,details?,operationId?,revealTarget?}`；message 为已脱敏的人类说明，调用者按 code 处理。details 必须符合该错误的 schema，不能放原始异常、路径或正文。retryable 只表示条件改善后可重查/重试当前逻辑请求，不能生成新 requestId 自动重发副作用。

基础 code：`INVALID_ARGUMENT`、`UNAUTHENTICATED`、`ACTOR_MISMATCH`、`PERMISSION_DENIED`、`HOST_ID_MISMATCH`、`PROTOCOL_UNSUPPORTED`、`HOST_BUSY`、`LIMIT_EXCEEDED`、`NOT_FOUND`、`UNSUPPORTED_CAPABILITY`、`EPOCH_MISMATCH`、`REVISION_CONFLICT`、`REQUEST_CONFLICT`、`RESULT_EXPIRED`、`OPERATION_NOT_RUNNING`、`COUNTER_EXHAUSTED`、`CATALOG_CHANGED`、`INVALID_PAGE_TOKEN`、`CURSOR_EXPIRED`、`CLIENT_REQUIRED`、`FUTURE_FORMAT`、`STORAGE_UNAVAILABLE`。领域错误由 [流与操作](./stream-and-operations-v0.md) 增补。冲突 details 只返回调用者有权看的当前版本/状态；未授权对象统一返回 PERMISSION_DENIED，不泄露是否存在。

## 去重与持久状态

Call 的去重键为 `(executionHostId,actorId,requestContextDigest,requestId)`，同时绑定 actionId、Target、executionMode、expectedRevision、leaseId、可选的 workspaceStartup 和规范化 params 的 Digest。Rust schema 校验及补齐默认值后，对象键按 UTF-8 字节序排列，数组保持顺序，字符串按 JSON 转义且不做 Unicode 归一化。普通 JSON number 只接受安全整数，U64 和其他数值按 schema 使用十进制字符串。摘要排除 revealTarget、连接凭据和活动展示字段。透明转发保留整个 Call 的请求身份，已接纳任务内的新动作按[子动作](#父任务与子动作)独立接纳。

Host 在 attach 签发带认证码的 requestContext，内部绑定 hostId、actorId、当前 instanceEpoch、随机上下文 ID、签发 keyId 和源端单调接纳截止点。接纳窗口为 `"86400000"` ms（24 小时），requestContextAcceptUntil 是仅供展示的 Timestamp。Host 仍须核对当前传输认证和授权。新任务可通过再次 attach 获取新上下文，重试已提交的任务须沿用原上下文。

1. 校验权限、epoch、schema 和容量后，持久写入 queued 接纳记录及唯一键；失败返回 STORAGE_UNAVAILABLE，副作用为零。
2. 相同键与相同摘要返回同一 operationId，不再次排队；不同目标、参数、租约或执行模式返回 REQUEST_CONFLICT，原任务不变。
3. handler 在首次副作用前持久标记 running/dispatch 意图，完成后持久写回回执再发布终态。恢复时 queued 且确定未 dispatch 的工作标 interrupted；有 dispatch 意图但缺少可靠回执标 unknown，并保留已知接受范围。绝不自动重发。
4. 终态结果至少保留 attach 宣告的期限。正文到期后可用 tombstone 保留去重键、摘要、operationId、终态分类和到期时间；只有接纳窗口仍有效时才需保留 tombstone。有效上下文中同参返回现有 O/RESULT_EXPIRED，异参返回 REQUEST_CONFLICT。
5. 上下文到期后 action.invoke 返回 RESULT_EXPIRED，即使结果仍保留也不接纳重发；调用者改用 operation.get。已过期上下文且终态保留期已满时可回收全部结果和 tombstone，不要求永久历史索引。在途 Operation 永不按上下文期限淘汰；其执行/取消/结算继续，结算后再起算结果保留期。
6. requestContext 绑定 instanceEpoch，Host 重启后旧上下文一律到期；旧操作仍可查。运行内按源端单调时钟检查截止点，墙钟回拨不延长窗口。签发 keyId 不复用，退休/未知 keyId 一律不接纳；不把未知 key 当新上下文。旧 key 可在本实例所有相关接纳窗口结束后回收，因为过期上下文没有接纳路径。当前 key 上伪造认证码返回 UNAUTHENTICATED，退休/未知 keyId 返回 RESULT_EXPIRED；两者均零副作用。

本规范选择有期限接纳上下文和窗口内持久去重，保证历史可回收且旧请求不能重新执行。operation.get 先找持久记录；存在则按当前权限返回，令牌到期不妨碍查询；不存在且给出了旧/退休上下文时返回 RESULT_EXPIRED（表示已无法从保留记录确定原结果，不表示未执行）。未带上下文且 operationId 未找到返回 NOT_FOUND，不能据此重发。备份恢复必须保留去重记录与实例代次；无法证明旧运行身份已退出或代次不回退时，恢复为新 Host 身份并重新配对。副作用结果 unknown 保持到结果保留期限，后续证据通过 revision 追加核实记录；不改写历史 TX，不把 unknown 自动变成未执行。

设置/工作区/插件公开配置分别拥有格式版本与 revision，按 expectedRevision CAS 原子替换。格式校验、迁移与备份失败保留原件；未来格式普通保存返回 FUTURE_FORMAT。持久布局是模板，运行队列/租约不从模板恢复执行。共享提交先持久化再发布对应 revision；客户端草稿冲突保留并由用户合并。

共享设置与工作区保存的最终验权、实例代次检查及同步CAS，与同一Host的auth.authorize/auth.revoke按共享提交锁排序。撤权先完成则保存拒绝且revision不变；保存先进入同步提交则完成后撤权才返回，已提交的成功回执保留。候选准备和投影发布不持该授权提交锁。

WSS 系统客户端身份通过 `device.open` 的 `transportParams.clientCertificateSha256` 选择，值为叶证书 DER 的 SHA-256，使用 64 位小写十六进制。Windows 使用当前用户的个人证书库，macOS 使用当前用户文件型钥匙串搜索列表，Linux 使用已配置的 PKCS#11 令牌。握手签名由相应系统或令牌提供方完成。 [平台实现](../../crates/host/src/device/websocket_tls/system_wss.rs) · [专项验收](../acceptance/network.md#签名插件传输)

三个平台共用本机 Control 的 `auth.authorizeDeviceIdentity`。它为已获设备权限的业务主体绑定一次打开，提交客户端、actor、设备、打开请求编号和 Rust 序列化 `OpenParams` 的 SHA-256 摘要。回执确认对应的请求编号。授权在当前 Host 内存中有效 30 秒，精确匹配后消耗。接纳打开与签名时均复核权限和取消。已结算回执可以查询。Host 重启后，再次打开需要本机 Control 提交新请求及授权。

Host 在接纳新的首方 WebSocket 打开之前检查公开参数的结构。误填的私钥字段、无法解析的客户端指纹或专用 CA 引用返回 `INVALID_ARGUMENT`，按该请求编号查询返回未找到。正式请求仍在执行时核对授权、证书来源和对端。

`workspace.list` 是以执行 Host 为目标的只读目录查询。`params={after?: Id}`，结果为 `WorkspaceListResult={workspaces: WorkspaceSummary[],nextCursor?: Id}`，摘要包含 `scope/name/revision`；`action.query` 的判别包装为 `kind: workspaces`。每页最多扫描 64 个已保存工作区，只返回调用者具有 `metadata.read` 权限的条目，空页仍可能带继续游标。游标是不透明的存储顺序标记，不携带被过滤工作区的标识；客户端不得据其构造资源 Target。目录跨 Host 实例保留，不依赖文档投影是否已注册，列举不隐式打开文档或连接设备。
`workspace.experiment.export` 和 `workspace.experiment.inspect` 用 `action.query` 通过 Control 调用，目标均为已获元数据读权的工作区。导出参数包含 `workspaceRevision`、解析器包 ID `parsers`、录制引用 `recordings`、绑定序号和显式版本 `firmware`、以及已结算操作 ID `operations`。导出将 `experiment_package` 的 value 保存为版本化 JSON。检查接收 `{json:string}`，返回 `experiment_inspection`。其中的解析器、录制状态数组与包中条目依序对应。录制检查对照 Host 登记的固定引用和摘要，实际记录读取与容器完整性沿用各自授权和验证入口。导出和检查均无需接纳操作，工作区保存继续沿用修订合同。 [实验包类型](../../crates/core/src/experiment.rs) · [专项验收](../acceptance/clients.md#复现实验包sess-09)

命令库以 `workspace` 为目标。`workspace.commands.read` 要求 `content.read`，返回命令库 `revision` 和 `groups`、`commands` 或 `entry` 三种视图。分组和命令目录每页最多 32 条，续页携带上一页的 revision 和游标。命令目录包含标识、名称和备注，正文、编码及单命令行尾覆盖通过条目详情读取。列表的命令顺序由 Host 保存。仅当同组覆盖已有命令，且回执 revision 比编辑所用的当前版本恰好多 1 时，该次修改只替换条目内容与摘要。分组、成员、顺序及分页边界 ID 均不变。此时可在本地更新摘要并用回执版本续读。结构变更或版本不连续时重新读取目录。

`workspace.commands.change` 要求 `workspace.modify` 和 Call 的 `expectedRevision`。组保存和命令保存由调用方提供稳定 ID。移动命令用目标组和可选的 `before` 命令 ID，缺省移动到组末尾。非空组返回 `GROUP_NOT_EMPTY`。工作区归档后仍保留已有命令，修改返回 `WORKSPACE_DELETED`。成功回执只包含新 revision，结果证据和数据同事务提交。写满返回 `STORAGE_FULL`，保留此前版本和条目。

`workspace.commands.export` 和 `workspace.commands.import` 使用 `{fileRef}` 和命令库 `expectedRevision`。导出要求工作区 `content.read` 及指定目标文件的 `workspace.modify`，返回已发布的固定文件引用。导入要求来源文件 `content.read` 和目标工作区 `workspace.modify`，成功返回命令库新 revision。目标文件必须是新文件。来源和目标用现有文件资源登记，沿用其文件大小与身份校验。

归档为 UTF-8 JSONL，首条为 `header`，含 `format: "serial-workbench-command-library"`、数字 `version: 1` 和十进制字符串 `libraryRevision`。每条 `group` 和 `command` 复用对应 Host DTO，父分组先于该组命令。末条 `end` 给出十进制字符串 `groups` 和 `commands`，每条以换行结尾。导入校验尾部、ID 唯一性及分组关系，追加归档分组及其命令，目标中相同 ID 保留并为导入副本分配新 ID。已有命令保持原顺序。

工作区 `archived` 缺省为 `false`。通过 CAS 设为 `true` 时保留原件并原子移出目录；后续覆盖返回 `WORKSPACE_DELETED`，默认工作区禁止删除。导入、导出与另存副本不传播此标记。

新建与另存为复用 `workspace.save`，对独立新标识提交 `expectedRevision: "0"`，保存冲突不能覆盖已有文档。持久目录身份与文档 CAS 在同一次事务提交，名称与版本从相应文档读取，失败不得生成空目录项。复制视图和设备绑定时生成独立身份并重映射内部引用，实际会话、发送草稿和授权不随模板复制。

工作区 `DeviceBinding.portName` 是可选的端口位置意图，用于恢复同 Host 下的界面预选；它不是设备身份、访问权限或自动重连证据。值非空白、不含控制字符且不超过 1024 UTF-8 字节；缺失时省略，显式 `null` 拒绝。普通工作区保存及导入只持久化该元数据，不枚举或打开端口；显式 `device.rebind` 从当前已核验目录的 `systemName` 更新它。实际打开仍按当前目标验权并核对绑定、指纹与目录状态，强弱身份及 `REQUIRES_REBIND` 规则不因端口同名放宽。

`device.rebind` 可携带 `expectedDevice`。工作台提交操作者确认的 `systemName` 与 `fingerprint`，Host 在工作区写入前逐字段对照当前目录。证据变化返回 `REBIND_TARGET_CHANGED`，保留原绑定与文档修订。现有只提供 `bindingId` 与 `deviceId` 的调用继续按当前目录显式保存。

`recent.list` 返回当前 Host 最近成功打开的线路参数。`RecentConnection.portName` 是可选的打开时系统端口名，设备离线后可继续显示。旧记录可省略该字段，显式 `null` 拒绝。界面匹配仍依据当前 Host、设备 ID 和设备证据，历史端口名本身不提供设备身份。

`device.virtualPairList`、`device.virtualPairCreate` 和 `device.virtualPairRelease` 以当前 Host 为目标，要求本机用户控制附着。目录查询返回 `canCreatePty` 和在本实例登记的双端资源。创建和释放各按原请求标识返回 `Operation`，完成后读回两端系统路径、资源 ID 和是否在用。释放参数为 `{pairId}`，有工作台连接持有其中一端时返回 `DEVICE_BUSY`。Host 停止时回收其创建的 PTY。同名路径再次出现时新分配资源 ID 和目录身份。普通设备收发仍按当前目录目标的运行时权限校验。

## 父任务与子动作

Host 将已接纳 operation 派发给 owner 时，签发 taskContext，绑定执行 hostId、instanceEpoch、parentOperationId、rootOperationId、actorId、executionMode 和本次 owner 实例。凭据只交给该执行上下文，不能从公开 Operation 取回，也不能通过提交 parentOperationId 自行领取。它证明任务归属，权限仍取当前调用者授权、插件授权与父任务受控 scope 的交集；Host 在子动作接纳与实际副作用前分别复核。

`ChildCall={protocolVersion,hostId,instanceEpoch,actorId,taskContext,parentOperationId,childKey,actionId,target,params,revealTarget,expectedRevision?,leaseId?}`。parentOperationId 为 Id，childKey 为从 `"1"` 起的 U64，其余类型沿用 Call；子动作不能自选 requestId、requestContext、rootOperationId 或 executionMode。执行 Host、actor 与执行模式继承父任务，target.hostId 必须是该执行 Host；透明 LAN 转发原样携带此信封。Host 为新子动作分配自己的 requestId 与 operationId，并写入 `admission.kind="child"`。相同字节的两次有意发送也必须使用不同 childKey。

接纳按父 operation 串行执行，业务执行可以并行：

1. 父任务必须仍为 running，taskContext 必须属于当前 epoch 和仍在执行的 owner。取消请求、停用、撤权或父结算先关闭新子动作接纳；分别返回 OPERATION_NOT_RUNNING 或 PERMISSION_DENIED，不推进水位。父停止后查询旧子项改用 operation.get，不以 invokeChild 续活父任务。实例变化返回 EPOCH_MISMATCH。有效 taskContext 不因根 Call 的 24 小时接纳窗口届满而失效；独立任务超过该窗口仍可提出新的子动作，但不能借此重发根请求或复活已停止父任务。
2. 去重键为 `(executionHostId,parentOperationId,childKey)`，摘要绑定 actor、owner、actionId、Target、executionMode、expectedRevision、leaseId 和规范化 params。已保留键同参返回同一子 Operation，异参 REQUEST_CONFLICT；父 Call 的同参重试只返回父 Operation，不再次派发插件或遍历重建子动作。
3. 新键必须等于 childHighWatermark+1。Host 在同一持久事务中写入 queued 子记录、父水位及其新 revision，失败均不提交，零副作用。大于下一键的乱序请求返回 INVALID_ARGUMENT，不能跳号；小于等于水位但记录已回收时返回 RESULT_EXPIRED，不能接纳为新任务。SDK 串行等待每次接纳结果；响应丢失先按 `(parentOperationId,childKey)` 查询或用同键重试，确认后才分配下一键。已接纳子任务可同时执行，队列/在途容量继续受 Host 限额约束；容量不足不消耗键。
4. 子动作和根动作遵循相同 dispatch/回执/unknown 规则。查询可用 operationId 或 `(parentOperationId,childKey)`，按当前读取权限返回；后者在父记录存在且键已回收时返回 RESULT_EXPIRED。父记录也已回收时返回 NOT_FOUND，不能据此重发。子终态结果按各自 settledAt 保留至少 resultRetentionMs；回收子记录前把必要结算事实原子归并到父的有界摘要，包含是否存在未知副作用。父只需保留一个水位及在途/保留期内的子记录，不要求永久逐子项 tombstone。
5. 父取消会请求停止全部已接纳未终态子任务，并在各子动作真正 dispatch 前再次检查取消与授权。已发生效果仍按各自回执结算；父须等全部已接纳子任务终态后才能结算，不能遗留脱离父任务的运行子项。任一子项有 unknown 副作用时父也结算为 unknown，不能被结果到期掩盖；确定的部分/失败由父领域结果如实汇总。Host/owner 重启不重新执行父或子任务；已有子结果只查询，不以新 childKey 自动补发 unknown。

## 快照与订阅

`state.snapshot` 在线性化点 S 返回状态及 cursor C；增量订阅 `after=C` 只返回严格晚于 S 的提交。读取快照与开始订阅之间的事件从有界历史补齐，不能要求客户端依赖碰巧及时的监听注册。`Delta={cursor,previousCursor,revision,eventType,payload}`；同一 scope 内串行且 cursor 单调，previousCursor 是同订阅上一次投递位置。状态字段与该 scope 的 revision 在一次提交内更新。

会话活动由 `state.scopes` 发布为 `session-activity:<sessionId>`，目标为所属 Host 的精确 `sessionId` 与 `sessionEpoch`。快照和 `activity.changed` 增量均采用 `ActivitySnapshot`，最多 32 条命名 MCP 的该会话活动，保留原活动编号及观察次数。只发布当前会话的摘要。调用按 `metadata.read` 验权，权限收回终止活动订阅；重开换代清空活动和历史。

客户端忽略 cursor 已处理的重复事件，遇到 previousCursor 不匹配停止应用并重新取快照；不可把后到的旧 epoch 消息混入当前状态。历史不足返回 CURSOR_EXPIRED，details 提供 `scopeId,oldestCursor,snapshotRequired:true` 和已授权的 `captureRef?`；快照重新建立状态，录制补读用于原始数据完整性。原始流的真实缺口使用 Gap，见 [事件模型](./stream-and-operations-v0.md#原始事件与独立-reader)。

每个 subscriptionId 独立队列与限额。投递后再撤权的历史记录不能撤回；服务端立即停止后续敏感输出，清空未投递队列并结束订阅为 PERMISSION_DENIED。重建订阅与引用读取均复核授权。多资源快照只有显式同 scope 的提交才原子，不提供跨 Host 全局顺序。

`session:<sessionId>` 状态 scope 在会话重新打开后保持 ID 和递增 revision。新 sessionEpoch 的 Target、状态与 revision 在一次提交中更新；旧订阅清空并以 `EPOCH_MISMATCH` 结束，早于这次提交的游标返回 `CURSOR_EXPIRED`。客户端重新取得快照后接续，新代次授权不能读取旧代次历史。

本地增量消息为 `{type:"delta",subscriptionId,delta:Delta}`。错误终止使用 `{type:"subscriptionEnded",subscriptionId,error}`；错误只含稳定 code 与固定说明，不含正文、引用或 details。终止通道只允许本连接已登记的订阅，即使正文权限已撤销也能报告终止；若连接队列连终止通知也无法容纳，则关闭连接，客户端重新附着并取快照。显式 `subscription.close` 返回 `closed:true`，不存在时同样返回；它不停止 Host 业务。队列和历史同时按条数、字节限制，溢出清空该订阅正文并通过独立终止槽报告 `CURSOR_EXPIRED`，不静默跳过增量。

`host.activity` 与 `host.operations` 的公共投影仅发布明确元数据，禁止携带 Call.params、credential、完整 Operation.result、结果引用或 error.details。`host.activity` 按 Host 记录的活动开始顺序保留最多 1024 条，并为单帧投影保留信封空间。查询按 actorId/requestId 复用，保留原位置并增加观察次数；本机以 MCP 类型附着的普通身份标记 `mcpClientId`，首次接纳的 MCP 动作带 `operationId`，可关联独立的操作进度与结果。附着类型仅用于标注投影来源，所有业务继续按认证身份及授权判定。目录同步、操作详情与录制状态轮询（含 `capture.status`）、状态投影、Raw 读取/续额及指标等请求不追加活动。回放搜索的活动以开始请求为记录粒度，续页与停止按搜索游标处理。操作投影从持久 Store 读取最多 256 条在途优先的近期记录，完整保留结果仍通过 operation.get 按当前原始资源权限查询。

## 本地 IPC 与用户控制

本机传输使用四字节大端长度和 UTF-8 JSON，帧体为 `WireFrame {requestId,channel,body}`。`channel` 为 `control/raw/state`，`body.type` 选择生成的消息类型；先检查 1 MiB 长度上限再读取正文。只有完整帧边界的 EOF 表示正常关闭，半帧、非法 UTF-8/JSON 或未知字段均拒绝。公共类型由 core 导出，平台连接、受保护秘密与有界帧 IO 由共享 IPC crate 实现。

Windows 使用当前用户 SID 的显式 DACL、拒绝远程连接的 named pipe，并检查真实 peer 的进程 token SID。Unix 使用私有 0700 runtime 目录、0600 socket 和真实 peer UID。OS 实例锁覆盖整个 Host 生命周期。只有持锁的 Host 能准备遗留 endpoint 并原子发布发现记录。记录包含身份、epoch、endpoint、PID 和格式版本。历史字段 `protocolVersion` 按发现格式 `0.1` 发布，原有客户端可读取 endpoint，再通过握手得到受支持的 RPC 版本和升级目标。启动时复核原 profile 的身份。新进程在请求处理器及所选入口准备完成后才发布本次发现记录，再交付启动 capability 或启用入口的回执。上个代次的发现记录保留到正常换代。

客户端先发送 nonce，验证绑定协议版本、hostId、epoch 和双方 nonce 的 Host proof，再提交自己的凭据。身份 pin 从受保护本地存储取得，不能从发现记录自建信任。新外部客户端只注册元数据身份；已有 clientId 的错误或缺失凭据不能覆盖原授权。控制连接与原始流连接分开，raw attach token 绑定活控制连接、actor 和 epoch；控制连接结束后 token 失效。Host 分配的 connectionId 只用于连接资源和投递归属，不进入 Call 或去重身份。同 actor 的另一连接退出不能清除本连接订阅，也不能停止 Host 业务任务。

`authenticate` 使用普通客户端凭据，`authenticateUserControl` 使用独立的本地用户控制 capability；选择消息类型或声明 desktop/CLI kind 都不授予权限。Host pin、普通凭据和用户控制 capability 相互独立。用户控制 capability 只从明确的本地用户入口取得，不由普通 IPC 领取；内部启动通过专用继承 stdout pipe 传递四字节大端长度和 1—2048 字节 capability，常规启动不输出 capability。秘密不进入 argv、URL 或日志；Windows 用 current-user DPAPI，Unix 用当前用户私有文件保存。

`credential.saveLocal` 仅接受本机用户控制的 Control 连接。请求绑定 `hostId`、`instanceEpoch` 和外层 `requestId`，名称及二进制凭据沿用现有本机输入限制。Host 返回 `credential` 引用。同名同值重试返回同一引用，同名异值保持冲突。macOS 工作台通过此入口让独立 Host 创建后续由该程序读取的钥匙串项。保存入口拒绝普通 Control、Raw、配对浏览器和 LAN。

`credential.sendConfirmed` 仅接受本机用户控制的 Control 连接。参数含当前窗口业务身份的 `clientId` 与 `session.txCredential` 的 `call`。外层与内层请求 ID 一致。动作使用 `independent`，绑定会话代次、`expectedRevision` 和 `configurationRevision`。输入保存 `credentialRef` 和 `writeWaitMs`。Host 恢复原业务身份并复核设备授权，再在系统凭据库按引用读取。通用调用、配对浏览器与 LAN 连接拒绝该入口。Windows、Linux 和 macOS 支持本机宿主会话的凭据发送。终态 `credential_tx` 提供绝对 TX 区间和区间内的相对确认范围、未知范围及结果。Raw 仅以方向为 TX 的 `redacted` 缺口保留该区间。同键恢复沿用原操作 ID 和回执。

`credential.runSequenceConfirmed` 复用本机 Control 连接及原窗口业务身份。它接收 `clientId`、`configurationRevision`、`credentials` 和 `swb.builtin.automation.sequence` 的 `call`。每个版本 3 顶层凭据槽对应一个本机 `WorkspaceCredentialReference`。同一槽可多次执行，绑定提交一次。Host 复核相同代次和修订，并在接纳前解析全部凭据引用。首方签名执行器只收到序列、修订和绑定摘要。它在事务租约内请求 `session.txCredential` 子动作，凭据引用的 `slot` 与 `referenceId` 都使用便携槽名。真实发送体由父任务保有。同键重查取回原回执，改动绑定或修订触发请求冲突。

通用 `action.query` 与专用 RPC 按同一[通道路由](../../crates/core/src/dispatch.rs)分流：例如 `stream.read`、`file.read`、`capture.tail` 、`replay.read` 与 `replay.search` 走 raw；`subscription.close` 可走任一通道，但必须匹配订阅归属。其余按映射走 control，专用 method 必须匹配信封的 actionId。连接关闭时释放所属订阅，包括晚到的建立结果；已持久接纳的任务仍由 Host 负责。

`lan.access` 仅接受本地用户控制的 Control 连接。状态返回监听、对端和共享目标。启用监听收到具体 IPv4 或 IPv6 地址和端口，绑定失败时保留原监听。配对和共享以同一次授权事务记录，解除配对按 Host ID 与已确认公钥校验。停用监听后，原配对保留，已接纳操作沿用 Host 的结算规则。[LAN DTO](../../crates/core/src/lan.rs)

每个对端的 `version` 包含配对标识 `pairingId` 和共享修订号 `revision`。重配换标识，修改共享推进修订号。客户端上下线和单独限写不改变它们。桌面首次配对用 `setShares.expected = { kind: "unpaired" }`，编辑用 `{ kind: "paired", version }`，解除配对用 `unpair.expected = version`。Host 在授权写锁内比较，冲突返回 `LAN_PAIRING_CHANGED` 并保留当前共享。受信本机控制调用省略 `expected` 表示直接操作当前配对，不能传 `null`。

`replay.search` 使用回放目标、`sessionId` 和 `sessionEpoch`。每次新搜索使用新的 `searchId`。Raw 开始请求返回第 1 页，之后按顺序请求下一页。开始请求含 1–256 个字节的 Base64 编码和可选的 RX/TX 方向。同一连接在同一回放只能保留一个搜索。上次成功的页可用相同参数重试，响应包含命中的原始录制序号和半开字节区间，以及已扫描记录数量。TX 命中代表保存的发送意图。客户端可停止已接纳的搜索，并凭请求标识忽略切换条件或关闭后的迟到响应。关闭回放或 Raw 连接时释放游标。每页受记录数、磁盘字节及命中数限制，回放位置保持独立。

## 本机 HTTP 控制

启动器显式请求 HTTP 入口时，Host 绑定 `127.0.0.1` 的分配端口。受保护的继承管道以四字节大端长度加 UTF-8 JSON 交付 `{url,clientId,credential}`。`url` 是完整的 `/api/rpc` 地址，`credential` 是本轮监听的独立 Bearer 凭据。同一 profile 的普通 HTTP actor 可由本地用户控制入口授予或撤销权限。

客户端向该地址发送 POST，请求省略 URL 查询参数和 `Origin`。`Host` 必须精确匹配监听的主机和端口，`Authorization` 使用 `Bearer <credential>`，`Content-Type` 使用 `application/json`。正文为 `{requestId,request}`，其中 `request` 是 [RpcRequest](../../crates/core/src/wire.rs)。如内层含 `requestId`，其值须与外层一致。每个请求独立认证，按 Host 的请求和响应限额处理。首次调用 `host.attach` 协商版本并取得后续业务信封所需的 Host 标识、实例代次、actor 和请求上下文。

RPC 答复使用 HTTP 200 和同源的 `RpcReply`，客户端读取 `ok` 和 `error.code` 判断结果。HTTP 层拒绝使用相应状态及稳定错误码。地址、来源或查询参数校验拒绝为 403，凭据拒绝为 401，媒体类型拒绝为 415，正文解析失败为 400，正文超限或无法完整读取为 413，正文等待超时为 408，入口停止接纳为 503。答复禁用缓存，连接随本次答复关闭。

HTTP 支持目录、状态快照、查询、调用、操作结果与取消。通过 `action.query` 调用 `stream.cursor` 获取游标，再用 `stream.read` 按 `nextEventSeq` 续读有界原始数据页，Host 核对目标会话代次和当前权限。订阅和推送使用既有持久连接。HTTP 目录分页按可调用的动作范围和当前授权过滤，页令牌绑定返回该页的投递方式。调用返回 Operation 接纳回执，终态通过 `operation.get` 查询。响应丢失后以原请求编号和上下文查询，重试仍使用原参数与编号。 [HTTP 接线示例](../development.md#本机-http-控制)

## 权限、客户端与 LAN

授权由用户控制入口建立，作用域包含执行 Host、workspace/资源、actor、有效期及具体能力。初始外部客户端仅有 `metadata.read`（元数据/限量脱敏摘要）；`content.read`（原始流、日志/文件正文）、`device.modify`（已登记设备操作）、`code.execute`（任意 JS/TS/外部命令）、`plugins.manage` 各自授予；工作区/设置修改用目录独立权限 `workspace.modify`/`settings.modify`。普通设备授权不能运行自由代码，可信插件的 OS 执行信任也不替代代理调用者的 API 权限。

`auth.manage` 仅供本地用户控制身份使用，不能授予普通 API actor。本地用户授予的 `expiresAt` 在当前实例转换为单调截止点，墙钟回拨不延长授权。有限期授权不跨 instanceEpoch 续租，Host 重启后需重新明确授权；未设置期限的授权保留并逐次复核。授权和撤销持久提交成功后再更新可用范围，旧 actor、引用和排队事件不能保留已撤销的权限。

结果、快照、progress、事件、错误 details、ObjectRef 与导出内容统一按当前授权过滤；引用读取逐次复核。导入/生成/打开项目只准备数据，不自动执行。秘密只显示 Secret 引用；设备内容、终端序列、导入文件和插件输出带来源标记，不能建立授权。注册动作预先声明权限，handler 在接纳与实际副作用前复核。

共享状态包括连接、配置、任务、工作区与插件公开业务。导航、焦点、滚动、编辑草稿、跟随状态和窗口布局实例属于 clientId。所有功能（含查询）有 revealTarget；查询轮询更新原活动。暂停跟随只改变导航，人工接管撤销该 AI 对目标的新修改、取消排队写入并结算在途工作。窗口/剪贴板动作必须指定 client target；不存在具备能力的客户端返回 CLIENT_REQUIRED，details 为 `requiredCapabilities: string[]`，后台业务继续可运行。

`session.takeover` 使用本机用户控制权限和精确的串口会话代次。Host 撤销参数指定 actor 在目标上的 `device.modify`，复核仍在接纳过程中的请求，并等同一 actor、会话及代次已接纳的操作结算。已在设备执行的写入按其实际结果记录。如果控制状态无法确认，接管结算为 `unknown` 并保持写入隔离。恢复跟随只恢复观看，重新授权仍走独立的本机用户入口。

本地 IPC 仅当前 OS 用户可访问。Host 同源提供浏览器页面和 API，默认绑定 loopback，并校验 Host header、Origin 与 WebSocket 握手身份。无 Origin 的非浏览器客户端使用独立认证入口。首次配对经本地可信用户入口确认，URL 和日志均禁止携带配对凭据。 [配对验收](../acceptance/lan.md#配对浏览器)

`browser.access` 由 Host 在本机用户控制连接上处理。桌面发送 `status`、`pair` 或 `revoke`。配对提交应用的资源目录及 `readOnly` 或 `operate` 权限，成功回执一次返回配对码。状态查询返回入口及当前权限，不返回配对码。撤销确认表示浏览器监听和已附着的控制、Raw 连接都已退出，该身份的授权已退休。配对和撤销保留同一 Host 与串口会话。普通本机客户端、浏览器和 Raw 连接均拒绝该请求。

三种回执都带本次 Host 内的访问修订号 `revision`。桌面配对和已知状态下的停用提交 `expectedRevision`。Host 在同一个串行命令中先核对修订号，不匹配时返回 `BROWSER_ACCESS_CHANGED`，不更改监听。匹配后先推进修订号，因为失败也可能已停止旧监听。状态未知时用户仍能明确停用当前访问。本机用户控制请求省略前置条件表示直接操作当前监听。修订号不能替代连接代次或身份检查。

初次 WebSocket 控制握手使用 `browserPair`，提交 `clientId`、`pairingCode` 和浏览器独立生成的 `reconnectCredential`。Host 消耗配对码并绑定重连凭据的校验值，在 `authenticated` 中只返回 Raw 附着令牌。后续使用 `authenticate` 与该重连凭据，已消耗的配对码不能重连或修改该绑定。本机 IPC 不接受 `browserPair`。

`browser.takeover` 的 `request` 仅接受已配对的浏览器控制连接。浏览器需拥有指定串口会话代次的 `device.modify`，并提交「活动」中所选 MCP 的 `actorId`。每个 Host 同时保留一条确认请求，由 `host.activity.pendingTakeover` 提供确认编号、客户端名称和目标。仅本机用户控制连接可用 `decide` 提交该编号及决定。拒绝、确认前断开或撤权、等待超过两分钟均结束请求。批准时 Host 再核对浏览器与目标的授权，由 `session.takeover` 接纳并返回同一操作回执。浏览器根据该操作的终态显示结果。

LAN 入口显式启用，配对绑定 Host 密钥身份并使用认证加密链路，发现广播不建立信任。B 唯一持口；A 转发 actorId/requestId 与执行 B 的 target/epoch，B 依据受验证的委托链和自身共享权限取交集。时序敏感工作固定 B，通用派生可在 A；Operation 的 executionHostId 与依赖版本创建后不迁移。文件先经受控传输在 B 建立 ObjectRef，禁止把 A 路径当 B 路径。A GUI 关闭不等于 A Host 失联；交互租约与独立任务分别按 [租约合同](./stream-and-operations-v0.md#会话与租约) 结算。

`serialBridge.manage` 由本机用户控制连接管理一个指定会话代次的 TCP 发布。`status` 和 `stop` 携带精确 `target`。`start` 另传数值 `address`、`allowedPeers` 与 `allowWrite`。监听本机环回时可省略允许列表的条目。其他地址要求显式列出允许连接的 IP。`SerialBridgeStatus` 返回实际监听地址、允许的 IP、当前对端地址及是否可写。每条连接由 Host 分配独立发送主体。`session.takeover` 可用该主体撤销写权，保留读取。`stop` 等待 TCP 套接字释放和已接纳的串口写入实际结算。工作区和 Host 重启后的连接不会自动启用发布。 [串口网络桥架构](../architecture.md#串口网络桥net-07)

B 通过本机控制请求 `LanAccessParams.kind = "setShares"`，提供 `target.kind = "capture"`、`access = "readOnly"` 和固定的 `captureRevision`。目标须是 B 所有的已发布录制引用，且省略会话字段。A 通过 `captureRef` 传入相同 Host、ID 和 `revision`，用现有录制验证、Raw 尾部及回放接口读取。无 revision、版本变化或撤销共享会拒绝内容读取，派生记录分页也重新检查原录制版本。该共享只授予录制的元数据与内容读取。设备和会话规则继续省略 `captureRevision`。

`lan.recordings` 通过 Control 查询，目标为 B 的 Host，参数为 `{}`。结果类型为 `lan_recordings`，`value.recordings` 只包含当前配对身份可读且仍可打开的固定 `ObjectRef`，每项包括 Host、类型、ID 和版本。目录跳过已撤权、已移除或版本已过期的引用，仅返回引用。打开录制时再次鉴权。

A 可传同一固定引用提交 `replay.open`。B 的被动回放绑定当前 LAN actor，`replay.read`、`replay.search`、`replay.control` 与 `replay.close` 核对该读者及源版本。新接纳的控制和关闭操作把固定录制引用与原资源权限一起持久化。读取终态回执时按该引用重新验证。改变或撤销版本授权不会把既有读者或回执迁到新版本。

B 在同一配对的精确 `session` 共享项中提供 `recording: true`，独立授予 `capture.record`。省略或传 false 表示关闭。会话项同时包含 `sessionId` 和 `sessionEpoch`。该字段可与只读、可操作两种串口授权组合。设备与已封存录制的共享项省略该字段。普通 IPC 主体不能凭此调用录制入口。

已获准的 A 使用 `lan.recording.start` 以 B 的会话为目标，参数可选 `mode` 和 `redactionRules`。请求绑定 B 的实例代次并使用 `independent`。B 根据接纳的操作 ID 在自己配置目录内分配新位置。运行回执带上实时录制引用，封存终态带固定 `captureRef`。发起 actor 使用原 `requestContext` 与 `requestId` 取回同一操作，用既有 `capture.status`、`capture.stop` 与只读录制接口跟踪。内容读取使用固定版本。解绑录制授权停止该会话下保有的远端录制。其他 actor 的内容读取沿用显式固定版本共享。

`lan.recording.operations` 从 Control 查询 B 的 Host，参数为 `{}`。结果 `lan_recording_operations` 返回当前 LAN actor 在 B 发起并仍有会话读取权限的录制作业，最多 32 条，运行中优先，同组按接纳倒序。回执沿用 Operation 结构，清理错误详情。重连读取同一作业，查询不会提交或重试录制操作。

本机 IPC 的 `authenticateLan` 在收到 A 的已验证 Host 问候后提交客户端凭据、客户端类型与 `route:{hostId,address}`。A 先返回普通的 `authenticated`，客户端保存新签发的本机凭据。A 核对本机 `lan.connect` 授权及已配对的 B，在同一请求编号下返回 `lanRouted` 中的 B Host ID、实例代次和 B 分配的客户端 ID。之后该控制连接中继 B 的正常附着及请求帧。Raw 仍向 A 提交原本机附着令牌，A 从对应控制连接建立同一 B 实例上的 Raw，确认后回复 `rawAttached`。撤销 A 的路由权限或在一端解除配对会关闭对应通道。原操作由 B 按其已有接纳规则结算。

### 配对浏览器文件交接

`browser.fileHandoff` 接受通过认证的配对浏览器和 LAN Control 通道。开始时绑定当前连接、目标串口会话及代次，并校验 `device.modify` 权限。请求携带字节数与分块数据，资源 Host 保存匿名文件句柄并返回短期交接编号。另开连接需要重新交接，已接纳发送按原操作处理。配对浏览器仍可通过 `submitSequence` 交接命令序列文件。

| 请求 `kind`      | 参数                                | 结果                               |
| ---------------- | ----------------------------------- | ---------------------------------- |
| `begin`          | `target`、`length`                  | 新上传编号、零已接收量和总长       |
| `append`         | `uploadId`、`offset`、`bytesBase64` | 当前已接收量和总长                 |
| `seal`           | `uploadId`                          | 完整量和 `sealedFingerprint`       |
| `submit`         | `uploadId`、`call`                  | 已接纳的 `transfer.file` Operation |
| `submitSequence` | `uploadId`、`call`                  | 已接纳的签名命令序列 Operation     |
| `discard`        | `uploadId`                          | `{ closed: true }`                 |

上传总长为 1 字节至 1 GiB，每块为 1 字节至 64 KiB，首块从 0 开始，下一块从上次回执的 `receivedBytes` 开始。封存核对实际长度并返回 SHA-256。错序、超长、写入失败、主动丢弃、撤权和断开回收文件与配额，连续 60 秒无操作也回收。部分交接在新连接上需要重新开始。封存回执确认 Host 已接收文件。提交时，调用的目标与代次必须和开始交接时一致，`sourceRef` 必须指向当前上传的临时文件（`{hostId,kind:"file",id:uploadId,revision:"1"}`）。外层消息与 `call` 使用同一请求 ID。持久接纳后，交接槽将文件所有权交给 `transfer.file` Operation。同一请求上下文中的原请求可恢复该回执。连接关闭或停止配对先于持久接纳时，回收上传和配额。实际发送结果从 Operation 终态读取。

`submitSequence` 携带同一交接编号 `uploadId` 及 `swb.builtin.automation.sequence` 的独立 `call`。每个 `fileBindings` 项的 `sourceRef.id` 由上传编号、槽位起点和槽位字节长度用冒号连接，例如 `uploadId:0:770`。数字均为规范十进制。槽位区间连续、互不重叠，并覆盖完整封存上传。版本 2 定义中的文件步骤以本槽起点计算偏移，Host 在接纳前校验所有请求范围。浏览器在封存后读取本次 Raw 游标并提交。持久接纳后，签名父操作持有该匿名文件，子操作沿用 `transfer.file` 的调度、取消及回执。重复请求只读取原回执。槽位和文件句柄的映射随任务实际结算释放，导出的序列只保存槽名及范围参数。

## Host 验收向量

下表均使用当前已授权 actor；“零副作用”指未新增设备写入/配置变更，不妨碍记录诊断活动。

| ID  | 输入前态                                                                 | 动作                                                             | 可见结果与副作用                                                                                               |
| --- | ------------------------------------------------------------------------ | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| H01 | Host epoch=`7`，sessionEpoch/revision/cursor.position=`9007199254740993` | JSON 编解码、生成绑定与 Node SDK 往返，再加一                    | 字符串完全相等，加一为 `9007199254740994`；number/指数/前导零拒绝，零设备副作用                                |
| H02 | actor A 的请求 R 已接纳 operation O，最终字节 `0D0A`                     | 同 R 同参并发/断线重试；再同 R 改为 `0A` 或换 target             | 同参均 O、只一次实际 TX；异参 REQUEST_CONFLICT，O 不变                                                         |
| H03 | O 已终态超过保留期，上下文过期，正文/tombstone 已回收；Host 重启         | 原上下文同 R 同参/异参，按 O+旧上下文查询                        | 均 RESULT_EXPIRED，零新 TX；有效窗口内异参仍按 H02 拒绝                                                        |
| H04 | Host epoch 从 `7` 到 `8`，session 从 `2` 到 `3`                          | 用旧 Host epoch invoke，再用当前 Host/旧 session epoch invoke    | 均 EPOCH_MISMATCH；当前 epoch 可查询旧 O；旧队列不进入新句柄                                                   |
| H05 | snapshot 在 C=`10` 返回，订阅前已有 `11`,`12`                            | subscribe after 10；重复投递 11；另以已淘汰的 1 订阅             | 依次得到 11/12，重复不重复应用；旧游标 CURSOR_EXPIRED，重取快照；无静默跳过                                    |
| H06 | actor 可读原始内容，已取得 resultRef，敏感事件尚在队列                   | 用户撤销 content.read，再读取旧引用/取快照/轮询错误结果          | PERMISSION_DENIED 或脱敏投影，无正文/路径泄漏；未投递敏感队列清除                                              |
| H07 | 已配对 A/B；B epoch=5；B 有独立原始录制                                  | A 传 B 的 action、同 requestId；A 用本地授权尝试 B code.execute  | 普通许可动作在 B 执行，身份不变；未授 B 代码权限拒绝，录制继续                                                 |
| H08 | 目录 V 的第一页已读；插件安装或授权变更                                  | 使用旧 pageToken 读取下一页                                      | CATALOG_CHANGED，重取目录按 actionId 稳定排序；不遗漏或重复偷偷拼页                                            |
| H09 | 设置 revision=4，客户端草稿基于 3；存档为未来格式                        | 分别提交旧 revision、普通覆盖未来格式                            | REVISION_CONFLICT/FUTURE_FORMAT，原件与草稿保留；队列不从配置恢复                                              |
| H10 | 设备写权限存在，代码权限不存在；无 GUI 客户端                            | 调用已登记 TX、自由脚本、剪贴板写入                              | TX 按范围接纳；脚本 PERMISSION_DENIED；剪贴板 CLIENT_REQUIRED；三者不相互授权                                  |
| H11 | 上下文 X 已过期且记录已回收；另一长任务仍 running                        | 墙钟回拨 48h、重启 Host，再用 X invoke；查询长任务               | X 始终 RESULT_EXPIRED，后端写计数不变；新 epoch 才签发新上下文，长任务按恢复证据 interrupted/unknown，保留可查 |
| H12 | 插件父 P 已接纳，水位为 0，具有三次 TX 的受控授权                        | 依次接纳 childKey=1/2/3 发送 01/02/03；重复第二键；再重试父 Call | 各产生不同子 O，三个 TX 各一次；重复第二键返回同 O，异参 REQUEST_CONFLICT；父重试不再派发，root/parent 可查    |
| H13 | P 水位为 0，SDK 两个接纳请求发生乱序                                     | 先发 childKey=2，再发 1；1 的响应丢失后同键查询/重试，再发 2     | 首次 2 INVALID_ARGUMENT 且无副作用/水位不变；1 只接纳一次，再接纳 2；业务可并行，不把未接纳键视为已执行        |
| H14 | independent P 已运行 25h，根 requestContext 过期，taskContext 当前有效   | 接纳下一子 TX；撤销 actor 或插件 device.modify 后再提交下一键    | 首次按现有 scope 接纳，根请求仍不可重发；撤权后 PERMISSION_DENIED、水位不变，已排队未 dispatch 的效果停止      |
| H15 | P 仍 running，水位为 100；键 1 的子结果已过保留期并回收                  | 同键 1 同参/异参 invokeChild；再发键 101                         | 键 1 均 RESULT_EXPIRED、零重发；键 101 可接纳；仅一个持久水位阻止旧键复活，不需永久子历史索引                  |
| H16 | P 有一个已接纳在途子 TX，另一子项已结算 unknown                          | 取消 P 提交成功后再请求第三个子动作；查询父子并等待清理          | 新接纳关闭，未 dispatch 的子项停止；在途回执保留，全部子项终态后 P 为 unknown，根/子 ID 均不自动补发           |
