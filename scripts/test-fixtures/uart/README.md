# 公开 UART 逻辑采样

三个二进制文件均保留 sigrok 会话 ZIP 中 `logic-1-1` 条目的原始字节。每字节是一个采样。位号从 0 开始。采样率和通道取自各会话的 `metadata`。sigrok-dumps 将这些样本发布到公有领域。 [来源与许可](https://github.com/sigrokproject/sigrok-dumps/blob/0ad13477abc959d37fc9a5acbd23901c371c9c76/README)

| 文件                   | 采样率 | 通道                 | 原始会话                                                                                                                                          | 原始采样 SHA-256                                                   |
| ---------------------- | ------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `hello-world-8e1.bin`  | 1 MHz  | TX 为位 0            | [8E1](https://github.com/sigrokproject/sigrok-dumps/blob/0ad13477abc959d37fc9a5acbd23901c371c9c76/uart/hello_world/8e1/hello_world_8e1_115200.sr) | `92eb41a4c47711717d1f58d02a88d5f38b29e2d45e79eb23c6a06942d61583c0` |
| `hello-world-8n1.bin`  | 1 MHz  | TX 为位 0            | [8N1](https://github.com/sigrokproject/sigrok-dumps/blob/0ad13477abc959d37fc9a5acbd23901c371c9c76/uart/hello_world/8n1/hello_world_8n1_115200.sr) | `4170823d4e17adb1ecf942f8429186551fae7e1ec29426603f7f8ac410948679` |
| `rx-tx-overlapped.bin` | 2 MHz  | RX 为位 3，TX 为位 4 | [双路捕获](https://github.com/sigrokproject/sigrok-dumps/blob/0ad13477abc959d37fc9a5acbd23901c371c9c76/uart/rxtx_overlapped/rxtx_overlapped.sr)   | `83ae9e72aef7d40994276f02512f9fa91351536252e67246771f01fb306a917e` |

两段 Hello World 由 Olimex STM32-H103 的 USART1 发出，经 ChronoVu LA8 采集。双路捕获含重叠的 RX/TX 帧。测试按原始索引生成数字 CSV，再把电平变化写为 100 ns 刻度的 VCD。115200 baud 的预期字节按 sigrok 已发布的解码基准复核。8N1 最后一帧的采样在名义停止位结束前一拍截止，工作台保留逐位观测并标记截断。 [硬件与参数](https://github.com/sigrokproject/sigrok-dumps/blob/0ad13477abc959d37fc9a5acbd23901c371c9c76/uart/hello_world/README) · [sigrok 解码基准](https://github.com/sigrokproject/sigrok-test/tree/fc52cda196a4ee9fa536393dacd58eacde1f0754/decoder/test/uart)
