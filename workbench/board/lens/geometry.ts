import type { GraphEdge } from "../../kernel/index.ts";
import {
  clamp,
  numberAt,
  positionOf,
  type Datum,
  type LensConfig,
  type Scene,
} from "./model.ts";
export const W = 528,
  H = 262;
export type Point = { x: number; y: number };
type Vec = { x: number; y: number; z: number };
export type Face = { points: string; light: number };
export type Place = Point & {
  node: Datum;
  r: number;
  order?: number;
  faces?: Face[];
  sector?: string;
  label?: Point;
  band?: string;
  callout?: Point;
  bar?: { start: number; w: number; step: number; h: number };
};
export type Drawing = {
  places: Place[];
  message?: string;
  zero?: number;
  axis?: { x: string; y: string };
};
const pair = (x: number, y: number) => ({ x, y });
const polar = (angle: number, r: number) =>
  pair(Math.cos(angle) * r, Math.sin(angle) * r);
const around = (a: number, b: number, inner: number, outer: number) => {
  const part = (ang: number, r: number) => {
    const p = polar(ang, r);
    return `${p.x},${p.y}`;
  };
  const big = b - a > Math.PI ? 1 : 0;
  return `M${part(a, outer)} A${outer},${outer} 0 ${big} 1 ${part(b, outer)} L${part(b, inner)} A${inner},${inner} 0 ${big} 0 ${part(a, inner)} Z`;
};

