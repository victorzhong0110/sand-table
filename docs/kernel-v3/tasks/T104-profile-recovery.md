# T104 重启后按浏览器配置恢复视角

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T103 |

## 先读

[交付契约](../05-delivery-contracts.md)、[插件组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[观看规范](../10-viewer-intent.md)。

## 范围

修复 #129 复查发现的重启后抢占主视角。只在本机保留恢复位置的关联。浏览器配置不能作为协作者身份或访问凭证。

## 可改文件

本卡、任务索引、workbench 下 README.md、local/service.ts、tests/local.ts。

## 验收

同端口重启，第二个浏览器先打开，主窗口与副窗口仍各自恢复。运行构建、格式、单测、test:local、test:lens、test:reopen。
