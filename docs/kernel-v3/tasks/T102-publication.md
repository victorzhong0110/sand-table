# T102 分开批准展示和原件

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T101 |

## 先读

[交付契约](../05-delivery-contracts.md)、[组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[观看规范](../10-viewer-intent.md)、[共享项目](../../vision/shared-project.md)。

## 范围

同一张表生成的公开折线和内部表格独立授权。可信宿主选择接收者和私有授权文件。复用表格和图表计算，生成不带原始标识的趋势图。提供本地预览、只读导出和隔离的 MCP 读取。默认不公开，按批准的版本核对。保留原工作台给可信所有者使用。

## 可改文件

本卡、任务索引、AGENTS.md、docs/vision/shared-project.md、docs/kernel-v3/06-plugin-composition.md、workbench 下 README.md、kernel/{publication,index}.ts、server/{publication,publication-cli}.ts、tests/publication.test.ts。

## 验收

测试展示和原件的四种组合、跨展示、版本变化、撤销、隐藏字段、外部筛选和错误路径。核对工具实际输出与导出，验证独立接收端没有原工作台工具。运行构建、单测和文档检查。