// Keep callouts on their own side in vertical order, independently of 3D painter order.
function callouts(places: Place[]): Drawing {
  if (places.length > 14) return { places };
  for (const side of [-1, 1]) {
    const items = places
      .filter((p) => (p.x + (p.label?.x ?? 0) < W / 2 ? -1 : 1) === side)
      .sort((a, b) => a.y + (a.label?.y ?? 0) - (b.y + (b.label?.y ?? 0)));
    let y = 0;
    const interval = Math.min(22, 216 / Math.max(1, items.length - 1));
    items.forEach((p, i) => {
      y = clamp(
        p.y + (p.label?.y ?? 0) * 1.5,
        i ? y + interval : 16,
        236 - interval * (items.length - i - 1),
      );
      p.callout = { x: W / 2 + side * 136, y };
    });
  }
  return { places };
}
function structure(nodes: Datum[], spread: number): Drawing {
  const groups = new Map<string, Datum[]>();
  for (const node of nodes) {
    const group = groups.get(node.groupId) ?? [];
    group.push(node);
    groups.set(node.groupId, group);
  }
  const step = (2 * Math.PI) / nodes.length;
  let index = 0;
  return callouts(
    [...groups.values()].flatMap((group) => {
      const start = step * index - Math.PI / 2,
        end = start + step * group.length,
        mid = (start + end) / 2;
      const grouped = groups.size > 1 && group.length > 1;
      const move = polar(mid, grouped ? Math.min(1, spread * 2) * 11 : 0);
      return group.map((node, i) => {
        const a = step * index++ - Math.PI / 2,
          theta = a + step / 2,
          gap = Math.min(0.019, step / 8);
        const d = polar(
          theta,
          grouped ? Math.max(0, spread * 2 - 1) * 14 : spread * 24,
        );
        return {
          node,
          x: W / 2 + move.x + d.x,
          y: H / 2 + move.y + d.y,
          r: 18,
          sector: around(a + gap, a + step - gap, grouped ? 59 : 47, 87),
          ...(grouped
            ? {
                band: around(
                  a + (i === 0 ? gap : 0),
                  a + step - (i === group.length - 1 ? gap : 0),
                  47,
                  56,
                ),
              }
            : {}),
          label: polar(theta, 72),
        };
      });
    }),
  );
}
// The same optional layered layout as the relationship explorer. Keep graph
// construction outside pointer and motion frames. Large graphs use the linear fallback.
export function flowRanks(
  engine: typeof import("@dagrejs/dagre") | undefined,
  s: Scene,
) {
  if (!engine || !s.edges.length || s.nodes.length > 80 || s.edges.length > 180)
    return;
  const graph = new engine.graphlib.Graph({ multigraph: true }).setGraph({
    rankdir: "LR",
    ranker: "longest-path",
    nodesep: 28,
    ranksep: 62,
    edgesep: 12,
  });
  for (const n of s.nodes) graph.setNode(n.id, { width: 82, height: 54 });
  for (const e of s.edges) graph.setEdge(e.sourceId, e.targetId, {}, e.id);
  try {
    engine.layout(graph);
  } catch {
    return;
  }
  const points = s.nodes.map((n) => graph.node(n.id));
  const minX = Math.min(...points.map((p) => p.x)),
    maxX = Math.max(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y)),
    maxY = Math.max(...points.map((p) => p.y));
  if (![minX, maxX, minY, maxY].every(Number.isFinite)) return;
  return points.map((p) => ({
    x: maxX === minX ? 0 : (p.x - minX) / (maxX - minX) - 0.5,
    y: maxY === minY ? 0 : (p.y - minY) / (maxY - minY) - 0.5,
  }));
}
function paths(
  nodes: Datum[],
  edges: GraphEdge[],
  spread: number,
  ranks?: Point[],
): Drawing {
  if (ranks?.length === nodes.length)
    return {
      places: nodes.map((node, i) => ({
        node,
        x: W / 2 + ranks[i].x * (335 + 89 * spread),
        y: H / 2 - 5 + ranks[i].y * (133 + 56 * spread),
        r: nodes.length < 15 ? 13 : 6,
      })),
    };

  const levels = new Map<string, number>(),
    degree = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) degree.set(e.targetId, degree.get(e.targetId)! + 1);
  for (const n of nodes) if (!degree.get(n.id)) levels.set(n.id, 0);
  const pending = new Map<string, number>();
  for (const [id, k] of levels) {
    for (const edge of edges)
      if (edge.sourceId === id) {
        const dst = edge.targetId;
        pending.set(dst, Math.max(k + 1, pending.get(dst) ?? 0));
        degree.set(dst, degree.get(dst)! - 1);
        if (!degree.get(dst)) levels.set(dst, pending.get(dst)!);
      }
  }
  // A cyclic graph has no single topological order. Keep every edge visible.
  if (levels.size !== nodes.length || !edges.length) {
    return {
      places: nodes.map((node, i) => {
        const a = (i * 2 * Math.PI) / nodes.length - Math.PI / 2;
        return {
          node,
          x: W / 2 + Math.cos(a) * (152 + 58 * spread),
          y: H / 2 + Math.sin(a) * (71 + 34 * spread),
          r: 10,
        };
      }),
      message: !edges.length ? "没有可见的直接关系" : "包含循环，沿方向查看",
    };
  }
  const last = Math.max(...levels.values());
  const byLevel = Array.from({ length: last + 1 }, () => [] as Datum[]);
  for (const n of nodes) byLevel[levels.get(n.id)!].push(n);
  return {
    places: byLevel.flatMap((col, level) =>
      col.map((node, i) => ({
        node,
        x: W / 2 + (level / last - 0.5) * (320 + spread * 96),
        y: H / 2 + ((i + 0.5) / col.length - 0.5) * (182 + spread * 65),
        r: clamp(56 / Math.max(last, col.length), 3, 11),
      })),
    ),
  };
}
function bars(nodes: Datum[]): Drawing {
  const numbers = nodes.flatMap((n) =>
    n.amount === undefined ? [] : [n.amount],
  );
  const max = Math.max(...numbers, 0),
    min = Math.min(...numbers, 0);
  const unit = Math.max(max, Math.abs(min), 1);
  const step = 310 / (max / unit - min / unit || 1);
  const start = 116 - (min / unit) * step;
  const band = (H - 14) / nodes.length;
  return {
    zero: start,
    places: nodes.map((node, i) => {
      const w = ((node.amount ?? 0) / unit) * step;
      return {
        node,
        x: start + w,
        y: 7 + band * (i + 0.5),
        r: 6,
        bar: { start, w, step: step / unit, h: clamp(band * 0.39, 1, 19) },
      };
    }),
    message: !numbers.length ? "在映射中选择数值字段或填写公式" : undefined,
  };
}
function plot(s: Scene, c: LensConfig): Drawing {
  const x = c.x ?? s.numeric[0],
    y = c.y ?? s.numeric.find((k) => k !== x);
  const range = (key?: string) => {
    const a = s.nodes.flatMap((n) => numberAt(n, key) ?? []);
    const max = Math.max(...a),
      min = Math.min(...a);
    const d = Math.max(Math.abs(max), Math.abs(min), 1);
    return (v: number) =>
      max === min ? 0.5 : (v / d - min / d) / (max / d - min / d);
  };
  const xScale = range(x),
    yScale = range(y);
  const places = s.nodes.flatMap((node) => {
    const a = numberAt(node, x),
      b = numberAt(node, y);
    return a === undefined || b === undefined
      ? []
      : [{ node, x: 48 + 432 * xScale(a), y: 224 - 192 * yScale(b), r: 9 }];
  });
  const label = (key?: string) => {
    const title = s.fields.find(([k]) => k === key)?.[1] ?? "";
    const values = s.nodes.flatMap((n) => numberAt(n, key) ?? []);
    if (!values.length) return title;
    const fmt = (v: number) =>
      v.toLocaleString("zh-CN", { maximumSignificantDigits: 5 });
    const min = Math.min(...values),
      max = Math.max(...values);
    return title + "  " + fmt(min) + (max === min ? "" : " – " + fmt(max));
  };
  return {
    places,
    axis: { x: label(x), y: label(y) },
    message:
      !x || !y
        ? "在映射中选择两个坐标字段"
        : places.length < s.nodes.length
          ? `${s.nodes.length - places.length} 项缺少坐标`
          : undefined,
  };
}
function rotate(p: Vec, yaw: number, pitch: number): Vec {
  const a = (yaw * Math.PI) / 180,
    b = (pitch * Math.PI) / 180;
  const x = p.x * Math.cos(a) - p.z * Math.sin(a),
    z = p.x * Math.sin(a) + p.z * Math.cos(a);
  return {
    x,
    y: p.y * Math.cos(b) + z * Math.sin(b),
    z: z * Math.cos(b) - p.y * Math.sin(b),
  };
}
const sides = [
  [0, 2, 3, 1],
  [4, 5, 7, 6],
  [0, 4, 6, 2],
  [1, 3, 7, 5],
  [0, 1, 5, 4],
  [2, 6, 7, 3],
];
function space(nodes: Datum[], c: LensConfig, spread: number): Drawing {
  const project = (p: Vec) => rotate(p, c.yaw ?? -31, c.pitch ?? 24);
  const custom = Boolean(c.x || c.y || c.z);
  const dimension = (n: Datum, key: string | undefined, fallback: number) =>
    clamp(numberAt(n, key) ?? fallback, 0.001, 1e6);
  const groups = [...new Set(nodes.map((n) => n.groupId))];
  const stacked = groups.length > 1 && !custom;
  const arranged = nodes.map((node, i) => {
    if (stacked) {
      const peers = nodes.filter((n) => n.groupId === node.groupId);
      const tile = 96 / peers.length;
      return {
        node,
        center: {
          x: (peers.indexOf(node) - (peers.length - 1) / 2) * tile,
          y: (groups.indexOf(node.groupId) - (groups.length - 1) / 2) * 11,
          z: 0,
        },
        w: tile * 0.96,
        h: 10,
        d: 54,
      };
    }
    const center = {
      x: numberAt(node, c.x) ?? 0,
      y:
        numberAt(node, c.y) ?? (custom ? 0 : (i - (nodes.length - 1) / 2) * 10),
      z: numberAt(node, c.z) ?? 0,
    };
    return {
      node,
      center,
      w: dimension(node, c.width, 75),
      h: dimension(node, c.height, 9),
      d: dimension(node, c.depth, 54),
    };
  });
  if (!arranged.length) return { places: [] };
  const mid = (k: keyof Vec) => {
    const values = arranged.map((o) => o.center[k]);
    return Math.min(...values) / 2 + Math.max(...values) / 2;
  };
  const origin = { x: mid("x"), y: mid("y"), z: mid("z") };
  const cap = (v: number) => clamp(v, -1e7, 1e7);
  const cubes = arranged.map(({ node, center, w, h, d }, i) => {
    const offset = custom ? 1 + spread * 1.3 : 1 + spread * 1.85;
    const base = project({
      x:
        cap(center.x - origin.x) *
        (stacked ? 1 + Math.max(0, 2 * spread - 1) * 0.38 : offset),
      y: cap(center.y - origin.y) * offset,
      z: cap(center.z - origin.z) * offset,
    });
    const corners = Array.from({ length: 8 }, (_, k) =>
      project({
        x: (k & 1 ? 0.5 : -0.5) * w,
        y: (k & 2 ? 0.5 : -0.5) * h,
        z: (k & 4 ? 0.5 : -0.5) * d,
      }),
    );
    return { node, base, corners, i };
  });
  const vertices = cubes.flatMap((c) =>
    c.corners.map((p) => pair(p.x + c.base.x, p.y + c.base.y)),
  );
  const width = Math.max(...vertices.map((p) => Math.abs(p.x))),
    height = Math.max(...vertices.map((p) => Math.abs(p.y)));
  const scale = Math.min(
    (nodes.length <= 14 ? 120 : 184) / Math.max(width, 0.001),
    119 / Math.max(height, 0.001),
  );
  const places = cubes
    .map(({ node, base, corners }) => {
      const faces = sides.flatMap((side, i) => {
        if (side.reduce((v, j) => v + corners[j].z, 0) <= 1e-10) return [];
        return [
          {
            points: side
              .map((j) => `${corners[j].x * scale},${corners[j].y * scale}`)
              .join(" "),
            light: [0.09, 0, -0.16, -0.21, 0.32, -0.26][i],
          },
        ];
      });
      return {
        node,
        x: W / 2 + base.x * scale,
        y: H / 2 + base.y * scale,
        order: base.z,
        r: 8,
        faces,
      };
    })
    .sort((a, b) => a.order - b.order);
  const missing = nodes.some(
    (n) =>
      [c.x, c.y, c.z].some((k) => k && numberAt(n, k) === undefined) ||
      [c.width, c.height, c.depth].some((k) => k && (numberAt(n, k) ?? 0) <= 0),
  );
  return {
    ...callouts(places),
    message: missing
      ? "部分坐标或尺寸缺失，使用示意值"
      : custom
        ? "尺寸示意 · 拖动旋转"
        : "分层示意 · 拖动旋转",
  };
}
export function layout(s: Scene, c: LensConfig, ranks?: Point[]): Drawing {
  const spread = c.spread ?? 0.24;
  if (!s.nodes.length) return { places: [] };
  switch (c.layout) {
    case "free":
    case "path": {
      const cols = Math.min(
          s.nodes.length,
          Math.round(Math.sqrt(s.nodes.length * 1.7)),
        ),
        rows = Math.ceil(s.nodes.length / cols);
      const result =
        c.layout === "path"
          ? paths(s.nodes, s.edges, spread, ranks)
          : {
              places: s.nodes.map((node, i) => ({
                node,
                x:
                  (((i % cols) + 0.5) * W) /
                  Math.min(cols, s.nodes.length - Math.floor(i / cols) * cols),
                y: ((Math.floor(i / cols) + 0.5) * H) / rows,
                r: 10,
              })),
            };
      return {
        ...result,
        places: result.places.map((p) => {
          const position = positionOf(p.node, c.layout!) ?? p;
          return {
            ...p,
            x: clamp(position.x, 14, W - 14),
            y: clamp(position.y, 14, H - 14),
          };
        }),
      };
    }
    case "space":
      return space(s.nodes, c, spread);
    case "bars":
      return bars(s.nodes);
    case "plot":
      return plot(s, c);
    default:
      return structure(s.nodes, spread);
  }
}
