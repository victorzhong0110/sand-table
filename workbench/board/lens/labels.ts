import { W, H, type Place, type Point } from "./geometry.ts";
import { clamp } from "./model.ts";

type Bounds = Point & { w: number; h: number };
const overlaps = (a: Bounds, b: Bounds) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 3 &&
  Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 3;
const width = (label: string, font: number) =>
  Array.from(label).reduce(
    (n, c) => n + font * (c.charCodeAt(0) < 128 ? 0.61 : 1),
    2,
  );
export function short(s: string, max = 10) {
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : s;
}

// Reserve the subject and its name first. If the relation label cannot be placed,
// the whole text is still available through the link and the source inspector.
export function labels(
  places: Place[],
  focus: string | undefined,
  limit: number,
) {
  const occupied: Bounds[] = places.map((p) => ({
    x: p.x,
    y: p.y,
    w: p.r * 2,
    h: p.r * 2,
  }));
  const names = new Map<string, Point & { text: string }>();
  const free = (bounds: Bounds) =>
    bounds.y > 9 &&
    bounds.y < H - 9 &&
    !occupied.some((other) => overlaps(other, bounds));
  const order = focus
    ? [...places].sort(
        (a, b) => Number(b.node.id === focus) - Number(a.node.id === focus),
      )
    : places;
  for (const p of order) {
    const text = short(p.node.label, limit);
    const w = width(text, 12),
      x = clamp(p.x, 4 + w / 2, W - 4 - w / 2),
      gap = p.r + 11;
    const choices = [
      { x, y: p.y + gap },
      { x, y: p.y - gap },
      { x: p.x + gap + w / 2, y: p.y },
      { x: p.x - gap - w / 2, y: p.y },
    ];
    const box =
      choices
        .map((a) => ({ ...a, w, h: 14 }))
        .find((a) => a.x > a.w / 2 && a.x < W - a.w / 2 && free(a)) ??
      (p.node.id === focus
        ? { x, y: p.y > H / 2 ? p.y - gap : p.y + gap, w, h: 14 }
        : null);
    if (box) {
      occupied.push(box);
      names.set(p.node.id, { x: box.x - p.x, y: box.y - p.y + 4, text });
    }
  }
  function edge(a: Point, b: Point, label: string) {
    const text = short(label, 5),
      w = width(text, 10),
      h = 12;
    for (const t of [0.5, 0.38, 0.62]) {
      const x = a.x * (1 - t) + b.x * t + (Math.abs(a.x - b.x) < 12 ? 22 : 0);
      const y = a.y * (1 - t) + b.y * t;
      for (const dy of [-10, 11, -20, 20]) {
        const box = { x, y: y + dy, w, h };
        if (x < w / 2 || x > W - w / 2 || !free(box)) continue;
        occupied.push(box);
        return { x, y: box.y + 3, text };
      }
    }
  }
  return { names, edge };
}
