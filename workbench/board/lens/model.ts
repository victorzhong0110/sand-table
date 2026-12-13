import type {
  BindingItem,
  BindingsResult,
  GraphEdge,
  Command,
} from "../../kernel/index.ts";
import { tableOf, type Cell } from "../data/table-model.ts";
import { tableViewOf, deriveTable } from "../data/derive-table.ts";
import { connectedFilters } from "../data/use-table-source.ts";
import { compileFormula } from "../data/formula.ts";

export const modes = {
  structure: "组成",
  path: "走向",
  bars: "数值",
  plot: "分布",
  space: "空间",
  free: "自由",
};
export type Mode = keyof typeof modes;
export type Mark = {
  shape: "circle" | "line" | "rect" | "text";
  x?: string | number;
  y?: string | number;
  w?: string | number;
  h?: string | number;
  field?: string;
  paint?: string;
};
export type LensConfig = {
  layout?: Mode;
  label?: string;
  group?: string;
  value?: string;
  color?: string;
  x?: string;
  y?: string;
  z?: string;
  width?: string;
  height?: string;
  depth?: string;
  relation?: string;
  unit?: string;
  formula?: string;
  rows?: boolean;
  marks?: Mark[];
  spread?: number;
  yaw?: number;
  pitch?: number;
};
export type Datum = {
  id: string;
  source: BindingItem;
  row?: string;
  fields: Record<string, unknown>;
  label: string;
  category: string;
  groupId: string;
  paint: string;
  amount?: number;
  editable?: string;
};
export const clamp = (v: number, a: number, b: number) =>
  Math.max(a, Math.min(v, b));
