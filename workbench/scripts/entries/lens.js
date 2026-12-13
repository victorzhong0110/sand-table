import css from "../../board/lens/lens.css";
import * as views from "../../board/lens/LensView.tsx";

if (!document.getElementById("sand-lens-style")) {
  const style = document.createElement("style");
  style.id = "sand-lens-style";
  style.textContent = css;
  document.head.append(style);
}
globalThis.sandTableLens = views;
