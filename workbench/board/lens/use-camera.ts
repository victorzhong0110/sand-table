import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import { W, H, type Point } from "./geometry.ts";
import { clamp, type Mode } from "./model.ts";

const initial = { x: 0, y: 0, zoom: 1 };
function frame(x: number, y: number, zoom: number) {
  return { x: clamp(x, 0, W - W / zoom), y: clamp(y, 0, H - H / zoom), zoom };
}

export function useCamera(svg: RefObject<SVGSVGElement | null>, mode: Mode) {
  const [camera, set] = useState(initial);
  const pan = useRef<
    | {
        id: number;
        start: typeof initial;
        inverse: DOMMatrix;
        x: number;
        y: number;
      }
    | undefined
  >(undefined);
  const { x, y, zoom } = camera;
  function scale(factor: number, point?: Point, center = false) {
    set((c) => {
      const next = clamp(c.zoom * factor, 1, 8);
      const p = point ?? {
        x: c.x + W / (2 * c.zoom),
        y: c.y + H / (2 * c.zoom),
      };
      return center
        ? frame(p.x - W / (2 * next), p.y - H / (2 * next), next)
        : frame(
            p.x - ((p.x - c.x) * c.zoom) / next,
            p.y - ((p.y - c.y) * c.zoom) / next,
            next,
          );
    });
  }
  useLayoutEffect(() => {
    set(initial);
    pan.current = undefined;
    const root = svg.current;
    if (!root) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const m = root.getScreenCTM();
      if (!m) return;
      event.preventDefault();
      event.stopPropagation();
      scale(
        Math.exp(-event.deltaY * 0.01),
        new DOMPoint(event.clientX, event.clientY).matrixTransform(m.inverse()),
      );
    };
    root.addEventListener("wheel", wheel, { passive: false });
    return () => root.removeEventListener("wheel", wheel);
  }, [mode, svg]);
  return {
    zoom,
    viewBox: `${x} ${y} ${W / zoom} ${H / zoom}`,
    scale,
    reset: () => set(initial),
    start(e: PointerEvent<SVGSVGElement>) {
      const root = svg.current,
        m = root?.getScreenCTM();
      if (zoom === 1 || !root || !m || pan.current || !e.isPrimary)
        return false;
      if (
        e.button !== 1 &&
        !e.shiftKey &&
        (e.button !== 0 || e.target !== root)
      )
        return false;
      pan.current = {
        id: e.pointerId,
        start: camera,
        inverse: m.inverse(),
        x: e.clientX,
        y: e.clientY,
      };
      root.setPointerCapture(e.pointerId);
      e.stopPropagation();
      return true;
    },
    move(e: PointerEvent) {
      const p = pan.current;
      if (!p || e.pointerId !== p.id) return false;
      const delta = new DOMPoint(
        e.clientX - p.x,
        e.clientY - p.y,
        0,
        0,
      ).matrixTransform(p.inverse);
      set(frame(p.start.x - delta.x, p.start.y - delta.y, p.start.zoom));
      return true;
    },
    end(e: PointerEvent, cancel = false) {
      if (pan.current?.id !== e.pointerId) return;
      if (cancel) set(pan.current.start);
      pan.current = undefined;
    },
  };
}
