# T101 让参与者接续同一串批注

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T100 |

## 先读

[交付契约](../05-delivery-contracts.md)、[插件组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[共享项目](../../vision/shared-project.md)。

## 范围

记录共享工作环境、区域权限和允许主动协作的决定。复用 base.comment、现有关系、sand_read 与 sand_edit。先在已有工作空间读取范围内支持按对象和展示查阅讨论、分页和原位回复。不启动后台模型，不接入私聊，不宣称已有区域权限。

## 可改文件

本卡、任务索引、AGENTS.md、docs/vision/shared-project.md、docs/kernel-v3/02-commands-and-tools.md、workbench 下 kernel/comments.ts、server/core-tools.ts、tests/tools-v3.test.ts、tests/comments.test.ts。

## 验收

真人路径写入，两个 MCP 客户端接续回复，白板读回。验证展示范围、删除、分页、修订变化、长正文和输出预算。运行构建、单测及文档检查。
