# 工程文档

**项目开发中。** 首次运行从[项目首页](../README.md#从源码运行)开始。接续时先核对[工作区与测试条件](./plan.md#接续开发)，再看[任务顺序](./plan.md#当前任务顺序)、[未完成项与等待条件](./plan.md#软件验收进展)和[后续功能依赖](./plan.md#后续功能依赖)。

## 使用工作台

- [用虚拟设备完成第一次收发](../README.md#不接硬件试收发) · [收发与录制排障](./development.md#收发与录制排障) · [无头批次](./development.md#无头批次auto-11auto-17)
- [启动与平台依赖](./development.md#环境与启动) · [CLI 入门](./development.md#从命令行查看目录) · [MCP 配置](./development.md#mcp-与共享配置) · [排障](./development.md#排障与清理)
- [工作区](./development.md#工作区操作) · [接收与发送](./development.md#接收与发送) · [浏览器配对](./development.md#浏览器访问) · [局域网共享](./development.md#局域网共享)

## 按需求查进度

用[编号索引](#按需求编号找文档)定位模块。在[需求矩阵](./requirements.md#归属与阶段)看优先级、主责和理由，按场景[查插件分工](./requirements.md#按场景查插件)。[路线](./plan.md#当前任务顺序)说明依赖关系和[合并与暂缓规则](./plan.md#合并与暂缓)，[账本](./feature-status.json)记录软件、硬件和发行结果。28 个[补充编号](./requirements.md#旧项目补充需求承接--28-条)集中在矩阵末尾，例如 AUTO-18 和 LOG-14。

在仓库根目录运行 `git grep -n -F "AUTO-18" -- docs` 可同时查到需求、界面和相关验收记录。将编号换成要查的 ID 即可。

## 开发与交付

- [贡献流程](../CONTRIBUTING.md) · [开发规范](./conventions.md) · [GUI 规范](./gui-design.md)
- [架构与取舍](./architecture.md) · [契约索引](./contracts/README.md) · [回执字段](./contracts/README.md#读回执时常见的字段) · [功能接入与生成](./development.md#契约与功能接线)
- [插件 SDK](../packages/plugin-sdk/README.md) · [固定运行时](../resources/runtime/README.md) · [独立市场](https://github.com/YanChao001/serial-workbench-plugins/blob/4b5f2e294b1f134f888185283ea0777a2152cd21/README.md#维护)
- [本地检查与 CI](./testing.md) · [构建与发布](./development.md#构建与发布) · [安全报告](../SECURITY.md)

## 按需求编号找文档

| 前缀  | 需求与验收条件                                                 | 界面入口                                            | 相关专项                                                                                                          |
| ----- | -------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| CONN  | [连接与设备](./requirements.md#连接与设备管理--17-条)          | [设备与连接](./ui-layout.md#设备与连接conn)         | [连接](./acceptance/connections.md) · [配置包](./acceptance/clients.md)                                           |
| LINE  | [线路与信号](./requirements.md#线路参数与信号控制--15-条)      | [线路参数与信号](./ui-layout.md#线路参数与信号line) | [收发](./acceptance/io.md) · [环回](./acceptance/desktop.md)                                                      |
| TERM  | [终端与编码](./requirements.md#终端仿真与字符编码--16-条)      | [终端](./ui-layout.md#终端term)                     | [终端](./acceptance/display.md) · [终端参考包](./acceptance/extensions.md)                                        |
| IO    | [发送与编辑](./requirements.md#发送与编辑--18-条)              | [发送与编辑](./ui-layout.md#发送与编辑io)           | [命令库](./acceptance/io.md) · [文件拖放](./acceptance/transfer.md)                                               |
| DISP  | [显示与检索](./requirements.md#显示渲染与检索--20-条)          | [显示与检索](./ui-layout.md#显示与检索disp)         | [接收视图](./acceptance/display.md) · [百万条归档](./acceptance/archive.md)                                       |
| LOG   | [录制与回放](./requirements.md#日志录制与回放--12-条)          | [录制与回放](./ui-layout.md#录制与回放log)          | [录制](./acceptance/logging.md) · [回放](./acceptance/replay.md)                                                  |
| PROTO | [协议与建模](./requirements.md#协议解析与建模--18-条)          | [协议](./ui-layout.md#协议proto)                    | [报文](./acceptance/protocols.md) · [导出](./acceptance/analysis.md)                                              |
| VIZ   | [可视化与分析](./requirements.md#可视化与分析--15-条)          | [可视化与分析](./ui-layout.md#可视化与分析viz)      | [实时图表](./acceptance/charts.md) · [分析](./acceptance/analysis.md)                                             |
| XFER  | [文件与烧录](./requirements.md#文件传输与固件烧录--9-条)       | [传输与烧录](./ui-layout.md#传输与烧录xfer)         | [传输](./acceptance/transfer.md) · [烧录](./acceptance/firmware.md)                                               |
| AUTO  | [自动化与测试](./requirements.md#自动化脚本与测试--16-条)      | [自动化与测试](./ui-layout.md#自动化与测试auto)     | [脚本](./acceptance/automation.md) · [工具交接](./acceptance/firmware.md)                                         |
| NET   | [网络与远程](./requirements.md#网络与远程--10-条)              | [网络](./ui-layout.md#网络net)                      | [网络](./acceptance/network.md) · [共享](./acceptance/lan.md)                                                     |
| SESS  | [会话与工作区](./requirements.md#会话与工作区--8-条)           | [会话与工作区](./ui-layout.md#会话与工作区sess)     | [工作区](./acceptance/clients.md) · [恢复](./acceptance/logging.md)                                               |
| UX    | [界面与交互](./requirements.md#界面与交互体验--13-条)          | [界面交互](./ui-layout.md#界面交互ux)               | [界面](./acceptance/desktop.md)                                                                                   |
| PERF  | [性能与可靠性](./requirements.md#性能与可靠性非功能需求--9-条) | [性能与稳定性](./ui-layout.md#性能与稳定性perf)     | [负载](./acceptance/host.md) · [归档](./acceptance/archive.md)                                                    |
| SEC   | [安全与隐私](./requirements.md#安全隐私与合规--6-条)           | [安全与合规](./ui-layout.md#安全与合规sec)          | [签名与信任](./acceptance/extensions.md) · [脱敏](./acceptance/replay.md) · [安装与更新](./acceptance/release.md) |
| DIAG  | [诊断与帮助](./requirements.md#诊断与帮助--6-条)               | [诊断](./ui-layout.md#诊断diag)                     | [诊断](./acceptance/desktop.md) · [UART](./acceptance/analysis.md)                                                |
| FUT   | [扩展能力](./requirements.md#前瞻能力差异化空窗--10-条)        | [扩展能力](./ui-layout.md#扩展能力fut)              | [市场](./acceptance/extensions.md) · [浏览器](./acceptance/lan.md)                                                |
| LAN   | [局域网共享](./requirements.md#新增用户场景局域网端口共享)     | [局域网共享](./ui-layout.md#局域网共享lan)          | [双 Host](./acceptance/lan.md)                                                                                    |

需要跨模块验收时，查 [T01–T14 映射](./requirements.md#附件验收方案与功能映射)和[全部专项](./acceptance.md#按主题查找)。
