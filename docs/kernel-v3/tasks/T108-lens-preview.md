# T108 核对框选时的视角局部

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T107 |

## 先读

[规划](../../vision/plan/design.md)、[交付契约](../05-delivery-contracts.md)、[观看规范](../10-viewer-intent.md)、[组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)。

## 范围

框选时在已加载的内置视角模块固定图形。按需预览与图面的交集，提示限制，清除后销毁。不改变选区语义、存储、传输或权限。清理主包无用的保存错误状态和内部导出转发以保留体积限制。

## 可改文件

本卡、任务索引、workbench 下 README.md、board/{main,CanvasShell,RegionPicker}.tsx、board/runtime/resources.ts、board/lens/{LensView,RegionPreview}.tsx、tests/lens.ts。

## 验收

运行构建、格式、类型、单测、test:lens、文档检查。在正式工作台核对框选、变焦、清除、非视角降级和导出隔离。
