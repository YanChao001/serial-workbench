# 参与开发

项目已暂停开发。[路线与进度](./docs/plan.md#当前执行与下一步)保留恢复时的任务顺序和待验条件。

1. 按[需求 ID](./docs/requirements.md)确认范围和验收条件，查阅[架构](./docs/architecture.md)和[开发规范](./docs/conventions.md)。在主工作区保留未提交改动，从同步后的 `main` 切出一个[短期分支](./docs/conventions.md#主工作区与单任务)。
2. 按[开发指南](./docs/development.md)实现并更新文档。按[改动范围](./docs/testing.md#日常验证范围)选择检查，纯文档改动走[文档验证](./docs/testing.md#文档验证)。真实窗口遵守[桌面边界](./docs/testing.md#桌面边界)。
3. 按 [PR 模板](./.github/pull_request_template.md)用中文说明变更、候选提交、实测结果和待验项。里程碑候选集中运行[四目标 CI](./docs/testing.md#持续集成)。通过后按[合入与清理](./docs/conventions.md#合入与清理)完成 squash 和同步。

编码智能体另读 [AGENTS.md](./AGENTS.md)。贡献默认采用 [Apache-2.0](./LICENSE)，保留 [NOTICE](./NOTICE) 和第三方归属。安全问题按 [SECURITY.md](./SECURITY.md) 私密报告。
