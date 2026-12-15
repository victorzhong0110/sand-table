# T103 区分个人委托与项目常驻 AI

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T102 |

## 先读

[交付契约](../05-delivery-contracts.md)、[组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[共享项目](../../vision/shared-project.md)。

## 范围

可信发布端为 AI 单独分配身份。个人助手只能读取自身和委托人同时获批的内容。项目常驻 AI 由项目所有者直接批准。每次复核，记录决定，不扩大常规工作台权限，不启动模型。

## 可改文件

本卡、任务索引、AGENTS.md、docs/vision/shared-project.md、docs/kernel-v3/06-plugin-composition.md、workbench 下 README.md、server/publication.ts、server/publication-cli.ts、tests/publication.test.ts。

## 验收

个人助手不得超出委托人，可进一步收窄。测试撤销、改派、同名冲突、常驻身份独立、日志最小化与旧配置。运行构建、单测及文档检查。
