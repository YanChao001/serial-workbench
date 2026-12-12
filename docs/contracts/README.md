# 契约

实现以 [Rust DTO](../../crates/core/src/) 和[同源生成类型](../../packages/contracts/src/generated/types.ts)为准。这里说明字段语义、失败条件和验收用例。文件名保留历史路径，协议版本查下表。

| 查什么                          | 契约与来源                                                                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 客户端如何附着、调用和订阅      | [Host RPC 1.0](./host-v0.md) · [Rust 协议版本](../../crates/core/src/wire.rs)                                                      |
| 谁持有会话，写入和取消何时完成  | [流与操作](./stream-and-operations-v0.md)                                                                                          |
| 如何读取、校验和恢复录制        | [Capture 0.1–0.5](./capture-container-v0.md)                                                                                       |
| 插件包、后台、Web UI 和执行授权 | [Node 扩展](./node-extension-v0.md) · [包 DTO](../../crates/core/src/node_package.rs) · [SDK](../../packages/plugin-sdk/README.md) |
| 四个构建目标如何随包交付 Node   | [运行时分发](./runtime-distribution.md)                                                                                            |

## 读回执时常见的字段

| 字段                            | 用途                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `hostId` / `instanceEpoch`      | 区分 Host 身份和本次运行。重启后先核对代次。                                                                       |
| `sessionId` / `sessionEpoch`    | 确认事件或任务属于哪一次设备会话。重新连接后按新会话信息操作。                                                     |
| `requestId` / `operationId`     | 前者由调用者标记请求，后者用于跟踪 Host 已接纳的操作。回包丢失时按[原请求查询](../development.md#查询提交与重试)。 |
| `revision` / `expectedRevision` | 前者表示当前修订，后者指定提交依据。发生冲突时重读数据，再决定如何合并。                                           |
| `eventSeq` / `recordOrdinal`    | 前者按源会话代次排序，后者按整份录制排序。多源交错时两者可不同。                                                   |

写入结果看[发送回执](./stream-and-operations-v0.md#发送回执)，任务状态看[操作结算](./stream-and-operations-v0.md#操作结算)，录制顺序看[容器记录](./capture-container-v0.md#目录与记录)。

## 版本与兼容性

客户端按 `ProtocolVersion::CURRENT` 精确协商 Host RPC。生成的 `HOST_PROTOCOL_VERSION`、schema 和目录使用同一值。旧 0.1 客户端会收到支持版本和升级目标。签名插件清单的 `hostProtocolVersion` 表示[独立的 SDK 兼容版本](./node-extension-v0.md#1-协议与类型来源)。

应用、协议、目录和文件格式分别版本化。变更字段时同步契约、生成物、调用方和测试。按[版本契约](./host-v0.md#附着版本与目录)退役版本前，公布替代版本和整套升级步骤，验证相邻版本升级、旧连接拒绝和原 profile 恢复。保留数据原件与失败证据，拒绝覆盖未来格式。

[内置目录](../../packages/contracts/src/generated/catalog.json)列出业务 ID、参数和结果。动态贡献和当前身份可见项向运行中的 Host 查询。交付进度见[路线](../plan.md)。