const palette = [
  "#2a827b",
  "#d48b45",
  "#6279ba",
  "#cf6969",
  "#9673b2",
  "#638e47",
  "#3598ba",
  "#ac6b4e",
];
export function colorOf(key: string) {
  let v = 0;
  for (const c of key) v = (Math.imul(31, v) + c.charCodeAt(0)) >>> 0;
  return palette[v % palette.length];
}
export function read(fields: Record<string, unknown>, key?: string): Cell {
  const raw = key && Object.hasOwn(fields, key) ? fields[key] : null;
  return typeof raw === "string" ||
    typeof raw === "boolean" ||
    (typeof raw === "number" && Number.isFinite(raw))
    ? raw
    : null;
}
export function numberAt(o: Datum, key?: string) {
  const n = read(o.fields, key);
  return typeof n === "number" ? n : undefined;
}
export function compileMarks(marks: Mark[]) {
  const coordinate = (v: string | number | undefined, def: number) => {
    if (typeof v !== "string") return () => v ?? def;
    const expr = compileFormula(v);
    return (o: Datum) => {
      const n = expr.run((key) =>
        key === "$value" ? (o.amount ?? null) : read(o.fields, key),
      );
      if (typeof n !== "number" || !Number.isFinite(n))
        throw Error("图元坐标需要数字。");
      return clamp(n, -1000, 1000);
    };
  };
  return marks.map((m) => {
    const x = coordinate(m.x, 0),
      y = coordinate(m.y, 0),
      w = coordinate(m.w, 6),
      h = coordinate(m.h, 6);
    return (o: Datum) => ({
      ...m,
      x: x(o),
      y: y(o),
      w: w(o),
      h: h(o),
      text: m.field ? String(read(o.fields, m.field) ?? "") : o.label,
    });
  });
}
export function sceneOf(result: BindingsResult, c: LensConfig) {
  const warnings = new Set<string>(),
    fields = new Map<string, string>(),
    numeric = new Set<string>();
  const nodes: Datum[] = [],
    ids = new Set<string>();
  if (result.nextCursor || result.links?.truncated)
    warnings.add("只展示当前读取范围，请缩小观察范围。");
  let calculate: ReturnType<typeof compileFormula> | undefined;
  try {
    if (c.formula) calculate = compileFormula(c.formula);
  } catch (e) {
    warnings.add(String(e));
  }
  const links = result.links?.edges ?? [];
  const owners = new Map<string, Set<string>>();
  for (const link of links)
    if (link.kind === "base.belongs_to" && link.status === "confirmed") {
      const set = owners.get(link.sourceId) ?? new Set<string>();
      set.add(link.targetId);
      owners.set(link.sourceId, set);
    }
  const titles = new Map(result.items.map((o) => [o.id, o.title]));
  const byField = (key: string, name: string, n: boolean) => {
    if (!fields.has(key)) fields.set(key, name);
    if (n) numeric.add(key);
  };
  let autoValue: string | undefined;
  const push = (
    source: BindingItem,
    data: Record<string, unknown>,
    label: string,
    row?: string,
    editableCols?: Set<string>,
  ) => {
    if (nodes.length >= 200) {
      warnings.add("超过 200 项，请筛选来源。");
      return;
    }
    const id = row === undefined ? source.id : JSON.stringify([source.id, row]);
    if (ids.has(id)) {
      warnings.add("发现重复标识，请检查来源。");
      return;
    }
    ids.add(id);
    const owner = owners.get(source.id);
    const parent = owner?.size === 1 ? titles.get([...owner][0]) : undefined;
    const hints = source.observation?.attributes ?? {};
    const group =
      read(data, c.group) ?? (c.group ? "未分组" : read(hints, "group"));
    const category = String(group ?? parent ?? source.type);
    const groupId =
      group != null
        ? "field:" + category
        : parent && owner
          ? "owner:" + [...owner][0]
          : "type:" + source.type;
    const color = read(data, c.color) ?? read(hints, "paint");
    const paint =
      typeof color === "string" && /^#[a-f0-9]{6}$/i.test(color)
        ? color
        : colorOf(String(color ?? (group == null && !parent ? id : groupId)));
    const key = c.value ?? autoValue;
    const raw = read(data, key);
    const o: Datum = {
      id,
      source,
      row,
      fields: data,
      label: String(
        read(data, c.label) ??
          (row === undefined &&
          typeof hints.alias === "string" &&
          hints.alias.trim()
            ? hints.alias
            : label),
      ),
      category,
      groupId,
      paint,
    };
    if (c.formula) {
      try {
        const n = calculate?.run((k) => read(data, k));
        if (typeof n === "number" && Number.isFinite(n)) o.amount = n;
        else if (calculate) warnings.add("部分计算没有得到数字。");
      } catch {
        warnings.add("有算式无法计算，请核对字段或数值。");
      }
    } else if (typeof raw === "number") {
      o.amount = raw;
      if (key && editableCols?.has(key) && source.source?.origin !== "derived")
        o.editable = key;
    }
    nodes.push(o);
  };
  const order = (o: BindingItem) => {
    const v = o.observation?.attributes.order;
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
  };
  for (const o of [...result.items].sort((a, b) => order(a) - order(b))) {
    if (o.unavailable || o.migrationError) {
      warnings.add(o.title + " · " + (o.unavailable || o.migrationError));
      continue;
    }
    if (o.type === "base.table" && (c.rows ?? result.items.length === 1)) {
      const src = tableOf(o.data),
        table = deriveTable(src, tableViewOf(o.data), connectedFilters(o));
      const cols = new Set(
        src.columns.filter((f) => f.type === "number").map((f) => f.key),
      );
      for (const f of table.columns)
        byField(f.key, f.label, f.type === "number");
      if (result.items.length === 1)
        autoValue = table.columns.find((f) => f.type === "number")?.key;
      const name = table.columns.find((f) => f.type === "text")?.key;
      for (const e of table.configurationErrors) warnings.add(e);
      if (table.errors.size) warnings.add("部分计算列有错误。");
      for (const r of table.rows)
        push(o, r.cells, String(read(r.cells, name) ?? r.key), r.key, cols);
    } else {
      for (const k of Object.keys(o.data)) {
        const raw = read(o.data, k);
        if (raw !== null) byField(k, k, typeof raw === "number");
      }
      push(o, o.data, o.title);
    }
  }
  const edges = links.filter(
    (e) =>
      ids.has(e.sourceId) &&
      ids.has(e.targetId) &&
      (!c.relation || e.kind === c.relation),
  );
  if (links.length && nodes.some((o) => o.row !== undefined))
    warnings.add("表格间的关系不会自动变成行关系。");
  if (c.value && !c.formula && nodes.some((n) => n.amount === undefined))
    warnings.add("部分数值缺失，已标为未知。");
  if (c.relation && !edges.length) warnings.add("当前范围没有这种关系。");
  return {
    nodes,
    edges,
    warnings: [...warnings],
    fields: [...fields],
    numeric: [...numeric],
    kinds: [...new Map(links.map((v) => [v.kind, v.title]))],
    value: c.value ?? autoValue,
  };
}
export type Scene = ReturnType<typeof sceneOf>;
export function trace(edges: GraphEdge[], root: string, incoming: boolean) {
  const found = new Set([root]),
    lines = new Set<string>();
  for (const id of found) {
    for (const e of edges) {
      if ((incoming ? e.targetId : e.sourceId) !== id) continue;
      found.add(incoming ? e.sourceId : e.targetId);
      lines.add(e.id);
    }
  }
  return { found, lines };
}

