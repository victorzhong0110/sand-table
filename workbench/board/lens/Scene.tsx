import {
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  clamp,
  compileMarks,
  trace,
  type Datum,
  type Scene,
  type LensConfig,
} from "./model.ts";
import { useCamera } from "./use-camera.ts";
import { Icon } from "../Icon.tsx";
import { H, W, layout, flowRanks, type Place } from "./geometry.ts";

export const num = (n?: number) =>
  n === undefined
    ? "—"
    : n.toLocaleString("zh-CN", { maximumFractionDigits: 3 });
import { labels, short } from "./labels.ts";
type Drag = {
  id: number;
  x: number;
  y: number;
  start: LensConfig;
  bar?: Place;
  position?: Place;
  moving: boolean;
  latest?: LensConfig;
  value?: number;
};
const attr = (n: Datum) => (n.row === undefined ? {} : { "data-row": n.row });
export function SceneView({
  s,
  c,
  engine,
  selected,
  select,
  pin,
  busy,
  incoming,
  update,
  propose,
}: {
  s: Scene;
  c: LensConfig;
  engine?: typeof import("@dagrejs/dagre");
  selected?: Datum;
  select: (id?: string) => void;
  incoming: boolean;
  pin: (n: Datum, point?: { x: number; y: number }) => void;
  busy: boolean;
  update: (config: LensConfig, save?: boolean) => void;
  propose: (n: Datum, value: number) => void;
}) {
  const mode = c.layout ?? "structure";
  const ranks = useMemo(
    () => (mode === "path" ? flowRanks(engine, s) : undefined),
    [mode, engine, s],
  );
  const drawing = useMemo(() => layout(s, c, ranks), [s, c, ranks]);
  const [moving, setMoving] = useState<Place>();
  const places = moving
    ? drawing.places.map((p) => (p.node.id === moving.node.id ? moving : p))
    : drawing.places;
  const customLayout = mode === "free";
  const positional = customLayout || mode === "path";
  const ref = useRef<SVGSVGElement>(null);
  const camera = useCamera(ref, mode);
  const id = "route" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const drag = useRef<Drag | null>(null);
  const prior = useRef<{ mode: string; transforms: Map<string, string> }>(
    undefined,
  );
  const animations = useRef<Animation[]>([]);
  function cancelMotion() {
    for (const a of animations.current) a.cancel();
    animations.current = [];
  }
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const previous = prior.current;
    const transforms = new Map<string, string>();
    const changed = previous && previous.mode !== mode;
    if (changed) cancelMotion();
    const animate =
      changed &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
      !el.closest(".reduce-motion");
    for (const group of el.querySelectorAll<SVGGElement>("[data-lens-key]")) {
      const key = group.getAttribute("data-lens-key")!;
      const transform = group.style.transform;
      transforms.set(key, transform);
      const from = previous?.transforms.get(key);
      if (animate && from && from !== transform)
        animations.current.push(
          group.animate([{ transform: from }, { transform }], {
            duration: 320,
            easing: "cubic-bezier(.2,.72,.28,1)",
          }),
        );
    }
    prior.current = { mode, transforms };
  }, [drawing, mode]);
  useEffect(() => cancelMotion, []);
  const [preview, setPreview] = useState<{ node: Datum; value: number } | null>(
    null,
  );
  const [hover, setHover] = useState<string>();
  const at = new Map(places.map((p) => [p.node.id, p]));
  const active = selected ?? at.get(hover ?? "")?.node;
  const reach =
    active && mode === "path" ? trace(s.edges, active.id, incoming) : undefined;
  const custom = useMemo(() => {
    const labels = new Map<
      string,
      ReturnType<ReturnType<typeof compileMarks>[number]>[]
    >();
    let error = "";
    try {
      const marks = compileMarks(c.marks ?? []);
      for (const n of s.nodes)
        try {
          labels.set(
            n.id,
            marks.map((f) => f(n)),
          );
        } catch {
          error = "部分图元的字段或数值无效";
        }
    } catch {
      error = "图元公式有误，已保留基础形状";
    }
    return { labels, error };
  }, [c.marks, s.nodes]);
  const compact = places.length > 13;
  const bar = mode === "bars";
  const ring = mode === "structure";
  const unit = c.unit ?? "";
  const dragScale = (e: ReactPointerEvent) => {
    const m = ref.current?.getScreenCTM();
    return m
      ? new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
      : new DOMPoint(0, 0);
  };
  const stop = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.bar && !d.position && d.moving) update(d.start);
    setMoving(undefined);
    setPreview(null);
  };
  useEffect(
    () => () => {
      drag.current = null;
    },
    [mode],
  );
  function start(e: ReactPointerEvent, bar?: Place, position?: Place) {
    if (e.button !== 0 || !e.isPrimary || drag.current || busy) return;
    e.stopPropagation();
    const p = dragScale(e);
    drag.current = {
      id: e.pointerId,
      x: p.x,
      y: p.y,
      start: c,
      bar,
      position,
      moving: false,
    };
    ref.current?.setPointerCapture(e.pointerId);
  }
  const edges = positional ? s.edges : [];
  function edgePath(a: Place, b: Place, both: boolean) {
    const { x, y } = a;
    if (a === b) return `M${x - 5} ${y - a.r}c-28 -40 38 -40 10 0`;
    const dx = b.x - x,
      dy = b.y - y,
      d = Math.hypot(dx, dy) || 1;
    const u = dx / d,
      v = dy / d;
    const endX = b.x - (b.r + 5) * u,
      endY = b.y - (b.r + 5) * v;
    if (dx > 66 && !both && Math.abs(dy) > 8) {
      const center = (x + b.x) / 2;
      return `M${x + a.r} ${y} C${center} ${y} ${center} ${b.y} ${b.x - b.r - 4} ${b.y}`;
    }
    const bend = both ? 22 : Math.abs(dx) < 12 ? 34 : 0;
    return `M${x + a.r * u} ${y + a.r * v} Q${(x + b.x) / 2 - bend * v} ${(y + b.y) / 2 + bend * u} ${endX} ${endY}`;
  }
  const lettering =
    positional || mode === "plot"
      ? labels(
          places,
          compact ? active?.id : undefined,
          mode === "path" ? 9 : 11,
        )
      : undefined;
  const paired = new Set(
    edges.map((e) => JSON.stringify([e.targetId, e.sourceId])),
  );
  return (
    <div className="lens-figure">
      <svg
        ref={ref}
        viewBox={camera.viewBox}
        data-mode={mode}
        role="group"
        aria-label="可操作的视角"
        onPointerDownCapture={(e) => {
          cancelMotion();
          if (!drag.current) camera.start(e);
        }}
        onPointerDown={(e) => {
          if (mode === "space") start(e);
          else if (e.target === e.currentTarget) select();
        }}
        onPointerMove={(e) => {
          if (camera.move(e)) return;
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          const p = dragScale(e),
            dx = p.x - d.x,
            dy = p.y - d.y;
          if (Math.hypot(dx, dy) < 2 && !d.moving) return;
          d.moving = true;
          if (d.position) {
            setMoving({
              ...d.position,
              x: clamp(d.position.x + dx, 14, W - 14),
              y: clamp(d.position.y + dy, 14, H - 14),
            });
          } else if (d.bar?.bar) {
            const value = (d.bar.node.amount ?? 0) + dx / d.bar.bar.step;
            if (Number.isFinite(value * 100)) {
              d.value = Math.round(value * 100) / 100;
              setPreview({ node: d.bar.node, value: d.value });
            }
          } else
            update(
              (d.latest = {
                ...d.start,
                yaw: ((d.start.yaw ?? -31) + dx * 0.6) % 360,
                pitch: clamp((d.start.pitch ?? 24) + dy * 0.45, -85, 85),
              }),
            );
        }}
        onPointerCancel={(e) => {
          camera.end(e, true);
          stop();
        }}
        onLostPointerCapture={(e) => {
          camera.end(e, true);
          stop();
        }}
        onPointerUp={(e) => {
          camera.end(e);
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          drag.current = null;
          if (d.position) {
            select(d.position.node.id);
            if (d.moving) {
              const p = dragScale(e);
              pin(d.position.node, {
                x: clamp(d.position.x + p.x - d.x, 14, W - 14),
                y: clamp(d.position.y + p.y - d.y, 14, H - 14),
              });
            }
            setMoving(undefined);
          } else if (d.bar) {
            select(d.bar.node.id);
            if (d.moving && d.value !== undefined) propose(d.bar.node, d.value);
          } else if (!d.moving) {
            const key = document
              .elementFromPoint(e.clientX, e.clientY)
              ?.closest("[data-lens-key]")
              ?.getAttribute("data-lens-key");
            select(key ?? undefined);
          } else update(d.latest ?? c, true);
          setPreview(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            stop();
            select();
          }
        }}
      >
        <defs>
          <marker
            id={id}
            orient="auto"
            viewBox="0 0 8 8"
            refX={7}
            refY={4}
            markerWidth={6}
            markerHeight={6}
          >
            <path d="M0 0 8 4 0 8 2 4Z" fill="currentColor" />
          </marker>
        </defs>
        {ring && (
          <g className="lens-ring">
            <text x={W / 2} y={H / 2 + 1}>
              {active ? short(active.label, 6) : places.length}
            </text>
            <text x={W / 2} y={H / 2 + 20}>
              {active
                ? active.amount === undefined
                  ? short(active.category, 8)
                  : num(active.amount) + unit
                : "项内容"}
            </text>
          </g>
        )}
        {drawing.axis && (
          <g className="lens-axis">
            <path d="M26 16V236H514" />
            <text x={32} y={18}>
              {drawing.axis.y}
            </text>
            <text x={504} textAnchor="end" y={254}>
              {drawing.axis.x}
            </text>
          </g>
        )}
        {bar && (
          <path d={`M${drawing.zero} 6 V256`} className="lens-baseline" />
        )}
        {edges.map((e) => {
          const a = at.get(e.sourceId),
            b = at.get(e.targetId);
          if (!a || !b) return null;
          const lit = reach?.lines.has(e.id);
          const label = e.label ?? (lit ? e.title : undefined);
          const tag =
            label &&
            (lit || (!reach && edges.length <= 10)) &&
            Math.hypot(b.x - a.x, b.y - a.y) > 70
              ? lettering?.edge(a, b, label)
              : undefined;
          return (
            <g
              key={e.id}
              className={lit ? "lens-traced" : ""}
              opacity={reach && !lit ? 0.1 : 1}
            >
              <path
                data-link={e.kind}
                d={edgePath(
                  a,
                  b,
                  paired.has(JSON.stringify([e.sourceId, e.targetId])),
                )}
                fill="none"
                stroke="currentColor"
                strokeWidth={lit ? 2.6 : 1.35}
                strokeDasharray={e.status === "inferred" ? "4 4" : undefined}
                markerEnd={`url(#${id})`}
              >
                <title>
                  {a.node.label} → {b.node.label} · {e.label ?? e.title}
                  {e.status === "inferred" ? "（推测）" : ""}
                </title>
              </path>
              {tag && (
                <text
                  className="lens-edge-name"
                  x={tag.x}
                  y={tag.y}
                  textAnchor="middle"
                >
                  {tag.text}
                </text>
              )}
            </g>
          );
        })}
        {places.map((p) => {
          const n = p.node,
            key = n.id,
            isActive = active?.id === key,
            matched = selected?.id === key,
            tag = p.label;
          const muted = active && (reach ? !reach.found.has(key) : !isActive);
          const title = lettering?.names.get(key);
          const marks = custom.labels.get(key);
          const amount = preview?.node.id === key ? preview.value : n.amount;
          const w =
            p.bar && preview?.node.id === key
              ? clamp(preview.value * p.bar.step, -400, 400)
              : (p.bar?.w ?? 0);
          const end = p.callout;
          const side = end && end.x < W / 2 ? -1 : 1;
          const trans = tag ? { x: p.x + tag.x, y: p.y + tag.y } : p;
          const shift = tag ? `translate(${-tag.x} ${-tag.y})` : undefined;
          const ink = n.paint;
          const icon = positional
            ? n.source.observation?.attributes.icon
            : undefined;
          return (
            <g
              key={key}
              role="button"
              aria-label={n.label}
              aria-pressed={matched}
              tabIndex={0}
              data-lens-key={key}
              data-source={n.source.id}
              {...attr(n)}
              data-highlight={isActive || undefined}
              className="lens-item"
              style={{
                transform: `translate(${trans.x}px,${trans.y}px)`,
                opacity: muted ? (mode === "space" ? 0.39 : 0.52) : 1,
              }}
              onPointerDown={
                positional ? (e) => start(e, undefined, p) : undefined
              }
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse" && !drag.current) setHover(key);
              }}
              onPointerLeave={() => setHover(undefined)}
              onClick={(e) => {
                e.stopPropagation();
                if (mode !== "space" && !p.bar?.step) select(key);
              }}
              onKeyDown={(e) => {
                const direction = (
                  {
                    ArrowLeft: [-1, 0],
                    ArrowRight: [1, 0],
                    ArrowDown: [0, 1],
                    ArrowUp: [0, -1],
                  } as Record<string, number[]>
                )[e.key];
                if (direction && !busy) {
                  const [dx, dy] = direction,
                    step = e.shiftKey ? 10 : 2;
                  e.preventDefault();
                  if (positional)
                    pin(n, {
                      x: clamp(p.x + dx * step, 14, W - 14),
                      y: clamp(p.y + dy * step, 14, H - 14),
                    });
                  if (mode === "space")
                    update(
                      {
                        ...c,
                        yaw: ((c.yaw ?? -31) + dx * step) % 360,
                        pitch: clamp((c.pitch ?? 24) + dy * step, -85, 85),
                      },
                      true,
                    );
                  if (bar && n.editable && n.amount !== undefined)
                    propose(n, n.amount + (dx - dy) * (e.shiftKey ? 10 : 1));
                  return;
                }
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation();
                  e.preventDefault();
                  select(key);
                }
              }}
            >
              <title>
                {[
                  n.label,
                  n.category,
                  n.amount !== undefined ? num(n.amount) + unit : "",
                  n.source.source?.basis,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </title>
              {p.band && (
                <path d={p.band} transform={shift} fill={ink} opacity={0.58} />
              )}
              {p.faces ? (
                p.faces.map((face, i) => (
                  <g key={i}>
                    <polygon
                      fill={ink}
                      points={face.points}
                      stroke={matched ? "currentColor" : "#ffffffb5"}
                      strokeWidth={matched ? 1.8 : 0.7}
                    />
                    <polygon
                      fill={face.light < 0 ? "black" : "white"}
                      opacity={Math.abs(face.light)}
                      points={face.points}
                    />
                  </g>
                ))
              ) : p.sector ? (
                <path
                  d={p.sector}
                  transform={shift}
                  fill={ink}
                  stroke={matched ? "currentColor" : "none"}
                  strokeWidth={2}
                />
              ) : p.bar ? (
                <g
                  transform={`translate(${-p.x} 0)`}
                  onClick={() => select(key)}
                >
                  <rect
                    width={W}
                    height={H / places.length}
                    y={-H / places.length / 2}
                    fill="transparent"
                  />
                  <rect
                    height={p.bar.h}
                    x={p.bar.start + Math.min(0, w)}
                    y={-p.bar.h / 2}
                    width={Math.abs(w)}
                    rx={Math.min(p.bar.h / 2, 5)}
                    fill={ink}
                  />
                  {(!compact || isActive) && (
                    <>
                      <text x={2} y={4}>
                        {short(n.label, 8)}
                      </text>
                      <text x={W - 4} textAnchor="end" y={4} fontWeight={600}>
                        {num(amount)}
                        {amount !== undefined && unit}
                      </text>
                    </>
                  )}
                  {n.editable && (!compact || isActive) && (
                    <circle
                      data-adjust={n.editable}
                      r={6}
                      cx={p.bar.start + w}
                      fill="var(--surface,white)"
                      stroke={ink}
                      strokeWidth={2.5}
                      onPointerDown={(e) => start(e, p)}
                    />
                  )}
                </g>
              ) : customLayout && marks?.length ? (
                <circle r={12} fill="transparent" />
              ) : (
                <circle
                  r={p.r}
                  fill={ink}
                  stroke={matched ? "currentColor" : "var(--surface,white)"}
                  strokeWidth={matched ? 3 : 1.5}
                />
              )}
              {typeof icon === "string" && !compact && (
                <g
                  color="white"
                  pointerEvents="none"
                  transform={`translate(${-p.r * 0.74} ${-p.r * 0.74})`}
                >
                  <Icon size={1.48 * p.r} name={icon} />
                </g>
              )}
              {end && (
                <g className="lens-callout">
                  <path
                    d={`M0 0 L${end.x - trans.x - side * 17} ${end.y - trans.y} h${side * 17}`}
                    fill="none"
                    stroke={ink}
                    strokeWidth={matched ? 1.8 : 1}
                    opacity={matched ? 1 : 0.67}
                  />
                  <circle
                    r={2.2}
                    fill={ink}
                    stroke="var(--bg)"
                    strokeWidth={0.8}
                  />
                  <text
                    x={end.x - trans.x + side * 5}
                    y={end.y - trans.y + 4}
                    textAnchor={side === 1 ? "start" : "end"}
                  >
                    {short(n.label, 9)}
                  </text>
                </g>
              )}
              {title && !(customLayout && marks?.length) && (
                <text
                  className="lens-point-name"
                  textAnchor="middle"
                  x={title.x}
                  y={title.y}
                >
                  {title.text}
                </text>
              )}
              <g className="lens-marks">
                {marks?.map((m, i) => {
                  const paint = m.paint ?? ink;
                  if (m.shape === "text")
                    return (
                      <text key={i} x={m.x} y={m.y} style={{ fill: paint }}>
                        {short(m.text, 24)}
                      </text>
                    );
                  if (m.shape === "circle")
                    return (
                      <circle
                        key={i}
                        fill={paint}
                        cx={m.x}
                        cy={m.y}
                        r={Math.abs(m.w)}
                      />
                    );
                  if (m.shape === "line")
                    return (
                      <line
                        key={i}
                        stroke={paint}
                        x1={m.x}
                        x2={m.x + m.w}
                        y1={m.y}
                        y2={m.y + m.h}
                        strokeWidth={2}
                      />
                    );
                  return (
                    <rect
                      key={i}
                      x={m.x}
                      y={m.y}
                      width={Math.abs(m.w)}
                      height={Math.abs(m.h)}
                      fill={paint}
                    />
                  );
                })}
              </g>
            </g>
          );
        })}
      </svg>
      <div
        className="lens-zoom"
        data-magnified={camera.zoom !== 1 || undefined}
      >
        <button
          aria-label="缩小视角"
          disabled={camera.zoom === 1}
          onClick={() => camera.scale(1 / 1.5)}
        >
          −
        </button>
        <button
          aria-label="显示全部"
          title="按住 Shift 拖动平移"
          onClick={camera.reset}
        >
          {Math.round(100 * camera.zoom)}%
        </button>
        <button
          aria-label="放大视角"
          disabled={camera.zoom >= 8}
          onClick={() => {
            const p = selected && at.get(selected.id);
            camera.scale(
              1.5,
              p
                ? { x: p.x + (p.label?.x ?? 0), y: p.y + (p.label?.y ?? 0) }
                : undefined,
              !!p,
            );
          }}
        >
          +
        </button>
      </div>
      {(custom.error || drawing.message) && (
        <span className="lens-caption">{custom.error || drawing.message}</span>
      )}
    </div>
  );
}
