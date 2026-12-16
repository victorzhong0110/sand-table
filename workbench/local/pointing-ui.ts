import { resultData } from "../board/data-client/results.ts";

type Request = (route: string, data?: unknown) => Promise<any>;
type Pending = { code: string; approved: boolean };
function crop(frame: HTMLIFrameElement, target: unknown) {
  return new Promise<string | undefined>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (value?: string) => {
      port1.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(), 900);
    port1.onmessage = (e) => {
      clearTimeout(timer);
      finish(e.data);
    };
    frame.contentWindow?.postMessage(
      { type: "sand-table:preview-local", target },
      "*",
      [port2],
    );
  });
}

export function pointingUI(request: Request) {
  const tray = document.createElement("div");
  tray.style.cssText =
    "position:fixed;right:16px;bottom:14px;display:grid;gap:5px;max-height:45vh;overflow:auto;z-index:20";
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "核对这次指认");
  dialog.style.cssText =
    "width:min(420px,94vw);max-height:86vh;border:1px solid #d9d0be;border-radius:16px;padding:22px;color:#322f28;background:#fffdf7;overflow-wrap:anywhere";
  document.body.append(tray, dialog);
  let active = "",
    last = "";
  dialog.onclose = () => {
    active = "";
    dialog.replaceChildren();
  };
  function button(title: string, action: () => void) {
    const b = document.createElement("button");
    b.textContent = title;
    b.onclick = action;
    return b;
  }
  async function review({ code, approved }: Pending) {
    const frame = document.querySelector("iframe");
    if (!frame || dialog.open) return;
    active = code;
    const viewId = frame.name;
    const note = document.createElement("p"),
      actions = document.createElement("div");
    actions.style.cssText =
      "display:flex;gap:6px;flex-wrap:wrap;margin-top:16px";
    async function decide(data: object) {
      if (active !== code) return;
      actions.replaceChildren();
      try {
        await request("/pointing", { code, viewId, ...data });
        if (active === code) {
          dialog.close();
          last = "";
          tray.replaceChildren();
        }
      } catch {
        if (active !== code) return;
        note.textContent = "请求或选区已变化，请关闭后重新核对。";
        actions.append(button("关闭", () => dialog.close()));
      }
    }
    const title = document.createElement("strong");
    title.textContent = "核对码 " + code;
    note.textContent = approved
      ? "已允许领取一次。领取前仍可撤回。"
      : "请与当前对话的核对码逐字核对。确认后仅本次请求可领取。";
    actions.append(
      button(approved ? "撤回" : "拒绝", () => void decide({ reject: true })),
      button("关闭", () => dialog.close()),
    );
    dialog.replaceChildren(title, note, actions);
    dialog.showModal();
    if (approved) return;
    try {
      const r = await request("/rpc", {
        method: "tools/call",
        params: { name: "sand_context", arguments: { viewId, inspect: true } },
      });
      const state = resultData(r),
        item = state?.selection?.[0];
      if (r.isError || !state?.fingerprint || (!item?.region && !item?.subject))
        throw Error();
      const image = item.region ? await crop(frame, item) : undefined;
      if (active !== code || !dialog.open) return;
      const description = document.createElement("p");
      const box = item.region;
      description.textContent =
        item.title +
        " · " +
        (box
          ? "左、上、右、下 " +
            [box.left, box.top, box.right, box.bottom]
              .map((n) => (n * 100).toFixed(1) + "%")
              .join(" / ")
          : "来源 " +
            item.subject.objectId +
            (item.subject.rowKey ? " · 行 " + item.subject.rowKey : "")) +
        "。同时发送对象与展示编号、版本。";
      dialog.insertBefore(description, actions);
      const fingerprint = state.fingerprint;
      actions.prepend(
        button(
          box ? "只发范围" : "发送来源定位",
          () => void decide({ fingerprint }),
        ),
      );
      if (
        typeof image === "string" &&
        image.startsWith("data:image/png;base64,") &&
        image.length < 1500000
      ) {
        const img = document.createElement("img");
        img.alt = "待发送的局部重绘";
        img.style.cssText =
          "display:block;max-width:100%;max-height:34vh;margin:auto";
        img.onload = () => {
          if (dialog.open && active === code && img.isConnected)
            actions.prepend(
              button(
                "附图发送",
                () => void decide({ fingerprint, image: image.split(",")[1] }),
              ),
            );
        };
        img.src = image;
        dialog.insertBefore(img, actions);
      }
    } catch {
      if (active === code)
        note.textContent = "请先在这个窗口框选区域或指认来源，再核对请求。";
    }
  }
  return (items: Pending[] = []) => {
    if (dialog.open && !items.some((i) => i.code === active)) dialog.close();
    const key = JSON.stringify(items);
    if (last === key) return;
    last = key;
    tray.replaceChildren(
      ...items.map((item) =>
        button(
          (item.approved ? "待领取 · " : "核对指认 · ") + item.code,
          () => void review(item),
        ),
      ),
    );
  };
}
