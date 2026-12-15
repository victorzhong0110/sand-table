import { RegionPicker } from "./RegionPicker.tsx";
import type { HostBridge } from "../core/host-bridge.ts";
import type { DownloadFile } from "./media/host.ts";
import { ViewRuntimeContext, useViewRuntime } from "./views/registry.tsx";
import { initialData } from "./domain-ui.ts";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { WhiteboardAI } from "./ai/WhiteboardAI.tsx";
import type { AIScope } from "./ai/context.ts";
import type { HostTaskEvent } from "./data-client/objects.ts";
import type {
  Activity,
  Board,
  Item,
  SpaceActivity,
} from "./data-client/model.ts";
import type { HistorySnapshot } from "./data-client/history.ts";
import { safeUrl, findComponentSpec } from "./data-client/spaces.ts";
import { v3TypeOf } from "./data-client/adapter.ts";
import { FlowCanvas, type CanvasActions } from "./canvas/FlowCanvas.tsx";
import { Toolbox } from "./Toolbox.tsx";
import {
  systemPrefersReducedMotion,
  themeClassName,
  themeStyle,
} from "./theme/apply.ts";
import { presetOfBase } from "./theme/presets.ts";
import { coerceTheme, type Theme } from "./theme/tokens.ts";
import { ThemeSettings } from "./theme/ThemeSettings.tsx";
import { PackManager } from "./packs/PackManager.tsx";
import { CreateObjectDialog } from "./packs/CreateObjectDialog.tsx";
import { ContextPanel } from "./context/ContextViews.tsx";
import { readParticipants, type Participant } from "./context/defaults.ts";
import type { JsonSchema } from "./views/format.ts";
import { Inspector } from "./views/Inspector.tsx";
import { ChangePanel } from "./ChangePanel.tsx";
import { WorkspacePanel, type WorkspacePanelProps } from "./WorkspacePanel.tsx";
import { GuidePanel } from "./GuidePanel.tsx";
import { HistoryPanel } from "./HistoryPanel.tsx";
import { Rail } from "./shell/Rail.tsx";
import { Panel, PanelResize } from "./shell/Panel.tsx";
import { BoardsPanel } from "./shell/BoardsPanel.tsx";
import { ActivityLayer } from "./shell/ActivityLayer.tsx";
import {
  EMPTY_SHELL,
  HelpPanel,
  readShellMessage,
  type HostShellMessage,
} from "./shell/HelpPanel.tsx";
import {
  clampShellWidth,
  readShellPanel,
  readShellWidth,
  shellOcclusion,
  writeShellPanel,
  writeShellWidth,
  type NavId,
} from "./shell/nav.ts";

type Action = (name: string, args?: Record<string, unknown>) => Promise<any>;

function typingTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest("input, textarea, select, [contenteditable='true']"))
  );
}

