import { useEffect, useLayoutEffect, useState, useRef, useMemo } from "react";
import type { BindingsResult } from "../../kernel/index.ts";
import type { ViewProps } from "../views/registry.tsx";
import { useViewSave } from "../data/use-view-save.ts";
import {
  sceneOf,
  modes,
  trace,
  positionOf,
  type Datum,
  type Mode,
  type LensConfig,
  type Scene,
} from "./model.ts";
import { SceneView, num } from "./Scene.tsx";

export { lensActions } from "./actions.ts";
const empty: BindingsResult = { items: [], revision: 0, nextCursor: null };
const bus = new EventTarget();
const shared = new Map<string, { count: number; key?: string }>();
type Focus = { scope: string; key?: string };
const message = (e: unknown) =>
  e instanceof Error ? e.message : "视角读取失败，请重试。";
const dimensions = {
  label: "名称",
  group: "分组",
  color: "颜色",
  value: "数值",
  x: "横坐标",
  y: "纵坐标",
  z: "深度",
  width: "宽度",
  height: "高度",
  depth: "厚度",
};
const layouts = Object.entries(modes) as [Mode, string][];

function Settings({
  config,
  s,
  save,
  close,
  error,
  busy,
  addBoard,
}: {
  config: LensConfig;
  s: Scene;
  save: (c: LensConfig) => void;
  close: () => void;
  error: (s: string) => void;
  busy: boolean;
  addBoard: () => void;
}) {
  const controls = Object.entries(dimensions) as [
    keyof typeof dimensions,
    string,
  ][];

  const ref = useRef<HTMLFormElement>(null);
  function submit() {
    if (!ref.current || busy) return;
    const form = new FormData(ref.current);
    const next = { ...config };
    for (const k of [
      ...Object.keys(dimensions),
      "unit",
      "relation",
      "formula",
    ] as (keyof typeof dimensions | "unit" | "relation" | "formula")[]) {
      const value = String(form.get(k) ?? "").trim();
      if (value) next[k] = value;
      else delete next[k];
    }
    try {
      const marks = String(form.get("marks") ?? "").trim();
      if (marks) next.marks = JSON.parse(marks);
      else delete next.marks;
    } catch {
      error("图元需要 JSON 数组，请检查括号和引号。");
      return;
    }
    const rows = form.get("rows");
    if (rows === "auto") delete next.rows;
    else next.rows = rows === "yes";
    save(next);
  }
  return (
    <form
      ref={ref}
      className="lens-settings"
      onSubmit={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (
          e.key === "Enter" &&
          !e.nativeEvent.isComposing &&
          e.target instanceof HTMLInputElement
        ) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <div className="lens-fields">
        {controls.map(([k, name]) => (
          <label key={k}>
            {name}
            <select name={k} defaultValue={config[k] ?? ""}>
              <option value="">
                {k === "value" && s.value ? "自动选择" : "默认"}
              </option>
              {config[k] && !s.fields.some(([key]) => key === config[k]) && (
                <option value={config[k]}>{config[k]} · 未找到</option>
              )}
              {s.fields.map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label>
          关系
          <select name="relation" defaultValue={config.relation ?? ""}>
            <option value="">全部</option>
            {config.relation &&
              !s.kinds.some(([key]) => key === config.relation) && (
                <option value={config.relation}>
                  {config.relation} · 未找到
                </option>
              )}
            {s.kinds.map(([key, v]) => (
              <option key={key} value={key}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          表格
          <select
            name="rows"
            defaultValue={
              config.rows === undefined ? "auto" : config.rows ? "yes" : "no"
            }
          >
            <option value="auto">单表逐行</option>
            <option value="yes">逐行</option>
            <option value="no">整表</option>
          </select>
        </label>
        <label>
          单位
          <input name="unit" maxLength={128} defaultValue={config.unit} />
        </label>
        <label className="lens-wide">
          数值公式 · 优先于数值字段
          <input
            name="formula"
            maxLength={512}
            placeholder="[price] * [hours]"
            defaultValue={config.formula}
          />
        </label>
        <label className="lens-wide">
          叠加图元 · 支持字段公式
          <textarea
            name="marks"
            spellCheck={false}
            rows={3}
            defaultValue={config.marks ? JSON.stringify(config.marks) : ""}
            placeholder={'[{"shape":"circle","w":"[cost]/10"}]'}
          />
        </label>
      </div>
      <div className="lens-options">
        <button type="button" onClick={addBoard} disabled={busy}>
          加入本板对象
        </button>
        <span className="lens-fill" />
        <button type="button" onClick={close}>
          取消
        </button>
        <button
          className="lens-primary"
          type="button"
          onClick={submit}
          disabled={busy}
        >
          应用映射
        </button>
      </div>
    </form>
  );
}

export function LensView(
  props: ViewProps & { engine?: typeof import("@dagrejs/dagre") },
) {
  const { object, workspaceId, presentation, lens, bindings, actions } = props;
  const { save, disabled, error: writeError } = useViewSave(props);
  const [result, setResult] = useState<BindingsResult>();
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [savingVersion, setSavingVersion] = useState<number>();
  const [working, setWorking] = useState(false);
  const [panel, setPanel] = useState(false);
  const [wide, setWide] = useState(false);
  const [incoming, setIncoming] = useState(false);
  const [id, setId] = useState<string>();
  const [pending, setPending] = useState<{ n: Datum; value: number }>();
  const [preview, setPreview] = useState<{
    version: number;
    config: LensConfig;
  }>();
  const [playing, setPlaying] = useState(false);
  const animation = useRef<number | undefined>(undefined);
  const surface = useRef<HTMLDialogElement>(null);
  const scope = JSON.stringify([workspaceId, presentation.boardId]);
  const stored: LensConfig = object.data;
  const config = object.version === preview?.version ? preview.config : stored;
  const mode = config.layout ?? "structure";
  const busy = disabled || working || savingVersion === object.version;
  const s = useMemo(
    () => sceneOf(result ?? empty, config),
    [
      result,
      config.label,
      config.value,
      config.group,
      config.color,
      config.formula,
      config.rows,
      config.relation,
    ],
  );
  const selected = s.nodes.find((n) => n.id === id);
  const links = selected ? trace(s.edges, selected.id, incoming) : undefined;
  const [inspecting, setInspecting] = useState(false);
  function halt() {
    if (animation.current !== undefined)
      cancelAnimationFrame(animation.current);
    animation.current = undefined;
    setPlaying(false);
  }
  useEffect(() => {
    const el = surface.current!;
    el.open = true;
    return () => {
      el.close();
      if (animation.current !== undefined)
        cancelAnimationFrame(animation.current);
    };
  }, []);
  function maximize(next: boolean) {
    const el = surface.current!;
    el.close();
    if (next) el.showModal();
    else el.open = true;
    setWide(next);
  }
  useEffect(() => {
    let mounted = true,
      serial = 0;
    setResult(undefined);
    async function refresh() {
      const token = ++serial;
      try {
        const read = await bindings.read("subjects", { limit: 200 });
        if (mounted && token === serial) {
          setResult(read);
          setReadError("");
        }
      } catch (e) {
        if (mounted && token === serial) {
          setReadError(message(e));
          setResult(undefined);
        }
      }
    }
    const unsubscribe = bindings.subscribe("subjects", refresh);
    void refresh();
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [bindings, retry]);
  useEffect(() => {
    const channel = shared.get(scope) ?? { count: 0 };
    channel.count++;
    shared.set(scope, channel);
    setId(channel.key);
    const signal = (e: Event) => {
      const info = (e as CustomEvent<Focus>).detail;
      if (scope === info.scope) {
        setId(info.key);
        setInspecting(false);
      }
    };
    bus.addEventListener("focus", signal);
    return () => {
      bus.removeEventListener("focus", signal);
      if (--channel.count === 0) shared.delete(scope);
    };
  }, [scope]);
  function select(key?: string) {
    const channel = shared.get(scope);
    if (channel) channel.key = key;
    bus.dispatchEvent(
      new CustomEvent<Focus>("focus", { detail: { scope, key } }),
    );
  }
  async function act(fn: () => Promise<unknown>) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setWorking(false);
    }
  }
  async function persist(next: LensConfig) {
    if (busy) return;
    halt();
    setError("");
    if (JSON.stringify(next) === JSON.stringify(stored)) {
      setPanel(false);
      setPreview(undefined);
      return;
    }
    setSavingVersion(object.version);
    setPreview({ version: object.version, config: next });
    const unset = Object.keys(stored).filter((k) => !Object.hasOwn(next, k));
    if (await save(next, unset)) {
      setPanel(false);
    } else {
      setSavingVersion(undefined);
      setPreview(undefined);
    }
  }
  function update(next: LensConfig, commit = false) {
    halt();
    if (commit && !busy) void persist(next);
    else setPreview({ version: object.version, config: next });
  }
  function unfold() {
    if (playing) {
      halt();
      return;
    }
    const start = config.spread ?? 0.24;
    const finish = start > 0.5 ? 0 : 1;
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      surface.current?.closest(".reduce-motion")
    ) {
      update({ ...config, spread: finish }, true);
      return;
    }
    const begin = performance.now();
    setPlaying(true);
    const step = (time: number) => {
      const u = Math.min(1, Math.max(0, (time - begin) / 880));
      const next = {
        ...config,
        spread: start + (finish - start) * u * u * (3 - 2 * u),
      };
      if (u === 1) {
        void persist(next);
        return;
      }
      setPreview({ version: object.version, config: next });
      animation.current = requestAnimationFrame(step);
    };
    animation.current = requestAnimationFrame(step);
  }
  useLayoutEffect(() => {
    halt();
    setPreview(undefined);
    setSavingVersion(undefined);
  }, [object.version]);
  const pin = (n: Datum, point?: { x: number; y: number }) => {
    if ((mode !== "free" && mode !== "path") || busy) return;
    const v = n.source.observation?.version;
    if (!v) {
      setError("观察关系不唯一，请先检查绑定。");
      return;
    }
    void act(() => lens!.pin(n.source.id, v, n.row, mode, point));
  };
  const addBoard = () =>
    void act(async () => {
      await lens?.addBoard();
      setPanel(false);
    });
  const info = error || writeError || readError;
  const first = s.nodes[0];
  const next =
    mode === "structure"
      ? s.edges.length
        ? "path"
        : s.numeric.length
          ? "bars"
          : "space"
      : "structure";
  const spread = config.spread ?? 0.24;
  return (
    <dialog
      ref={surface}
      className={`lens nodrag nopan nowheel nokey ${wide ? "lens-wide-open" : ""}`}
      aria-label={object.title + " · 视角"}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        maximize(false);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !wide) {
          setPanel(false);
          setPending(undefined);
          setInspecting(false);
          halt();
        }
      }}
    >
      <div className="lens-tools">
        {wide && <strong>{object.title}</strong>}
        <div className="lens-tabs">
          {layouts.map(([k, t]) => (
            <button
              key={k}
              data-layout={k}
              aria-pressed={k === mode}
              disabled={busy || panel}
              onClick={() => void persist({ ...config, layout: k })}
            >
              {t}
            </button>
          ))}
        </div>
        <span className="lens-fill" />
        <button
          aria-pressed={panel}
          onClick={() => {
            halt();
            setPanel(!panel);
            setInspecting(false);
            setError("");
          }}
        >
          映射
        </button>
        {first && (
          <button
            title="用同一批来源在右侧建立独立视角"
            disabled={busy || panel}
            onClick={() =>
              void act(async () => {
                await lens?.compare(
                  { ...config, layout: next },
                  object.title + " · 对照",
                );
                if (wide) maximize(false);
              })
            }
          >
            并排
          </button>
        )}
        <button
          aria-label={wide ? "退出全屏" : "全屏查看"}
          title={wide ? "退出全屏" : "全屏查看"}
          onClick={() => maximize(!wide)}
        >
          {wide ? "↙" : "↗"}
        </button>
      </div>
      {info && (
        <div className="lens-alert" role="alert">
          {info}
          <button
            onClick={() => {
              setError("");
              setRetry(retry + 1);
            }}
          >
            刷新
          </button>
        </div>
      )}
      {panel ? (
        <Settings
          config={config}
          s={s}
          save={(c) => void persist(c)}
          close={() => {
            setPanel(false);
            setError("");
          }}
          error={setError}
          busy={busy}
          addBoard={addBoard}
        />
      ) : !result ? (
        <p>{!readError && "正在读取来源…"}</p>
      ) : !first ? (
        <div className="lens-blank">
          <b>{result.items.length ? "没有可见的内容" : "想从哪个角度看？"}</b>
          <span>
            {s.warnings[0] ?? "用当前白板的内容，或右键点选区创建视角。"}
          </span>
          <button className="lens-primary" disabled={busy} onClick={addBoard}>
            加入本板对象
          </button>
        </div>
      ) : (
        <>
          <SceneView
            engine={props.engine}
            s={s}
            c={config}
            selected={selected}
            select={select}
            pin={pin}
            busy={busy}
            incoming={incoming}
            update={update}
            propose={(n, value) => setPending({ n, value })}
          />
          {inspecting && selected && (
            <div className="lens-detail">
              <button
                className="lens-close"
                onClick={() => setInspecting(false)}
              >
                收起
              </button>
              <strong>{selected.label}</strong>
              <p>
                {selected.source.title} · {selected.source.type} · v
                {selected.source.version}
              </p>
              {selected.source.source?.basis && (
                <p>{selected.source.source.basis}</p>
              )}
              {Object.entries(selected.fields)
                .filter(([, v]) => v != null && typeof v !== "object")
                .map(([k, v]) => (
                  <p key={k}>
                    {s.fields.find((f) => f[0] === k)?.[1] ?? k}　{String(v)}
                  </p>
                ))}
              {s.edges
                .filter(
                  (e) =>
                    e.sourceId === selected.id || e.targetId === selected.id,
                )
                .map((e) => {
                  const to =
                    e.sourceId === selected.id ? e.targetId : e.sourceId;
                  return (
                    <button key={e.id} onClick={() => select(to)}>
                      {e.sourceId === selected.id ? "→" : "←"}{" "}
                      {e.label ?? e.title}
                      {e.status === "inferred" ? "（推测）" : ""} ·{" "}
                      {s.nodes.find((n) => n.id === to)?.label}
                    </button>
                  );
                })}
            </div>
          )}
          {!!s.warnings.length && (
            <div
              role="status"
              className="lens-warn"
              title={s.warnings.join(" · ")}
            >
              {s.warnings.join(" · ")}
            </div>
          )}
          {pending ? (
            <div className="lens-foot">
              <span className="lens-fill">
                源表 · {pending.n.label} /{" "}
                {s.fields.find(([k]) => k === pending.n.editable)?.[1] ??
                  pending.n.editable}
                　{num(pending.n.amount)} → {num(pending.value)}
              </span>
              <button onClick={() => setPending(undefined)}>取消</button>
              <button
                className="lens-primary"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const { n, value } = pending;
                    await lens!.writeCell(
                      n.source.id,
                      n.source.version,
                      n.row!,
                      n.editable!,
                      value,
                    );
                    setPending(undefined);
                  })
                }
              >
                写回源表
              </button>
            </div>
          ) : (
            <div className="lens-foot">
              {selected ? (
                <>
                  <button onClick={() => select()} aria-label="清除联动选择">
                    ×
                  </button>
                  <button
                    className="lens-label"
                    title={selected.label}
                    onClick={() => setInspecting(!inspecting)}
                  >
                    {selected.label}
                    {selected.amount !== undefined
                      ? " · " + num(selected.amount) + (config.unit ?? "")
                      : ""}
                  </button>
                  <button
                    onClick={() =>
                      void act(async () => {
                        if (wide) maximize(false);
                        await actions.focusObject(
                          "subjects",
                          selected.source.id,
                        );
                      })
                    }
                  >
                    原件
                  </button>
                  <button
                    title="把这项设为当前选区，连接的 AI 可以读取"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        if (wide) maximize(false);
                        await lens!.selectSubject(
                          selected.source.id,
                          selected.source.version,
                          selected.row,
                        );
                      })
                    }
                  >
                    指给 AI
                  </button>
                </>
              ) : (
                <span className="lens-label">
                  {s.nodes.length} 项
                  {mode === "path"
                    ? ` · ${s.edges.length} 条关系`
                    : mode === "bars" && s.value
                      ? " · " +
                        (s.fields.find((f) => f[0] === s.value)?.[1] ?? s.value)
                      : " · " +
                        new Set(s.nodes.map((n) => n.groupId)).size +
                        " 组"}
                </span>
              )}
              <span className="lens-fill" />
              {selected &&
                (mode === "free" || mode === "path") &&
                positionOf(selected, mode) && (
                  <button disabled={busy} onClick={() => pin(selected)}>
                    复位
                  </button>
                )}
              {mode === "free" && !selected && <span>拖动排布 · 箭头微调</span>}
              {mode === "path" && (
                <button
                  onClick={() => setIncoming(!incoming)}
                  title="沿真实关系切换追踪方向"
                >
                  {incoming ? "向前追溯" : "沿箭头"}
                  {links ? " · " + (links.found.size - 1) : ""}
                </button>
              )}
              {mode !== "plot" && mode !== "bars" && mode !== "free" && (
                <>
                  <button disabled={busy} onClick={unfold}>
                    {playing ? "暂停" : spread > 0.5 ? "合拢" : "拆开"}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    aria-label="拆开程度"
                    value={Math.round(spread * 100)}
                    disabled={busy}
                    onPointerDown={halt}
                    onChange={(e) =>
                      update({
                        ...config,
                        spread: Number(e.target.value) / 100,
                      })
                    }
                    onPointerUp={(e) =>
                      update(
                        {
                          ...config,
                          spread: Number(e.currentTarget.value) / 100,
                        },
                        true,
                      )
                    }
                    onKeyUp={(e) => {
                      if (
                        e.key.startsWith("Arrow") ||
                        ["Home", "End"].includes(e.key)
                      )
                        update(
                          {
                            ...config,
                            spread: Number(e.currentTarget.value) / 100,
                          },
                          true,
                        );
                    }}
                  />
                </>
              )}
              {mode === "bars" && s.nodes.some((n) => n.editable) && (
                <span>拖动圆点试算</span>
              )}
            </div>
          )}
        </>
      )}
    </dialog>
  );
}
export { previewRegion } from "./RegionPreview.tsx";
