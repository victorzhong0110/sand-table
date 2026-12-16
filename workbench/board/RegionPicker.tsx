import { lensPreview } from "./runtime/resources.ts";
import { useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";

type Point = { x: number; y: number };
function point(e: PointerEvent<HTMLDivElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return {
    x: clamp((e.clientX - r.left) / r.width),
    y: clamp((e.clientY - r.top) / r.height),
  };
}
function bounds(a: Point, b: Point) {
  return {
    left: Math.min(a.x, b.x),
    right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y),
    bottom: Math.max(a.y, b.y),
  };
}
type Box = ReturnType<typeof bounds>;
export function RegionPicker({
  id,
  revision,
  saved,
  select,
}: {
  id: string;
  revision: number;
  saved?: Box;
  select: (region?: Box & { revision: number }) => void;
}) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [preview, setPreview] = useState<ReturnType<typeof lensPreview>>();
  const [start, setStart] = useState<Point>();
  const [box, setBox] = useState<Box>();

  function move(e: PointerEvent<HTMLDivElement>) {
    if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const b = bounds(start, point(e));
    setBox(b);
    if (e.type === "pointerup") {
      setStart(undefined);
      if (b.left < b.right && b.top < b.bottom) save(b);
    }
  }
  function cancel() {
    setNode(null);
    setStart(undefined);
    setBox(undefined);
  }
  function save(region?: Box) {
    setPreview(
      region && node ? lensPreview(node, region, revision) : undefined,
    );
    cancel();
    select(region && { ...region, revision });
  }
  return (
    <>
      <button
        onClick={(e) => {
          if (node) return cancel();
          const target = e.currentTarget
            .closest(".studio-stage")
            ?.querySelector<HTMLElement>(
              '.react-flow__node[data-id="' + CSS.escape(id) + '"]',
            );
          setNode(target ?? null);
        }}
      >
        {node ? "取消框选" : "框选给 AI"}
      </button>
      {saved && !node && preview?.render(saved)}
      {saved && !node && <button onClick={() => save()}>清除区域</button>}
      {node &&
        createPortal(
          <div
            className="region-picker nodrag nopan nowheel"
            tabIndex={-1}
            ref={(el) => el?.focus()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                cancel();
              }
            }}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              setStart(point(e));
              setBox(undefined);
            }}
            onPointerMove={move}
            onPointerUp={move}
            onPointerCancel={cancel}
          >
            {box && (
              <div
                style={{
                  position: "absolute",
                  border: "2px solid #0078d4",

                  pointerEvents: "none",
                  left: box.left * 100 + "%",
                  top: box.top * 100 + "%",
                  width: (box.right - box.left) * 100 + "%",
                  height: (box.bottom - box.top) * 100 + "%",
                }}
              />
            )}
          </div>,
          node,
        )}
    </>
  );
}
