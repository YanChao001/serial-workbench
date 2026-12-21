# 专项验收

从仓库根目录运行命令。先按[测试指南](./testing.md)准备环境，再对照 [T01–T14](./requirements.md#附件验收方案与功能映射)选择场景。查当前结论用[需求账本](./feature-status.json)，查当前进度和下一步用[路线](./plan.md#当前执行与下一步)。

## 常用入口

- [原生桌面](./acceptance/clients.md#原生桌面) · [配对工作台](./acceptance/lan.md#真实配对工作台专项) · [双 Host](./acceptance/lan.md#双-host)
- [签名运行时与 SDK](./acceptance/extensions.md#签名运行时与-sdk) · [Host 软件场景](./acceptance/host.md#host-软件验收) · [独立录制格式](./acceptance/logging.md#独立录制格式)
- [macOS esptool](./acceptance/firmware.md#macos-esptool-默认-stub-写入与整片读回) · [工作台烧录确认](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)
- [许可清单](./acceptance/release.md#许可清单sec-06) · [更新确认](./acceptance/release.md#更新与安装确认) · [Windows 断网实装](./acceptance/release.md#windows-断网实装) · [Linux 与 macOS](./acceptance/release.md#linux-与-macos-离线安装) · [发行候选](./acceptance/release.md#发行候选检查)

## 按主题查找

知道需求编号时，可从[编号索引](./README.md#按需求编号找文档)同时查阅需求、界面和专项。

| 专项                                            | 覆盖内容                                                                |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| [串口连接与设备](./acceptance/connections.md)   | 端口枚举、热插拔、设备身份、重连、时序与虚拟串口                        |
| [客户端与工作区](./acceptance/clients.md)       | 原生桌面、本机 HTTP、配置包、工作区恢复与会话模板                       |
| [浏览器配对与局域网](./acceptance/lan.md)       | 配对、接管、双 Host、共享录制、远程文件与多客户端写入                   |
| [网络传输与系统身份](./acceptance/network.md)   | 串口桥、TCP、UDP、WebSocket、TLS 与 RFC 2217                            |
| [插件与市场](./acceptance/extensions.md)        | 签名运行时、SDK、市场安装、终端、图表与自动化参考包                     |
| [自动化与脚本](./acceptance/automation.md)      | 无头批次、命令序列、规则、定时任务、脚本与测试报告                      |
| [收发与命令库](./acceptance/io.md)              | 字符重映射、热键、粘贴、循环发送、命令库、历史、校验与广播              |
| [界面与诊断](./acceptance/desktop.md)           | 托盘、示例、主题、语言、快捷键、诊断包、环回与故障向导                  |
| [Host 负载与契约](./acceptance/host.md)         | 六个软件场景、签名解析器、背压、数据库恢复与 M3 契约冻结                |
| [日志与录制](./acceptance/logging.md)           | 日志导出、分卷、磁盘保护、原始字节、会话恢复与独立格式校验              |
| [回放与脱敏](./acceptance/replay.md)            | 回放控制、交互模拟、离线夹具、发送保护、搜索与日志脱敏                  |
| [协议解析与报文](./acceptance/protocols.md)     | 分帧、字段、预处理、CRC、学习、标定、Modbus、NMEA 与 AT                 |
| [文件传输与设备文件](./acceptance/transfer.md)  | 文件协议、传后校验、MicroPython、传输进度与文件拖放                     |
| [固件诊断与烧录](./acceptance/firmware.md)      | 离线符号解码、esptool、AVRDUDE、BOSSA、USB DFU、OpenOCD、交还与市场整理 |
| [接收视图与终端](./acceptance/display.md)       | 终端序列、右键、分色、导出、翻页、折叠、过滤与复制                      |
| [百万条归档与回放性能](./acceptance/archive.md) | 大缓冲、滚动、搜索、并行录制与实时建档                                  |
| [数据分析与导出](./acceptance/analysis.md)      | 统计、频谱、跨源 XY、离线 UART、CSV 与 MDF4                             |
| [实时图表与接收性能](./acceptance/charts.md)    | 降采样、字节联动、Raw 派发、连续接收与长帧                              |
| [安装、升级与发行](./acceptance/release.md)     | 许可清单、更新确认、套件切换、系统安装、最低平台、实机与长稳            |

## 如何判读记录

- 对照候选提交、平台、环境、命令、实际测试数和收据。跳过、未触发或缺少必要收据的场景仍待验。
- 区分无头浏览器、原生交互、真实配对、模拟设备、物理线路和发行实装。各次测量只代表记录中的环境和负载。
- 带日期、提交或作业号的结果用于复查当时的候选。`.cache/` 指向原执行环境。旧章节链接可在[拆分前的完整快照](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md)中查找。
