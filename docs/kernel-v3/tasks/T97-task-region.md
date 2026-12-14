# T97 固定发问时的局部

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T96 |

## 先读

[交付契约](../05-delivery-contracts.md)、[插件组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[观看规范](../10-viewer-intent.md)。

## 范围

让 DSH 任务携带发送时单个展示上的局部框。复用视角和任务快照，不增加授权或截图。

## 可改文件

本卡、任务索引、docs/kernel-v3/06-plugin-composition.md 及 workbench 下 board/main.tsx、board/CanvasShell.tsx、board/data-client/{adapter,objects,spaces}.ts、board/ai/context.ts、server/host/{artifacts,contracts}.ts、dsh-plugin/tasks.js、tests/{host-browser,host-recovery.test,whiteboard-ai.test}.ts。

## 验收

整板不带框。窗口、展示、版本或范围不匹配时拒绝局部请求。提交后重选和重连不改变历史任务。运行构建、单测及宿主和视角验收。
