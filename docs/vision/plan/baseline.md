# 工作台在哪里丢了上下文

[规划首页](README.md) · [设计取舍](design.md) · [开发顺序](delivery.md)

2026-12-14。以下结论分为本次实测、源码核对、之前的验证和待检验的推断。主线固定在 [2a42841](https://github.com/victorzhong0110/sand-table/tree/2a42841f6f2cbc34999c8e1499cfa6e3e69ef963)，另取 [#127 的 c5271a2](https://github.com/victorzhong0110/sand-table/tree/c5271a23448b7fc7e585d06ce86f4bd8149d92d8) 单独构建。核对时 #127 尚未合并。此前的 [T91 记录](../validation.md) 仍保留原基准。

## 1　眼睛看到 A，下一次工具调用还没读到 A

**主线实测。** [交互采样脚本](../../../workbench/tests/interaction.ts) 先点第二张便签 B，等服务端读到 B，再点 A。点击返回后立即调用一次 `sand_context`，随后每次等待约 25 ms 再检。每种规模只做一次切换，三次拖动。没有人工手感或接口延时分布的结论。

| 板上便签 | 挂载卡片 | 立即读到 A | 从点击返回到观察到 A（毫秒） | 三次拖动各增加的展示版本 | 重开误差（像素） |
|---:|---:|---|---:|---|---:|
| 12 | 12 | 否 | 358.2 | 1、1、1 | 0 |
| 200 | 200 | 否 | 594.8 | 1、1、1 | 0 |
| 201 | 20 | 否 | 319.5 | 1、1、1 | 0 |
| 600 | 20 | 否 | 305.5 | 1、1、1 | 0 |

脚本要求最终同步，四组均通过。不能由此推出第一次查询正确。200 和 201 的挂载数不同，不能据此推断多放一张卡一定能加速。

**源码核对。** [FlowCanvas](../../../workbench/board/canvas/FlowCanvas.tsx) 本地选择、动画保护和延后 300 ms 发送并存。[白板入口](../../../workbench/board/main.tsx) 通过 `app_view` 更新视图。[内核 context](../../../workbench/kernel/read.ts) 未指定视角时取最后更新的视角，还会按调用者推进最近编辑的读取位置。没有收到点击的服务端无法知道浏览器已发生点击。缩短计时、延迟重读、用多次读取当同步信号都无法保证发问时的对象。

**决策。** 将「看看当前选择」与「请围绕我这一次明确指认回答」分开。前者保留便利性，后者必须绑定已经确认的输入。重试读取同一次输入不能消耗新的编辑记录。

## 2　同一个矩形，完全不同的画面

**在审分支实测。** 用 [T94 的浏览器夹具](https://github.com/victorzhong0110/sand-table/blob/c5271a23448b7fc7e585d06ce86f4bd8149d92d8/workbench/tests/lens.ts) 创建试制件表、空间视角和并排的结构视角。使用临时空间和两个 Chromium 页面。通过本地服务调用工具，页面 1 的状态另外从 DOM 取样。下面把两个展示简称对照图和原图。

| 动作 | 页面 1 结构图的 SVG viewBox | 显式读取 local-human 的结果 | 项目修订 |
|---|---|---|---:|
| 页面 1 选中对照图的 cell，再反向框选 | 0 0 528 262 | 对照图，横向 30%–60%、纵向 40%–60% | 3 |
| 页面 1 在图内放大一次 | 约 81.53 87.33 352 174.67 | 同一展示和同一矩形，白板相机也未变 | 3 |
| 页面 2 打开同一空间 | 同上 | 同一矩形 | 3 |
| 页面 2 点「适应」，在原图选 cell，再点「指给 AI」 | 同上 | 原图，源表版本 1，行键 cell。页面 1 仍显示「清除区域」 | 3 |

复测时从夹具取得并排图 ID 后就进入框选，跳过其余改数据步骤。依次调用 `sand_context({viewId:"local-human"})`、`app_view({action:"get",viewId:"local-human"})`，读取图的 viewBox 和第一个页面的选区控件。确认后再做下一步。保存矩形的结果正确。问题在于无法仅靠矩形重建当时的画面，且两个活跃页面会更新同一个视图。

**还有一个单窗口就能复现的问题。** 根据 [#127 的评审意见](https://github.com/victorzhong0110/sand-table/pull/127#discussion_r4910554999)，另开同一夹具，框选后立即点「询问选区」，再点「收起 AI 协作」。此时「清除区域」消失，工具仍返回同一矩形。刷新页面后结果相同。展示、项目修订、SVG viewBox 与白板相机全程相同。建议在 #127 合并前让清除操作与实际选区保持一致，并补齐面板切换、重开、普通重选的回归测试。

**源码核对。** [局部镜头](../../../workbench/board/lens/use-camera.ts) 在组件内，和白板镜头不同。[本地客户端](../../../workbench/local/client.ts) 用受限 iframe，[storedViewId](../../../workbench/board/main.tsx) 在不透明来源回退到固定编号，以便重开恢复。[T94 区域控件](https://github.com/victorzhong0110/sand-table/blob/c5271a23448b7fc7e585d06ce86f4bd8149d92d8/workbench/board/RegionPicker.tsx) 以展示外框归一化，并在本地维护已指认状态。旧数据变化后内核会丢弃矩形，却无法检测视图内部滚动或换帧。恢复位置的标识和正在操作的窗口必须分开。

## 3　两条 AI 路径持有的信息不同

| 路径 | 现有依据 | 缺口 |
|---|---|---|
| 同机 Codex 或其他 MCP 客户端 | [模型工具](../../../workbench/server/core-tools.ts) 可读选择和 `subject`，再按对象查原件。T94 增加 `region`。用户可直接在自己的对话里提问 | 默认读的是调用时的视图，缺少这次提问的持续引用。局部选择不自动发起模型任务 |
| 工作台内的 DSH 请求 | [aiRequest](../../../workbench/board/ai/context.ts) 组装展示和去重后的目标。[服务端](../../../workbench/server/host/artifacts.ts) 验证板、修订、目标和祖先，保留位置、关系和省略数。[DSH 任务](../../../workbench/dsh-plugin/tasks.js) 记录绑定 | [任务 Schema](../../../workbench/server/host/contracts.ts) 的 selection 只保留 scope、viewId、presentationIds。给合法测试请求额外传入 subject 和 region 后直接调用 taskRequest.parse，输出仍只有这三个键。#127 未改这条请求路径 |

这项检查只证明固定输入里缺少上述详情。单独再查一次活动视图仍有可能碰巧查对。两条路径应复用同一次解析、校验及省略规则，分别测试实际投递和恢复。不要让人代为复制请求内容。

## 4　便签从画布走到存储，有三段默认查不到

**主线实测。** 在干净的独立检出里用 `git ls-files -z` 取受版本管理的路径。在新临时工作区按 [code-pack-v3 测试](../../../workbench/tests/code-pack-v3.test.ts) 建立 InMemoryTransport、启用 code 包并调用 `code_repo` 的 import。核对导入的有效 code.file、omitted 和 read_source。这里的分母是本次 Git 路径清单，未计未跟踪、忽略或未授权的外部材料。

- 594 个路径，120 个进入文件索引，85 个归入不支持或排除，389 个因数量上限未收录。省略清单共 474 项。这次能逐项对账，不保证其他仓库也能直接把省略条数当文件数，解析错误和符号截断也可能进入清单。
- [画布](../../../workbench/board/canvas/FlowCanvas.tsx) → [适配器](../../../workbench/board/data-client/adapter.ts) → [提交入口](../../../workbench/board/main.tsx) 的三个文件能按对象读片段。[应用工具](../../../workbench/server/app-tools.ts) → [命令](../../../workbench/kernel/commands.ts) → [表结构](../../../workbench/kernel/schema.ts) 三个文件均因数量上限省略。这条路线用于导航源码。表结构用于说明存储格式，不能由此推断拖动时执行了建表语句。
- 在临时检出给未索引的 commands.ts 追加一行注释，再调用 [scan](../../../workbench/packs/code/indexer.ts)，workspaces[0].snapshot 不变。随后还原临时文件。该值摘要的是已收录内容。[readIndexedSource](../../../workbench/packs/code/sync.ts) 按代码对象和指纹读片段，不能把一个未索引路径直接当成已有代码对象。
- [Git 核验](../../../workbench/packs/code/git.ts) 是另一条路径。同一干净检出运行 worktreeState，591 个文件可核对，历史图稿 02、03、04 三个 PNG 各超过 2,000,000 字节。以 commands.ts 为目标、拟追加换行，构造内存提案，未写文件就调用 observeWorktree。目标为 before，范围外变化 0，整体为 incomplete，去重后省略 3 个路径。扩展索引不会自动解决这件事。

**决策。** 将「发现文件」「读取原文」「建立索引」「知道这次实际执行了什么」「核实工作树没有意外变化」分别计量。允许大文件只做受限的流式指纹核对，不必解析或交给 AI。处理不了时保留 incomplete，首个受控执行器不自动放行。

## 5　写了几次，能撤销几步

**主线实测。** 新临时工作区的同一张便签放两处，第一处 x=10，第二处 x=20。用 MCP `sand_edit` 向第二处重放 21 个逻辑位置，x 从 21 到 41。每批一条 `presentation.update`，带实际展示版本。每组复用同一个 intentId，不同组换 ID。同一调用者连续提交，每组结束撤销一次再开始下一组。用测试进程只读核对 SQLite 的 x、version，并比较 `sand_context` 修订与 `sand_history` 记录增量。

| 提交位置序号 | 命令批次 | 项目修订增量 | 第二处展示版本增量 | 新增历史条目 | 结束 x → 一次撤销后 x |
|---|---:|---:|---:|---:|---|
| 1 到 21 | 21 | 21 | 21 | 1 | 41 → 20 |
| 4、8、12、16、20、21 | 6 | 6 | 6 | 1 | 41 → 20 |
| 21 | 1 | 1 | 1 | 1 | 41 → 20 |

`sand_read` 请求 presentations 后，展示摘要都只有 id、boardId、boardTitle。撤销后版本继续增长。[历史合并](../../../workbench/kernel/history-record.ts) 还要求相同调用者、时间窗口、当前节点无子分支等条件。[工具说明](../../../workbench/server/core-tools.ts) 对批次和撤销步数的描述应补上合并条件。

这是按序号取样的命令层检查，没有模拟真实 200 ms 计时、指针抖动、崩溃或磁盘写入次数。保留事务和撤销，把动作证据、试验结果及外部回执另行处理。不要把轨迹每一帧写入作品。

## 6　可以复用到什么程度

| 现有资产 | 判断与证据 |
|---|---|
| 内核与导航 | [命令事务](../../../workbench/kernel/commands.ts)、[分支历史](../../../workbench/kernel/history.ts)、[进入与返回](../../../workbench/board/canvas/navigation.ts) 可复用。当前作品的历史可裁剪，不能担任长期实验档案 |
| 视角、图元和资料 | [视角](../../../workbench/packs/base/lens.ts)、[关系槽](../../../workbench/kernel/bindings.ts)、[评论](../../../workbench/kernel/comments.ts) 和比较已有用途。[CustomView](../../../workbench/board/views/CustomView.tsx) 解析注册视图，未提供运行任意项目 HTML 的能力 |
| 插件和导出 | [资源接口](../../../workbench/resources/types.ts) 已分 read/open/edit/export/restore。[白板提供者](../../../workbench/resources/board-provider.ts) 标注进程内幂等。[宿主产物](../../../workbench/server/host/artifacts.ts) 另有写入回执。现有绘图、组合导入和停用恢复见 [07](../../kernel-v3/07-plugin-reuse.md)，不能推及所有程序、重启场景与外部动作 |
| 自由程序 | [ADR 0005](../../adr/0005-design-and-export.md) 的既有实验显示，同页原型忙循环期间父页面可能无法及时停止它。沿用 [05 §6](../../kernel-v3/05-delivery-contracts.md) 的限制。T55、T67 等卡片不能作为已支持任意第三方执行的证明 |
| 宿主与领域运行 | [T79–82 的宿主](../../../workbench/dsh-plugin/README.md) 有任务投影和恢复。检查内核表、server 与 packs 未找到 [05 §7](../../kernel-v3/05-delivery-contracts.md) 描述的完整规则执行服务。试验不应建立在假定其存在的前提上 |
| Git 和批准 | [code_change 与 code_decide](../../../workbench/packs/code/tools.ts) 有实际实现。[适配器](../../../workbench/board/data-client/adapter.ts) 的 proposals 为空列表，[ChangePanel](../../../workbench/board/ChangePanel.tsx) 仍发旧操作名，[主调用路由](../../../workbench/board/main.tsx) 未见相应转换。工具层有批准逻辑，当前人从工作台完成批准的路径须实测补齐。工具可见性不足以证明人的授权 |
| 前端容量 | [构建脚本](../../../workbench/scripts/build-host.ts) 限主包 gzip 320,000 字节。本机 dist/component-sizes.json 主线 319,274，#127 为 319,982，仅余 18。先用[已有分块加载](../../../workbench/board/runtime/resources.ts)，不能放宽预算掩盖问题 |
| 任务检查 | [check_plan.py](../../kernel-v3/check_plan.py) 只扫描两位数任务号，依赖解析也只认两位。到 T100 前先补检查和反例。下文阶段名只用于规划，不占用新卡号 |

## 复测环境

Linux、Node 24.24.0、Chromium 158.0.8127.0，工作台锁文件。交互采样 1440 × 900，#127 额外观测 1512 × 985。外部样例为 clsx 925494c 和 huggingface_hub bb2ef75。依 [工作台开发说明](../../../workbench/README.md) 设置两份仓库和 CHROMIUM_PATH，在 workbench 运行下列命令。

```sh
npm run format:check
npm run typecheck
npm run build
npm test
npm run test:lens
npm run test:interaction
npm run test:reopen
npm run test:host
```

主线上述检查通过，548 项测试，跳过 0。host 用实际插件和脚本执行器，日志出现浏览器阻止无用户激活的聚焦提示，需另查键盘焦点。第 2 节是额外的在审分支观测，第 3 至 5 节含按上述步骤单独进行的探针，不属于已有 CI 断言。没有用真实模型判定理解、真人评定手感、生产系统写入或跨平台实机结果。
