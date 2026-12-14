# T96 同一工作台多个窗口各自恢复选区

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T94 |

## 先读

[交付契约](../05-delivery-contracts.md)、[插件组合](../06-plugin-composition.md)、[观看规范](../10-viewer-intent.md)。复核 T94 框选后另开窗口覆盖同一个 local-human 的情况。

## 范围

在本地浏览器宿主复用视图存储，首个窗口兼容旧视角，其他页面分离。只处理窗口定位和重开。默认 MCP 最近视角、任务输入冻结与接收端绑定另行处理。窗口标识不能用于授权。

## 可改文件

本卡、任务索引、workbench 下 local/client.ts、local/service.ts、board/main.tsx、tests/lens.ts 和 README.md。

## 验收

1. 同一空间两个页面选择不同内容，显式读取两处，刷新、清除互不覆盖。验证普通入口和重复打开。
2. 格式、类型、构建、单元测试、test:lens、test:reopen 和任务索引检查通过。