export function sourceEdit(
  item: BindingItem,
  version: number,
  rowKey: string,
  column: string,
  value: number,
): Command {
  if (
    item.type !== "base.table" ||
    item.unavailable ||
    item.migrationError ||
    item.version !== version ||
    !Number.isFinite(value)
  )
    throw Error("源表已变化，请重新选择。");
  const { columns, rows } = tableOf(item.data);
  if (
    !columns.some((f) => f.type === "number" && f.key === column) ||
    rows.filter((r) => r.key === rowKey).length !== 1
  )
    throw Error("只能调整源表的一个数值，计算列请改输入。");
  return {
    op: "object.update",
    id: item.id,
    expectedVersion: version,
    set: {
      rows: rows.map((r) =>
        r.key === rowKey ? { ...r, cells: { ...r.cells, [column]: value } } : r,
      ),
    },
  };
}
export function makeLens(
  boardId: string,
  x: number,
  y: number,
  sources: {
    id: string;
    version?: number;
    observation?: BindingItem["observation"];
  }[],
  title: string,
  data: LensConfig,
  parentId?: string | null,
): Command[] {
  if (sources.length > 198)
    throw Error("新建视角一次最多绑定 198 个对象，请缩小选区。");
  return [
    {
      op: "object.create",
      ref: "lens",
      type: "base.lens",
      title: title.slice(0, 200),
      data,
    },
    {
      op: "presentation.create",
      boardId,
      objectId: "@lens",
      x,
      y,
      width: 560,
      height: 412,
      ...(parentId ? { parentId } : {}),
    },
    ...sources.map(({ id, version, observation }) => ({
      ...(observation ? { attributes: observation.attributes } : {}),
      op: "relation.create" as const,
      kind: "base.observes",
      sourceId: "@lens",
      targetId: id,
      expectedTargetVersion: version,
    })),
  ];
}
type Pin = { x: number; y: number; row?: string; mode: "path" | "free" };
function samePin(pin: unknown, mode: string, row?: string): pin is Pin {
  if (!pin || typeof pin !== "object") return false;
  const p = pin as Partial<Pin>;
  return (
    p.mode === mode &&
    p.row === row &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.y)
  );
}
export function positionOf(node: Datum, mode: string): Pin | undefined {
  const pins = node.source.observation?.attributes.pins;
  return Array.isArray(pins)
    ? pins.find((p) => samePin(p, mode, node.row))
    : undefined;
}
export function pinCommand(
  item: BindingItem,
  version: number,
  row: string | undefined,
  mode: "free" | "path",
  point?: { x: number; y: number },
): Command {
  const observation = item.observation;
  if (
    !observation ||
    item.unavailable ||
    item.migrationError ||
    observation.version !== version
  )
    throw Error("观察关系已变化或重复，请检查来源。");
  const a = observation.attributes;
  if (a.pins !== undefined && !Array.isArray(a.pins))
    throw Error("观察关系里的位置格式无效。");
  const pins = (a.pins ?? []).filter((p) => !samePin(p, mode, row));
  if (point) {
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      pins.length >= 400
    )
      throw Error("无法保存位置，请先清理旧位置。");
    pins.push({
      mode,
      row,
      x: Math.round(point.x * 10) / 10,
      y: Math.round(point.y * 10) / 10,
    });
  }
  return {
    op: "relation.update",
    id: observation.id,
    expectedVersion: version,
    attributes: { ...a, pins },
  };
}
