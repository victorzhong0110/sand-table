# T86 让 AI 读到发问时指着的对象

> 设计提案，待复核。保留原依赖与验收案例。实施次序和范围见[任务状态](README.md)与[新的验证问题](../../vision/validation.md)，本轮归档不启动开发。

| 项 | 内容 |
|---|---|
| 执行 | 待分配 |
| 依赖 | T85、T80、T90 |
| 分支 | `task/T86-selection-snapshot` |

## 先读

[交付契约](../05-delivery-contracts.md)、[设计](../08-interaction.md)、[现行工具](../02-commands-and-tools.md)、[宿主](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)。复现 [B 切 A](../../interaction/README.md) 和双窗口切换。核对 FlowCanvas 的 selectionOverride、selectionEcho、动画保护、boardEpoch 和 300 ms 计时器，以及服务侧 contextVersion 校验。

## 可改文件

workbench 下 board/canvas/ 的选择、FlowCanvas 和对应键盘逻辑，board/CanvasShell.tsx、main.tsx、ai/、data-client/ 的选择和视图同步，kernel/read.ts、对应纯投影与类型导出，server/core-tools.ts、server/host/ 的空间读取及相关测试。同步 02、04、06、workbench/docs/HOST_ACCEPTANCE.md 和根 README 的能力说明。公共集成范围按 05 第 1 节执行。不得改变宿主会话权威、新增依赖、重建存储或开放 app 工具。

## 实现

- 将即时选择、待写和已确认状态独立。每个视角顺序发送，动画空报与旧回包不能清掉新选择。单击和框选结束优先提交，保留拖动不误选。不能只把 300 改成 0。
- 板内「询问选区」在操作发生时捕获展示 ID，等待同一选择确认并核对版本。不能用等待期间的另一次选择替换。无可提交宿主时保留直接 Codex 流程和选区同步反馈。
- 扩展 `sand_context({viewId?, includeSpatial?:true})`。不传选项时与现有行为兼容。空间模式在同一读事务中返回经确认的视角、板、修订、当前选择和版本化空间信息。多视角未指定时返回可消歧的视角与板标题，避免暴露各板正文或猜最近窗口。空选择不回退，失效视角和超限明确报错。展示最多 200，所需祖先最多 200，内部关系取 200 并报告省略数。沿用 06 的宿主范围，避免重复实现和让 kernel 引用 server。不能靠多次轮询推进最近编辑游标。

## 验收

1. 执行根 `npm run test:interaction`，保留 12、200、201、600 的现有拖动及重载断言。增加「刚点 A 就发问」和「已同步后外部读取」两组。独立客户端同步前的首次读回仍单列原始值。禁止在被测动作前加固定 sleep 来掩盖竞态。
2. 测双窗同名、同源双展示、动画中选择、B→A→C 乱序、换板、被删、锁定、无选区和超量。失败要说明未提交，不能退回旧选区或整板。空间模式和 DSH 对相同选择返回相同有序身份及几何，默认字段兼容。
3. 跑 `npm run build`、格式、类型、单元、工作台 test:blank、test:local、test:host。按 08 留下录屏及工具读回。真实客户端未测的项目另列。
