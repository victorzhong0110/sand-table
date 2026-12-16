# T109 隔离未绑定对话的临时指认

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T108 |

## 先读

[共享项目](../../vision/shared-project.md)、[工具](../02-commands-and-tools.md)、[交付契约](../05-delivery-contracts.md)、[组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)。

## 范围

本地工作台的 stdio 桥无法证明当前对话。对桥隐藏含 region 或 subject 的整次指认，包括失效状态。保留可信宿主、本机页面、普通组件选择、共享批注和连接摘要隔离。DSH 提交临时指认时须核对会话编号与创建时间。暂不发送像素。

## 可改文件

本卡、任务索引、AGENTS.md、docs/vision/shared-project.md、docs/kernel-v3/02-commands-and-tools.md、workbench 下 README.md、kernel/read.ts、local/service.ts、server/{server,core-tools,app-tools}.ts、tests/context-bridge.ts、tests/host-recovery.test.ts、dsh-plugin/tasks.js。

## 验收

同名双桥核对普通选中项，验证显式框选和来源指认在普通读取、精确核对和界面读取中均不可取。检查心跳、重连、过时、切换会话、同编号重建和正式批注。运行构建、格式、类型、全量单测、本地及视角验收、文档检查。
