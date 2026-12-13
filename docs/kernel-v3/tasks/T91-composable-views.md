# T91 同一份内容的可组合视角

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T89、T40、T48、T49 |
| 分支 | task/T91-composable-views |

## 先读

[交付契约](../05-delivery-contracts.md)、[组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[交互设计](../08-interaction.md)、[扩展](../03-types-and-extensions.md)。用户要求视角本身能被创建、编辑、复制和联动。与 T90 全板自由绘图独立，可在当前正式工作台运行。

## 范围

- 复用普通对象、关系槽、受控视图、命令、版本和历史。内置视角观察对象集合或表格行，直接关系仅限绑定范围。分清组件定义、实例、组成关系和一处展示。用字段映射、可组合图元和受限表达式让 AI 通过原有工具定制，不执行导入的脚本。
- 允许切换和并排观察、从视角返回原件。选中同一项时联动。子白板可作为文件夹进入，保留封面。平面、路径和空间拆解共用身份，拆合与旋转不移动原件。可修改映射和源数据，写回有明确边界。用户能把具体来源及行键指给 AI，由 sand_context 验证并回读。提供可中断的动画与减少动效。空间示意不推断 CAD 装配约束。
- 用实际项目材料及无关领域的输入验收。提供新 AI 可依据的创作、回读与检验办法。第三方脚本仍单独走 T67 的隔离验证。

## 可改文件

README、docs/kernel-v3/、docs/interaction/、workbench/packs/base/、kernel/bindings.ts、kernel/read.ts 的选区及公共导出、board/ 下的视角、组件挂载、画布、工具箱、绑定、样式与数据适配、server/core-tools.ts、server/app-tools.ts 的选区参数和工具描述、workbench/tests/、workbench/package.json、workbench/core/component-resources.ts 和 workbench/scripts/entries/、workbench/scripts/build-host.ts 的本地按需资源注册与组件样式打包，维持现有体积上限、.github/workflows/workbench.yml。新增示例与生成脚本可在 workbench/examples/。不新增依赖。

## 验收

1. 通过原生工具写入和读回，验证来源边界、同名不同对象、缺失值、循环关系和无效配置。不同项目不改渲染代码。
2. 正式工作台验证创建、展开和合拢、切换与并排联动、修改与撤销、重开、导出导入、减少动效、接管及回到原件。自动化和实物测试分开记录。
3. 运行两项文档检查及 workbench 内的 format:check、typecheck、test、build、test:blank、test:lens。
