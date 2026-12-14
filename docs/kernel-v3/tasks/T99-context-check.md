# T99 同机对话核对指定视角的指认

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T98 |

## 先读

[交付契约](../05-delivery-contracts.md)、[插件组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[观看规范](../10-viewer-intent.md)、[工具](../02-commands-and-tools.md)。

## 范围

复用 sand_context、现有选区验证和只读事务。由已知视角读取一个展示的当前定位，再以本次连接和数据库内的摘要核对。不得取最近窗口替代、消费编辑游标、自动发图或增加权限。不能证明动作历史或自动配对。

## 可改文件

本卡、任务索引、docs/kernel-v3/02-commands-and-tools.md 及 workbench 下 kernel/read.ts、kernel/index.ts、server/core-tools.ts、tests/tools-v3.test.ts。

## 验收

用 MCP 客户端验证双窗、镜头改变、选区清除、过时局部与跨连接失败。普通调用仍返回人的编辑。构建、单测和文档检查通过。
