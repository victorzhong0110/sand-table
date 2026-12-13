import type { JsonSchema, TypeSpec } from "../../kernel/index.ts";

const hint = (label: string, widget = "text") => ({
  "x-sand-label": label,
  "x-sand-widget": widget,
});
const field = (name: string): JsonSchema => ({
  type: "string",
  minLength: 1,
  maxLength: 128,
  ...hint(name),
});
const scalar = (
  label: string,
  minimum: number,
  maximum: number,
): JsonSchema => ({
  type: "number",
  minimum,
  maximum,
  ...hint(label, "number"),
});
const labels = {
  structure: "组成",
  path: "走向",
  bars: "数值",
  plot: "分布",
  space: "空间",
  free: "自由",
};
const mapping = {
  label: "名称字段",
  group: "分组字段",
  value: "数值字段",
  color: "颜色分组",
  x: "横坐标字段",
  y: "纵坐标字段",
  z: "深度坐标字段",
  width: "宽度字段",
  height: "高度字段",
  depth: "厚度字段",
  relation: "只看此关系",
  unit: "数值单位",
};
const coordinate = (name: string): JsonSchema => ({
  anyOf: [
    { type: "number", minimum: -1000, maximum: 1000 },
    { type: "string", maxLength: 256, minLength: 1 },
  ],
  ...hint(name + "或公式"),
});
const glyph: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["shape"],
  properties: {
    shape: {
      type: "string",
      enum: ["circle", "rect", "line", "text"],
      ...hint("图元", "enum"),
    },
    x: coordinate("水平位置"),
    y: coordinate("垂直位置"),
    w: coordinate("宽度或半径"),
    h: coordinate("高度"),
    field: field("显示字段"),
    paint: {
      type: "string",
      pattern: "^#[0-9a-fA-F]{6}$",
      ...hint("颜色", "color"),
    },
  },
};
export const lens: TypeSpec = {
  type: "base.lens",
  title: "视角",
  description:
    "同一批对象或表格行的多种看法。用 base.observes 从视角指向来源。选择 layout 和字段，可在 marks 中以图元和 [字段键] 公式组合外观。free 允许自定义位置与绘制。观察关系的 attributes 可存 group、paint、order、pins。",
  icon: "graph",
  version: 1,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      layout: {
        type: "string",
        enum: Object.keys(labels),
        ...hint("观察方式", "enum"),
        "x-sand-enum-labels": labels,
        "x-sand-default": "structure",
      },
      ...Object.fromEntries(
        Object.entries(mapping).map(([k, t]) => [k, field(t)]),
      ),
      rows: { type: "boolean", ...hint("逐行观察表格", "boolean") },
      spread: scalar("拆开程度", 0, 1),
      yaw: scalar("水平转角", -360, 360),
      pitch: scalar("俯仰角", -85, 85),
      formula: {
        type: "string",
        minLength: 1,
        maxLength: 512,
        ...hint("计算数值的公式"),
      },
      marks: {
        type: "array",
        maxItems: 16,
        items: glyph,
        ...hint("叠加图元", "list"),
        "x-sand-hidden": true,
      },
    },
  },
  display: {
    material: "screen",
    defaultSize: { width: 560, height: 412 },
    view: "lens",
    summary: ["layout", "value", "group"],
  },
  relationSlots: [
    {
      key: "subjects",
      label: "观察对象",
      kind: "base.observes",
      direction: "out",
      many: true,
    },
  ],
};
