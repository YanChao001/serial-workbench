# 参与开发

1. 按[任务顺序](./docs/plan.md#当前任务顺序)选一项，从[需求](./docs/requirements.md)与[架构](./docs/architecture.md)核对范围和验收。
2. 按[单任务流程](./docs/conventions.md#主工作区与单任务)在主工作区从同步后的 `main` 切一个短期分支。
3. 按[开发指南](./docs/development.md)实现并同步文档，执行[相关检查](./docs/testing.md#日常验证范围)。按任务分次提交并记录本机结果。里程碑候选按[全平台验收](./docs/plan.md#全平台开发与里程碑验收)集中触发 GitHub CI。文档改动执行[文档验证](./docs/testing.md#文档验证)。
4. 按路线安排的交付时点提交中文 PR，依照[合入与清理](./docs/conventions.md#合入与清理)验收、squash、同步和收尾。

按 [PR 模板](./.github/pull_request_template.md)记录变更和验证。真实窗口遵守[桌面边界](./docs/testing.md#桌面边界)。智能体另读 [AGENTS.md](./AGENTS.md)。

贡献默认采用 [Apache-2.0](./LICENSE)，保留 [NOTICE](./NOTICE) 和第三方归属。安全问题按 [SECURITY.md](./SECURITY.md) 私密报告。
