import { useRef, useEffect, useState } from "react";

type Box = { left: number; top: number; right: number; bottom: number };
const properties =
  "fill stroke color fill-opacity stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-dasharray opacity font-family font-size font-weight text-anchor dominant-baseline visibility display transform transform-origin".split(
    " ",
  );
const attrs =
  "x y x1 x2 y1 y2 width height rx ry r cx cy d points dx dy viewBox markerWidth markerHeight refX refY orient id".split(
    " ",
  );

// Only reconstruct the built-in drawing. Titles, bindings and interactive DOM stay out of the image.
function freeze(svg: SVGSVGElement, area: DOMRect, box: Box) {
  const rect = svg.getBoundingClientRect();
  const left = Math.max(rect.left, area.left + box.left * area.width);
  const top = Math.max(rect.top, area.top + box.top * area.height);
  const width = Math.min(rect.right, area.left + box.right * area.width) - left;
  const height =
    Math.min(rect.bottom, area.top + box.bottom * area.height) - top;
  if (
    width < 1 ||
    height < 1 ||
    rect.width > 4096 ||
    rect.height > 4096 ||
    rect.width * rect.height > 8000000
  )
    throw Error();
  const nodes = svg.querySelectorAll("*");
  if (nodes.length > 3500) throw Error();
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const originals = [svg, ...nodes];
  [copy, ...copy.querySelectorAll("*")].forEach((el, i) => {
    const original = originals[i];
    if (el.localName === "title") {
      el.remove();
      return;
    }
    if (
      !/^(svg|g|defs|marker|path|circle|line|rect|polygon|text)$/.test(
        el.localName,
      )
    )
      throw Error();
    for (const attr of el.getAttributeNames()) {
      if (
        attr === "marker-end" &&
        /^url\(#[\w-]+\)$/.test(el.getAttribute(attr)!)
      )
        continue;
      if (!attrs.includes(attr)) el.removeAttribute(attr);
    }
    const style = getComputedStyle(original);
    for (const prop of properties) {
      const value = style.getPropertyValue(prop);
      if (value.includes("url(")) throw Error();
      (el as SVGElement).style.setProperty(prop, value);
    }
  });
  copy.setAttribute("width", String(rect.width));
  copy.setAttribute("height", String(rect.height));
  const xml = new XMLSerializer().serializeToString(copy);
  if (xml.length > 2000000) throw Error();
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
  const bg = getComputedStyle(svg).getPropertyValue("--surface");
  return image.decode().then(() => {
    const canvas = document.createElement("canvas");
    const scale = Math.min(2, 1024 / Math.max(width, height));
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = bg || "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(
      image,
      ((left - rect.left) * image.naturalWidth) / rect.width,
      ((top - rect.top) * image.naturalHeight) / rect.height,
      (width * image.naturalWidth) / rect.width,
      (height * image.naturalHeight) / rect.height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return canvas.toDataURL();
  });
}

function Preview({
  image,
  box,
  id,
  revision,
}: {
  image: Promise<string>;
  box: Box;
  id: string | undefined;
  revision: number;
}) {
  useEffect(() => {
    const handle = (e: MessageEvent) => {
      if (
        e.source !== window.parent ||
        !/^http:\/\/127[.]0[.]0[.]1:[0-9]+$/.test(e.origin) ||
        e.data?.type !== "sand-table:preview-local" ||
        !e.ports[0]
      )
        return;
      const target = e.data.target,
        r = target?.region;
      if (
        !id ||
        target?.presentationId !== id ||
        r?.revision !== revision ||
        r.left !== box.left ||
        r.right !== box.right ||
        r.top !== box.top ||
        r.bottom !== box.bottom
      )
        return;
      void image.then((src) => e.ports[0].postMessage(src));
    };
    window.addEventListener("message", handle);
    return () => window.removeEventListener("message", handle);
  }, [image, box, id, revision]);
  const ref = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<{
    image: Promise<string>;
    value: string;
  }>();
  const src = result?.image === image ? result.value : undefined;
  useEffect(() => {
    let live = true;

    void image.then((value) => {
      if (live) setResult({ image, value });
    });
    return () => {
      live = false;
    };
  }, [image]);
  return (
    <>
      <button onClick={() => ref.current?.showModal()}>核对局部</button>
      <dialog
        ref={ref}
        aria-label="框选时的局部"
        style={{
          maxWidth: "80vw",
          color: "var(--ink)",
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 12,
          padding: 18,
          whiteSpace: "normal",
        }}
      >
        {src ? (
          <>
            <img
              alt="框选时的视角图局部"
              src={src}
              style={{ display: "block", maxHeight: "58vh", maxWidth: "70vw" }}
            />
            <p>仅重绘框内的图形，不含工具栏和浮层。此处仅供本地核对。</p>
          </>
        ) : (
          <p>
            {src === undefined
              ? "正在重绘…"
              : "只保留了范围。请在图形内重新框选。"}
          </p>
        )}
        <button onClick={() => ref.current?.close()}>返回原图</button>
      </dialog>
    </>
  );
}

export function previewRegion(node: HTMLElement, box: Box, revision: number) {
  const svg = node.querySelector<SVGSVGElement>(
    ".lens-figure > svg[data-mode]",
  );
  const overlay = node.querySelector(".region-picker");
  if (!svg || !overlay || svg.closest(".react-flow__node") !== node) return;
  let image: Promise<string>;
  try {
    image = freeze(svg, overlay.getBoundingClientRect(), box).catch(() => "");
  } catch {
    image = Promise.resolve("");
  }
  return {
    render(saved: Box) {
      if (
        saved.left === box.left &&
        saved.right === box.right &&
        saved.top === box.top &&
        saved.bottom === box.bottom
      )
        return (
          <Preview
            image={image}
            box={box}
            id={node.dataset.id}
            revision={revision}
          />
        );
    },
  };
}
