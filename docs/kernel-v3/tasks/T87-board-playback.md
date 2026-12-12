# T87 在原对象上播放可打断的讲解

| 项 | 内容 |
|---|---|
| 执行 | 待分配 |
| 依赖 | T86、T72 |
| 分支 | `task/T87-board-playback` |

## 先读

[交付契约](../05-delivery-contracts.md)、[设计](../08-interaction.md)、[类型](../03-types-and-extensions.md)、[现行画布](../04-canvas.md)、[宿主与资源](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)。先跑 `node --experimental-strip-types docs/interaction/check-tour.mjs`，核对 v3 与导入导览。

## 可改文件

workbench 下 board/GuidePanel.tsx、CanvasShell.tsx、main.tsx、board/canvas/、board/ai/、board/data-client/、board 内相应样式和新增讲解模块，core/component-resources.ts、scripts/entries/ 及对应测试。只读投影补充已有关系版本与依据，可修改 kernel/read.ts、server/core-tools.ts 和相关类型，更新 02、03、04、06、操作指南和示例检查。沿用 05 第 1 节。无新增依赖和持久字段。不得重新启用退役工具或放宽主包大小上限。

## 实现

- 提取只读站点解析器，读取 `base.tour`、`base.tour_stop`、order/title/explanation、basis 和 evidence。保留来源和版本。旧导览的 basis 可能记录不确定性。按当前板、展示和选区精确定位，禁止使用按对象取最后一份展示的连线映射。对无效顺序、重复站、已删、无展示和多份展示给出可操作退路。
- 现有 `sand_read` 关系摘要没有站点属性。新增仅对导览对象生效的可选站点读取，返回有界的顺序、目标、标题、说明、关系版本和省略数。先校验再按 order 排序和限长，保留原有 50 条关系上限。对超量或损坏给出明确标记。默认读取的字段、预算和权限不变。补充模型写入后读回的契约测试。
- 播放器在本地维护当前步。第一步只点亮真正目标，已可见不移动，必要时经用户指示才定位。任何指针、滚动、键盘编辑、换板均可接管，不写选择、历史、外部资源。弱动效模式提供等价单步、引用和键盘。清理旧讲解提示与焦点写入，保留其他有效代码浏览入口。
- 演示入口是用户显式要求保存后，模型用 `sand_edit` 一次写入的真实路线。默认回复仍归会话。仅支持说明、指示和已有关系，禁止执行模型脚本。宿主没有结构化临时回复能力时保留原文字。讲解不会自行播放、抢焦点或重复写回。

## 验收

1. 复用乱序三站夹具，分别从直接创建和 v2 导入进入当前板。顺序、目标、说明、出处一致，第二站不回到首站。只含旧文字时仍能阅读。能暂停、上一步、下一步、重播和退出。
2. 逐步测试用户抓取、编辑、移动、换板、删目标与旧回复到达。相机不回弹，用户当前编辑不丢；位置变化只重定位，语义失效明确提示。播放前后文档修订和历史不变，创建整份导览只需一次撤销。
3. 将场景加入工作台浏览器回归，跑 build、格式、类型、单元、test:blank、test:reopen、test:host 和 test:interaction。提交主包及按需块大小、减少动效录屏、真实模型或夹具来源。