export function CanvasShell({
  board: b,
  viewId,
  busy,
  error,
  action,
  call,
  operate,
  openLink,
  history,
  onUndo,
  onRedo,
  onJump,
  aiMode = "mcp",
  sendToHost,
  followHostTasks,
  reconcileHostTask,
  workspacePanel,
  hostEvents,
  onCancelHostTask,
  downloadFile,
}: {
  board: Board;
  viewId: string;
  busy: boolean;
  error: string;
  action: Action;
  call: Action;
  operate: (op: any) => Promise<any>;
  openLink: (url: string) => void;
  history?: HistorySnapshot;
  onUndo?: () => void;
  onRedo?: () => void;
  onJump?: (recordId: string) => void;
  aiMode?: "host" | "mcp";
  sendToHost?: HostBridge["submitTask"];
  followHostTasks?: HostBridge["followTasks"];
  reconcileHostTask?: HostBridge["reconcileTask"];
  workspacePanel?: WorkspacePanelProps;
  hostEvents?: HostTaskEvent[];
  onCancelHostTask?: HostBridge["cancelTask"];
  downloadFile: DownloadFile;
}) {
  const [mode, setMode] = useState("browse"),
    [focusRevision, setFocusRevision] = useState(0),
    [nav, setNav] = useState<NavId | null>(readShellPanel),
    [width, setWidth] = useState(readShellWidth),
    [edgePan, setEdgePan] = useState(false),
    [edgeSpeed, setEdgeSpeed] = useState(600),
    [panel, setPanel] = useState(""),
    [query, setQuery] = useState(""),
    [arrows, setArrows] = useState(false),
    [boardScope, setBoardScope] = useState(false),
    [name, setName] = useState(b.title),
    [source, setSource] = useState<any>(),
    [shell, setShell] = useState<HostShellMessage>(EMPTY_SHELL),
    [creationError, setCreationError] = useState(""),
    [hideSuggestions, setHideSuggestions] = useState(false),
    [pendingCreate, setPendingCreate] = useState<{
      operation: any;
      schema: JsonSchema;
      associations?: Participant[];
    }>();
  const [aiFocus, setAIFocus] = useState<{ scope: AIScope; seq: number }>({
    scope: "board",
    seq: 0,
  });
  const openAI = (scope: AIScope) => {
    setPanel("ai");
    setAIFocus((current) => ({ scope, seq: current.seq + 1 }));
    applyNav(null);
  };
  const panelRef = useRef<HTMLElement | null>(null);
  const canvasActions = useRef<CanvasActions>(null);
  const railRefs = useRef<Partial<Record<NavId, HTMLButtonElement | null>>>({});
  const navRef = useRef(nav);
  const createSequence = useRef(0);
  const createScope = useRef({ workspaceId: b.workspaceId, boardId: b.id });
  createScope.current = {
    workspaceId: b.workspaceId,
    boardId: b.views[viewId]?.spaceId ?? b.id,
  };
  const revealSeen = useRef(0);
  navRef.current = nav;
  const view = b.views[viewId],
    selected = b.instances.find((c) => c.id === view?.selection.at(-1)),
    object = b.objects.find((o) => o.id === selected?.objectId);
  const contextBoard = b.spaces.find(
    (space) =>
      space.id === view?.spaceId && space.kernelType === "base.context",
  );
  const showContext = Boolean(contextBoard && !hideSuggestions && !nav);
  const shownWidth = nav === "settings" ? Math.max(width, 420) : width;
  useEffect(() => {
    createSequence.current += 1;
    setPendingCreate(undefined);
    setCreationError("");
  }, [b.workspaceId, b.id]);

  const applyNav = (id: NavId | null) => {
    setNav(id);
    writeShellPanel(id);
  };
  const applyNavRef = useRef(applyNav);
  applyNavRef.current = applyNav;
  const collapse = () => {
    applyNav(null);
    setPanel("");
  };
  const collapseRef = useRef(collapse);
  collapseRef.current = collapse;

  const workspaceTheme = coerceTheme(b.themeWorkspace) ?? presetOfBase("paper");
  const [previewTheme, setPreviewTheme] = useState<Theme | null>(null);
  useEffect(() => setName(b.title), [b.title]);
  useEffect(() => {
    setPreviewTheme(null);
  }, [b.id, b.workspaceId]);
  useEffect(() => {
    const saved = coerceTheme(b.theme) ?? workspaceTheme;
    setPreviewTheme((preview) =>
      preview && JSON.stringify(preview) === JSON.stringify(saved)
        ? null
        : preview,
    );
  }, [JSON.stringify(b.theme), JSON.stringify(workspaceTheme)]);
  useEffect(() => {
    setSource(undefined);
    if (panel === "ai") return;
    if (selected)
      setPanel(selected.type === "object" ? "source" : "properties");
    else if (panel === "source" || panel === "properties") setPanel("");
  }, [selected?.id]);
  useEffect(() => {
    if (!nav || nav === "settings" || nav === "history") return;
    panelRef.current?.focus({ preventScroll: true });
  }, [nav]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        (event.key === "f" || event.key === "F") &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        if (typingTarget(event.target)) return;
        event.preventDefault();
        collapseRef.current();
        return;
      }
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (typingTarget(event.target)) return;
      const host =
        event.target instanceof Element
          ? event.target.closest(".shell-panel")
          : null;
      if (!host || host.classList.contains("is-hidden")) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"]')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      const id = navRef.current;
      applyNavRef.current(null);
      if (id) railRefs.current[id]?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const next = readShellMessage(event.data);
      if (next) setShell(next);
    };
    window.addEventListener("message", onMessage);
    if (window.parent !== window)
      window.parent.postMessage({ type: "sand-table:shell-ready" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, []);
  useEffect(() => {
    if (shell.revealSeq > revealSeen.current) {
      revealSeen.current = shell.revealSeq;
      setNav("help");
      writeShellPanel("help");
    }
  }, [shell.revealSeq]);

  const effectiveTheme = previewTheme ?? coerceTheme(b.theme) ?? workspaceTheme;
  const style = themeStyle(effectiveTheme, systemPrefersReducedMotion());
  const themeClasses = themeClassName(effectiveTheme);
  const closeNav = (id: NavId) => {
    applyNav(null);
    railRefs.current[id]?.focus();
  };
  const toggleNav = (id: NavId) => {
    setPanel((current) => (current === "ai" ? "" : current));
    applyNav(nav === id ? null : id);
  };
  const resizeFrom = (event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startW = width;
    const move = (pointer: PointerEvent) => {
      const next = clampShellWidth(startW + pointer.clientX - startX);
      setWidth(next);
      writeShellWidth(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const requestCreate = (operation: any, requiresFields: boolean) => {
    const sequence = ++createSequence.current;
    setCreationError("");
    const type = v3TypeOf(operation.type, operation.data ?? {});
    if (operation.objectId) {
      void operate(operation);
      return;
    }
    if (type === "base.context") {
      const participants = new Map<string, string>();
      const ids = new Set(
        canvasActions.current?.selectedIds() ?? view?.selection ?? [],
      );
      const selectedInstances = b.instances.filter((item) => ids.has(item.id));
      selectedInstances.sort(
        (left, right) =>
          left.rect.x - right.rect.x || left.rect.y - right.rect.y,
      );
      for (const instance of selectedInstances) {
        if (instance.objectId)
          participants.set(instance.objectId, instance.title || "未命名");
      }
      const title = Array.from([...participants.values()].join(" × "))
        .slice(0, 300)
        .join("");
      operation = {
        ...operation,
        title: title || "交叉情境",
        contextParticipants: [...participants.keys()],
      };
    }
    if (!requiresFields && !contextBoard) {
      void operate(operation);
      return;
    }
    void (async () => {
      try {
        const [result, associations] = await Promise.all([
          call("sand_types", { types: [type] }),
          contextBoard
            ? readParticipants(call, b.workspaceId, contextBoard.id)
            : undefined,
        ]);
        if (sequence !== createSequence.current) return;
        if (
          operation.workspaceId !== createScope.current.workspaceId ||
          operation.boardId !== createScope.current.boardId
        )
          throw Error("白板已切换，请在当前白板重新添加组件。");
        const spec = (result?.types ?? []).find(
          (item: any) => item.type === type,
        );
        if (!spec?.schema)
          throw Error("组件类型已不可用，请检查组件包后重试。");
        if (!requiresFields && !associations?.length) {
          await operate(operation);
          return;
        }
        setPendingCreate({
          operation,
          schema: spec.schema,
          associations,
        });
      } catch (e) {
        if (sequence === createSequence.current)
          setCreationError(e instanceof Error ? e.message : String(e));
      }
    })();
  };
  const create = (
    type: string,
    title: string,
    data?: any,
    objectId?: string,
    size?: { width: number; height: number },
    requiresFields = false,
  ) => {
    setQuery("");
    setMode("arrange");
    const size_ = findComponentSpec(type);
    const narrow = window.innerWidth < 700;
    if (narrow) applyNav(null);
    const camera = view?.camera || { x: 24, y: 24, zoom: 1 };
    const offset =
      (b.instances.filter((c) => c.spaceId === view?.spaceId).length % 6) * 24;
    const componentSize = {
      width: size?.width || size_?.width || 280,
      height: size?.height || size_?.height || 180,
    };
    const centered = canvasActions.current?.centerPosition(componentSize);
    requestCreate(
      {
        kind: "create",
        workspaceId: b.workspaceId,
        boardId: view?.spaceId ?? b.id,
        type,
        title,
        data: data ?? initialData(type, title),
        rect: {
          x:
            centered?.x ??
            ((narrow ? 24 : 280) + offset - camera.x) / camera.zoom,
          y: centered?.y ?? (160 + offset - 36 - camera.y) / camera.zoom,
          ...componentSize,
          pinned: false,
        },
        ...(objectId ? { objectId } : {}),
      },
      requiresFields,
    );
  };
  const focusInstance = async (id: string) => {
    await operate({ kind: "select", ids: [id] });
    setFocusRevision((n) => n + 1);
  };
  const viewRuntime = useViewRuntime();
  async function focusObject(objectId: string) {
    const data = await call("sand_read", {
      ids: [objectId],
      include: ["presentations"],
    });
    const objectRow = data?.objects?.[0] as
      | {
          type?: string;
          presentations?: { id?: string; boardId?: string }[];
        }
      | undefined;
    const presentations = Array.isArray(objectRow?.presentations)
      ? objectRow.presentations
      : [];
    const current = view?.spaceId || b.id;
    const here =
      presentations.find((item) => item.boardId === current) ??
      presentations[0];
    if (here?.id && here.boardId) {
      if (here.boardId !== current)
        await operate({ kind: "navigate", spaceId: here.boardId });
      await operate({ kind: "select", ids: [here.id] });
      setFocusRevision((n) => n + 1);
      return true;
    }
    if (
      objectRow?.type === "base.board" ||
      objectRow?.type === "base.context"
    ) {
      await operate({ kind: "navigate", spaceId: objectId });
      return true;
    }
    return false;
  }
  async function openActivity(
    activity: Activity,
    space: SpaceActivity | undefined,
  ) {
    const here = b.instances.find(
      (item) =>
        (item.objectId && activity.objectIds.includes(item.objectId)) ||
        activity.objectIds.includes(item.id),
    );
    if (here) {
      await focusInstance(here.id);
      return;
    }
    if (!space?.spaceId) return;
    await operate({ kind: "navigate", spaceId: space.spaceId });
    if (space.instanceIds.length) {
      await operate({ kind: "select", ids: space.instanceIds });
      setFocusRevision((n) => n + 1);
    }
  }
  async function read(o: Item) {
    const result = await action("sand_read_source", { objectId: o.id });
    if (result) setSource({ ...result, objectId: o.id });
  }
  const askSelection = () => {
    if (window.parent === window) return;
    window.parent.postMessage({ type: "sand-table:shell-ask" }, "*");
  };

  return (
    <main className={`canvas-app ${themeClasses}`} style={style}>
      <Rail
        open={nav}
        connected={shell.connected}
        onToggle={toggleNav}
        onCollapse={collapse}
        buttonRef={(id, node) => {
          railRefs.current[id] = node;
        }}
      />
      <header className="canvas-topbar">
        <span className="canvas-brand">
          S<span>Sand Table</span>
        </span>
        <input
          className="board-title"
          aria-label="白板名称"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            if (name.trim() && name !== b.title)
              void action("sand_rename_board", {
                revision: b.revision,
                title: name.trim(),
              });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <div className="canvas-top-actions">
          <button
            type="button"
            onClick={() => {
              setMode("browse");
              applyNav(null);
            }}
          >
            浏览
          </button>
          <button
            type="button"
            aria-pressed={panel === "ai"}
            onClick={() =>
              openAI(view?.selection.length ? "selection" : "board")
            }
          >
            和 AI 协作
          </button>
        </div>
      </header>
      {creationError && (
        <div className="canvas-error" role="alert">
          {creationError}
        </div>
      )}
      {error && (
        <div className="canvas-error" role="alert">
          {error}
          {workspacePanel?.onExport && (
            <button type="button" onClick={workspacePanel.onExport}>
              导出工作空间
            </button>
          )}
        </div>
      )}
      <div className={"studio-layout " + (panel ? "has-inspector" : "")}>
        <div
          ref={(node) => {
            if (nav === "components") panelRef.current = node;
          }}
          className={
            "floating-tool-wrap shell-panel" +
            (nav === "components" ? "" : " is-hidden")
          }
          style={{ width }}
          tabIndex={-1}
        >
          <Toolbox
            focusInstance={(id) => void focusInstance(id)}
            activeSection="tools"
            close={() => closeNav("components")}
            navigate={(spaceId) => {
              setQuery("");
              void operate({ kind: "navigate", spaceId });
            }}
            board={b}
            viewId={viewId}
            mode={mode}
            busy={busy}
            setMode={setMode}
            create={create}
            action={action}
            call={call}
            showPanel={setPanel}
            openPackSettings={() => applyNav("settings")}
          />
          <PanelResize onResizeStart={resizeFrom} />
        </div>
        {nav && nav !== "components" && (
          <Panel
            title={
              nav === "boards"
                ? "白板"
                : nav === "history"
                  ? "历史"
                  : nav === "settings"
                    ? "设置"
                    : "帮助"
            }
            dialog={nav === "settings"}
            width={shownWidth}
            panelRef={(node) => {
              panelRef.current = node;
            }}
            onClose={() => closeNav(nav)}
            onResizeStart={resizeFrom}
          >
            {nav === "boards" ? (
              <BoardsPanel
                board={b}
                viewId={viewId}
                call={call}
                createBoard={() => create("board", "新白板")}
                onOpenBoard={(id) => {
                  setQuery("");
                  void operate({ kind: "navigate", spaceId: id });
                }}
                onFocusInstance={(id) => void focusInstance(id)}
                onFocusObject={async (id) => {
                  await focusObject(id);
                }}
              />
            ) : nav === "history" ? (
              <HistoryPanel
                history={history}
                busy={busy}
                call={call}
                refreshBoard={() => action("sand_read_board")}
                onUndo={onUndo}
                onRedo={onRedo}
                onJump={onJump}
              />
            ) : nav === "settings" ? (
              <>
                <section>
                  <label className="file-choice">
                    <input
                      type="checkbox"
                      checked={boardScope}
                      onChange={(e) => setBoardScope(e.target.checked)}
                    />{" "}
                    只覆盖当前白板主题
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={arrows}
                      onChange={(e) => setArrows(e.target.checked)}
                    />{" "}
                    显示关系
                  </label>
                  <h3>画布</h3>
                  <label>
                    <input
                      type="checkbox"
                      checked={edgePan}
                      onChange={(e) => setEdgePan(e.target.checked)}
                    />{" "}
                    边缘移动
                  </label>
                  <label>
                    移动速度
                    <input
                      aria-label="边缘移动速度"
                      type="range"
                      min="200"
                      max="1200"
                      step="100"
                      value={edgeSpeed}
                      onChange={(e) => setEdgeSpeed(Number(e.target.value))}
                    />
                  </label>
                  {view && view.selection.length > 0 && (
                    <>
                      <h3>选中组件</h3>
                      <div className="detail-options">
                        {[
                          ["full", "完整界面"],
                          ["label", "图标＋标题"],
                          ["icon", "仅图标"],
                        ].map(([detail, label]) => (
                          <button
                            key={detail}
                            type="button"
                            onClick={async () => {
                              for (const id of view.selection)
                                await operate({
                                  kind: "update",
                                  instanceId: id,
                                  appearance: { detail },
                                });
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </section>
                {workspacePanel && !shell.embedded && (
                  <section>
                    <h3>工作空间</h3>
                    <p className="settings-hint">
                      一台机器上可以并存多个工作空间；切换前会先把当前内容落盘。
                    </p>
                    <WorkspacePanel {...workspacePanel} />
                  </section>
                )}
                <ThemeSettings
                  boardId={view?.spaceId ?? b.id}
                  workspaceId={b.workspaceId}
                  workspaceTheme={workspaceTheme}
                  activeTheme={coerceTheme(b.theme) ?? workspaceTheme}
                  boardScope={boardScope}
                  call={call}
                  onPreview={setPreviewTheme}
                />
                <PackManager
                  call={call}
                  boardId={view?.spaceId ?? b.id}
                  workspaceId={b.workspaceId}
                  revision={b.revision}
                  download={downloadFile}
                />
              </>
            ) : (
              <HelpPanel
                shell={shell}
                onAsk={askSelection}
                onClose={() => closeNav("help")}
              />
            )}
          </Panel>
        )}
        <section className="studio-stage" aria-label="白板工作区">
          <div className="stage-search">
            <input
              aria-label="在这张白板中查找"
              placeholder="在这张白板中查找…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {contextBoard && !showContext && !nav && (
              <button type="button" onClick={() => setHideSuggestions(false)}>
                交叉建议
              </button>
            )}
          </div>
          <ViewRuntimeContext.Provider
            value={
              viewRuntime
                ? {
                    ...viewRuntime,
                    focusObject,
                    downloadFile,
                    openLink,
                    async selectSubject(id, subject) {
                      const result = await operate({
                        kind: "select",
                        ids: [id],
                        subject,
                        reportError: true,
                      });
                      if (result !== true)
                        throw Error(
                          result?.error?.message ?? "无法选取来源，请重试。",
                        );
                    },
                  }
                : null
            }
          >
            <FlowCanvas
              board={b}
              viewId={viewId}
              mode={mode}
              focusRevision={focusRevision}
              edgePan={edgePan}
              edgeSpeed={edgeSpeed}
              motionPaused={nav === "settings"}
              actionsRef={canvasActions}
              requestCreate={requestCreate}
              insets={shellOcclusion({
                panelWidth: nav ? shownWidth : null,
                inspectorRight: Boolean(panel),
                contextLeft: showContext,
              })}
              query={query}
              kind="all"
              scope="all"
              arrows={arrows}
              busy={busy}
              operate={operate}
              call={call}
              clearFilters={() => setQuery("")}
              onOpenLink={(url) => {
                const safe = safeUrl(url);
                if (safe) openLink(safe);
              }}
            />
          </ViewRuntimeContext.Provider>
          {contextBoard && showContext && (
            <ContextPanel
              key={`${b.workspaceId}:${contextBoard.id}`}
              workspaceId={b.workspaceId}
              objectId={contextBoard.id}
              revision={b.contentRevision}
              call={call}
              onClose={() => setHideSuggestions(true)}
              onPlace={(row) => create(row.type, row.title, {}, row.id)}
            />
          )}
          {view &&
            !b.instances.some((c) => c.spaceId === view.spaceId) &&
            !query && (
              <div className="blank-invitation">
                <span aria-hidden="true">＋</span>
                <h1>从一块空白开始</h1>
                <button
                  type="button"
                  onClick={() => create("text", "我的第一张便签")}
                >
                  添加第一张便签
                </button>
              </div>
            )}
          {view && view.selection.length > 0 && (
            <div
              className="ai-selection-trigger"
              style={panel === "ai" ? { display: "none" } : undefined}
            >
              {viewRuntime && selected && view.selection.length === 1 && (
                <RegionPicker
                  saved={
                    view.region?.revision === b.revision
                      ? view.region
                      : undefined
                  }
                  key={JSON.stringify([
                    b.workspaceId,
                    b.id,
                    viewId,
                    selected.id,
                    b.revision,
                  ])}
                  id={selected.id}
                  revision={b.revision}
                  select={(region) =>
                    void operate({ kind: "select", ids: [selected.id], region })
                  }
                />
              )}
              <button type="button" onClick={() => openAI("selection")}>
                询问选区 · {view.selection.length}
              </button>
            </div>
          )}
          <ActivityLayer
            board={b}
            onOpen={(activity, space) => void openActivity(activity, space)}
          />
        </section>
        {panel && panel !== "theme" && panel !== "ai" && (
          <aside className="studio-inspector" aria-label="组件详情">
            <div className="inspector-heading">
              <span>
                {
                  (
                    {
                      browse: "浏览",
                      properties: "组件属性",
                      source: "源码与理解",
                      ai: "和 AI 一起搭",
                      theme: "外观",
                      changes: "代码改动",
                    } as Record<string, string>
                  )[panel]
                }
              </span>
              {object && (panel === "source" || panel === "properties") && (
                <button
                  type="button"
                  className="inspector-switch"
                  onClick={() =>
                    setPanel(panel === "source" ? "properties" : "source")
                  }
                >
                  {panel === "source" ? "组件属性" : "源码与理解"}
                </button>
              )}
              <button
                type="button"
                aria-label="关闭详情"
                onClick={() => setPanel("")}
              >
                ×
              </button>
            </div>
            {panel === "browse" ? (
              <p>选择组件</p>
            ) : panel === "properties" ? (
              <Inspector
                board={b}
                viewId={viewId}
                call={call}
                operate={operate}
                onOpenSettings={() => applyNav("settings")}
                onOpenLink={(url) => {
                  const safe = safeUrl(url);
                  if (safe) openLink(safe);
                }}
              />
            ) : panel === "changes" ? (
              <ChangePanel
                board={b}
                viewId={viewId}
                busy={busy}
                action={action}
              />
            ) : (
              <section className="source-inspector">
                <GuidePanel
                  board={b}
                  busy={busy}
                  onFocus={(focus) =>
                    void action("sand_edit_view", {
                      revision: b.revision,
                      viewId,
                      guideFocus: focus,
                    })
                  }
                  onDocument={(o) => void read(o)}
                />
                {object && (
                  <>
                    <h2>{object.title}</h2>
                    <small>{object.source?.path}</small>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void read(object)}
                    >
                      查看源码依据
                    </button>
                    {source && (
                      <>
                        <small>
                          {source.reference?.path}:{source.reference?.startLine}
                        </small>
                        <pre className="source">{source.text}</pre>
                        {source.nextLine && (
                          <button
                            type="button"
                            onClick={async () =>
                              setSource(
                                await action("sand_read_source", {
                                  objectId: source.objectId || object.id,
                                  startLine: source.nextLine,
                                }),
                              )
                            }
                          >
                            继续读取下一段
                          </button>
                        )}
                      </>
                    )}
                    <h3>同文件代码入口</h3>
                    {b.objects
                      .filter(
                        (o) =>
                          o.kind === "symbol" &&
                          o.source?.path === object.source?.path &&
                          o.workspaceId === object.workspaceId,
                      )
                      .slice(0, 40)
                      .map((o) => (
                        <button
                          className="source-choice"
                          type="button"
                          key={o.id}
                          onClick={() => create("object", o.title, {}, o.id)}
                        >
                          {o.title}
                        </button>
                      ))}
                    <button type="button" onClick={() => setPanel("changes")}>
                      表达代码改动
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void action("sand_refresh_board")}
                >
                  刷新源码与核对结果
                </button>
              </section>
            )}
          </aside>
        )}
      </div>
      {pendingCreate &&
        pendingCreate.operation.workspaceId === b.workspaceId &&
        pendingCreate.operation.boardId === (view?.spaceId ?? b.id) && (
          <CreateObjectDialog
            title={pendingCreate.operation.title}
            schema={pendingCreate.schema}
            initial={pendingCreate.operation.data ?? {}}
            associations={pendingCreate.associations}
            onCancel={() => setPendingCreate(undefined)}
            onCreate={async (data, associationIds) => {
              const result = await operate({
                ...pendingCreate.operation,
                data,
                contextDefaults: associationIds,
                reportError: true,
              });
              if (result?.error)
                return result.error.message || "没有创建组件，请重试。";
              if (!result) return "没有创建组件，请重试。";
              setPendingCreate(undefined);
              return undefined;
            }}
          />
        )}
      <WhiteboardAI
        board={b}
        viewId={viewId}
        open={panel === "ai"}
        focusScope={aiFocus}
        ready={aiMode === "host" && Boolean(sendToHost)}
        hostEvents={hostEvents}
        send={sendToHost}
        follow={followHostTasks}
        reconcile={reconcileHostTask}
        cancel={onCancelHostTask}
        onClose={() => setPanel("")}
        onConnect={() => {
          setPanel("");
          applyNav("help");
        }}
      />
    </main>
  );
}
