# T107 本地作品文件与旧格式兼容

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T106 |

## 先读

[交付契约](../05-delivery-contracts.md)、[产品原则](../../vision/README.md)、[观看视角](../10-viewer-intent.md)、[组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)。

## 范围

保留现有工作台、工作空间库与 v3 格式。以 .sand 导出作品，支持 .json 导入，明确副本和分享边界。移除 v3 中只会报错的旧版重新加载按钮。记录本地优先与在线化决策。

## 可改文件

本卡、任务索引、AGENTS.md、README.md、docs/vision/README.md、docs/kernel-v3/05-delivery-contracts.md、workbench 下 board/{WorkspacePanel,CanvasShell,main}.tsx、kernel/bundle.ts、tests/{blank.ts,kernel-bundle.test.ts}。

## 验收

本地实际下载、选择文件、切换副本、核对内容，验证旧 JSON。运行构建、格式、类型、单测、test:blank 和文档检查。
