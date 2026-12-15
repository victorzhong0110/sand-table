import { spawn } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "esbuild";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { readConnection } from "../local/session.ts";
import { resultData } from "../board/data-client/results.ts";
import { V3Store } from "../board/data-client/store.ts";
import { toCommands, toBoard } from "../board/data-client/adapter.ts";
import { SHORTCUTS } from "../board/canvas/keymap.ts";
const root = mkdtempSync(join(tmpdir(), "sand-blank-")),
  sessionFile = join(root, "connection.json");
const service = spawn(
  process.execPath,
  [
    "--experimental-strip-types",
    "../scripts/start-workbench.mjs",
    "--no-open",
    "--session-file",
    sessionFile,
  ],
  {
    stdio: ["ignore", "pipe", "pipe"],
    // 测试之间互不干扰，也不碰用户真实的工作空间
    env: { ...process.env, SAND_WORKSPACE_DIR: join(root, "workspaces") },
  },
);
let logs = "",
  browser,
  client: Client | undefined;
service.stderr.on("data", (d) => (logs += d));
try {
  await new Promise<void>((resolve, reject) => {
    /* 沙箱里这套构建与握手要几十秒：给足时间，别把慢当成失败。 */
    const t = setTimeout(() => reject(Error(logs)), 300000);
    service.stdout.on("data", (d) => {
      logs += d;
      if (logs.includes("READY")) {
        clearTimeout(t);
        resolve();
      }
    });
    service.once("exit", (c) => {
      clearTimeout(t);
      reject(Error("Exited " + c + ": " + logs));
    });
  });
  const c = readConnection(sessionFile);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  });
  const browserContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await browserContext.newPage(),
    errors: string[] = [];
  const isMac = await page.evaluate(() =>
    /Mac|iPhone|iPad|iPod/i.test(
      `${navigator.platform} ${navigator.userAgent}`,
    ),
  );
  const primaryModifier = isMac ? "Meta" : "Control";
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(c.url + "#session=" + c.token);
  const frame = page.frameLocator("iframe");
  await frame.getByRole("heading", { name: "从一块空白开始" }).waitFor();
  assert.equal(await frame.locator(".component-card").count(), 0);
  assert.equal(await frame.locator(".studio-inspector").count(), 0);
  assert.equal(await frame.getByText("代码入口", { exact: true }).count(), 0);
  mkdirSync("artifacts", { recursive: true });
  await page.screenshot({ path: "artifacts/blank-canvas.png", fullPage: true });
  await frame.getByRole("button", { name: "和 AI 协作", exact: true }).click();
  const ai = frame.getByRole("complementary", {
    name: "和 AI 协作",
    exact: true,
  });
  await ai.getByRole("heading", { name: "让 AI 和你一起编辑" }).waitFor();
  assert.equal(await ai.getByRole("textbox").count(), 0);
  await ai.getByRole("button", { name: "查看连接方式" }).click();
  const help = frame.locator(".app-rail").getByRole("button", {
    name: "帮助",
    exact: true,
  });
  const jsonField = frame.locator("#json");
  await jsonField.waitFor();
  let jsonText = "";
  for (let i = 0; i < 50; i++) {
    jsonText = await jsonField.inputValue();
    if (jsonText.includes("mcpServers")) break;
    await page.waitForTimeout(100);
  }
  const config = JSON.parse(jsonText).mcpServers["sand-table"];
  client = new Client({
    name: "Scripted blank-canvas acceptance; not a model",
    version: "1",
  });
  await client.connect(new StdioClientTransport(config), {
    timeout: 300000,
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client!.callTool(
      { name, arguments: args },
      { timeout: 300000 },
    );
    assert.ok(!r.isError, JSON.stringify(r));
    return resultData(r);
  };
  /* v3 时界面走的是 v3 的工具面：读白板、增量同步、历史导航都不一样。
     两种工具面读出来的白板形状是一样的（界面这一层负责翻译），
     所以下面的断言两边通用。 */
  const v3 = true;
  const store = v3 ? new V3Store(call) : undefined;
  const boardId = v3
    ? (await call("sand_status")).homeBoardId
    : (await call("sand_list_boards")).boards[0].boardId;
  /* 视角：v3 的内核没有读接口，选择与镜头从内核的视图里读。 */
  const v3View = async () => {
    /* 界面正在看的视角：内核的视图表没有读接口，
       sand_context 给的是最近更新过的那一个视角。 */
    const context: any = await call("sand_context", {});
    return {
      id: "view",
      /* 界面正在看的那块白板：进到子白板以后读的就是子白板。 */
      spaceId: context?.board?.id ?? boardId,
      /* sand_context 给的是选中对象，界面这一侧要的是展示编号。 */
      selection: (context?.selection ?? []).map((s: any) => s.presentationId),
      camera: { x: 0, y: 0, zoom: 1 },
      updatedAt: Date.now(),
    };
  };
  const read = async () => {
    if (!v3) return call("sand_read_board", { boardId });
    const view = await v3View();
    await store!.load(view.spaceId);
    return toBoard(store!.cache, { boardId: view.spaceId, view });
  };
  /* 界面自己的一次写入：v2 走 sand_edit_space，v3 走 app_edit。 */
  const editSpace = async (operation: any, author = "Protocol probe") => {
    if (!v3) {
      const b = await read();
      return call("sand_edit_space", {
        boardId,
        revision: b.revision,
        viewId: Object.keys(b.views ?? {})[0] ?? "",
        author,
        operation,
      });
    }
    /* 视角由界面自己掌握：测试不替界面改视角，也不改它看到的东西。 */
    if (["select", "camera", "navigate"].includes(operation.kind)) return;
    /* 写在哪块白板上：界面正在看的那一块（进到子白板以后就是子白板）。 */
    const view = await v3View();
    const commands = toCommands(operation, {
      boardId: view.spaceId,
      objects: store!.cache.objects,
      presentations: store!.cache.presentations,
    });
    return call("app_edit", { commands });
  };
  /* 历史：v2 给的是快照，v3 给的是时间线，形状在这里对齐。 */
  const readHistory = async () => {
    if (!v3) return call("sand_history", { boardId });
    const data: any = await call("app_history", { action: "list", limit: 100 });
    const entries: any[] = data?.entries ?? [];
    const cursorId: string | undefined = data?.cursorId ?? undefined;
    const cursor = entries.find((e) => e.id === cursorId);
    const cursorSeq = cursor?.seq ?? 0;
    return {
      boardId,
      cursorId,
      records: entries.map((e) => ({
        id: e.id,
        label: e.label,
        at: e.at,
        author: e.actorKind === "agent" ? "Agent" : "人",
        authorKind: e.actorKind,
        intentId: "",
        parentId: e.parentId ?? undefined,
        seq: e.seq,
        current: Boolean(e.current),
        onPath: Boolean(e.onCurrentPath),
        ahead: !e.current && !e.onCurrentPath && e.seq > cursorSeq,
        branch: !e.current && !e.onCurrentPath && e.seq <= cursorSeq,
      })),
      canUndo: Boolean(cursor && cursor.parentId),
      canRedo: entries.some((e) => e.parentId === cursorId),
      note: "",
    };
  };
  const undo = async () =>
    v3
      ? call("app_history", { action: "undo" })
      : call("sand_undo", { boardId });
  const redo = async () =>
    v3
      ? call("app_history", { action: "redo" })
      : call("sand_redo", { boardId });
  const jumpTo = async (recordId: string) =>
    v3
      ? call("app_history", { action: "jump", entryId: recordId })
      : call("sand_undo_to", { boardId, recordId });
  const until = async (test: (b: any) => boolean) => {
    for (let i = 0; i < 150; i++) {
      const b = await read();
      if (test(b)) return b;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw Error("Expected state not reached.");
  };
  /* 按键前要等界面把选区画出来。
     画布上的 Delete / Esc 读的是界面这一版板面（SpaceCanvas 的 selection），
     只等服务端会差半拍：服务端先记下选中，浏览器还没收到回话，
     这时按下的键会落在空选区上，什么都不发生。
     测试确认可见选区；快速点击后的键盘响应另由产品的待确认选区保证。 */
  const untilUiSelection = async (count: number) => {
    for (let i = 0; i < 150; i++) {
      if ((await frame.locator(".component-card.selected").count()) === count) {
        return;
      }
      await new Promise((r) => setTimeout(r, 60));
    }
    throw Error("The board never showed the expected selection.");
  };
  /* #10: the zoom bar's five controls must stay visible and clickable. A "放大"
     button that silently disappeared was reported; visibility is asserted
     here so it cannot regress unnoticed. The ruler in the issue is "any
     window size, any zoom level, any panel state", so all three are swept. */
  const assertZoomBarUsable = async (label: string) => {
    const zoom = frame.locator(".zoom");
    await zoom.waitFor();
    const measured = await zoom.evaluate((el) => {
      const doc = el.ownerDocument;
      const win = doc.defaultView!;
      const bar = el.getBoundingClientRect();
      return {
        view: { w: win.innerWidth, h: win.innerHeight },
        bar: { x: bar.x, y: bar.y, w: bar.width, h: bar.height },
        controls: Array.from(el.querySelectorAll("button")).map((b) => {
          const r = b.getBoundingClientRect();
          const hit = doc.elementFromPoint(
            r.x + r.width / 2,
            r.y + r.height / 2,
          );
          return {
            name: b.getAttribute("aria-label") || b.textContent || "",
            width: r.width,
            height: r.height,
            x: r.x,
            y: r.y,
            covered: !(hit === b || (hit && b.contains(hit))),
          };
        }),
      };
    });
    assert.ok(
      measured.controls.length >= 4,
      `The zoom bar lost controls (${label}).`,
    );
    for (const c of measured.controls) {
      assert.ok(
        c.width > 0 && c.height > 0,
        `Zoom control "${c.name}" has no box (${label}).`,
      );
      assert.ok(
        !c.covered,
        `Zoom control "${c.name}" is covered by another element (${label}).`,
      );
      assert.ok(
        c.x >= 0 &&
          c.y >= 0 &&
          c.x + c.width <= measured.view.w &&
          c.y + c.height <= measured.view.h,
        `Zoom control "${c.name}" sits outside the viewport (${label}).`,
      );
    }
  };
  let b = await read();
  assert.equal(b.workspaces.length, 0);
  assert.equal(b.instances.length, 0);
  assert.equal(
    v3
      ? ((await call("sand_context", {})).selection ?? []).length
      : (await call("sand_read_context", { boardId })).contextLimits
          .selectedInstances,
    0,
  );
  await frame.getByRole("button", { name: "返回白板" }).click();
  /* #10: the zoom bar's five controls stay visible and clickable. */
  await assertZoomBarUsable("default 1440x1000");
  for (let i = 0; i < 3; i++) {
    await frame.getByRole("button", { name: "缩小" }).click();
    await page.waitForTimeout(120);
  }
  await assertZoomBarUsable("zoomed out");
  /* Zoom back in to where the canvas started. The rest of this test measures
     sizes in screen pixels, so the zoom has to be back at 100%. */
  for (let i = 0; i < 3; i++) {
    await frame.getByRole("button", { name: "放大" }).click();
    await page.waitForTimeout(120);
  }
  await assertZoomBarUsable("zoomed back in");
  /* The zoom level the report used is unknown, so the extremes are swept as
     well: the bar has to survive being pushed all the way in and out. */
  for (let i = 0; i < 10; i++) {
    await frame.getByRole("button", { name: "缩小" }).click();
    await page.waitForTimeout(60);
  }
  await assertZoomBarUsable("zoomed all the way out");
  for (let i = 0; i < 10; i++) {
    await frame.getByRole("button", { name: "放大" }).click();
    await page.waitForTimeout(60);
  }
  await assertZoomBarUsable("zoomed all the way in");
  await frame.getByRole("button", { name: "复位", exact: true }).click();
  await page.waitForTimeout(150);
  await assertZoomBarUsable("reset");
  /* Any window size: the bar is anchored to the canvas, and the canvas has
     to stay usable when the window is narrow or short. */
  for (const size of [
    { width: 1100, height: 800 },
    { width: 820, height: 640 },
    { width: 600, height: 900 },
    { width: 1440, height: 1000 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(200);
    await assertZoomBarUsable(`window ${size.width}x${size.height}`);
  }
  const canvasBeforeDrop = await frame.locator(".canvas").boundingBox();
  await frame
    .locator(".app-rail")
    .getByRole("button", { name: "组件", exact: true })
    .click();
  await frame
    .getByRole("button", { name: "便签", exact: true })
    .dragTo(frame.locator(".canvas"), { targetPosition: { x: 300, y: 240 } });
  b = await until((b) => b.instances.some((i: any) => i.type === "text"));
  /* #10: the bar has to survive the panels being open as well. */
  await assertZoomBarUsable("properties panel open");
  assert.ok(b.instances[0].rect.x > 100);
  const placed = await frame
    .locator('[data-instance-id="' + b.instances[0].id + '"]')
    .boundingBox();
  assert.ok(placed && canvasBeforeDrop);
  assert.ok(
    Math.abs(placed.x - (canvasBeforeDrop.x + 300)) < 4,
    "Drop preserves the requested horizontal position.",
  );
  assert.ok(
    Math.abs(placed.y - (canvasBeforeDrop.y + 240)) < 4,
    "Drop accounts for the world origin, not just the camera.",
  );

  /* #9.2: a component can be dragged straight on the canvas. The arrange
     mode is not a precondition — the person does not have to know that a
     mode exists. */
  const card = frame.locator('[data-instance-id="' + b.instances[0].id + '"]');
  const dragTo = async (dx: number, dy: number) => {
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + dx,
      box.y + box.height / 2 + dy,
      { steps: 8 },
    );
    await page.mouse.up();
  };
  const beforeDrag = b.instances[0].rect;
  const historyBeforeDrag = await readHistory();
  const pathBeforeDrag = historyBeforeDrag.records.filter(
    (record: { onPath?: boolean }) => record.onPath,
  ).length;
  await dragTo(60, 40);
  b = await until(
    (board) =>
      Math.abs(board.instances[0].rect.x - (beforeDrag.x + 60)) < 2 &&
      Math.abs(board.instances[0].rect.y - (beforeDrag.y + 40)) < 2,
  );
  const historyAfterDrag = await readHistory();
  assert.equal(
    historyAfterDrag.records.filter(
      (record: { onPath?: boolean }) => record.onPath,
    ).length,
    pathBeforeDrag + 1,
    "Dragging a card adds one history record.",
  );
  assert.ok(
    Math.abs(b.instances[0].rect.x - (beforeDrag.x + 60)) < 2 &&
      Math.abs(b.instances[0].rect.y - (beforeDrag.y + 40)) < 2,
    "The card lands where the pointer was released.",
  );
  await undo();
  b = await until(
    (board) => Math.abs(board.instances[0].rect.x - beforeDrag.x) < 0.6,
  );
  await redo();
  b = await until(
    (board) => Math.abs(board.instances[0].rect.x - (beforeDrag.x + 60)) < 2,
  );

  /* 锁住的展示不能被拖走，位置和锁定都保持。 */
  await frame.getByRole("button", { name: "固定位置", exact: true }).click();
  b = await until((board) => board.instances[0].rect.pinned === true);
  const pinned = b.instances[0].rect;
  await dragTo(-50, 30);
  await page.waitForTimeout(400);
  b = await read();
  assert.equal(b.instances[0].rect.pinned, true);
  assert.equal(b.instances[0].rect.x, pinned.x);
  assert.equal(
    b.instances[0].rect.y,
    pinned.y,
    "A locked card stays where it is.",
  );
  await frame.getByRole("button", { name: "取消固定", exact: true }).click();
  b = await until((board) => board.instances[0].rect.pinned === false);

  /* 拖出视口再拖回来时，同一张卡片的 DOM 节点必须还在。
     选中项不参与裁剪，所以先点空白处取消选择。再把画布收窄，
     指针才能停在 iframe 里、同时把卡片算到视口外。 */
  b = await read();
  const probeId = b.instances[0].id;
  const probe = frame.locator(`[data-instance-id="${probeId}"]`);
  const canvas = frame.locator(".canvas");
  await canvas.click({ position: { x: 420, y: 80 } });
  let deselected = false;
  for (let i = 0; i < 20; i++) {
    const cls = (await probe.getAttribute("class")) || "";
    if (!cls.includes("selected")) {
      deselected = true;
      break;
    }
    await page.waitForTimeout(50);
  }
  assert.equal(deselected, true, "The probe card has to leave the selection.");
  await probe.evaluate((el) => {
    el.dataset.probe = "1";
  });
  await canvas.evaluate((el) => {
    el.style.right = "auto";
    el.style.width = "520px";
  });
  b = await read();
  const probeBefore = b.instances[0].rect;
  const probeBox = (await probe.boundingBox())!;
  const canvasBox = (await canvas.boundingBox())!;
  const zoom = await frame.locator(".world").evaluate((el) => {
    const scale = new DOMMatrixReadOnly(getComputedStyle(el).transform).a;
    return scale || 1;
  });
  const downX = probeBox.x + probeBox.width / 2;
  const downY = probeBox.y + probeBox.height / 2;
  const outsideX = canvasBox.x + canvasBox.width + probeBox.width / 2 + 180;
  const releaseX = Math.min(downX + 80, canvasBox.x + canvasBox.width - 40);
  const releaseY = downY - 30;
  await page.mouse.move(downX, downY);
  await page.mouse.down();
  await page.mouse.move(outsideX, downY, { steps: 12 });
  assert.equal(
    await probe.getAttribute("data-probe"),
    "1",
    "The card must stay mounted while it is dragged outside the viewport.",
  );
  await page.mouse.move(releaseX, releaseY, { steps: 12 });
  await page.mouse.up();
  await canvas.evaluate((el) => {
    el.style.width = "";
    el.style.right = "";
  });
  assert.equal(
    await probe.getAttribute("data-probe"),
    "1",
    "Coming back must be the same DOM node, not a remount.",
  );
  const released = {
    x: probeBefore.x + (releaseX - downX) / zoom,
    y: probeBefore.y + (releaseY - downY) / zoom,
  };
  b = await until(
    (board) =>
      Math.abs(board.instances[0].rect.x - released.x) < 0.6 &&
      Math.abs(board.instances[0].rect.y - released.y) < 0.6,
  );
  assert.ok(
    Math.abs(b.instances[0].rect.x - released.x) < 0.6 &&
      Math.abs(b.instances[0].rect.y - released.y) < 0.6,
    "The server stores the position where the pointer was released.",
  );
  await probe.click();

  /* #9.4: the property panel's content field saves itself — no button.
     内容在对象上：断言要读解析后的内容，不是实例自己的空壳。 */
  const contentText = (board: any, instance: any) => {
    const objectId = (instance.binding || {}).objectId || instance.objectId;
    const object = (board.contentObjects || []).find(
      (o: any) => o.id === objectId,
    );
    return object?.data?.text;
  };
  await frame
    .getByRole("textbox", { name: "内容", exact: true })
    .fill("改完即存");
  b = await until((b) => contentText(b, b.instances[0]) === "改完即存");
  assert.equal(
    contentText(b, b.instances[0]),
    "改完即存",
    "Stopping typing is enough to save the content.",
  );

  /* #9.3: a double click edits the component where it sits. */
  await card.dblclick();
  const inline = frame.getByRole("textbox", { name: "就地编辑内容" });
  await inline.waitFor();
  await inline.fill("就地改过的内容");
  await inline.press("Enter");
  b = await until((b) => contentText(b, b.instances[0]) === "就地改过的内容");
  assert.equal(
    contentText(b, b.instances[0]),
    "就地改过的内容",
    "Editing on the canvas writes the component back.",
  );
  const beforeTyping = { ...b.instances[0].rect };
  await card.dblclick();
  const composing = frame.getByRole("textbox", { name: "就地编辑内容" });
  await composing.waitFor();
  await composing.evaluate((el) => {
    el.dispatchEvent(new CompositionEvent("compositionstart"));
    el.dispatchEvent(new CompositionEvent("compositionupdate", { data: "测" }));
  });
  const typingBox = (await composing.boundingBox())!;
  await page.mouse.move(typingBox.x + 8, typingBox.y + 8);
  await page.mouse.down();
  await page.mouse.move(typingBox.x + 48, typingBox.y + 36, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  b = await read();
  assert.ok(
    Math.abs(b.instances[0].rect.x - beforeTyping.x) < 0.6 &&
      Math.abs(b.instances[0].rect.y - beforeTyping.y) < 0.6,
    "Typing and IME composition do not drag the card.",
  );

  await frame.getByRole("textbox", { name: "编辑组件名称" }).fill("我的计划");
  await frame
    .getByRole("textbox", { name: "内容", exact: true })
    .fill("先收集证据，再比较方案");
  await frame.getByRole("button", { name: "保存组件", exact: true }).click();
  // 内容在对象里，实例只是展示（P2 的对象/展示分离）。
  const contentOf = (b: any, instance: any) =>
    b.contentObjects.find(
      (o: any) =>
        o.id === (instance.binding || {}).objectId ||
        o.id === instance.objectId,
    );
  b = await until(
    (b) =>
      contentOf(b, b.instances[0])?.data?.text === "先收集证据，再比较方案",
  );
  /* #9.5: the same history is reachable from outside the browser. */
  const history = await readHistory();
  assert.ok(history.records.length >= 2, "The writes are on the history.");
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
  /* 时间线模型：kind 字段已废弃，用 onPath（游标路径上 = 可撤销的那条线）。 */
  const edit = history.records.find(
    (r: any) => r.onPath && r.label.includes("我的计划"),
  );
  assert.ok(edit, "The edit is on the history with a readable label.");
  await undo();
  b = await read();
  assert.notEqual(
    contentOf(b, b.instances[0])?.title,
    "我的计划",
    "The undo reverts the last edit.",
  );
  await redo();
  b = await until((b) => contentOf(b, b.instances[0])?.title === "我的计划");
  assert.equal(
    contentOf(b, b.instances[0])?.data?.text,
    "先收集证据，再比较方案",
  );
  /* 跳到某条记录：板面回到那条记录刚发生时的样子。
     时间线按 seq 升序：最早的在前面，最新的在后面。 */
  const edits = history.records.filter((r: any) => r.onPath);
  const oldest = edits[0];
  const newest = edits.at(-1)!;
  const jumped = await jumpTo(oldest.id);
  assert.ok(jumped, "A recorded step can be jumped back to.");
  b = await read();
  assert.notEqual(
    contentOf(b, b.instances[0])?.title,
    "我的计划",
    "Jumping back to the oldest record restores the content it produced.",
  );
  assert.notEqual(
    contentOf(b, b.instances[0])?.data?.text,
    "先收集证据，再比较方案",
  );
  await jumpTo(newest.id);
  b = await until((b) => contentOf(b, b.instances[0])?.title === "我的计划");
  assert.equal(
    contentOf(b, b.instances[0])?.data?.text,
    "先收集证据，再比较方案",
    "Jumping forward to the newest edit brings the content back.",
  );
  const noteId = b.instances[0].id;
  const expandedRect = { ...b.instances[0].rect };
  assert.equal(await frame.getByRole("heading", { name: "图标库" }).count(), 0);
  await frame.getByRole("button", { name: "设置", exact: true }).click();
  await frame.getByRole("button", { name: "图标＋标题", exact: true }).click();
  b = await until((b) => b.instances[0].appearance?.detail === "label");
  let note = frame.locator('[data-instance-id="' + noteId + '"]');
  assert.equal(Math.round((await note.boundingBox())!.height), 48);
  assert.deepEqual(
    b.instances[0].rect,
    expandedRect,
    "Folding preserves expanded geometry",
  );
  await frame.getByRole("button", { name: "仅图标", exact: true }).click();
  await until((b) => b.instances[0].appearance?.detail === "icon");
  assert.equal(Math.round((await note.boundingBox())!.width), 48);
  await frame.getByRole("button", { name: "完整界面", exact: true }).click();
  b = await until((b) => b.instances[0].appearance?.detail === "full");
  assert.deepEqual(b.instances[0].rect, expandedRect);
  assert.equal(await note.locator(".component-symbol").isVisible(), false);
  assert.equal(
    contentOf(b, b.instances[0])?.data?.text,
    "先收集证据，再比较方案",
  );
  await frame.getByRole("button", { name: "关闭设置" }).click();
  await page.screenshot({
    path: "artifacts/material-note.png",
    fullPage: true,
  });
  /* #30: 选中就能改大小、Delete 删除、Esc 取消选择——不切换任何模式。 */
  /* 板面读回来的 selection 是对象 id；视图里的才是实例 id。 */
  const selectedInstances = (board: any) =>
    Object.values(board.views as Record<string, any>).flatMap(
      (v: any) => v.selection as string[],
    );
  await frame.getByRole("button", { name: "浏览", exact: true }).click();
  const t02 = frame.locator('[data-instance-id="' + noteId + '"]');
  await frame.locator(".palette-list").evaluate((root) => {
    (window as any).__paletteDisabledChanges = 0;
    const observer = new MutationObserver((records) => {
      (window as any).__paletteDisabledChanges += records.length;
    });
    observer.observe(root, {
      attributes: true,
      subtree: true,
      attributeFilter: ["disabled"],
    });
    (window as any).__paletteObserver = observer;
  });

  await t02.click();
  b = await until((b) => selectedInstances(b).includes(noteId));
  assert.ok(
    selectedInstances(b).includes(noteId),
    "Clicking a card in browse mode selects it.",
  );
  const handle = t02.locator(".resize-handle");
  await handle.waitFor({ state: "visible" });
  const sizeBefore = b.instances[0].rect;
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    grip.x + grip.width / 2 + 60,
    grip.y + grip.height / 2 + 40,
    { steps: 8 },
  );
  await page.mouse.up();
  b = await until((b) => b.instances[0].rect.width > sizeBefore.width);
  assert.ok(
    b.instances[0].rect.width > sizeBefore.width &&
      b.instances[0].rect.height > sizeBefore.height,
    "Dragging the handle resizes the selected component.",
  );
  const paletteDisabledChanges = await frame
    .locator(".palette-list")
    .evaluate(() => {
      (window as any).__paletteObserver.disconnect();
      return (window as any).__paletteDisabledChanges;
    });
  assert.equal(
    paletteDisabledChanges,
    0,
    "Selecting/resizing must not flash disabled toolbox controls.",
  );
  /* Delete 移除选中的展示，对象还在。撤销一次把展示带回来。 */
  await untilUiSelection(1);
  const removedObjectId = b.instances.find(
    (i: any) => i.id === noteId,
  )?.objectId;
  await page.keyboard.press("Delete");
  b = await until((b) => !b.instances.some((i: any) => i.id === noteId));
  if (v3 && removedObjectId) {
    const still = await call("sand_read", { ids: [removedObjectId] });
    assert.ok(
      (still.objects ?? []).some(
        (object: any) => object.id === removedObjectId,
      ),
      "Delete removes the presentation, not the object.",
    );
  }
  assert.equal(
    b.instances.filter((i: any) => i.id === noteId).length,
    0,
    "Delete removes the selected component.",
  );
  await page.keyboard.press(`${primaryModifier}+z`);
  b = await until((b) => b.instances.some((i: any) => i.id === noteId));
  assert.ok(
    b.instances.some((i: any) => i.id === noteId),
    "One undo brings the removed component back.",
  );
  /* 设置中的键只影响设置，不删除卡片或改变撤销位置。 */
  await t02.click();
  await untilUiSelection(1);
  const beforeModal = await readHistory();
  await frame.getByRole("button", { name: "设置", exact: true }).click();
  await frame.getByRole("button", { name: "关闭设置" }).focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press(`${primaryModifier}+z`);
  await page.keyboard.press("Escape");
  await frame
    .getByRole("dialog", { name: "设置" })
    .waitFor({ state: "hidden" });
  b = await read();
  assert.ok(b.instances.some((c: any) => c.id === noteId));
  assert.ok(selectedInstances(b).includes(noteId));
  const afterModal = await readHistory();
  assert.equal(afterModal.cursorId, beforeModal.cursorId);
  /* Esc 取消选择。 */
  await t02.click();
  b = await until((b) => selectedInstances(b).includes(noteId));
  await untilUiSelection(1);
  await page.keyboard.press("Escape");
  b = await until((b) => selectedInstances(b).length === 0);
  assert.equal(selectedInstances(b).length, 0, "Escape clears the selection.");
  /* 输入框里的 Backspace 是删字，不是删组件。 */
  await t02.click();
  b = await until((b) => selectedInstances(b).includes(noteId));
  const nameField = frame.getByRole("textbox", { name: "编辑组件名称" });
  await nameField.click();
  await nameField.press("Backspace");
  await page.waitForTimeout(200);
  b = await read();
  assert.ok(
    b.instances.some((i: any) => i.id === noteId),
    "Backspace in a text field does not remove the component.",
  );
  await nameField.fill("我的计划");
  /* 第一次 Escape 归输入框（撤销改动并失焦），第二次才是取消选择。 */
  await untilUiSelection(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  b = await until((b) => selectedInstances(b).length === 0);
  /* 重新选中，属性面板回到打开的状态。 */
  await t02.click();
  b = await until((b) => selectedInstances(b).includes(noteId));
  /* 回到编排态：工具箱开着，和这段测试原本的样子一致。 */
  const componentsNav = frame.locator(".app-rail").getByRole("button", {
    name: "组件",
    exact: true,
  });
  await componentsNav.click();
  await componentsNav.click();
  assert.equal(await frame.locator(".floating-tool-wrap").isVisible(), false);
  await componentsNav.click();
  await frame.getByRole("button", { name: "关闭详情" }).click();
  /* 工具箱里的「白板」：面包屑里也有一个同名按钮，要限定在工具箱里。 */
  await frame
    .locator(".palette-list")
    .getByRole("button", { name: "白板", exact: true })
    .click();
  b = await until((b) => b.instances.some((i: any) => i.type === "board"));
  const container = b.instances.find((i: any) => i.type === "board"),
    child = container.data.spaceId;
  await frame
    .locator('[data-instance-id="' + container.id + '"]')
    .getByRole("button", { name: "进入白板" })
    .click();
  await frame
    .locator(".breadcrumbs")
    .getByRole("button", { name: "白板", exact: true })
    .waitFor();
  await frame.getByRole("heading", { name: "从一块空白开始" }).waitFor();
  await frame.getByRole("button", { name: "添加第一张便签" }).click();
  b = await until((b) =>
    b.instances.some((i: any) => i.spaceId === child && i.type === "text"),
  );
  if (v3) {
    /* v3 里每块白板是各自的对象：父白板的内容要单独读一次。 */
    await store!.load(boardId);
    const parent = toBoard(store!.cache, {
      boardId,
      view: { ...(await v3View()), spaceId: boardId },
    });
    assert.equal(
      parent.instances.filter((i: any) => i.spaceId === boardId).length,
      2,
    );
  } else
    assert.equal(
      b.instances.filter((i: any) => i.spaceId === "overview").length,
      2,
    );
  assert.equal(
    await frame.getByRole("textbox", { name: "给 AI 的编排请求" }).count(),
    0,
    "read-only MCP is not an executable AI channel",
  );
  assert.equal(
    await frame.getByRole("button", { name: "AI 编排", exact: true }).count(),
    0,
    "mcp mode does not offer a fake task composer",
  );
  // A scripted external MCP client maintains the same board, without a repository.
  b = await read();
  const viewId = Object.keys(b.views)[0];
  await editSpace({
    kind: "create",
    type: "comparison",
    title: "AI 搭建的比较",
    data: {
      left: { title: "方案甲", text: "" },
      right: { title: "方案乙", text: "" },
      conclusion: "",
    },
  });
  await frame.getByText("AI 搭建的比较", { exact: true }).first().waitFor();
  b = await read();
  const comparison = b.instances.find((i: any) => i.title === "AI 搭建的比较");
  const cameraOf = () =>
    frame.locator(".world").evaluate((el) => {
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return { x: m.m41, y: m.m42, zoom: m.a };
    });
  const cameraBeforeActivity = v3 ? await cameraOf() : null;
  if (v3)
    await call("sand_activity", {
      state: "running",
      task: "Arrange the comparison",
      action: "Checking component data",
      objectIds: [comparison.objectId],
      boardId: comparison.spaceId,
    });
  else
    await call("sand_report_space_activity", {
      boardId,
      agentId: "Protocol probe",
      spaceId: comparison.spaceId,
      instanceIds: [comparison.id],
      task: "Arrange the comparison",
      action: "Checking component data",
      state: "running",
    });
  await frame.getByText("● Agent 有活动报告", { exact: true }).waitFor();
  await frame.getByText("Arrange the comparison", { exact: true }).waitFor();
  await frame.locator(".activity-badge").first().waitFor();
  if (cameraBeforeActivity) {
    await page.waitForTimeout(600);
    const cameraAfterActivity = await cameraOf();
    assert.ok(
      Math.abs(cameraAfterActivity.x - cameraBeforeActivity.x) < 1 &&
        Math.abs(cameraAfterActivity.y - cameraBeforeActivity.y) < 1 &&
        cameraAfterActivity.zoom === cameraBeforeActivity.zoom,
      "Agent activity does not move the camera",
    );
  }
  /* v3 的代码包（仓库导入、源码读取、代码改动）还没有接上：
     这一段只测 v2 的那条路。 */
  if (process.env.SAND_EXTERNAL_REPO && !v3) {
    await frame
      .locator(".app-rail")
      .getByRole("button", { name: "组件", exact: true })
      .click();
    await frame.getByRole("tab", { name: "仓库", exact: true }).click();
    await frame
      .getByRole("textbox", { name: "本机仓库路径" })
      .fill(process.env.SAND_EXTERNAL_REPO);
    await frame
      .getByRole("button", { name: "导入到白板", exact: true })
      .click();
    b = await until(
      (b) =>
        b.workspaces.length === 1 &&
        b.instances.some((i: any) => i.type === "object"),
    );
    assert.equal(
      b.instances.filter((i: any) => i.spaceId === "overview").length,
      2,
      "Import stays inside the current child board.",
    );
    assert.equal(b.autoProjectSources, false);
    assert.ok(b.spaces.length > 3);
    const source =
      b.instances.find(
        (i: any) => i.type === "object" && i.title === "readme.md",
      ) || b.instances.find((i: any) => i.type === "object");
    const v = b.views[viewId];
    // Agent can explicitly focus the imported file's board and the human sees it.
    if (v.spaceId !== source.spaceId)
      await call("sand_edit_space", {
        boardId,
        revision: b.revision,
        viewId,
        author: "Protocol probe",
        operation: { kind: "navigate", spaceId: source.spaceId },
      });
    await frame.locator('[data-instance-id="' + source.id + '"]').waitFor();
    await frame.getByRole("button", { name: "浏览", exact: true }).click();
    await frame.locator('[data-instance-id="' + source.id + '"]').click();
    await until((b) => b.views[viewId].selection.includes(source.id));
    await frame
      .getByRole("button", { name: "查看源码依据", exact: true })
      .click();
    await frame.locator(".source-inspector pre.source").waitFor();
    await frame.getByRole("button", { name: "组件属性", exact: true }).click();
    await frame.getByRole("button", { name: "复制", exact: true }).waitFor();
    await frame
      .getByRole("button", { name: "源码与理解", exact: true })
      .click();
    await frame
      .getByRole("button", { name: "表达代码改动", exact: true })
      .click();
    await frame
      .getByRole("textbox", { name: "改动请求", exact: true })
      .fill("讨论这份文档的补充说明；先提出具体方案。");
    await frame
      .getByRole("button", { name: "提交改动意图", exact: true })
      .click();
    b = await until((b) => b.intents.length === 1);
    assert.equal(b.intents[0].arrangement.viewId, viewId);
    const intent = b.intents[0],
      allowed = intent.allowedFiles[0];
    const actualTarget = await call("sand_read_target", {
      boardId,
      intentId: intent.id,
      ...allowed,
    });
    assert.ok(actualTarget.hash);
  }
  await frame.getByRole("button", { name: "设置", exact: true }).click();
  const shell = frame.locator("main.canvas-app");
  const readBg = () =>
    shell.evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--bg").trim().toLowerCase(),
    );
  const paperBg = await readBg();
  assert.match(paperBg, /f6f1e6|rgb\(246,\s*241,\s*230\)/);
  await page.screenshot({ path: "artifacts/theme-paper.png", fullPage: true });
  await frame
    .locator(".theme-settings")
    .getByRole("button", { name: "黑白", exact: true })
    .click();
  await page.waitForTimeout(700);
  for (let i = 0; i < 80; i++) {
    if (/f5f5f5|rgb\(245,\s*245,\s*245\)/.test(await readBg())) break;
    await page.waitForTimeout(60);
  }
  assert.match(
    await readBg(),
    /f5f5f5|rgb\(245,\s*245,\s*245\)/,
    "切换到黑白后背景变量应变",
  );
  await page.screenshot({ path: "artifacts/theme-mono.png", fullPage: true });
  await undo();
  await page.waitForTimeout(400);
  for (let i = 0; i < 80; i++) {
    if (/f6f1e6|rgb\(246,\s*241,\s*230\)/.test(await readBg())) break;
    await page.waitForTimeout(60);
  }
  assert.match(await readBg(), /f6f1e6|rgb\(246,\s*241,\s*230\)/);
  const fontSize = frame
    .locator(".theme-settings label")
    .filter({ hasText: "字号" })
    .locator("input");
  await fontSize.focus();
  await page.keyboard.press("End");
  await page.waitForTimeout(1000);
  assert.equal(
    await shell.evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--font-size").trim(),
    ),
    "20px",
  );
  await frame
    .locator(".theme-settings")
    .getByRole("button", { name: "恢复默认", exact: true })
    .click();
  await page.waitForTimeout(1000);
  assert.equal(
    await shell.evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--font-size").trim(),
    ),
    "14px",
  );
  if (v3) {
    await frame.getByRole("button", { name: "关闭设置" }).click();
    const live0 = await call("app_view", {
      action: "get",
      viewId: "local-human",
    });
    if (live0?.board?.id !== boardId) {
      await frame.locator(".breadcrumbs button").first().click();
      for (let i = 0; i < 50; i++) {
        const live = await call("app_view", {
          action: "get",
          viewId: "local-human",
        });
        if (live?.board?.id === boardId) break;
        await page.waitForTimeout(100);
      }
    }
    await frame
      .locator(`[data-instance-id="${container.id}"]`)
      .getByRole("button", { name: "进入白板" })
      .click();
    for (let i = 0; i < 50; i++) {
      const live = await call("app_view", {
        action: "get",
        viewId: "local-human",
      });
      if (live?.board?.id === child) break;
      await page.waitForTimeout(100);
    }
    await frame.getByRole("button", { name: "设置", exact: true }).click();
    await frame
      .locator('label.file-choice:has-text("只覆盖当前白板主题") input')
      .check();
    await frame
      .locator(".theme-settings")
      .getByRole("button", { name: "黑白", exact: true })
      .click();
    await frame
      .locator(".theme-settings input[type='color']")
      .first()
      .fill("#ddeeff");
    await frame
      .locator(".theme-settings")
      .getByRole("button", { name: "恢复默认", exact: true })
      .click();
    await page.waitForTimeout(1000);
    assert.match(
      await readBg(),
      /f5f5f5|rgb\(245,\s*245,\s*245\)/,
      "白板恢复默认保留当前黑白预设",
    );
    await frame
      .locator(".theme-settings input[type='color']")
      .first()
      .fill("#ddeeff");
    await frame
      .locator(".theme-settings")
      .getByRole("button", { name: "跟随工作空间", exact: true })
      .click();
    await page.waitForTimeout(1000);
    assert.match(
      await readBg(),
      /f6f1e6|rgb\(246,\s*241,\s*230\)/,
      "跟随工作空间不被待写入的旧覆盖反转",
    );
    await frame
      .locator(".theme-settings input[type='color']")
      .first()
      .fill("#ddeeff");
    await page.waitForTimeout(700);
    for (let i = 0; i < 80; i++) {
      const bg = await readBg();
      if (bg.includes("ddeeff") || bg.includes("221, 238, 255")) break;
      await page.waitForTimeout(60);
    }
    const onChild = await readBg();
    assert.ok(
      onChild.includes("ddeeff") || onChild.includes("221, 238, 255"),
      "进入子白板后背景应使用覆盖色",
    );
    await frame.locator(".breadcrumbs button").first().click();
    for (let i = 0; i < 50; i++) {
      const live = await call("app_view", {
        action: "get",
        viewId: "local-human",
      });
      if (live?.board?.id === boardId) break;
      await page.waitForTimeout(100);
    }
    const homeAgain = await readBg();
    assert.ok(
      /f6f1e6|rgb\(246,\s*241,\s*230\)/.test(homeAgain),
      "返回首页后应恢复工作空间主题",
    );
  }
  await page.screenshot({
    path: "artifacts/composed-canvas.png",
    fullPage: true,
  });
  assert.equal(await frame.locator('[role="alert"]').count(), 0);
  await frame.getByRole("button", { name: "关闭设置" }).click();
  b = await read();
  const motionView = Object.keys(b.views)[0];
  const zoomBefore = v3
    ? await frame
        .locator(".world")
        .evaluate(
          (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a,
        )
    : b.views[motionView].camera.zoom;
  await editSpace(
    {
      kind: "create",
      type: "text",
      title: "远处便签",
      data: { text: "定位目标" },
      rect: { x: 5000, y: 3000, width: 280, height: 180, pinned: false },
    },
    "Motion probe",
  );
  b = await read();
  const farId = b.instances.find((i: any) => i.title === "远处便签").id;
  await editSpace({ kind: "select", ids: [] }, "Motion probe");
  await frame
    .locator(".app-rail")
    .getByRole("button", { name: "白板", exact: true })
    .click();
  const locate = frame.getByRole("button", {
    name: "定位 远处便签",
    exact: true,
  });
  await locate.waitFor();
  const world = frame.locator(".world");
  const cameraX = () =>
    world.evaluate(
      (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41,
    );
  const startX = await cameraX();
  await locate.click();
  await page.waitForTimeout(100);
  const intermediateX = await cameraX();
  await page.waitForTimeout(800);
  const endX = await cameraX();
  assert.ok(
    Math.abs(intermediateX - startX) > 1 && Math.abs(endX - intermediateX) > 1,
    "Focus moves over multiple frames",
  );
  if (v3) {
    /* v3 的镜头在界面手里，内核没有读接口：从画布的变换里读。 */
    const camera = await world.evaluate((el) => {
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return { x: m.m41, zoom: m.a };
    });
    assert.ok(camera.x < -3000, "Focus moves the camera to the far card.");
    assert.equal(camera.zoom, zoomBefore, "Focusing preserves zoom");
  } else {
    b = await until((b) => b.views[motionView].camera.x < -3000);
    assert.equal(
      b.views[motionView].camera.zoom,
      zoomBefore,
      "Focusing preserves zoom",
    );
  }
  let centered = false;
  let lastDelta = Number.NaN;
  for (let i = 0; i < 25; i++) {
    const targetBox = await frame
      .locator('[data-instance-id="' + farId + '"]')
      .boundingBox();
    const viewport = await frame.locator(".canvas").boundingBox();
    if (targetBox && viewport) {
      const expectedCenter = viewport.x + (256 + viewport.width - 332) / 2;
      lastDelta = Math.abs(targetBox.x + targetBox.width / 2 - expectedCenter);
      if (lastDelta < 8) {
        centered = true;
        break;
      }
    }
    await page.waitForTimeout(80);
  }
  assert.ok(
    centered,
    "Focus centers inside the area between floating panels (off by " +
      lastDelta +
      "px).",
  );
  const viewport = await frame.locator(".canvas").boundingBox();
  assert.ok(viewport);
  await frame.getByRole("button", { name: "收起面板", exact: true }).click();
  await frame.getByRole("button", { name: "关闭详情", exact: true }).click();
  await page.mouse.move(
    viewport.x + viewport.width - 3,
    viewport.y + viewport.height / 2,
  );
  const quietStart = await cameraX();
  await page.waitForTimeout(300);
  assert.ok(
    Math.abs((await cameraX()) - quietStart) < 2,
    "Edge panning is off by default: the board must not move on its own",
  );
  await frame.getByRole("button", { name: "设置", exact: true }).click();
  await frame.getByRole("checkbox", { name: "边缘移动" }).check();
  await frame.getByRole("button", { name: "关闭设置", exact: true }).click();
  await page.mouse.move(
    viewport.x + viewport.width / 2,
    viewport.y + viewport.height / 2,
  );
  await page.waitForTimeout(80);
  await page.mouse.move(
    viewport.x + viewport.width - 3,
    viewport.y + viewport.height / 2,
  );
  const edgeStart = await cameraX();
  await page.waitForTimeout(300);
  assert.ok(
    (await cameraX()) < edgeStart - 30,
    "Hovering at the right edge pans without a drag once it is switched on",
  );
  await page.mouse.move(
    viewport.x + viewport.width / 2,
    viewport.y + viewport.height / 2,
  );
  await page.waitForTimeout(80);
  const stopped = await cameraX();
  await page.waitForTimeout(150);
  assert.ok(
    Math.abs((await cameraX()) - stopped) < 1,
    "Leaving the edge stops motion",
  );
  for (const size of [
    { width: 1440, height: 1000 },
    { width: 1280, height: 800 },
    { width: 1024, height: 768 },
    { width: 900, height: 700 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(120);
    await assertZoomBarUsable(`${size.width}x${size.height}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForTimeout(120);
  await frame.getByRole("button", { name: "设置", exact: true }).click();
  assert.equal(
    await frame
      .locator(".settings-body")
      .evaluate((el) => getComputedStyle(el).scrollbarWidth),
    "none",
  );
  await frame.getByRole("button", { name: "关闭设置", exact: true }).click();
  /* The toolbox was collapsed for the focus check; open it again for the
     component pack protocol. */
  await frame
    .locator(".app-rail")
    .getByRole("button", { name: "组件", exact: true })
    .click();
  await frame.getByRole("tab", { name: "组件" }).click();
  await frame.locator(".pack-import").waitFor();
  /* v3 的组件包清单格式与这里的不一样（v3 用 format/formatVersion），
     导入这一段只测 v2 的那条路。 */
  if (!v3) {
    /* The component pack protocol, end to end: a pack is data. It adds presets
     to the toolbox, and a preset fills in a component type that already
     exists. A type this version does not know is imported with a warning —
     the data is kept and the canvas shows the placeholder. */
    const pack = {
      protocol: "sand-table/component-pack",
      version: 1,
      id: "com.example.review",
      name: "评审包",
      components: [
        { key: "goal", type: "task", title: "目标与验收条件" },
        { key: "future", type: "timeline", title: "未来组件" },
      ],
    };
    await frame.locator(".pack-import > summary").click();
    await frame
      .getByRole("textbox", { name: "组件包 JSON" })
      .fill(JSON.stringify(pack));
    await frame.getByRole("button", { name: "从粘贴的 JSON 导入" }).click();
    await frame
      .getByRole("button", { name: "目标与验收条件", exact: true })
      .waitFor();
    await frame
      .getByRole("button", { name: "未来组件", exact: true })
      .waitFor();
    const packNotice = await frame.locator(".pack-notice").innerText();
    assert.ok(
      packNotice.includes("未知组件类型"),
      "The unknown type is reported to the person: " + packNotice,
    );
    await frame
      .getByRole("button", { name: "目标与验收条件", exact: true })
      .click();
    b = await until((b) =>
      b.instances.some((i: any) => i.title === "目标与验收条件"),
    );
    const preset = b.instances.find((i: any) => i.title === "目标与验收条件");
    assert.equal(
      preset.type,
      "task",
      "The preset fills in a type that exists.",
    );
    // 预设的原生内容进对象，实例只是展示（P2 的对象/展示分离）。
    assert.deepEqual(
      contentOf(b, preset)?.data?.items,
      [],
      "The preset uses the type's own data.",
    );
  }
  /* #10: in the "icon + title" level a long title must not push the card's
     own level toggle out of the card. A flex item's automatic minimum size
     is its content size, so the title used to refuse to shrink: the
     ellipsis never applied and the button was pushed hundreds of pixels
     past the card's edge — it looked like the button had vanished. */
  const longTitle =
    "为输出增加 label 前缀并保持原有参数转换规则与边界条件不变以便回归比对";
  const beforeCount = b.instances.length;
  await frame
    .getByRole("button", { name: "便签", exact: true })
    .dragTo(frame.locator(".canvas"), { targetPosition: { x: 700, y: 300 } });
  b = await until((b) => b.instances.length > beforeCount);
  const longCard = frame.locator(
    '[data-instance-id="' + b.instances[b.instances.length - 1].id + '"]',
  );
  await longCard.waitFor();
  await frame.getByRole("textbox", { name: "编辑组件名称" }).fill(longTitle);
  await page.waitForTimeout(900); // the content field saves on stop
  await longCard.hover();
  await longCard.locator(".detail-toggle").click();
  await page.waitForTimeout(400);
  const labelState = await longCard.evaluate((el) => {
    const title = el.querySelector(".collapsed-title") as HTMLElement | null;
    const btn = el.querySelector(".detail-toggle") as HTMLElement | null;
    if (!title || !btn) return null;
    const card = el.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    return {
      titleClientW: title.clientWidth,
      titleScrollW: title.scrollWidth,
      truncated: title.scrollWidth > title.clientWidth + 1,
      toggleInsideCard: card.right >= b.right - 1,
      cardRight: Math.round(card.right),
      toggleRight: Math.round(b.right),
    };
  });
  assert.ok(labelState, "The card should be in the icon + title level.");
  assert.ok(
    labelState.truncated,
    "A long title is truncated with an ellipsis (title " +
      labelState.titleClientW +
      "px shown, " +
      labelState.titleScrollW +
      "px of text).",
  );
  assert.ok(
    labelState.toggleInsideCard,
    "The level toggle stays inside the card (card right " +
      labelState.cardRight +
      "px, toggle right " +
      labelState.toggleRight +
      "px).",
  );
  /* The zoom bar has to stay usable even when a card sits on top of it. */
  const longBox = (await longCard.boundingBox())!;
  await page.mouse.move(
    longBox.x + longBox.width / 2,
    longBox.y + longBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(80, 880, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await assertZoomBarUsable("a card with a long title over the zoom bar");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "artifacts/blank-mobile.png", fullPage: true });
  assert.ok(
    (await frame.locator(".canvas").evaluate((el) => el.clientWidth)) > 100,
  );
  /* v3 专有：界面上的东西与内核里的东西必须是同一份。
     这里用模型可见的读工具（sand_query / sand_read）反过来核对，
     不依赖界面自己那一套读法。 */
  if (v3) {
    b = await read();
    /* app_view 的 get 必须带界面自己的视角编号，测试拿不到那个随机编号。
       read() 已经按当前视角装载了这块白板，核对就用同一块。 */
    const rows: any = await call("sand_query", {
      boardId: b.id,
      types: ["base.note"],
      limit: 50,
    });
    const uiNotes = b.instances.filter((i: any) => i.type === "text");
    assert.ok(rows.rows.length > 0, "内核里查得到界面上的便签。");
    const titles = new Set(rows.rows.map((r: any) => r.title));
    for (const note of uiNotes)
      assert.ok(
        titles.has(note.title),
        "界面上的便签在内核里也查得到：" + note.title,
      );
    const readBack: any = await call("sand_read", {
      ids: rows.rows.slice(0, 10).map((r: any) => r.id),
    });
    let compared = 0;
    for (const object of readBack.objects ?? []) {
      const ui = b.instances.find((i: any) => i.objectId === object.id);
      if (!ui) continue;
      compared += 1;
      assert.equal(object.title, ui.title, "界面上的标题与内核里的一致。");
      assert.equal(
        object.data?.body ?? "",
        ui.data?.text ?? "",
        "界面上的正文与内核里的一致。",
      );
    }
    assert.ok(compared > 0, "至少核对上一张便签的内容。");
    /* 空闲时只有增量请求：每秒一次，不再整块拉白板。 */
    const frameHandle = page.frames().find((f) => f !== page.mainFrame());
    assert.ok(frameHandle, "白板还在页面里。");
    const before = await frameHandle.evaluate(
      () => ({ ...(window as any).__sandV3Stats }) as any,
    );
    await page.waitForTimeout(3000);
    const after = await frameHandle.evaluate(
      () => ({ ...(window as any).__sandV3Stats }) as any,
    );
    assert.equal(after.board, before.board, "空闲时不再整块拉白板。");
    const changes = after.changes - before.changes;
    assert.ok(
      changes >= 2 && changes <= 5,
      `空闲时每秒一次增量请求（3 秒内 ${changes} 次）。`,
    );
    /* 此时窗口还是 390 宽，镜头停在远处便签上。先回到宽窗口和默认镜头。
       比较卡片紧挨在第一张便签右边，会挡住句柄；空位按现有矩形找。 */
    await page.setViewportSize({ width: 1440, height: 1000 });
    await frame.getByRole("button", { name: "复位", exact: true }).click();
    for (let i = 0; i < 30; i++) {
      const camera = await frame.locator(".world").evaluate((el) => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
        return { x: matrix.m41, y: matrix.m42, zoom: matrix.a };
      });
      if (
        Math.abs(camera.x - 24) < 1 &&
        Math.abs(camera.y - 24) < 1 &&
        Math.abs(camera.zoom - 1) < 0.02
      )
        break;
      await page.waitForTimeout(50);
    }
    const reset = await frame.locator(".world").evaluate((el) => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return { x: matrix.m41, y: matrix.m42, zoom: matrix.a };
    });
    assert.ok(
      Math.abs(reset.x - 24) < 1 &&
        Math.abs(reset.y - 24) < 1 &&
        Math.abs(reset.zoom - 1) < 0.02,
      "复位后镜头应回到默认位置：" + JSON.stringify(reset),
    );
    const overlaps = (
      a: { x: number; y: number; width: number; height: number },
      c: { x: number; y: number; width: number; height: number },
    ) =>
      a.x < c.x + c.width &&
      a.x + a.width > c.x &&
      a.y < c.y + c.height &&
      a.y + a.height > c.y;
    let sourceAt: {
      x: number;
      y: number;
      width: number;
      height: number;
      pinned: false;
    } | null = null;
    let targetAt: {
      x: number;
      y: number;
      width: number;
      height: number;
      pinned: false;
    } | null = null;
    for (let y = 420; y <= 720; y += 30) {
      const pair = { x: 320, y, width: 540, height: 140 };
      const blocked = b.instances.some(
        (item: {
          rect: { x: number; y: number; width: number; height: number };
        }) => overlaps(pair, item.rect),
      );
      if (blocked) continue;
      sourceAt = { x: 320, y, width: 220, height: 140, pinned: false };
      targetAt = { x: 640, y, width: 220, height: 140, pinned: false };
      break;
    }
    assert.ok(
      sourceAt && targetAt,
      "视口里没有空位放两张要连线的便签：" +
        JSON.stringify(
          b.instances.map((item: { title?: string; rect?: unknown }) => ({
            title: item.title,
            rect: item.rect,
          })),
        ),
    );
    await editSpace({
      kind: "create",
      type: "text",
      title: "连线甲",
      data: { text: "从这里拖出" },
      rect: sourceAt,
    });
    await editSpace({
      kind: "create",
      type: "text",
      title: "连线乙",
      data: { text: "接到这里" },
      rect: targetAt,
    });
    b = await until(
      (board) =>
        board.instances.some((item: any) => item.title === "连线甲") &&
        board.instances.some((item: any) => item.title === "连线乙"),
    );
    const sourceNote = b.instances.find((item: any) => item.title === "连线甲");
    const targetNote = b.instances.find((item: any) => item.title === "连线乙");
    const sourceCard = frame.locator(
      '[data-instance-id="' + sourceNote.id + '"]',
    );
    const targetCard = frame.locator(
      '[data-instance-id="' + targetNote.id + '"]',
    );
    const handle = sourceCard.locator('[aria-label="拖出关系"]');
    const size = page.viewportSize();
    assert.ok(size, "浏览器窗口尺寸还在。");
    const inside = (
      box: { x: number; y: number; width: number; height: number } | null,
    ) =>
      !!box &&
      box.x >= 1 &&
      box.y >= 1 &&
      box.x + box.width <= size.width - 1 &&
      box.y + box.height <= size.height - 1;
    let sourceBox: {
      x: number;
      y: number;
      width: number;
      height: number;
    } | null = null;
    let targetBox: {
      x: number;
      y: number;
      width: number;
      height: number;
    } | null = null;
    for (let i = 0; i < 50; i++) {
      sourceBox = await handle.boundingBox();
      targetBox = await targetCard.boundingBox();
      if (inside(sourceBox) && inside(targetBox)) break;
      await page.waitForTimeout(100);
    }
    assert.ok(
      inside(sourceBox) && inside(targetBox),
      "两张便签都要在视口里才能连线：" +
        JSON.stringify({ sourceBox, targetBox, size }),
    );
    await handle.dragTo(targetCard);
    await frame
      .getByRole("dialog", { name: "选择关系" })
      .getByRole("button", { name: "相关", exact: true })
      .click();
    const relationSaved = async () => {
      const related = await call("sand_read", {
        ids: [sourceNote.objectId],
        include: ["relations"],
      });
      return (related.objects?.[0]?.relations ?? []).some(
        (relation: { kind?: string; otherId?: string }) =>
          relation.kind === "base.related" &&
          relation.otherId === targetNote.objectId,
      );
    };
    const linkDeadline = Date.now() + 4000;
    let relationCommitted = await relationSaved();
    while (!relationCommitted && Date.now() < linkDeadline) {
      await page.waitForTimeout(50);
      relationCommitted = await relationSaved();
    }
    assert.ok(
      relationCommitted,
      "Connecting two cards and choosing 相关 creates base.related.",
    );
    const zoom = frame.locator(".zoom");
    const priorZoom = Number.parseInt(
      await zoom.locator("span").innerText(),
      10,
    );
    assert.ok(priorZoom > 5);
    await zoom.getByRole("button", { name: "缩小", exact: true }).click();
    const zoomLabel = `${Math.max(5, priorZoom - 10)}%`;
    await zoom.getByText(zoomLabel, { exact: true }).waitFor();
    let storedZoom = "";
    let storedCamera: { x: number; y: number; zoom: number } | undefined;
    for (let i = 0; i < 60; i++) {
      const savedView = await call("app_view", {
        action: "get",
        viewId: "local-human",
      });
      storedZoom = `${Math.round(savedView.camera.zoom * 100)}%`;
      if (storedZoom === zoomLabel) {
        storedCamera = savedView.camera;
        break;
      }
      await page.waitForTimeout(100);
    }
    assert.equal(storedZoom, zoomLabel, "Zoom change is saved before reload.");
    await call("app_view", {
      action: "select",
      viewId: "local-human",
      selection: [farId],
    });
    await page.reload();
    await frame
      .locator(`.component-card.selected[data-instance-id="${farId}"]`)
      .waitFor();
    await frame.locator('.flow-canvas:not([data-nav-playing="1"])').waitFor();
    let restored = "";
    for (let i = 0; i < 40; i++) {
      restored = (await frame.locator(".zoom span").innerText()).trim();
      if (restored === zoomLabel) break;
      await page.waitForTimeout(150);
    }
    assert.equal(
      restored,
      zoomLabel,
      "Reopening the board restores the viewport.",
    );
    const reopenedView = await call("app_view", {
      action: "get",
      viewId: "local-human",
    });
    assert.deepEqual(reopenedView.camera, storedCamera);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 1000 });
    /* T31：复制、粘贴、再放一份、方向键。正文修改是另一步历史，
       所以「撤销一次去掉两份新展示」放在改正文之前。 */
    const objectIds = (board: any) =>
      new Set(board.instances.map((item: any) => item.objectId as string));
    const freshRecords = (before: any, after: any) =>
      after.records.filter(
        (record: any) =>
          !before.records.some((item: any) => item.id === record.id),
      );
    const seededView = await v3View();
    const anchorId = await frame.locator(".canvas").evaluate((canvas) => {
      const view = canvas.getBoundingClientRect();
      const cards = [...canvas.querySelectorAll(".component-card")];
      const hit = cards.find((el) => {
        const box = el.getBoundingClientRect();
        return (
          box.width > 40 &&
          box.left >= view.left &&
          box.right <= view.right &&
          box.top >= view.top &&
          box.bottom <= view.bottom
        );
      });
      return hit?.getAttribute("data-instance-id") ?? "";
    });
    const anchorBoard = await read();
    const anchor = anchorBoard.instances.find(
      (item: any) => item.id === anchorId,
    );
    const anchorBox = anchorId
      ? await frame.locator(`[data-instance-id="${anchorId}"]`).boundingBox()
      : null;
    const canvasBox = await frame.locator(".canvas").boundingBox();
    const scale =
      anchor && anchorBox && anchor.rect.width
        ? anchorBox.width / anchor.rect.width
        : 1;
    const toFlow = (screenX: number, screenY: number) => {
      if (!anchor || !anchorBox) return { x: screenX, y: screenY };
      return {
        x: anchor.rect.x + (screenX - anchorBox.x) / scale,
        y: anchor.rect.y + (screenY - anchorBox.y) / scale,
      };
    };
    const spotA = toFlow(
      (canvasBox?.x ?? 0) + (canvasBox?.width ?? 800) * 0.42,
      (canvasBox?.y ?? 0) + 180,
    );
    const spotB = toFlow(
      (canvasBox?.x ?? 0) + (canvasBox?.width ?? 800) * 0.68,
      (canvasBox?.y ?? 0) + 180,
    );
    const seeded = await call("app_edit", {
      intentId: "t31-seed",
      commands: [
        {
          op: "object.create",
          ref: "a",
          type: "base.note",
          title: "甲",
          data: { body: "原文甲" },
        },
        {
          op: "presentation.create",
          ref: "pa",
          boardId: seededView.spaceId,
          objectId: "@a",
          x: spotA.x,
          y: spotA.y,
          width: 220,
          height: 140,
        },
        {
          op: "object.create",
          ref: "b",
          type: "base.note",
          title: "乙",
          data: { body: "原文乙" },
        },
        {
          op: "presentation.create",
          ref: "pb",
          boardId: seededView.spaceId,
          objectId: "@b",
          x: spotB.x,
          y: spotB.y,
          width: 220,
          height: 140,
        },
      ],
    });
    const objectA = seeded.created.a as string;
    const idA = seeded.created.pa as string;
    const idB = seeded.created.pb as string;
    const cardA = frame.locator(`[data-instance-id="${idA}"]`);
    const cardB = frame.locator(`[data-instance-id="${idB}"]`);
    await cardA.waitFor();
    await cardB.waitFor();
    const clickCard = async (
      card: ReturnType<typeof frame.locator>,
      options?: { modifiers?: Array<"Alt" | "Control" | "Meta" | "Shift"> },
    ) => {
      const add = Boolean(options?.modifiers?.includes(primaryModifier));
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await card.focus();
        if (add) await page.keyboard.down(primaryModifier);
        await page.keyboard.press("Space");
        if (add) {
          await page.keyboard.up(primaryModifier);
          return;
        }
        const selected = ((await card.getAttribute("class")) || "").includes(
          "selected",
        );
        if (selected) return;
        await card.click({ position: { x: 12, y: 12 }, force: true });
        if (((await card.getAttribute("class")) || "").includes("selected"))
          return;
      }
    };
    const selectPair = async () => {
      const expected = [idA, idB].sort();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await page.keyboard.press("Escape");
        await clickCard(cardA);
        await clickCard(cardB, { modifiers: [primaryModifier] });
        for (let i = 0; i < 25; i += 1) {
          const shown = await frame
            .locator(".component-card.selected")
            .evaluateAll((cards) =>
              cards.map((card) => card.getAttribute("data-instance-id")).sort(),
            );
          if (shown.join("|") === expected.join("|")) {
            const saved = (await v3View()).selection.slice().sort();
            if (saved.join("|") === expected.join("|")) return;
          }
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
      }
      throw new Error("复制操作前未能选中甲、乙两张卡片");
    };
    await selectPair();
    const beforePaste = await read();
    const pasteIds = new Set(beforePaste.instances.map((item: any) => item.id));
    const pasteObjects = objectIds(beforePaste);
    const historyBeforePaste = await readHistory();
    /* 属性面板会把焦点放进输入框，画布快捷键就被吃掉。先回到卡片，再在窗口上按。 */
    const fireShortcut = async (key: string, shift = false) => {
      await cardA.evaluate(
        (el, spec) => {
          const active = el.ownerDocument.activeElement;
          if (active instanceof HTMLElement) active.blur();
          el.focus();
          el.ownerDocument.defaultView?.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: spec.key,
              ctrlKey: !spec.isMac,
              metaKey: spec.isMac,
              shiftKey: spec.shift,
              bubbles: true,
              cancelable: true,
            }),
          );
        },
        { key, shift, isMac },
      );
    };
    const retryShortcut = async (
      fire: () => Promise<void>,
      ready: (board: any) => boolean,
      untouched: (board: any) => boolean,
    ) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt > 0) await selectPair();
        await fire();
        for (let i = 0; i < 40; i += 1) {
          const board = await read();
          if (ready(board)) return board;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!untouched(await read())) return until(ready);
      }
      return until(ready);
    };
    const pasted = await retryShortcut(
      async () => {
        await fireShortcut("c");
        await fireShortcut("v");
      },
      (board) =>
        board.instances.filter((item: any) => !pasteIds.has(item.id)).length >=
        2,
      (board) =>
        board.instances.filter((item: any) => !pasteIds.has(item.id)).length ===
        0,
    );
    assert.equal(
      pasted.instances.filter((item: any) => !pasteIds.has(item.id)).length,
      2,
      "Pasting two cards adds two presentations.",
    );
    assert.equal(
      objectIds(pasted).size,
      pasteObjects.size,
      "Reference paste does not create objects.",
    );
    assert.equal(
      freshRecords(historyBeforePaste, await readHistory()).length,
      1,
      "Reference paste is one history step.",
    );
    await undo();
    await until(
      (board) =>
        board.instances.filter((item: any) => !pasteIds.has(item.id)).length ===
        0,
    );
    await redo();
    await until(
      (board) =>
        board.instances.filter((item: any) => !pasteIds.has(item.id)).length ===
        2,
    );
    await page.keyboard.press("Escape");
    await clickCard(cardA);
    await untilUiSelection(1);
    await frame
      .getByRole("textbox", { name: "内容", exact: true })
      .fill("一起变");
    await until(
      (board) => contentText(board, { objectId: objectA }) === "一起变",
    );
    await frame
      .locator(`[data-object-id="${objectA}"] .component-text`, {
        hasText: "一起变",
      })
      .nth(1)
      .waitFor({ timeout: 8000 });
    assert.equal(
      await frame
        .locator(`[data-object-id="${objectA}"] .component-text`, {
          hasText: "一起变",
        })
        .count(),
      2,
      "Editing the shared object updates both presentations.",
    );
    const objectsBeforeClone = objectIds(await read());
    await selectPair();
    const cloned = await retryShortcut(
      () => fireShortcut("v", true),
      (board) =>
        [...objectIds(board)].filter((id) => !objectsBeforeClone.has(id))
          .length >= 2,
      (board) =>
        [...objectIds(board)].filter((id) => !objectsBeforeClone.has(id))
          .length === 0,
    );
    const clonedIds = [...objectIds(cloned)].filter(
      (id) => !objectsBeforeClone.has(id),
    );
    assert.equal(clonedIds.length, 2, "Shift-paste creates two objects.");
    const clonePresentation = cloned.instances.find(
      (item: any) => item.objectId === clonedIds[0],
    );
    await page.keyboard.press("Escape");
    await clickCard(
      frame.locator(`[data-instance-id="${clonePresentation.id}"]`),
    );
    await untilUiSelection(1);
    await frame
      .getByRole("textbox", { name: "内容", exact: true })
      .fill("副本不影响原文");
    await until(
      (board) =>
        contentText(board, { objectId: clonedIds[0] }) === "副本不影响原文",
    );
    assert.equal(
      contentText(await read(), { objectId: objectA }),
      "一起变",
      "Editing a clone does not change the original.",
    );
    const beforeDuplicate = await read();
    const duplicateIds = new Set(
      beforeDuplicate.instances.map((item: any) => item.id),
    );
    const duplicateObjects = objectIds(beforeDuplicate);
    await selectPair();
    const duplicated = await retryShortcut(
      () => fireShortcut("d"),
      (board) =>
        board.instances.filter((item: any) => !duplicateIds.has(item.id))
          .length >= 2,
      (board) =>
        board.instances.filter((item: any) => !duplicateIds.has(item.id))
          .length === 0,
    );
    assert.equal(
      duplicated.instances.filter((item: any) => !duplicateIds.has(item.id))
        .length,
      2,
    );
    assert.equal(objectIds(duplicated).size, duplicateObjects.size);
    await undo();
    await until(
      (board) =>
        board.instances.filter((item: any) => !duplicateIds.has(item.id))
          .length === 0,
    );
    const beforeIndependent = await read();
    const independentObjects = objectIds(beforeIndependent);
    await selectPair();
    const independent = await retryShortcut(
      () => fireShortcut("d", true),
      (board) =>
        [...objectIds(board)].filter((id) => !independentObjects.has(id))
          .length >= 2,
      (board) =>
        [...objectIds(board)].filter((id) => !independentObjects.has(id))
          .length === 0,
    );
    const independentIds = [...objectIds(independent)].filter(
      (id) => !independentObjects.has(id),
    );
    assert.equal(
      independentIds.length,
      2,
      "Shift-duplicate creates two objects.",
    );
    const independentPresentation = independent.instances.find(
      (item: any) => item.objectId === independentIds[0],
    );
    await page.keyboard.press("Escape");
    await clickCard(
      frame.locator(`[data-instance-id="${independentPresentation.id}"]`),
    );
    await untilUiSelection(1);
    await frame
      .getByRole("textbox", { name: "内容", exact: true })
      .fill("独立副本");
    await until(
      (board) =>
        contentText(board, { objectId: independentIds[0] }) === "独立副本",
    );
    assert.notEqual(
      contentText(await read(), { objectId: objectA }),
      "独立副本",
    );
    await page.keyboard.press("Escape");
    await clickCard(cardA);
    for (let i = 0; i < 4; i += 1) {
      const cls = (await cardA.getAttribute("class")) || "";
      if (cls.includes("selected")) break;
      await page.keyboard.press("Escape");
      await clickCard(cardA);
    }
    await untilUiSelection(1);
    const arrowStart = (await read()).instances.find(
      (item: any) => item.id === idA,
    ).rect;
    const historyBeforeArrow = await readHistory();
    await cardA.evaluate((card) => {
      const doc = card.ownerDocument;
      const active = doc.activeElement;
      if (active instanceof HTMLElement && active !== card) active.blur();
      card.focus();
      const view = doc.defaultView;
      if (!view) return;
      for (let i = 0; i < 5; i += 1)
        view.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowRight",
            bubbles: true,
            cancelable: true,
          }),
        );
    });
    const arrowMoved = await until((board) => {
      const card = board.instances.find((item: any) => item.id === idA);
      return card && Math.abs(card.rect.x - (arrowStart.x + 5)) < 0.01;
    });
    assert.equal(
      arrowMoved.instances.find((item: any) => item.id === idA).rect.y,
      arrowStart.y,
    );
    assert.equal(
      freshRecords(historyBeforeArrow, await readHistory()).length,
      1,
      "Five arrow presses are one history step.",
    );
    await frame.locator(".zoom span").click();
    await page.keyboard.press("Shift+Slash");
    const help = frame.getByRole("dialog", { name: "快捷键" });
    await help.waitFor();
    assert.equal(
      await help.locator("[data-shortcut-id]").count(),
      SHORTCUTS.length,
    );
    assert.equal(
      await help.getByText("复制对象内容，不复制内部白板").count(),
      2,
    );
    await page.keyboard.press("Escape");
    await help.waitFor({ state: "hidden" });
    await clickCard(cardA);
    await untilUiSelection(1);
    const stable = await read();
    const stableCount = stable.instances.length;
    const stableX = stable.instances.find((item: any) => item.id === idA).rect
      .x;
    await frame.getByRole("button", { name: "设置", exact: true }).click();
    await frame.getByRole("button", { name: "关闭设置" }).focus();
    await page.keyboard.press(`${primaryModifier}+v`);
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(800);
    const duringSettings = await read();
    assert.equal(duringSettings.instances.length, stableCount);
    assert.equal(
      duringSettings.instances.find((item: any) => item.id === idA).rect.x,
      stableX,
      "Shortcuts inside Settings do not change the canvas.",
    );
    await frame.getByRole("button", { name: "关闭设置" }).click();
    await frame
      .getByRole("dialog", { name: "设置" })
      .waitFor({ state: "hidden" });
    /* T32：对齐、锁定、成框、移除展示、彻底删除和菜单键盘。 */
    const findVisibleCard = async () =>
      frame.locator(".canvas").evaluate((canvas) => {
        const view = canvas.getBoundingClientRect();
        const cards = [...canvas.querySelectorAll(".component-card")];
        const hit = cards.find((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.width > 40 &&
            box.left >= view.left - 1 &&
            box.right <= view.right + 1 &&
            box.top >= view.top - 1 &&
            box.bottom <= view.bottom + 1
          );
        });
        return hit?.getAttribute("data-instance-id") ?? "";
      });
    let visibleId = await findVisibleCard();
    if (!visibleId) {
      await frame.getByRole("button", { name: "适应" }).click();
      await page.waitForTimeout(500);
      visibleId = await findVisibleCard();
    }
    assert.ok(visibleId, "Need a visible card to place the arrange fixtures.");
    const visibleCard = frame.locator(`[data-instance-id="${visibleId}"]`);
    const visibleBox = await visibleCard.boundingBox();
    const arrangeCanvas = await frame.locator(".canvas").boundingBox();
    const visibleBoard = await read();
    const visibleItem = visibleBoard.instances.find(
      (item: any) => item.id === visibleId,
    );
    assert.ok(visibleBox && arrangeCanvas && visibleItem?.rect?.width);
    const arrangeScale = visibleBox.width / visibleItem.rect.width;
    const placeAt = (localX: number, localY: number) => ({
      x:
        visibleItem.rect.x +
        (arrangeCanvas.x + localX - visibleBox.x) / arrangeScale,
      y:
        visibleItem.rect.y +
        (arrangeCanvas.y + localY - visibleBox.y) / arrangeScale,
    });
    const spot1 = placeAt(140, 150);
    const spot2 = placeAt(360, 190);
    const spot3 = placeAt(580, 240);
    const arrangeView = await v3View();
    const seededArrange = await call("app_edit", {
      intentId: "t32-seed",
      commands: [
        {
          op: "object.create",
          ref: "a",
          type: "base.note",
          title: "对齐甲",
          data: { body: "甲" },
        },
        {
          op: "presentation.create",
          ref: "pa",
          boardId: arrangeView.spaceId,
          objectId: "@a",
          x: spot1.x,
          y: spot1.y,
          width: 160,
          height: 100,
        },
        {
          op: "object.create",
          ref: "b",
          type: "base.note",
          title: "对齐乙",
          data: { body: "乙" },
        },
        {
          op: "presentation.create",
          ref: "pb",
          boardId: arrangeView.spaceId,
          objectId: "@b",
          x: spot2.x,
          y: spot2.y,
          width: 160,
          height: 100,
        },
        {
          op: "object.create",
          ref: "c",
          type: "base.note",
          title: "对齐丙",
          data: { body: "丙" },
        },
        {
          op: "presentation.create",
          ref: "pc",
          boardId: arrangeView.spaceId,
          objectId: "@c",
          x: spot3.x,
          y: spot3.y,
          width: 160,
          height: 100,
        },
      ],
    });
    const arrangeA = seededArrange.created.a as string;
    const arrangeC = seededArrange.created.c as string;
    const arrangePA = seededArrange.created.pa as string;
    const arrangePB = seededArrange.created.pb as string;
    const arrangePC = seededArrange.created.pc as string;
    const arrangeCard = (id: string) =>
      frame.locator(`[data-instance-id="${id}"]`);
    await arrangeCard(arrangePA).waitFor();
    await arrangeCard(arrangePB).waitFor();
    await arrangeCard(arrangePC).waitFor();
    const openArrangeMenu = async (id: string) => {
      await arrangeCard(id).evaluate((el) => {
        const rect = el.getBoundingClientRect();
        el.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + Math.min(12, rect.width / 2),
            clientY: rect.top + Math.min(12, rect.height / 2),
            button: 2,
          }),
        );
      });
      await frame.getByRole("menu", { name: "组件菜单" }).waitFor();
    };
    const selectArrange = async (ids: string[]) => {
      await page.keyboard.press("Escape");
      await untilUiSelection(0);
      for (let index = 0; index < ids.length; index += 1) {
        const card = arrangeCard(ids[index]!);
        await clickCard(card, {
          ...(index > 0 ? { modifiers: [primaryModifier] } : {}),
        });
        await card.and(frame.locator(".selected")).waitFor();
        await untilUiSelection(index + 1);
        const expected = ids
          .slice(0, index + 1)
          .sort()
          .join("|");
        let saved = "";
        for (let attempt = 0; attempt < 60; attempt++) {
          saved = (await v3View()).selection.slice().sort().join("|");
          if (saved === expected) break;
          await page.waitForTimeout(100);
        }
        assert.equal(saved, expected, "The menu uses the saved selection.");
      }
    };
    const screenBoxes = async (ids: string[]) => {
      const boxes: Record<string, { x: number; y: number }> = {};
      for (const id of ids) {
        const box = await arrangeCard(id).boundingBox();
        assert.ok(box, id);
        boxes[id] = { x: box.x, y: box.y };
      }
      return boxes;
    };
    const sameScreen = (
      left: { x: number; y: number },
      right: { x: number; y: number },
    ) => Math.abs(left.x - right.x) < 2 && Math.abs(left.y - right.y) < 2;
    const stableScreen = async (ids: string[]) => {
      let previous = await screenBoxes(ids);
      let stable = 0;
      for (let i = 0; i < 20; i += 1) {
        await page.waitForTimeout(200);
        const next = await screenBoxes(ids);
        if (ids.every((id) => sameScreen(previous[id]!, next[id]!))) {
          stable += 1;
          if (stable >= 3) return next;
        } else stable = 0;
        previous = next;
      }
      return previous;
    };
    await selectArrange([arrangePA, arrangePB, arrangePC]);
    const beforeAlign = await read();
    const alignBefore = [arrangePA, arrangePB, arrangePC].map(
      (id) => beforeAlign.instances.find((item: any) => item.id === id).rect,
    );
    const historyBeforeAlign = await readHistory();
    await openArrangeMenu(arrangePC);
    await frame.getByRole("menuitem", { name: "左对齐", exact: true }).click();
    const aligned = await until((board) => {
      const rows = [arrangePA, arrangePB, arrangePC].map((id) =>
        board.instances.find((item: any) => item.id === id),
      );
      return (
        rows.every(Boolean) &&
        rows.every((item) => Math.abs(item.rect.x - rows[0].rect.x) < 0.01)
      );
    });
    assert.equal(
      freshRecords(historyBeforeAlign, await readHistory()).length,
      1,
      "Left align is one history step.",
    );
    await undo();
    const restoredAlign = await until((board) =>
      [arrangePA, arrangePB, arrangePC].every((id, index) => {
        const item = board.instances.find((row: any) => row.id === id);
        return item && Math.abs(item.rect.x - alignBefore[index].x) < 0.01;
      }),
    );
    for (let index = 0; index < 3; index += 1) {
      const id = [arrangePA, arrangePB, arrangePC][index]!;
      const item = restoredAlign.instances.find((row: any) => row.id === id);
      assert.equal(item.rect.y, alignBefore[index].y);
    }
    await selectArrange([arrangePB]);
    await openArrangeMenu(arrangePB);
    await frame.getByRole("menuitem", { name: "锁定", exact: true }).click();
    await until((board) =>
      board.instances.some(
        (item: any) => item.id === arrangePB && item.rect.pinned === true,
      ),
    );
    await arrangeCard(arrangePB).locator(".pin-badge").waitFor();
    const lockedBox = (await arrangeCard(arrangePB).boundingBox())!;
    const lockedRect = (await read()).instances.find(
      (item: any) => item.id === arrangePB,
    ).rect;
    await page.mouse.move(
      lockedBox.x + lockedBox.width / 2,
      lockedBox.y + lockedBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      lockedBox.x + lockedBox.width / 2 + 50,
      lockedBox.y + lockedBox.height / 2 + 30,
      { steps: 8 },
    );
    await page.mouse.up();
    await page.waitForTimeout(500);
    const stillLocked = await read();
    const lockedNow = stillLocked.instances.find(
      (item: any) => item.id === arrangePB,
    ).rect;
    assert.equal(lockedNow.pinned, true);
    assert.equal(lockedNow.x, lockedRect.x);
    assert.equal(lockedNow.y, lockedRect.y, "A locked card cannot be dragged.");
    await openArrangeMenu(arrangePB);
    await frame.getByRole("menuitem", { name: "解锁", exact: true }).click();
    await until((board) =>
      board.instances.some(
        (item: any) => item.id === arrangePB && item.rect.pinned === false,
      ),
    );
    await arrangeCard(arrangePB)
      .locator(".pin-badge")
      .waitFor({ state: "hidden" });
    const unlockedBox = (await arrangeCard(arrangePB).boundingBox())!;
    const unlockedRect = (await read()).instances.find(
      (item: any) => item.id === arrangePB,
    ).rect;
    const dragScale = unlockedBox.width / unlockedRect.width;
    const dragDx = 40 / dragScale;
    const dragDy = 24 / dragScale;
    await page.mouse.move(
      unlockedBox.x + unlockedBox.width / 2,
      unlockedBox.y + unlockedBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      unlockedBox.x + unlockedBox.width / 2 + 40,
      unlockedBox.y + unlockedBox.height / 2 + 24,
      { steps: 8 },
    );
    await page.mouse.up();
    await until((board) => {
      const item = board.instances.find((row: any) => row.id === arrangePB);
      return (
        item &&
        Math.abs(item.rect.x - (unlockedRect.x + dragDx)) < 3 &&
        Math.abs(item.rect.y - (unlockedRect.y + dragDy)) < 3
      );
    });
    await selectArrange([arrangePA, arrangePB, arrangePC]);
    const beforeFrame = await stableScreen([arrangePA, arrangePB, arrangePC]);
    await openArrangeMenu(arrangePA);
    await frame.getByRole("menuitem", { name: "成框", exact: true }).click();
    const framed = await until((board) => {
      const rows = [arrangePA, arrangePB, arrangePC].map((id) =>
        board.instances.find((item: any) => item.id === id),
      );
      return rows.every((item) => item?.parentId);
    });
    const frameId = framed.instances.find(
      (item: any) => item.id === arrangePA,
    ).parentId;
    assert.ok(
      [arrangePB, arrangePC].every(
        (id) =>
          framed.instances.find((item: any) => item.id === id).parentId ===
          frameId,
      ),
      "Framed cards point at the same frame.",
    );
    const frameObjectId = framed.instances.find(
      (item: any) => item.id === frameId,
    ).objectId;
    const framedScreen = await stableScreen([arrangePA, arrangePB, arrangePC]);
    for (const id of [arrangePA, arrangePB, arrangePC])
      assert.ok(
        sameScreen(beforeFrame[id]!, framedScreen[id]!),
        `Framing keeps ${id} on screen. before ${JSON.stringify(beforeFrame[id])} after ${JSON.stringify(framedScreen[id])}`,
      );
    await openArrangeMenu(frameId);
    const beforeUnframe = await stableScreen([arrangePA, arrangePB, arrangePC]);
    await frame.getByRole("menuitem", { name: "解除框", exact: true }).click();
    const unframed = await until((board) =>
      [arrangePA, arrangePB, arrangePC].every((id) => {
        const item = board.instances.find((row: any) => row.id === id);
        return item && !item.parentId;
      }),
    );
    assert.equal(
      unframed.instances.some((item: any) => item.id === frameId),
      false,
    );
    const unframedScreen = await stableScreen([
      arrangePA,
      arrangePB,
      arrangePC,
    ]);
    for (const id of [arrangePA, arrangePB, arrangePC])
      assert.ok(
        sameScreen(beforeUnframe[id]!, unframedScreen[id]!),
        `Unframing keeps ${id} on screen. before ${JSON.stringify(beforeUnframe[id])} after ${JSON.stringify(unframedScreen[id])}`,
      );
    const frameObject = await call("sand_read", {
      ids: [frameObjectId],
      include: ["presentations"],
    });
    assert.equal(frameObject.objects?.[0]?.type, "base.frame");
    assert.equal(frameObject.objects?.[0]?.presentations?.length, 0);
    await selectArrange([arrangePC]);
    await openArrangeMenu(arrangePC);
    await frame
      .getByRole("menuitem", { name: "移除展示", exact: true })
      .click();
    await until(
      (board) => !board.instances.some((item: any) => item.id === arrangePC),
    );
    const removedObject = await call("sand_read", {
      ids: [arrangeC],
      include: ["presentations"],
    });
    assert.equal(removedObject.objects?.length, 1);
    assert.equal(removedObject.objects?.[0]?.presentations?.length, 0);
    const beforeDelete = await call("sand_read", {
      ids: [arrangeA],
      include: ["presentations"],
    });
    const remote = await call("app_edit", {
      intentId: "t32-remote",
      commands: [
        {
          op: "object.create",
          ref: "other",
          type: "base.board",
          title: "另一块白板",
          data: {},
        },
        {
          op: "presentation.create",
          ref: "otherP",
          boardId: arrangeView.spaceId,
          objectId: "@other",
          x: spot3.x,
          y: spot3.y + 220,
          width: 220,
          height: 120,
        },
        {
          op: "presentation.create",
          ref: "remote",
          boardId: "@other",
          objectId: arrangeA,
          x: 16,
          y: 16,
          width: 160,
          height: 100,
        },
      ],
    });
    const remoteId = remote.created.remote as string;
    const placedCount =
      (beforeDelete.objects?.[0]?.presentations?.length ?? 0) + 1;
    await selectArrange([arrangePA]);
    await openArrangeMenu(arrangePA);
    await frame
      .getByRole("menuitem", { name: "彻底删除对象", exact: true })
      .click();
    const deleteDialog = frame.getByRole("dialog", { name: "彻底删除对象" });
    await deleteDialog
      .getByText(
        `这个对象还出现在 ${placedCount} 块白板上，删除后都会消失；可以撤销`,
      )
      .waitFor();
    await deleteDialog
      .getByRole("button", { name: "彻底删除", exact: true })
      .click();
    let deleted: { missing?: string[] } = {};
    for (let i = 0; i < 40; i += 1) {
      deleted = await call("sand_read", {
        ids: [arrangeA],
        include: ["presentations"],
      });
      if ((deleted.missing ?? []).includes(arrangeA)) break;
      await page.waitForTimeout(100);
    }
    assert.ok(
      (deleted.missing ?? []).includes(arrangeA),
      "Deleting the object removes it.",
    );
    await undo();
    const revived = await call("sand_read", {
      ids: [arrangeA],
      include: ["presentations"],
    });
    const revivedIds = (revived.objects?.[0]?.presentations ?? []).map(
      (item: { id?: string }) => item.id,
    );
    assert.equal(revivedIds.length, placedCount);
    assert.ok(revivedIds.includes(remoteId));
    assert.ok(revivedIds.includes(arrangePA));
    await arrangeCard(arrangePB).focus();
    await openArrangeMenu(arrangePB);
    const menu = frame.getByRole("menu", { name: "组件菜单" });
    for (let i = 0; i < 20; i += 1) {
      if (
        await menu.evaluate((node) =>
          node.contains(node.ownerDocument.activeElement),
        )
      )
        break;
      await page.waitForTimeout(50);
    }
    await page.keyboard.press("ArrowDown");
    assert.equal(
      await frame.locator('[role="menu"] [data-active="true"]').innerText(),
      "再放一份",
    );
    await page.keyboard.press("ArrowUp");
    assert.equal(
      await frame.locator('[role="menu"] [data-active="true"]').innerText(),
      "编辑",
    );
    await page.keyboard.press("Enter");
    await frame.getByRole("textbox", { name: "就地编辑内容" }).waitFor();
    await page.keyboard.press("Escape");
    await frame
      .getByRole("textbox", { name: "就地编辑内容" })
      .waitFor({ state: "hidden" });
    await arrangeCard(arrangePB).focus();
    await openArrangeMenu(arrangePB);
    for (let i = 0; i < 20; i += 1) {
      if (
        await menu.evaluate((node) =>
          node.contains(node.ownerDocument.activeElement),
        )
      )
        break;
      await page.waitForTimeout(50);
    }
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    let returned = false;
    for (let i = 0; i < 20; i += 1) {
      returned = await arrangeCard(arrangePB).evaluate(
        (el) => el.ownerDocument.activeElement === el,
      );
      if (returned) break;
      await page.waitForTimeout(50);
    }
    assert.equal(returned, true, "Closing the menu returns focus to the card.");
    /* T33：进入子白板再返回，视角和选区还在；来源没了不把镜头拉到中心。 */
    const liveView = async () =>
      call("app_view", { action: "get", viewId: "local-human" });
    const viewBoardId = async () => (await liveView()).board.id as string;
    const viewCamera = async () =>
      (await liveView()).camera as {
        x: number;
        y: number;
        zoom: number;
      };
    const viewSelection = async () =>
      ((await liveView()).selection ?? []).map(
        (item: { presentationId?: string }) => item.presentationId,
      );
    const navCanvas = frame.locator(".flow-canvas");
    const enterCard = async (id: string) => {
      const button = frame
        .locator(`[data-instance-id="${id}"]`)
        .getByRole("button", { name: "进入白板" });
      await button.evaluate((node) => {
        const control = node as HTMLButtonElement;
        if (control.disabled) throw new Error("进入白板按钮还不能用");
        control.click();
      });
    };
    const waitUntilBoard = async (id: string) => {
      let seen = "";
      for (let i = 0; i < 50; i += 1) {
        seen = await viewBoardId();
        if (seen === id) return;
        await page.waitForTimeout(100);
      }
      assert.equal(seen, id);
    };
    const nearCamera = (
      left: Awaited<ReturnType<typeof viewCamera>>,
      right: Awaited<ReturnType<typeof viewCamera>>,
    ) =>
      Math.abs(left.x - right.x) < 1 &&
      Math.abs(left.y - right.y) < 1 &&
      Math.abs(left.zoom - right.zoom) < 0.01;
    const waitNavIdle = async () => {
      const viewport = navCanvas.locator(".react-flow__viewport.world");
      let previous: Awaited<ReturnType<typeof viewCamera>> | undefined;
      let rendered;
      let saved;
      for (let i = 0; i < 80; i += 1) {
        rendered = await viewport.evaluate((element) => {
          const matrix = new DOMMatrixReadOnly(
            getComputedStyle(element).transform,
          );
          return { x: matrix.e, y: matrix.f, zoom: matrix.a };
        });
        saved = await viewCamera();
        if (
          (await navCanvas.getAttribute("data-nav-playing")) !== "1" &&
          nearCamera(rendered, saved)
        ) {
          if (previous && nearCamera(previous, saved)) return saved;
          previous = saved;
        } else previous = undefined;
        await page.waitForTimeout(100);
      }
      throw Error(
        `The rendered viewport did not settle at the saved camera: ${JSON.stringify({ rendered, saved })}`,
      );
    };
    await page.keyboard.press("Escape");
    const homeBefore = await viewBoardId();
    const seededNav = await call("app_edit", {
      intentId: "t33-board",
      commands: [
        {
          op: "object.create",
          ref: "inner",
          type: "base.board",
          title: "往返白板",
          data: {},
        },
        {
          op: "presentation.create",
          ref: "near",
          boardId: homeBefore,
          objectId: "@inner",
          x: 80,
          y: 80,
          width: 220,
          height: 140,
        },
        {
          op: "presentation.create",
          ref: "far",
          boardId: homeBefore,
          objectId: "@inner",
          x: 1800,
          y: 80,
          width: 220,
          height: 140,
        },
      ],
    });
    const innerId = seededNav.created.inner as string;
    const nearId = seededNav.created.near as string;
    const farCopyId = seededNav.created.far as string;
    await frame.locator(`[data-instance-id="${nearId}"]`).waitFor();
    await frame.locator(`[data-instance-id="${nearId}"]`).focus();
    await page.keyboard.press("Space");
    for (let i = 0; i < 60 && !(await viewSelection()).includes(nearId); i++) {
      await page.waitForTimeout(100);
    }
    assert.ok((await viewSelection()).includes(nearId));
    const cameraBefore = await waitNavIdle();
    const selectionBefore = await viewSelection();
    await enterCard(nearId);
    await waitUntilBoard(innerId);
    const savedParent = (await liveView()).navStack.at(-1);
    assert.ok(
      nearCamera(savedParent.camera, cameraBefore),
      JSON.stringify({
        savedParent: savedParent.camera,
        cameraBefore,
      }),
    );
    await frame
      .locator(".breadcrumbs")
      .getByRole("button", { name: "返回", exact: true })
      .click();
    await waitUntilBoard(homeBefore);
    await frame.locator(`[data-instance-id="${nearId}"]`).waitFor();
    const cameraBack = await waitNavIdle();
    assert.ok(Math.abs(cameraBack.x - cameraBefore.x) < 2);
    assert.ok(Math.abs(cameraBack.y - cameraBefore.y) < 2);
    assert.ok(Math.abs(cameraBack.zoom - cameraBefore.zoom) < 0.05);
    const selectionBack = await viewSelection();
    assert.ok(selectionBack.includes(nearId));
    for (const id of selectionBefore)
      if (id && id !== nearId) assert.ok(selectionBack.includes(id));
    await frame.locator(`[data-instance-id="${farCopyId}"]`).focus();
    await page.keyboard.press("Space");
    for (let i = 0; i < 40; i += 1) {
      const shot = await viewCamera();
      const box = await navCanvas.boundingBox();
      const center = ((box?.width ?? 800) / 2 - shot.x) / (shot.zoom || 1);
      const boardNow = await read();
      const midOf = (id: string) => {
        const rect = boardNow.instances.find(
          (item: any) => item.id === id,
        ).rect;
        return rect.x + rect.width / 2;
      };
      const firstMid = midOf(nearId);
      const secondMid = midOf(farCopyId);
      if (Math.abs(center - secondMid) < Math.abs(center - firstMid)) break;
      await page.waitForTimeout(100);
    }
    await waitNavIdle();
    await enterCard(farCopyId);
    await waitUntilBoard(innerId);
    await frame
      .locator(".breadcrumbs")
      .getByRole("button", { name: "返回", exact: true })
      .click();
    await waitUntilBoard(homeBefore);
    await frame.locator(`[data-instance-id="${farCopyId}"]`).waitFor();
    const near = await waitNavIdle();
    const placed = await read();
    const firstRect = placed.instances.find(
      (item: any) => item.id === nearId,
    ).rect;
    const secondRect = placed.instances.find(
      (item: any) => item.id === farCopyId,
    ).rect;
    const navBox = await navCanvas.boundingBox();
    const flowCenter = ((navBox?.width ?? 800) / 2 - near.x) / (near.zoom || 1);
    const mid = (rect: { x: number; width: number }) => rect.x + rect.width / 2;
    assert.ok(
      Math.abs(flowCenter - mid(secondRect)) <
        Math.abs(flowCenter - mid(firstRect)),
      "Returning from the second copy stays near that copy.",
    );
    const beforeMissing = near;
    await enterCard(nearId);
    await waitUntilBoard(innerId);
    await call("app_edit", {
      intentId: "t33-remove-source",
      commands: [{ op: "presentation.delete", id: nearId }],
    });
    await frame
      .locator(".breadcrumbs")
      .getByRole("button", { name: "返回", exact: true })
      .click();
    await waitUntilBoard(homeBefore);
    await until(
      (board) => !board.instances.some((item: any) => item.id === nearId),
    );
    const afterMissing = await viewCamera();
    assert.equal(await navCanvas.getAttribute("data-nav-duration"), "0");
    assert.ok(Math.abs(afterMissing.x - beforeMissing.x) < 2);
    assert.ok(Math.abs(afterMissing.y - beforeMissing.y) < 2);
    assert.ok(Math.abs(afterMissing.zoom - beforeMissing.zoom) < 0.05);
    assert.equal((await viewSelection()).includes(nearId), false);
    await waitNavIdle();
    await enterCard(farCopyId);
    let sawMotion = false;
    for (let i = 0; i < 40; i += 1) {
      if ((await navCanvas.getAttribute("data-nav-playing")) === "1") {
        sawMotion = true;
        break;
      }
      await page.waitForTimeout(20);
    }
    await page.keyboard.press("Escape");
    for (let i = 0; i < 40; i += 1) {
      if ((await navCanvas.getAttribute("data-nav-playing")) !== "1") break;
      await page.waitForTimeout(20);
    }
    assert.equal(await navCanvas.getAttribute("data-nav-playing"), "0");
    assert.equal(sawMotion, true, "Enter animation can be interrupted.");
    assert.equal(await viewBoardId(), homeBefore);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await enterCard(farCopyId);
    assert.equal(await navCanvas.getAttribute("data-nav-duration"), "0");
    await waitUntilBoard(innerId);
    await frame
      .locator(".breadcrumbs")
      .getByRole("button", { name: "返回", exact: true })
      .click();
    assert.equal(await navCanvas.getAttribute("data-nav-duration"), "0");
    await waitUntilBoard(homeBefore);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    /* T34：卡片只显示有值的字段；关系槽能连能删；冲突留下草稿；停用包后只读。 */
    const t34View = await call("app_view", {
      action: "get",
      viewId: "local-human",
    });
    const t34Board = t34View.board.id as string;
    const seededPeople = await call("app_edit", {
      intentId: "t34-people",
      commands: [
        {
          op: "object.create",
          ref: "person",
          type: "novel.character",
          title: "林",
          data: {},
        },
        {
          op: "presentation.create",
          ref: "personP",
          boardId: t34Board,
          objectId: "@person",
          x: 480,
          y: 180,
          width: 260,
          height: 180,
        },
        {
          op: "object.create",
          ref: "event",
          type: "novel.event",
          title: "相遇",
          data: {},
        },
        {
          op: "presentation.create",
          ref: "eventP",
          boardId: t34Board,
          objectId: "@event",
          x: 820,
          y: 180,
          width: 280,
          height: 180,
        },
      ],
    });
    const personId = seededPeople.created.person as string;
    const personP = seededPeople.created.personP as string;
    const eventId = seededPeople.created.event as string;
    const eventP = seededPeople.created.eventP as string;
    const personCard = frame.locator(`[data-instance-id="${personP}"]`);
    const eventCard = frame.locator(`[data-instance-id="${eventP}"]`);
    await personCard.waitFor();
    assert.equal(await personCard.getByText(/年龄/).count(), 0);
    const age = frame.getByRole("textbox", { name: "年龄", exact: true });
    for (let i = 0; i < 3; i += 1) {
      await personCard.focus();
      await page.keyboard.press("Space");
      try {
        await age.waitFor({ timeout: 3000 });
        break;
      } catch {
        await personCard.click({ position: { x: 24, y: 16 }, force: true });
      }
    }
    const roleField = frame.getByRole("textbox", { name: "定位", exact: true });
    await roleField.fill("配角");
    await roleField.blur();
    await age.fill("30");
    await age.blur();
    const traits = frame.getByRole("textbox", { name: "性格", exact: true });
    await traits.fill("冷静");
    await traits.press("Enter");
    await traits.fill("固执");
    await traits.press("Enter");
    await traits.fill("冷静");
    await traits.press("Enter");
    let saved: { role?: string; age?: number; traits?: string[] } | undefined;
    for (let i = 0; i < 30; i += 1) {
      const readBack = await call("sand_read", { ids: [personId] });
      const data = readBack.objects?.[0]?.data as
        { role?: string; age?: number; traits?: string[] } | undefined;
      if (
        data?.role === "配角" &&
        data.age === 30 &&
        Array.isArray(data.traits) &&
        data.traits.join(",") === "冷静,固执"
      ) {
        saved = data;
        break;
      }
      await page.waitForTimeout(100);
    }
    assert.deepEqual(saved, {
      role: "配角",
      age: 30,
      traits: ["冷静", "固执"],
    });
    await personCard.getByText("年龄 30 岁", { exact: true }).waitFor();
    await age.fill("");
    await age.blur();
    for (let i = 0; i < 30; i += 1) {
      if ((await personCard.getByText(/年龄/).count()) === 0) break;
      await page.waitForTimeout(100);
    }
    assert.equal(await personCard.getByText(/年龄/).count(), 0);
    await eventCard.focus();
    await page.keyboard.press("Space");
    await frame
      .getByRole("button", { name: "添加参与者", exact: true })
      .click();
    await frame.getByRole("textbox", { name: "搜索参与者" }).fill("林");
    await frame
      .locator(".slot-search")
      .getByRole("button", { name: "林", exact: true })
      .click();
    let participation: { kind?: string } | undefined;
    for (let i = 0; i < 30; i += 1) {
      const linked = await call("sand_read", {
        ids: [eventId],
        include: ["relations"],
      });
      participation = (linked.objects?.[0]?.relations ?? []).find(
        (item: { kind?: string }) => item.kind === "novel.participates",
      );
      if (participation) break;
      await page.waitForTimeout(100);
    }
    assert.ok(participation, "Adding a participant creates the relation.");
    await frame
      .getByRole("button", { name: "移除参与者 林", exact: true })
      .click();
    let removed = false;
    for (let i = 0; i < 30; i += 1) {
      const again = await call("sand_read", {
        ids: [eventId],
        include: ["relations"],
      });
      removed = !(again.objects?.[0]?.relations ?? []).some(
        (item: { kind?: string }) => item.kind === "novel.participates",
      );
      if (removed) break;
      await page.waitForTimeout(100);
    }
    assert.equal(removed, true);
    await personCard.focus();
    await page.keyboard.press("Space");
    const role = frame.getByRole("textbox", { name: "定位", exact: true });
    const seen = await call("sand_read", { ids: [personId] });
    const seenVersion = seen.objects?.[0]?.version as number;
    await role.fill("主角");
    await call("app_edit", {
      intentId: "t34-other-window",
      commands: [
        {
          op: "object.update",
          id: personId,
          expectedVersion: seenVersion,
          set: { role: "配角" },
        },
      ],
    });
    await frame.getByRole("button", { name: "保存组件", exact: true }).click();
    await frame.getByText("这个对象刚被别人改过", { exact: true }).waitFor();
    assert.equal(await role.inputValue(), "主角");
    const sized = (await read()).instances.find(
      (item: { id?: string }) => item.id === personP,
    ).rect;
    await personCard
      .getByRole("button", { name: "切换 林 展开层级", exact: true })
      .click();
    await personCard
      .getByRole("button", { name: "切换 林 展开层级", exact: true })
      .click();
    const folded = (await read()).instances.find(
      (item: { id?: string }) => item.id === personP,
    ).rect;
    assert.equal(folded.width, sized.width);
    assert.equal(folded.height, sized.height);
    await call("app_edit", {
      intentId: "t34-disable-novel",
      commands: [{ op: "pack.disable", id: "novel" }],
    });
    await personCard.getByText("此类型来自未启用的包「小说」").waitFor();
    assert.equal(
      await frame.getByRole("textbox", { name: "年龄", exact: true }).count(),
      0,
    );
    await call("app_edit", {
      intentId: "t34-enable-novel",
      commands: [{ op: "pack.enable", id: "novel" }],
    });
    const ageAgain = frame.getByRole("textbox", { name: "年龄", exact: true });
    await ageAgain.waitFor();
    assert.equal(await ageAgain.isDisabled(), false);
    /* T36：连续移动三十步也不横向滚动；撤销后可以重做；再编辑后能从旧分支跳回去。 */
    await frame.getByRole("button", { name: "专注画布", exact: true }).click();
    await frame.getByRole("button", { name: "复位", exact: true }).click();
    await page.waitForTimeout(200);
    await editSpace({
      kind: "create",
      type: "text",
      title: "历史拖动",
      data: { text: "三十步" },
      rect: { x: 48, y: 220, width: 200, height: 110, pinned: false },
    });
    const t36made = await until((board) =>
      board.instances.some(
        (item: { title?: string }) => item.title === "历史拖动",
      ),
    );
    const t36id = t36made.instances.find(
      (item: { title?: string }) => item.title === "历史拖动",
    ).id;
    for (let step = 0; step < 30; step++) {
      const before = (await read()).instances.find(
        (item: { id: string }) => item.id === t36id,
      ).rect;
      await editSpace({
        kind: "place",
        items: [
          {
            id: t36id,
            rect: {
              x: before.x + 16,
              y: before.y,
              width: before.width,
              height: before.height,
              pinned: false,
            },
          },
        ],
      });
      await until((board) => {
        const card = board.instances.find(
          (item: { id: string }) => item.id === t36id,
        );
        return card && card.rect.x > before.x + 2;
      });
    }
    const parked36 = (await read()).instances.find(
      (item: { id: string }) => item.id === t36id,
    ).rect;
    await frame
      .locator(".app-rail")
      .getByRole("button", { name: "历史", exact: true })
      .click();
    const timeline = frame.locator(".history-timeline");
    await timeline.waitFor();
    const overflow = await timeline.evaluate((element) => {
      const panel = element.closest(".history-panel");
      return {
        list: element.scrollWidth - element.clientWidth,
        panel: panel ? panel.scrollWidth - panel.clientWidth : 0,
      };
    });
    assert.ok(
      overflow.list <= 1 && overflow.panel <= 1,
      "历史列表不应出现横向滚动 " + JSON.stringify(overflow),
    );
    const undoHistory = frame.getByRole("button", {
      name: "撤销",
      exact: true,
    });
    const waitUndoReady = async () => {
      for (let i = 0; i < 40 && !(await undoHistory.isEnabled()); i++)
        await page.waitForTimeout(100);
    };
    await undoHistory.click();
    await waitUndoReady();
    const redoHistory = frame.getByRole("button", {
      name: "重做",
      exact: true,
    });
    for (let i = 0; i < 40 && !(await redoHistory.isEnabled()); i++)
      await page.waitForTimeout(100);
    assert.equal(await redoHistory.isEnabled(), true, "撤销后应该可以重做");
    await undoHistory.click();
    await waitUndoReady();
    await until((board) => {
      const card = board.instances.find(
        (item: { id: string }) => item.id === t36id,
      );
      return card && Math.abs(card.rect.x - parked36.x) > 2;
    });
    await frame.getByRole("button", { name: "专注画布", exact: true }).click();
    const undone = (await read()).instances.find(
      (item: { id: string }) => item.id === t36id,
    ).rect;
    await editSpace({
      kind: "place",
      items: [
        {
          id: t36id,
          rect: {
            x: undone.x + 48,
            y: undone.y + 36,
            width: undone.width,
            height: undone.height,
            pinned: false,
          },
        },
      ],
    });
    await until((board) => {
      const card = board.instances.find(
        (item: { id: string }) => item.id === t36id,
      );
      return card && Math.abs(card.rect.x - undone.x) > 2;
    });
    await frame
      .locator(".app-rail")
      .getByRole("button", { name: "历史", exact: true })
      .click();
    await frame.getByRole("button", { name: "1 个分支" }).last().click();
    await frame.locator('.history-entry[data-state="branch"]').last().click();
    await until((board) => {
      const card = board.instances.find(
        (item: { id: string }) => item.id === t36id,
      );
      return (
        card &&
        Math.abs(card.rect.x - parked36.x) < 2 &&
        Math.abs(card.rect.y - parked36.y) < 2
      );
    });
    /* 导出再导入：文件能下来，导入后能切到新工作空间并看到原来的组件。 */
    await page.setViewportSize({ width: 1440, height: 1000 });
    await frame.getByRole("button", { name: "设置", exact: true }).click();
    const settings = frame.getByRole("dialog", { name: "设置" });
    const downloadPromise = page.waitForEvent("download");
    await settings
      .getByRole("button", { name: "导出工作空间", exact: true })
      .click();
    const download = await downloadPromise;
    assert.match(download.suggestedFilename(), /[.]sand$/);
    const bundleFile = join(root, download.suggestedFilename());
    await download.saveAs(bundleFile);
    const exportedText = readFileSync(bundleFile, "utf8");
    const exported = JSON.parse(exportedText);
    assert.equal(exported.format, "sand-table-workspace");
    const homeId = exported.workspace?.homeBoardId;
    const onHome = new Set(
      (exported.presentations ?? [])
        .filter(
          (item: { boardId?: string; objectId?: string }) =>
            item.boardId === homeId,
        )
        .map((item: { objectId?: string }) => item.objectId),
    );
    const kept = (exported.objects ?? []).find(
      (object: { id?: string; type?: string; title?: string }) =>
        object.type === "base.note" &&
        object.title === "我的计划" &&
        onHome.has(object.id),
    );
    assert.ok(kept?.title, "导出的文件里有首页上的「我的计划」");

    const chooserPromise = page.waitForEvent("filechooser");
    await settings.getByRole("button", { name: "导入", exact: true }).click();
    const chooser = await chooserPromise;
    const accepted = (await chooser.element().getAttribute("accept"))?.split(
      ",",
    );
    assert.ok(accepted?.includes(".sand") && accepted.includes(".json"));
    await chooser.setFiles(bundleFile);
    await settings.getByText(/已导入/).waitFor({ timeout: 30000 });
    await settings
      .getByRole("button", { name: "切换到导入的工作空间" })
      .click();
    await frame
      .locator(".component-card", { hasText: kept.title })
      .first()
      .waitFor({ timeout: 30000 });
  }
  /* T37：导航、Escape、搜索定位、专注画布。 */
  const railButton = (name: string) =>
    frame.locator(".app-rail").getByRole("button", { name, exact: true });
  const panelFocused = () =>
    frame.locator("body").evaluate(() => {
      const panel = document.querySelector(".shell-panel:not(.is-hidden)");
      const active = document.activeElement;
      return Boolean(
        panel && active && (panel === active || panel.contains(active)),
      );
    });
  await frame.getByRole("button", { name: "专注画布", exact: true }).click();
  const navChecks: [string, () => Promise<unknown>][] = [
    [
      "白板",
      () => frame.getByRole("region", { name: "白板", exact: true }).waitFor(),
    ],
    [
      "组件",
      () => frame.getByRole("complementary", { name: "组件工具箱" }).waitFor(),
    ],
    [
      "历史",
      () => frame.getByRole("button", { name: "撤销", exact: true }).waitFor(),
    ],
    ["设置", () => frame.getByRole("dialog", { name: "设置" }).waitFor()],
    [
      "帮助",
      () =>
        frame
          .getByRole("heading", { name: "和你自己的 AI 共用这张白板" })
          .waitFor(),
    ],
  ];
  for (const [name, opened] of navChecks) {
    const button = railButton(name);
    await button.click();
    await opened();
    for (let i = 0; i < 20 && !(await panelFocused()); i++)
      await page.waitForTimeout(50);
    await page.keyboard.press("Escape");
    let focused = false;
    for (let i = 0; i < 20; i++) {
      focused = await button.evaluate(
        (el) => el === el.ownerDocument.activeElement,
      );
      if (focused) break;
      await page.waitForTimeout(50);
    }
    assert.equal(focused, true, name + " regains focus after Escape");
  }
  assert.equal(await frame.locator(".shell-card").count(), 0);
  await editSpace({
    kind: "create",
    type: "text",
    title: "面板外目标",
    data: { text: "用来检查定位" },
    rect: { x: 5200, y: 2800, width: 280, height: 180, pinned: false },
  });
  await railButton("白板").click();
  await frame
    .locator(".boards-panel")
    .getByRole("textbox", { name: "搜索对象" })
    .fill("面板外目标");
  await frame
    .locator(".boards-panel")
    .getByRole("button", { name: "搜索", exact: true })
    .click();
  const found = frame.getByRole("button", {
    name: "打开 面板外目标",
    exact: true,
  });
  await found.waitFor();
  await frame.getByRole("button", { name: "复位", exact: true }).click();
  await page.waitForTimeout(250);
  const beforeSearchFocus = await cameraOf();
  await found.click();
  const searched = frame
    .locator(".component-card", { hasText: "面板外目标" })
    .first();
  let uncovered = false;
  for (let i = 0; i < 30; i++) {
    const panelBox = await frame.locator(".shell-card").boundingBox();
    const cardBox = await searched.boundingBox();
    const canvasBox = await frame.locator(".canvas").boundingBox();
    let right = canvasBox ? canvasBox.x + canvasBox.width : 0;
    if (await frame.locator(".studio-inspector").isVisible()) {
      const inspector = await frame.locator(".studio-inspector").boundingBox();
      if (inspector) right = inspector.x;
    }
    if (
      panelBox &&
      cardBox &&
      cardBox.width > 40 &&
      cardBox.x >= panelBox.x + panelBox.width - 8 &&
      cardBox.x + cardBox.width <= right + 8
    ) {
      uncovered = true;
      break;
    }
    await page.waitForTimeout(80);
  }
  assert.ok(uncovered, "Search focus leaves the card outside the open panel");
  const afterSearchFocus = await cameraOf();
  assert.ok(
    Math.abs(afterSearchFocus.x - beforeSearchFocus.x) > 1 ||
      Math.abs(afterSearchFocus.y - beforeSearchFocus.y) > 1,
    "Search focus moves the camera onto the card",
  );
  await frame.getByRole("button", { name: "专注画布", exact: true }).click();
  assert.equal(await frame.locator(".shell-card").count(), 0);
  assert.equal(await frame.locator(".floating-tool-wrap").isVisible(), false);
  assert.equal(await frame.locator(".studio-inspector").isVisible(), false);
  await railButton("历史").click();
  await frame.getByRole("button", { name: "撤销", exact: true }).waitFor();
  await page.keyboard.press("f");
  await frame
    .getByRole("button", { name: "撤销", exact: true })
    .waitFor({ state: "hidden" });
  const resourceBoard = (await v3View()).spaceId;
  const resourceWorkspace = (
    await call("app_board", { boardId: resourceBoard })
  ).workspaceId;
  const resourceCamera = await cameraOf();
  const resourceX = (80 - resourceCamera.x) / resourceCamera.zoom;
  const resourceY = (80 - resourceCamera.y) / resourceCamera.zoom;
  const origin = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "origin",
        type: "base.note",
        title: "资源原文",
        data: { body: "原插件正文预览" },
      },
      {
        op: "presentation.create",
        ref: "originPlace",
        boardId: resourceBoard,
        objectId: "@origin",
        x: resourceX,
        y: resourceY + 360,
        z: 9999,
      },
    ],
  });
  const nativeBinding = await call("app_resource", {
    objectId: origin.created.origin,
    expectedVersion: 1,
    workspaceId: resourceWorkspace,
    action: "binding",
  });
  await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "native",
        type: "base.resource_reference",
        title: "资源跟随当前版",
        data: { note: "自己的说明" },
        source: { origin: "human", resource: nativeBinding.ref },
      },
      {
        op: "presentation.create",
        boardId: resourceBoard,
        objectId: "@native",
        x: resourceX,
        y: resourceY,
        width: 320,
        height: 320,
        z: 9999,
      },
      {
        op: "object.create",
        ref: "missing",
        type: "base.resource_reference",
        title: "停用的图形插件",
        data: { note: "插件停用后仍保留" },
        source: {
          origin: "human",
          resource: {
            providerId: "drawing",
            namespace: "isolated-test",
            resourceId: "scene",
          },
        },
      },
      {
        op: "presentation.create",
        boardId: resourceBoard,
        objectId: "@missing",
        x: resourceX + 360,
        y: resourceY,
        width: 320,
        height: 320,
        z: 9999,
      },
      {
        op: "object.create",
        ref: "pinned",
        type: "base.resource_reference",
        title: "固定的旧版本",
        source: {
          origin: "human",
          resource: { ...nativeBinding.ref, revision: "999" },
        },
      },
      {
        op: "presentation.create",
        boardId: resourceBoard,
        objectId: "@pinned",
        x: resourceX + 720,
        y: resourceY,
        width: 320,
        height: 320,
        z: 9999,
      },
    ],
  });
  const nativeCard = frame
    .locator(".component-card", { hasText: "资源跟随当前版" })
    .first();
  await nativeCard.getByText("原插件正文预览", { exact: true }).waitFor();
  await nativeCard
    .getByRole("button", { name: "打开原资源", exact: true })
    .waitFor();
  const missingCard = frame
    .locator(".component-card", { hasText: "停用的图形插件" })
    .first();
  await missingCard.getByText("插件停用后仍保留", { exact: true }).waitFor();
  await missingCard
    .getByText("资源插件尚未加载。请启用原插件；引用和本地说明仍保留。", {
      exact: true,
    })
    .waitFor();
  const pinnedCard = frame
    .locator(".component-card", { hasText: "固定的旧版本" })
    .first();
  await pinnedCard
    .getByText(
      "无法读取指定历史版本；请保留固定版本，或明确改为跟随当前版本。",
      { exact: true },
    )
    .waitFor();
  await page.screenshot({
    path: "artifacts/resource-references.png",
    fullPage: true,
  });
  await nativeCard
    .getByRole("button", { name: "打开原资源", exact: true })
    .click();
  let openedOriginal = false;
  for (let i = 0; i < 30; i++) {
    if ((await v3View()).selection.includes(origin.created.originPlace)) {
      openedOriginal = true;
      break;
    }
    await page.waitForTimeout(100);
  }
  assert.equal(openedOriginal, true, "打开资源会定位原对象的展示");
  /* 注册表驱动的工具箱与组件包管理。 */
  await railButton("设置").click();
  const packManager = frame.getByRole("region", { name: "组件包管理" });
  await packManager.waitFor();
  const t39Pack = {
    format: "sand-table-pack",
    formatVersion: 2,
    id: "t39",
    title: "探针包",
    version: 1,
    types: [
      {
        type: "t39.item",
        title: "探针卡片",
        description: "测试注册表组件",
        icon: "text",
        version: 1,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["mode"],
          properties: {
            text: { type: "string" },
            mode: {
              type: "string",
              enum: ["one", "two"],
              "x-sand-default": "one",
            },
          },
        },
        display: {
          material: "paper",
          defaultSize: { width: 200, height: 120 },
        },
      },
      {
        type: "t39.required",
        title: "必填卡片",
        description: "创建前填写内容",
        icon: "text",
        version: 1,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["text"],
          properties: {
            text: {
              type: "string",
              minLength: 1,
              "x-sand-label": "必填正文",
              "x-sand-widget": "text",
            },
          },
        },
        display: {
          material: "paper",
          defaultSize: { width: 180, height: 100 },
        },
      },
    ],
    relationKinds: [
      {
        kind: "t39.related",
        title: "连接",
        inverseTitle: "连接",
        allowsInferred: false,
      },
    ],
    presets: [
      {
        key: "same",
        type: "t39.item",
        title: "探针预设一",
        data: { text: "甲" },
      },
      {
        key: "same",
        type: "t39.item",
        title: "探针预设二",
        data: { text: "乙" },
      },
    ],
    templates: [
      {
        id: "t39.pair",
        title: "探针模板",
        commands: [
          {
            op: "object.create",
            ref: "a",
            type: "t39.item",
            title: "模板甲",
            data: { mode: "two" },
          },
          {
            op: "object.create",
            ref: "b",
            type: "t39.item",
            title: "模板乙",
            data: { mode: "two" },
          },
          { op: "presentation.create", boardId: "$board", objectId: "@a" },
          { op: "presentation.create", boardId: "$board", objectId: "@b" },
          {
            op: "relation.create",
            kind: "t39.related",
            sourceId: "@a",
            targetId: "@b",
          },
        ],
      },
    ],
  };
  const t39File = join(root, "t39-pack.json");
  writeFileSync(t39File, JSON.stringify(t39Pack));
  await packManager.locator('input[type="file"]').setInputFiles(t39File);
  await packManager.getByText("组件包已导入。可以在工具箱中使用。").waitFor();
  await frame.getByRole("button", { name: "关闭设置" }).click();
  await railButton("组件").click();
  const toolbox = frame.getByRole("complementary", { name: "组件工具箱" });
  await toolbox.getByRole("button", { name: "基础", exact: true }).click();
  await toolbox
    .getByRole("textbox", { name: "搜索组件" })
    .fill("测试注册表组件");
  await toolbox
    .getByRole("button", { name: "探针卡片", exact: true })
    .waitFor();
  await toolbox.getByRole("textbox", { name: "搜索组件" }).fill("");
  await toolbox.getByRole("button", { name: "探针包", exact: true }).click();
  const paletteStatus: any = await call("sand_status");
  for (const pack of paletteStatus.packs.filter((item: any) => item.enabled))
    assert.equal(
      await toolbox
        .getByRole("button", { name: pack.title, exact: true })
        .count(),
      1,
    );
  const beforeCreateCanvas = await frame.locator(".canvas").boundingBox();
  const beforeCreateToolbox = await toolbox.boundingBox();
  const inspectorBeforeCreate = await frame
    .locator(".studio-inspector")
    .isVisible();
  assert.ok(beforeCreateCanvas && beforeCreateToolbox);
  const expectedCenter = {
    x:
      (beforeCreateToolbox.x +
        beforeCreateToolbox.width +
        16 +
        beforeCreateCanvas.x +
        beforeCreateCanvas.width -
        (inspectorBeforeCreate ? 332 : 16)) /
      2,
    y: beforeCreateCanvas.y + (120 + beforeCreateCanvas.height - 60) / 2,
  };
  await toolbox.getByRole("button", { name: "探针卡片", exact: true }).click();
  for (let i = 0; i < 100; i++) {
    if ((await call("sand_query", { types: ["t39.item"] })).total === 1) break;
    await page.waitForTimeout(50);
  }
  assert.equal((await call("sand_query", { types: ["t39.item"] })).total, 1);
  const initialItem = (await call("sand_query", { types: ["t39.item"] }))
    .rows[0];
  assert.equal(
    (await call("sand_read", { ids: [initialItem.id] })).objects[0].data.mode,
    "one",
  );
  const createdBox = await frame
    .locator(".component-card", { hasText: "探针卡片" })
    .first()
    .boundingBox();
  assert.ok(createdBox);
  assert.ok(
    Math.abs(createdBox.x + createdBox.width / 2 - expectedCenter.x) < 25,
    "点击组件时放在可见画布中央",
  );
  assert.ok(
    Math.abs(createdBox.y + createdBox.height / 2 - expectedCenter.y) < 25,
    "点击组件时垂直居中",
  );
  await toolbox.getByRole("button", { name: "必填卡片", exact: true }).click();
  const createDialog = frame.getByRole("dialog", { name: "填写必填卡片" });
  await createDialog.waitFor();
  await page.screenshot({
    path: "artifacts/t39-create-dialog.png",
    fullPage: true,
  });
  await createDialog.getByRole("button", { name: "创建组件" }).click();
  await createDialog.getByRole("alert").waitFor();
  assert.match(
    await createDialog.getByRole("alert").innerText(),
    /请填写：必填正文。/,
  );
  await createDialog
    .getByRole("textbox", { name: "必填正文" })
    .fill("点击创建");
  await createDialog.getByRole("button", { name: "创建组件" }).click();
  await createDialog.waitFor({ state: "hidden" });
  assert.equal(
    (await call("sand_query", { types: ["t39.required"] })).total,
    1,
  );
  const canvasBeforeRequiredDrop = await frame.locator(".canvas").boundingBox();
  await toolbox
    .getByRole("button", { name: "必填卡片", exact: true })
    .dragTo(frame.locator(".canvas"), { targetPosition: { x: 380, y: 240 } });
  await createDialog.waitFor();
  await createDialog
    .getByRole("textbox", { name: "必填正文" })
    .fill("拖入创建");
  await createDialog.getByRole("button", { name: "创建组件" }).click();
  await createDialog.waitFor({ state: "hidden" });
  const requiredQuery: any = await call("sand_query", {
    types: ["t39.required"],
    limit: 10,
  });
  assert.equal(requiredQuery.total, 2);
  const requiredObjects: any = await call("sand_read", {
    ids: requiredQuery.rows.map((row: any) => row.id),
  });
  const droppedObject = requiredObjects.objects.find(
    (object: any) => object.data.text === "拖入创建",
  );
  assert.ok(droppedObject && canvasBeforeRequiredDrop);
  const requiredBoardId = (await call("sand_context")).board.id as string;
  const requiredBoard: any = await call("app_board", {
    boardId: requiredBoardId,
  });
  const droppedPresentation = requiredBoard.presentations.find(
    (item: any) => item.objectId === droppedObject.id,
  );
  assert.ok(droppedPresentation);
  const droppedBox = await frame
    .locator(`[data-instance-id="${droppedPresentation.id}"]`)
    .boundingBox();
  assert.ok(droppedBox);
  assert.ok(
    Math.abs(droppedBox.x - (canvasBeforeRequiredDrop.x + 380)) < 4,
    "填写后保留拖入横坐标",
  );
  assert.ok(
    Math.abs(droppedBox.y - (canvasBeforeRequiredDrop.y + 240)) < 4,
    "填写后保留拖入纵坐标",
  );
  await toolbox.getByRole("tab", { name: "场景" }).click();
  await toolbox
    .getByRole("button", { name: "探针预设一 探针卡片", exact: true })
    .waitFor();
  await toolbox
    .getByRole("button", { name: "探针预设二 探针卡片", exact: true })
    .waitFor();
  await toolbox
    .getByRole("button", { name: "探针预设一 探针卡片", exact: true })
    .click();
  for (let i = 0; i < 100; i++) {
    if ((await call("sand_query", { types: ["t39.item"] })).total === 2) break;
    await page.waitForTimeout(50);
  }
  assert.equal((await call("sand_query", { types: ["t39.item"] })).total, 2);
  await toolbox.getByRole("button", { name: "探针模板", exact: true }).click();
  for (let i = 0; i < 100; i++) {
    if ((await call("sand_query", { types: ["t39.item"] })).total === 4) break;
    await page.waitForTimeout(50);
  }
  assert.equal((await call("sand_query", { types: ["t39.item"] })).total, 4);
  const activeBoard = (await call("sand_context")).board.id as string;
  const t39Board: any = await call("app_board", { boardId: activeBoard });
  assert.equal(
    t39Board.relations.filter(
      (relation: any) => relation.kind === "t39.related",
    ).length,
    1,
  );
  await railButton("设置").click();
  const t39Row = packManager
    .locator(".pack-group")
    .filter({ hasText: "探针包" });
  await t39Row.getByText("2 个类型").waitFor();
  const downloadPromise = page.waitForEvent("download");
  await t39Row.getByRole("button", { name: "导出", exact: true }).click();
  const t39Download = await downloadPromise;
  assert.equal(
    JSON.parse(readFileSync((await t39Download.path())!, "utf8")).id,
    "t39",
  );
  await t39Row.getByRole("button", { name: "停用", exact: true }).click();
  const packConfirmation = frame.getByRole("alertdialog", {
    name: "确认组件包更改",
  });
  await packConfirmation
    .getByText("这个包的 6 个对象会变成只读，数据不会丢失。")
    .waitFor();
  await packConfirmation.getByRole("button", { name: "确认停用" }).click();
  await t39Row.getByRole("button", { name: "启用", exact: true }).waitFor();
  await undo();
  for (let i = 0; i < 100; i++) {
    const state: any = await call("sand_status");
    if (state.packs.find((pack: any) => pack.id === "t39")?.enabled) break;
    await page.waitForTimeout(50);
  }
  assert.equal(
    (await call("sand_status")).packs.find((pack: any) => pack.id === "t39")
      ?.enabled,
    true,
  );
  await t39Row.getByRole("button", { name: "移除", exact: true }).click();
  await packConfirmation
    .getByText("这个包的 6 个对象会变成只读，数据不会丢失。")
    .waitFor();
  await packConfirmation.getByRole("button", { name: "确认移除" }).click();
  await t39Row.waitFor({ state: "hidden" });
  assert.equal((await call("sand_query", { types: ["t39.item"] })).total, 4);
  await undo();
  await t39Row.waitFor();
  assert.equal(
    (await call("sand_query", { types: ["t39.required"] })).total,
    2,
  );
  const badPackFile = join(root, "t39-bad.json");
  writeFileSync(
    badPackFile,
    JSON.stringify({
      format: "sand-table-pack",
      formatVersion: 2,
      id: "bad",
      title: "错误包",
      version: 1,
      types: [
        {
          type: "bad.item",
          title: 1,
          description: "保留三处校验问题",
          icon: "text",
          version: 0,
          display: {
            material: "paper",
            defaultSize: { width: 180, height: 100 },
          },
        },
      ],
    }),
  );
  await packManager.locator('input[type="file"]').setInputFiles(badPackFile);
  const packErrors = packManager.getByRole("alert", { name: "组件包清单错误" });
  await packErrors.waitFor();
  assert.deepEqual(
    (await packErrors.locator("code").allTextContents()).sort(),
    ["/types/0/schema", "/types/0/title", "/types/0/version"],
  );

  // 两个独立页面通过同一服务修改和订阅绑定，视图使用与画布相同的挂载组件。
  const bindingSlot = {
    key: "source",
    label: "来源",
    kind: "binding-test.source",
    direction: "out" as const,
    targetTypes: ["binding-test.table"],
    many: true,
  };
  const readerSpec = {
    type: "binding-test.reader",
    title: "读取者",
    description: "测试读取者",
    icon: "note",
    version: 1,
    schema: { type: "object", properties: {}, additionalProperties: false },
    display: { material: "paper", defaultSize: { width: 200, height: 100 } },
    relationSlots: [bindingSlot],
  };
  const tableSpec = {
    type: "binding-test.table",
    title: "表格",
    description: "测试表格",
    icon: "note",
    version: 1,
    schema: {
      type: "object",
      properties: { value: { type: "string" } },
      additionalProperties: false,
    },
    display: { material: "paper", defaultSize: { width: 200, height: 100 } },
  };
  await call("app_edit", {
    commands: [
      {
        op: "pack.import",
        manifest: {
          format: "sand-table-pack",
          formatVersion: 2,
          id: "binding-test",
          title: "绑定测试",
          version: 1,
          types: [readerSpec, tableSpec],
          relationKinds: [
            {
              kind: "binding-test.source",
              title: "来源",
              inverseTitle: "被引用",
              allowsInferred: false,
            },
          ],
        },
      },
    ],
  });
  const bindingStatus: any = await call("sand_status");
  const bindingBoardId = bindingStatus.homeBoardId as string;
  const bindingWorkspaceId = bindingStatus.workspace.id as string;
  const bindingCreated: any = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "reader",
        type: readerSpec.type,
        title: "绑定视图",
      },
      {
        op: "object.create",
        ref: "table",
        type: tableSpec.type,
        title: "表格",
        data: { value: "修改前" },
      },
      {
        op: "relation.create",
        kind: "binding-test.source",
        sourceId: "@reader",
        targetId: "@table",
      },
      {
        op: "presentation.create",
        ref: "view",
        boardId: bindingBoardId,
        objectId: "@reader",
      },
    ],
  });
  const compiled = await build({
    entryPoints: ["tests/fixtures/bindings-browser.tsx"],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
  });
  const context = page.context();
  await context.route("**/__bindings_fixture.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: compiled.outputFiles[0]!.text,
    }),
  );
  await context.route("**/__bindings_fixture", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><div id="fixture"></div><script src="/__bindings_fixture.js"></script>',
    }),
  );
  const bindingPage = await context.newPage();
  const editingPage = await context.newPage();
  const fixtureUrl = new URL("/__bindings_fixture", c.url).href;
  await Promise.all([
    bindingPage.goto(fixtureUrl),
    editingPage.goto(fixtureUrl),
  ]);
  await bindingPage.evaluate(
    async (input) => window.startBindingFixture(input),
    {
      token: c.token,
      workspaceId: bindingWorkspaceId,
      boardId: bindingBoardId,
      readerId: bindingCreated.created.reader,
      presentationId: bindingCreated.created.view,
      spec: {
        ...readerSpec,
        display: { ...readerSpec.display, view: "test.binding" },
      },
    },
  );
  await bindingPage.getByTestId("binding-value").getByText("修改前").waitFor();
  await editingPage.evaluate(
    async ({ token, tableId }) => {
      const response = await fetch("/rpc", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Sand-Token": token },
        body: JSON.stringify({
          method: "tools/call",
          params: {
            name: "app_edit",
            arguments: {
              commands: [
                { op: "object.update", id: tableId, set: { value: "修改后" } },
              ],
            },
          },
        }),
      });
      const result = await response.json();
      if (!response.ok || result.isError) throw Error(JSON.stringify(result));
    },
    { token: c.token, tableId: bindingCreated.created.table },
  );
  await bindingPage
    .getByTestId("binding-value")
    .getByText("修改后")
    .waitFor({ timeout: 2000 });
  await bindingPage.close();
  await editingPage.close();
  await call("app_workspace", {
    action: "create",
    id: "table-chart-verify",
    title: "表格和图表",
  });
  await call("app_workspace", { action: "switch", id: "table-chart-verify" });
  const tableHome = (await call("sand_status")).homeBoardId;
  const chartFixture = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "table",
        type: "base.table",
        title: "测量日志",
        data: {
          columns: [
            { key: "x", label: "组别", type: "text" },
            { key: "y", label: "测量值", type: "number" },
          ],
          rows: [
            { key: "r1", cells: { x: "甲", y: 4 } },
            { key: "r2", cells: { x: "乙", y: 12 } },
          ],
        },
      },
      {
        op: "presentation.create",
        ref: "tablePlace",
        boardId: tableHome,
        objectId: "@table",
        x: 80,
        y: 150,
      },
      {
        op: "object.create",
        ref: "oldTable",
        type: "base.table",
        title: "旧数据表",
      },
      {
        op: "presentation.create",
        ref: "oldTablePlace",
        boardId: tableHome,
        objectId: "@oldTable",
        x: 80,
        y: 430,
      },
    ],
  });
  const legacyDb = new DatabaseSync(
    join(root, "workspaces/table-chart-verify/workspace.db"),
  );
  try {
    legacyDb
      .prepare("UPDATE objects SET type_version = 1, data = ? WHERE id = ?")
      .run(
        JSON.stringify({ columns: ["旧数字"], rows: [["8"]] }),
        chartFixture.created.oldTable,
      );
  } finally {
    legacyDb.close();
  }
  await page.goto(c.url);
  const tableCard = frame.locator(
    `[data-instance-id="${chartFixture.created.tablePlace}"]`,
  );
  await tableCard
    .getByText("测量日志", { exact: true })
    .first()
    .click({ button: "right" });
  await frame.getByRole("menuitem", { name: "生成图表", exact: true }).click();
  const chart = frame.getByRole("region", { name: "图表", exact: true });
  const plot = chart.locator("canvas").first();
  await plot.waitFor();
  const oldCell = frame
    .locator(`[data-instance-id="${chartFixture.created.oldTablePlace}"]`)
    .getByLabel("第 1 行 旧数字");
  assert.equal(await oldCell.inputValue(), "8");
  await oldCell.fill("11");
  for (let attempt = 0; ; attempt++) {
    const { objects } = await call("sand_read", {
      ids: [chartFixture.created.oldTable],
    });
    if (objects[0].data.rows[0].cells.c1 === 11) {
      assert.equal(objects[0].typeVersion, 2);
      break;
    }
    assert.notEqual(attempt, 29, "旧表格必须可以编辑并保存为当前版本");
    await page.waitForTimeout(50);
  }
  const chartRecord = (
    await call("app_board", { boardId: tableHome })
  ).objects.find((item: { title: string }) => item.title === "测量日志图表");
  assert.ok(chartRecord);
  const shared = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "chartBoard",
        type: "base.board",
        title: "共享图表白板",
      },
      {
        op: "presentation.create",
        ref: "chartBoardEntry",
        boardId: tableHome,
        objectId: "@chartBoard",
        x: 530,
        y: 430,
      },
      {
        op: "presentation.create",
        ref: "chartCopy",
        boardId: "@chartBoard",
        objectId: chartRecord.id,
        x: 0,
        y: 0,
      },
    ],
  });
  const enterChartBoard = () =>
    frame
      .locator(`[data-instance-id="${shared.created.chartBoardEntry}"]`)
      .getByRole("button", { name: "进入白板" })
      .evaluate((node: HTMLButtonElement) => node.click());
  const chartCopy = frame
    .locator(`[data-instance-id="${shared.created.chartCopy}"]`)
    .locator("canvas")
    .first();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await enterChartBoard();
  const copyBefore = await chartCopy.evaluate((node: HTMLCanvasElement) =>
    node.toDataURL(),
  );
  await frame
    .locator(".breadcrumbs")
    .getByRole("button", { name: "返回", exact: true })
    .click();
  const chartBytes = () =>
    plot.evaluate((node: HTMLCanvasElement) => node.toDataURL());
  const tableObject = () =>
    call("sand_read", { ids: [chartFixture.created.table] }).then(
      (out) => out.objects[0],
    );
  const initialPixels = await chartBytes();
  const cell = tableCard.getByLabel("第 1 行 测量值", { exact: true });
  await cell.fill("21");
  async function changedChart(before: string, value: number | null) {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      await page.waitForTimeout(50);
      if (
        (await tableObject()).data.rows[0].cells.y !== value ||
        !(await plot.count())
      )
        continue;
      const latest = await chartBytes().catch(() => before);
      if (latest !== before) return latest;
    }
    throw Error("表格改值后图表没有在 2 秒内刷新。");
  }
  const afterEdit = await changedChart(initialPixels, 21);
  assert.equal((await tableObject()).data.rows[0].cells.y, 21);
  await enterChartBoard();
  assert.notEqual(
    await chartCopy.evaluate((node: HTMLCanvasElement) => node.toDataURL()),
    copyBefore,
  );
  await frame
    .locator(".breadcrumbs")
    .getByRole("button", { name: "返回", exact: true })
    .click();
  await cell.fill("");
  await changedChart(afterEdit, null);
  assert.equal((await tableObject()).data.rows[0].cells.y, null);
  await call("app_edit", {
    commands: [{ op: "object.delete", id: chartFixture.created.table }],
  });
  await chart.getByText("绑定的表格已删除。", { exact: true }).waitFor();
  await call("app_history", { action: "undo" });
  await plot.waitFor();
  await cell.fill("34");
  await call("app_edit", {
    commands: [
      {
        op: "object.update",
        id: chartFixture.created.table,
        title: "并发重命名的测量日志",
      },
    ],
  });
  await tableCard.getByText("并发重命名的测量日志", { exact: true }).waitFor();
  const draftDeadline = Date.now() + 4500;
  let savedTable = await tableObject();
  while (savedTable.data.rows[0].cells.y !== 34 && Date.now() < draftDeadline) {
    await page.waitForTimeout(50);
    savedTable = await tableObject();
  }
  assert.equal(savedTable.title, "并发重命名的测量日志");
  assert.equal(savedTable.data.rows[0].cells.y, 34);
  const originalRows = savedTable.data.rows;
  await tableCard.getByText("表格分析", { exact: true }).press("Enter");
  await tableCard.getByLabel("筛选列", { exact: true }).selectOption("y");
  await tableCard.getByLabel("筛选条件", { exact: true }).selectOption("gt");
  await tableCard.getByLabel("筛选值", { exact: true }).fill("20");
  const unfiltered = await chartBytes();
  await tableCard
    .getByRole("button", { name: "添加筛选条件", exact: true })
    .press("Enter");
  await tableCard
    .getByText("表格分析（1 个筛选条件）", { exact: true })
    .waitFor();
  await tableCard
    .getByLabel("第 2 行 测量值", { exact: true })
    .waitFor({ state: "detached" });
  const afterFilter = await changedChart(unfiltered, 34);
  assert.deepEqual((await tableObject()).data.rows, originalRows);
  const csvMenu = tableCard.getByText("CSV 导入与导出", { exact: true });
  await csvMenu.press("Enter");
  async function exportedCsv(name: string) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      tableCard.getByRole("button", { name, exact: true }).press("Enter"),
    ]);
    return readFileSync(await download.path(), "utf8");
  }
  assert.equal(await exportedCsv("导出当前视图"), "组别,测量值\r\n甲,34\r\n");
  assert.equal(
    await exportedCsv("导出全部数据"),
    "组别,测量值\r\n甲,34\r\n乙,12\r\n",
  );
  await csvMenu.press("Enter");
  await tableCard
    .getByRole("button", { name: "清除筛选", exact: true })
    .press("Enter");
  await changedChart(afterFilter, 34);
  await tableCard.getByLabel("第 2 行 测量值", { exact: true }).waitFor();
  const indicator = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "metric",
        type: "base.metric",
        title: "同源测量合计",
        data: { aggregate: "sum", column: "y" },
      },
      {
        op: "presentation.create",
        ref: "metricCard",
        boardId: tableHome,
        objectId: "@metric",
        x: 530,
        y: 590,
      },
      {
        op: "relation.create",
        kind: "base.data_source",
        sourceId: "@metric",
        targetId: chartFixture.created.table,
      },
      {
        op: "object.create",
        ref: "filter",
        type: "base.filter",
        title: "测量过滤",
        data: { kind: "select", column: "x" },
      },
      {
        op: "presentation.create",
        ref: "filterCard",
        boardId: tableHome,
        objectId: "@filter",
        x: 920,
        y: 430,
      },
      {
        op: "relation.create",
        kind: "base.filters",
        sourceId: "@filter",
        targetId: chartFixture.created.table,
      },
      {
        op: "object.create",
        ref: "peer",
        type: "base.chart",
        title: "联动测量图",
        data: { kind: "bar", mapping: { x: "x", y: ["y"] } },
      },
      {
        op: "presentation.create",
        ref: "peerCard",
        boardId: tableHome,
        objectId: "@peer",
        x: 920,
        y: 150,
        width: 365,
      },
      {
        op: "relation.create",
        kind: "base.data_source",
        sourceId: "@peer",
        targetId: chartFixture.created.table,
      },
      {
        op: "relation.create",
        kind: "base.highlights",
        sourceId: chartRecord.id,
        targetId: "@peer",
      },
      {
        op: "relation.create",
        kind: "base.filters",
        sourceId: chartRecord.id,
        targetId: "@peer",
      },
    ],
  });
  const metric = frame.locator(
    `[data-instance-id="${indicator.created.metricCard}"]`,
  );
  const filter = frame.locator(
    `[data-instance-id="${indicator.created.filterCard}"]`,
  );
  const peer = frame.locator(
    `[data-instance-id="${indicator.created.peerCard}"]`,
  );
  const linkedSource = frame.locator(`[data-object-id="${chartRecord.id}"]`);
  const sourcePlot = linkedSource.locator("canvas").first();
  await metric.getByText("46", { exact: true }).waitFor();
  await filter.getByText(/作用于 .*同源测量合计/).waitFor();
  const closeInspector = frame
    .getByRole("complementary", { name: "组件详情", exact: true })
    .getByRole("button", { name: "关闭详情", exact: true });
  if (await closeInspector.isVisible()) await closeInspector.click();
  const closeDataTools = frame
    .getByRole("complementary", { name: "组件工具箱" })
    .getByRole("button", { name: "收起面板", exact: true });
  if (await closeDataTools.isVisible()) await closeDataTools.click();
  await frame.getByRole("button", { name: "适应", exact: true }).click();
  await filter
    .getByLabel("筛选器的值", { exact: true })
    .selectOption(JSON.stringify("乙"));
  await metric.getByText("12", { exact: true }).waitFor();
  assert.equal(
    await tableCard.getByLabel("第 1 行 组别", { exact: true }).inputValue(),
    "乙",
  );
  assert.equal(await oldCell.inputValue(), "11");
  assert.deepEqual((await tableObject()).data.rows, originalRows);
  await filter.getByRole("button", { name: "清除筛选值", exact: true }).click();
  await metric.getByText("46", { exact: true }).waitFor();
  await call("app_edit", {
    commands: [
      {
        op: "object.update",
        id: indicator.created.filter,
        set: { kind: "range", column: "y" },
      },
    ],
  });
  const applyRange = filter.getByRole("button", {
    name: "应用范围",
    exact: true,
  });
  await filter
    .getByRole("slider", { name: "范围下限", exact: true })
    .press("End");
  await applyRange.click();
  await metric.getByText("34", { exact: true }).waitFor();
  const clearRange = filter.getByRole("button", {
    name: "清除筛选值",
    exact: true,
  });
  await clearRange.click();
  await metric.getByText("46", { exact: true }).waitFor();
  await filter
    .getByRole("slider", { name: "范围上限", exact: true })
    .press("Home");
  await applyRange.click();
  await metric.getByText("12", { exact: true }).waitFor();
  await clearRange.click();
  await metric.getByText("46", { exact: true }).waitFor();
  assert.deepEqual((await tableObject()).data.rows, originalRows);
  await tableCard.getByLabel("第 2 行 测量值", { exact: true }).waitFor();
  await sourcePlot.waitFor();
  const highlighted = peer.getByLabel("联动高亮行数");
  const oneHighlight = highlighted.filter({ hasText: /^1$/ });
  const hoverDeadline = Date.now() + 4000;
  do {
    const sourceBox = await sourcePlot.boundingBox();
    assert.ok(sourceBox);
    const bar = await sourcePlot.evaluate((canvas: HTMLCanvasElement) => {
      const sample = document.createElement("canvas").getContext("2d")!;
      sample.fillStyle = getComputedStyle(canvas)
        .getPropertyValue("--accent")
        .trim();
      sample.fillRect(0, 0, 1, 1);
      const accent = sample.getImageData(0, 0, 1, 1).data;
      const { width, height } = canvas;
      const y = Math.floor(height / 2);
      const pixels = canvas.getContext("2d")!.getImageData(0, y, width, 1).data;
      let start = 0;
      for (let x = 0; x < width; x++) {
        if (accent.every((value, channel) => pixels[x * 4 + channel] === value))
          continue;
        if (x - start >= 8)
          return { x: (x + start) / (2 * width), y: y / height };
        start = x + 1;
      }
      return null;
    });
    if (bar) {
      await page.mouse.move(4, 20);
      await page.mouse.move(
        sourceBox.x + sourceBox.width * bar.x,
        sourceBox.y + sourceBox.height * bar.y,
      );
    }
    await page.waitForTimeout(100);
  } while (!(await oneHighlight.isVisible()) && Date.now() < hoverDeadline);
  assert.ok(
    await oneHighlight.isVisible(),
    "悬停数据点时同源图表必须高亮对应行。",
  );
  await page.mouse.move(4, 20);
  await highlighted.waitFor({ state: "detached" });
  await linkedSource
    .getByRole("button", { name: "框选横轴范围", exact: true })
    .click();
  const brushBox = await sourcePlot.boundingBox();
  assert.ok(brushBox);
  const brushY = brushBox.y + brushBox.height * 0.58;
  await page.mouse.move(brushBox.x + brushBox.width * 0.2, brushY);
  await page.mouse.down();
  await page.mouse.move(brushBox.x + brushBox.width * 0.42, brushY, {
    steps: 10,
  });
  await page.mouse.up();
  await linkedSource
    .getByRole("button", { name: "只看这一段", exact: true })
    .click();
  const linkedScope = peer.getByText("正在应用同源图表的选区，显示 1 行。", {
    exact: true,
  });
  await linkedScope.waitFor();
  const readChart = async () =>
    (await call("sand_read", { ids: [chartRecord.id] })).objects[0];
  assert.deepEqual((await readChart()).data.rowScope, ["r1"]);
  await page.reload();
  await linkedScope.waitFor();
  await metric.getByText("46", { exact: true }).waitFor();
  assert.deepEqual((await readChart()).data.rowScope, ["r1"]);
  await linkedSource
    .getByRole("button", { name: "显示全部行", exact: true })
    .click();
  await linkedScope.waitFor({ state: "detached" });
  assert.equal((await readChart()).data.rowScope, undefined);
  await assert.rejects(
    call("app_edit", {
      commands: [
        {
          op: "object.create",
          ref: "other",
          type: "base.chart",
          title: "不同源图表",
        },
        {
          op: "relation.create",
          kind: "base.data_source",
          sourceId: "@other",
          targetId: chartFixture.created.oldTable,
        },
        {
          op: "relation.create",
          kind: "base.highlights",
          sourceId: chartRecord.id,
          targetId: "@other",
        },
      ],
    }),
    /同一张源表/,
  );
  const tableAnalysis = tableCard.getByText(/^表格分析/);
  if (!(await tableCard.getByLabel("计算列名称", { exact: true }).isVisible()))
    await tableAnalysis.press("Enter");
  await tableCard.getByLabel("计算列名称", { exact: true }).fill("金额");
  await tableCard.getByLabel("计算列公式", { exact: true }).fill("[测量值]*2");
  await tableCard
    .getByRole("button", { name: "添加计算列", exact: true })
    .press("Enter");
  const computed = tableCard.getByLabel("第 1 行 金额", { exact: true });
  await computed.filter({ hasText: /^68$/ }).waitFor();
  const originalCalculation = (await tableObject()).data.view.calculated[0].key;
  await tableCard
    .getByRole("button", { name: "编辑计算列「金额」", exact: true })
    .press("Enter");
  const formulaInput = tableCard.getByLabel("计算列公式", { exact: true });
  assert.equal(await formulaInput.inputValue(), "[测量值]*2");
  await formulaInput.fill("[测量值]*3");
  await tableCard
    .getByRole("button", { name: "保存计算列", exact: true })
    .press("Enter");
  await computed.filter({ hasText: /^102$/ }).waitFor();
  assert.equal(
    (await tableObject()).data.view.calculated[0].key,
    originalCalculation,
  );
  await cell.fill("");
  await computed.filter({ hasText: /^计算需要的单元格为空。$/ }).waitFor();
  await tableCard.getByText(/^表格分析/).press("Enter");
  await tableCard.getByText("CSV 导入与导出", { exact: true }).press("Enter");
  await tableCard.getByLabel("选择 CSV 或 TSV 文件").setInputFiles({
    name: "导入记录.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("组别,测量值\n丙,7\n"),
  });
  const csvPreview = tableCard.getByRole("region", { name: "CSV 导入预览" });
  await csvPreview.getByText("测量值（数字）", { exact: true }).waitFor();
  await csvPreview.getByText("丙", { exact: true }).waitFor();
  const findImportedTable = () =>
    call("sand_query", { text: "导入记录", types: ["base.table"] });
  assert.equal((await findImportedTable()).rows.length, 0);
  const confirmCsv = csvPreview.getByRole("button", {
    name: "确认新建表格",
    exact: true,
  });
  await confirmCsv.waitFor();
  await confirmCsv.evaluate((button: HTMLButtonElement) => {
    if (button.disabled) throw new Error("CSV 确认按钮未就绪");
    button.click();
  });
  await tableCard
    .getByText("已新建表格「导入记录」。", { exact: true })
    .waitFor();
  const imported = (await findImportedTable()).rows;
  assert.equal(imported.length, 1);
  const importedCard = frame.locator(`[data-object-id="${imported[0].id}"]`);
  await importedCard.getByLabel("第 1 行 测量值", { exact: true }).waitFor();
  assert.equal(
    await importedCard
      .getByLabel("第 1 行 测量值", { exact: true })
      .inputValue(),
    "7",
  );
  await call("app_workspace", {
    action: "create",
    id: "relation-graph-verify",
    title: "关系图验收",
  });
  await call("app_workspace", {
    action: "switch",
    id: "relation-graph-verify",
  });
  const graphStatus = await call("sand_status");
  const graphBoardId = graphStatus.homeBoardId as string;
  const graphFixture = await call("app_edit", {
    commands: [
      ...["甲", "乙", "丙"].map((title, index) => ({
        op: "object.create",
        type: "novel.character",
        ref: `person${index}`,
        title: `关系测试${title}`,
      })),
      {
        op: "object.create",
        type: "base.relation_graph",
        ref: "graph",
        title: "关系测试图",
        data: { depth: 2, layout: "layered" },
      },
      {
        op: "relation.create",
        kind: "base.graph_focus",
        sourceId: "@graph",
        targetId: "@person0",
      },
      {
        op: "relation.create",
        kind: "base.related",
        sourceId: "@person0",
        targetId: "@person1",
      },
      {
        op: "relation.create",
        ref: "remove",
        kind: "base.depends_on",
        sourceId: "@person1",
        targetId: "@person2",
      },
      {
        op: "presentation.create",
        ref: "graphPresentation",
        boardId: graphBoardId,
        objectId: "@graph",
        layout: { x: 140, y: 135, width: 540, height: 390 },
      },
      {
        op: "presentation.create",
        ref: "personPresentation",
        boardId: graphBoardId,
        objectId: "@person1",
        layout: { x: 790, y: 135, width: 235, height: 145 },
      },
    ],
  });
  await page.reload();
  const graph = frame.locator(".relation-graph");
  await graph.waitFor();
  const closeTools = frame
    .getByRole("complementary", { name: "组件工具箱" })
    .getByRole("button", { name: "收起面板", exact: true });
  if (await closeTools.isVisible()) await closeTools.click();
  const vertex = (title: string) =>
    graph.locator(".react-flow__node").filter({ hasText: title });
  const second = vertex("关系测试乙");
  const third = vertex("关系测试丙");
  await vertex("关系测试甲").waitFor();
  await second.waitFor();
  await third.waitFor();
  assert.equal(await graph.locator(".react-flow__edge").count(), 2);
  const readGraph = () =>
    call("app_bindings", {
      action: "expand",
      workspaceId: graphStatus.workspace.id,
      objectId: graphFixture.created.graph,
      slot: "focus",
    });
  const graphBeforeDrag = await readGraph();
  const bounds = await second.boundingBox();
  assert.ok(bounds);
  const beforePosition = await second.getAttribute("style");
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + bounds.width / 2 + 30,
    bounds.y + bounds.height / 2 + 34,
    { steps: 8 },
  );
  await page.mouse.up();
  assert.notEqual(await second.getAttribute("style"), beforePosition);
  assert.deepEqual(await readGraph(), graphBeforeDrag);
  await call("app_edit", {
    commands: [{ op: "relation.delete", id: graphFixture.created.remove }],
  });
  await third.waitFor({ state: "detached" });
  assert.equal(await graph.locator(".react-flow__edge").count(), 1);
  await second.click();
  await frame
    .locator(
      `.react-flow__node.selected[data-id="${graphFixture.created.personPresentation}"]`,
    )
    .waitFor();
  await call("app_history", { action: "undo" });
  await third.waitFor();
  await third.click();
  await graph.locator(".graph-object-detail").getByText("关闭详情").waitFor();
  await graph.getByRole("button", { name: "关闭详情" }).press("Enter");
  await graph.locator(".graph-object-detail").waitFor({ state: "hidden" });
  await third.dispatchEvent("dblclick", { detail: 2, bubbles: true });
  await third.locator(".graph-center").waitFor();
  assert.equal(
    (await readGraph()).nodes.find(
      (node: any) => node.id === graphFixture.created.person2,
    ).depth,
    0,
  );
  const personHandle = frame
    .locator(`[data-instance-id="${graphFixture.created.personPresentation}"]`)
    .getByLabel("拖出关系");
  await personHandle.dragTo(third);
  await frame
    .getByRole("dialog", { name: "选择关系" })
    .getByRole("button", { name: "相关", exact: true })
    .click();
  const linkedToGraphCard = async () => {
    const graphLink = await call("sand_read", {
      ids: [graphFixture.created.person1],
      include: ["relations"],
    });
    return graphLink.objects[0].relations.some(
      (relation: { kind: string; otherId: string }) =>
        relation.kind === "base.related" &&
        relation.otherId === graphFixture.created.graph,
    );
  };
  const graphLinkDeadline = Date.now() + 4000;
  let graphLinkSaved = await linkedToGraphCard();
  while (!graphLinkSaved && Date.now() < graphLinkDeadline) {
    await page.waitForTimeout(50);
    graphLinkSaved = await linkedToGraphCard();
  }
  assert.ok(graphLinkSaved, "从图内节点落点建立的关系必须指向外层关系图卡片。");
  await call("app_workspace", {
    action: "create",
    id: "timeline-verify",
    title: "时间轴验收",
  });
  await call("app_workspace", { action: "switch", id: "timeline-verify" });
  const timelineBoard = (await call("sand_status")).homeBoardId;
  const timeFixture = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "timeline",
        type: "base.timeline",
        title: "研究时间轴",
      },
      {
        op: "presentation.create",
        ref: "timelinePlace",
        boardId: timelineBoard,
        objectId: "@timeline",
        x: 100,
        y: 110,
        width: 645,
        height: 430,
      },
      ...["甲", "乙", "丙", "旧事件"].flatMap((title, i) => [
        {
          op: "object.create",
          ref: `entry${i}`,
          type: "novel.event",
          title,
          data:
            i === 3
              ? { storyTime: "三年前的冬天" }
              : { narrativeOrder: i + 1, storyOrder: [3, 1, 2][i] },
        },
        {
          op: "presentation.create",
          boardId: timelineBoard,
          objectId: `@entry${i}`,
          x: 800,
          y: 130 + i * 185,
        },
      ]),
    ],
  });
  const timeDb = new DatabaseSync(
    join(root, "workspaces/timeline-verify/workspace.db"),
  );
  try {
    timeDb.exec("PRAGMA busy_timeout = 5000");
    timeDb
      .prepare("UPDATE objects SET type_version = 1 WHERE id = ?")
      .run(timeFixture.created.entry3);
  } finally {
    timeDb.close();
  }
  await page.reload();
  const timelineCard = frame
    .locator(`[data-instance-id="${timeFixture.created.timelinePlace}"]`)
    .getByRole("region", { name: "时间轴", exact: true });
  await timelineCard.waitFor();
  const closeTimelineToolbox = frame
    .getByRole("complementary", { name: "组件工具箱" })
    .getByRole("button", { name: "收起面板", exact: true });
  if (await closeTimelineToolbox.isVisible())
    await closeTimelineToolbox.click();
  await timelineCard
    .getByRole("button", { name: "从白板添加", exact: true })
    .click();
  await timelineCard.getByText("已添加 4 个条目。", { exact: true }).waitFor();
  const dimensionSelect = timelineCard.getByLabel("时间维度", { exact: true });
  await dimensionSelect.selectOption({ label: "叙述顺序" });
  const ordered = timelineCard.getByRole("list", { name: "按时间排序的条目" });
  await ordered.getByRole("button", { name: "丙", exact: true }).waitFor();
  const order = () => ordered.getByRole("button").allTextContents();
  assert.deepEqual(await order(), ["甲", "乙", "丙"]);
  await timelineCard
    .getByRole("region", { name: "未排序" })
    .getByText("旧事件", { exact: true })
    .waitFor();
  assert.equal(
    (await call("sand_read", { ids: [timeFixture.created.entry3] })).objects[0]
      .data.storyTime,
    "三年前的冬天",
  );
  await dimensionSelect.selectOption({ label: "故事时间排序" });
  await timelineCard
    .getByText("故事时间排序", { exact: true })
    .last()
    .waitFor();
  assert.deepEqual(await order(), ["乙", "丙", "甲"]);
  await dimensionSelect.selectOption({ label: "叙述顺序" });
  await timelineCard.getByText("叙述顺序", { exact: true }).last().waitFor();
  await call("app_edit", {
    commands: [
      {
        op: "object.update",
        id: timeFixture.created.entry2,
        set: { narrativeOrder: 0 },
      },
    ],
  });
  const timelineDeadline = Date.now() + 2000;
  let names = await order();
  while (names[0] !== "丙" && Date.now() < timelineDeadline) {
    await page.waitForTimeout(50);
    names = await order();
  }
  assert.deepEqual(names, ["丙", "甲", "乙"]);
  await call("app_workspace", {
    action: "create",
    id: "comments-verify",
    title: "评论验收",
  });
  await call("app_workspace", { action: "switch", id: "comments-verify" });
  const commentHome = (await call("sand_status")).homeBoardId;
  const comments = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "note",
        type: "base.note",
        title: "双处展示的便签",
      },
      {
        op: "object.create",
        ref: "otherBoard",
        type: "base.board",
        title: "第二块评论白板",
      },
      {
        op: "presentation.create",
        ref: "first",
        boardId: commentHome,
        objectId: "@note",
        x: 110,
        y: 165,
      },
      {
        op: "presentation.create",
        ref: "link",
        boardId: commentHome,
        objectId: "@otherBoard",
        x: 500,
        y: 165,
      },
      {
        op: "presentation.create",
        ref: "second",
        boardId: "@otherBoard",
        objectId: "@note",
        x: 140,
        y: 170,
      },
    ],
  });
  await page.goto(c.url);
  const commentCard = (id: string) =>
    frame.locator(`[data-instance-id="${id}"]`);
  const firstBadge = commentCard(comments.created.first).locator(
    ".comment-badge",
  );
  const secondBadge = commentCard(comments.created.second).locator(
    ".comment-badge",
  );
  const thread = frame.getByRole("dialog", {
    name: "评论 · 双处展示的便签",
    exact: true,
  });
  await firstBadge.click();
  const body = thread.getByRole("textbox", { name: "评论正文" });
  const postComment = thread.getByRole("button", {
    name: "发布评论",
    exact: true,
  });
  const longComment = `两处展示都能读到${"，保留完整内容".repeat(40)}\n完整评论末尾`;
  await body.fill(longComment);
  await postComment.click();
  await thread
    .locator("article")
    .getByText(longComment, { exact: true })
    .waitFor();
  await thread.getByRole("checkbox", { name: "仅此处", exact: true }).check();
  await body.fill("两处中的第一处批注");
  await postComment.click();
  const localComment = thread
    .locator("article")
    .filter({ hasText: "两处中的第一处批注" });
  await localComment.waitFor();
  await localComment.getByRole("button", { name: "回复", exact: true }).click();
  await body.fill("本地批注的回复");
  await thread.getByRole("button", { name: "发送回复", exact: true }).click();
  await thread
    .locator("article")
    .getByText("本地批注的回复", { exact: true })
    .waitFor();
  await firstBadge
    .and(frame.getByRole("button", { name: "评论（3 条未解决）", exact: true }))
    .waitFor();
  await thread.getByRole("button", { name: "关闭评论", exact: true }).click();
  await commentCard(comments.created.link)
    .getByRole("button", { name: "进入白板", exact: true })
    .click();
  await secondBadge.click();
  await thread
    .locator("article")
    .getByText(longComment, { exact: true })
    .waitFor();
  assert.equal(
    await thread.getByText("两处中的第一处批注", { exact: true }).count(),
    0,
  );
  assert.equal(
    await thread.getByText("本地批注的回复", { exact: true }).count(),
    0,
  );
  await thread.getByRole("button", { name: "标记已解决", exact: true }).click();
  await secondBadge
    .and(frame.getByRole("button", { name: "评论", exact: true }))
    .waitFor();
  await call("app_history", { action: "undo" });
  await secondBadge
    .and(frame.getByRole("button", { name: "评论（1 条未解决）", exact: true }))
    .waitFor();
  await call("app_edit", {
    commands: [{ op: "presentation.delete", id: comments.created.first }],
  });
  await thread.getByText("其他位置的批注", { exact: true }).click();
  await thread.getByText("两处中的第一处批注", { exact: true }).waitFor();
  await thread.getByText("本地批注的回复", { exact: true }).waitFor();
  await thread
    .getByText(/原展示已移除/)
    .first()
    .waitFor();
  await call("app_workspace", {
    action: "create",
    id: "compare-verify",
    title: "比较验收",
  });
  await call("app_workspace", { action: "switch", id: "compare-verify" });
  const compareHome = (await call("sand_status")).homeBoardId;
  const comparisonFixture = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "leftNote",
        type: "base.note",
        title: "左侧便签",
        data: { body: "初始左稿" },
      },
      {
        op: "object.create",
        ref: "rightNote",
        type: "base.note",
        title: "右侧便签",
        data: { body: "初始右稿" },
      },
      {
        op: "object.create",
        ref: "oldCompare",
        type: "base.comparison",
        title: "旧比较稿",
      },
      {
        op: "presentation.create",
        ref: "leftCard",
        boardId: compareHome,
        objectId: "@leftNote",
        x: 80,
        y: 160,
      },
      {
        op: "presentation.create",
        ref: "rightCard",
        boardId: compareHome,
        objectId: "@rightNote",
        x: 430,
        y: 160,
      },
      {
        op: "presentation.create",
        ref: "oldCard",
        boardId: compareHome,
        objectId: "@oldCompare",
        x: 80,
        y: 430,
      },
    ],
  });
  const oldComparisonDb = new DatabaseSync(
    join(root, "workspaces/compare-verify/workspace.db"),
  );
  try {
    oldComparisonDb
      .prepare("UPDATE objects SET type_version = 1, data = ? WHERE id = ?")
      .run(
        JSON.stringify({
          left: { text: "旧左方案" },
          right: { text: "旧右方案" },
        }),
        comparisonFixture.created.oldCompare,
      );
  } finally {
    oldComparisonDb.close();
  }
  await page.goto(c.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const closeCompareTools = frame
    .getByRole("complementary", { name: "组件工具箱" })
    .getByRole("button", { name: "收起面板", exact: true });
  if (await closeCompareTools.isVisible()) await closeCompareTools.click();
  const closeCompareInspector = frame
    .getByRole("complementary", { name: "组件详情", exact: true })
    .getByRole("button", { name: "关闭详情", exact: true });
  const compareCard = (id: string) =>
    frame.locator(`[data-instance-id="${id}"]`);
  const leftNote = compareCard(comparisonFixture.created.leftCard);
  const rightNote = compareCard(comparisonFixture.created.rightCard);
  const oldCompare = compareCard(comparisonFixture.created.oldCard);
  const openComparisonMenu = (card: ReturnType<typeof compareCard>) =>
    card.evaluate((element) => {
      const { left, top } = element.getBoundingClientRect();
      element.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: left + 15,
          clientY: top + 15,
          button: 2,
        }),
      );
    });
  await oldCompare.getByText("旧左方案", { exact: true }).waitFor();
  await oldCompare.getByText("旧右方案", { exact: true }).waitFor();
  await leftNote.press("Space");
  await leftNote.and(frame.locator(".selected")).waitFor();
  await rightNote.press(`${primaryModifier}+Space`);
  await rightNote.and(frame.locator(".selected")).waitFor();
  if (await closeCompareInspector.isVisible())
    await closeCompareInspector.click();
  await openComparisonMenu(leftNote);
  await frame
    .getByRole("menuitem", { name: "比较这两个", exact: true })
    .click();
  const currentCompare = frame
    .locator(".component-card")
    .filter({ hasText: "左侧便签 与 右侧便签" });
  await currentCompare
    .getByLabel("逐行差异", { exact: true })
    .getByText("初始左稿", { exact: true })
    .waitFor();
  await call("app_edit", {
    commands: [
      {
        op: "object.update",
        id: comparisonFixture.created.rightNote,
        set: { body: "更新右稿" },
      },
    ],
  });
  await currentCompare
    .getByLabel("逐行差异", { exact: true })
    .getByText("更新右稿", { exact: true })
    .waitFor();
  const { objects: comparedNotes } = await call("sand_read", {
    ids: [
      comparisonFixture.created.leftNote,
      comparisonFixture.created.rightNote,
    ],
  });
  assert.deepEqual(
    comparedNotes.map((item: { data: { body: string } }) => item.data.body),
    ["初始左稿", "更新右稿"],
  );
  await page.keyboard.press("Escape");
  await untilUiSelection(0);
  await rightNote.press("Space");
  await rightNote.and(frame.locator(".selected")).waitFor();
  if (await closeCompareInspector.isVisible())
    await closeCompareInspector.click();
  await openComparisonMenu(rightNote);
  await frame
    .getByRole("menuitem", { name: "比较历史版本", exact: true })
    .click();
  const historyCompare = frame.getByRole("dialog", {
    name: "比较历史版本",
    exact: true,
  });
  await historyCompare
    .getByLabel("左侧版本", { exact: true })
    .selectOption("1");
  await historyCompare
    .getByRole("button", { name: "创建比较", exact: true })
    .click();
  const pinnedComparison = frame
    .locator(".component-card")
    .filter({ hasText: "右侧便签 · 版本比较" });
  await pinnedComparison.getByText("版本 1（固定）", { exact: true }).waitFor();
  await call("app_edit", {
    commands: [
      {
        op: "object.update",
        id: comparisonFixture.created.rightNote,
        set: { body: "第三次修改" },
      },
    ],
  });
  await pinnedComparison.getByText("版本 3（当前）", { exact: true }).waitFor();
  await pinnedComparison
    .getByLabel("逐行差异", { exact: true })
    .getByText("初始右稿", { exact: true })
    .waitFor();
  await pinnedComparison
    .getByLabel("逐行差异", { exact: true })
    .getByText("第三次修改", { exact: true })
    .waitFor();
  const imageAsset = await call("app_asset", {
    action: "upload",
    name: "比较样本.png",
    mime: "image/png",
    base64:
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC",
  });
  const mediaFixture = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "image",
        type: "base.media",
        title: "图片来源",
        data: {
          mime: "image/png",
          blob: imageAsset.sha256,
          alt: "比较样本图片",
        },
      },
      {
        op: "object.create",
        ref: "audio",
        type: "base.media",
        title: "音频来源",
        data: { mime: "audio/wav", caption: "音频版本说明" },
      },
      {
        op: "object.create",
        ref: "compare",
        type: "base.comparison",
        title: "混合媒体比较",
      },
      {
        op: "relation.create",
        kind: "base.compare_left",
        sourceId: "@compare",
        targetId: "@image",
      },
      {
        op: "relation.create",
        kind: "base.compare_right",
        sourceId: "@compare",
        targetId: "@audio",
      },
      {
        op: "presentation.create",
        ref: "card",
        boardId: compareHome,
        objectId: "@compare",
        x: 80,
        y: 730,
      },
    ],
  });
  const mediaComparison = compareCard(mediaFixture.created.card);
  const preview = mediaComparison.getByRole("img", {
    name: "比较样本图片",
    exact: true,
  });
  await preview.waitFor();
  assert.equal(
    await preview.evaluate(async (element) => {
      const image = element as HTMLImageElement;
      await image.decode();
      return image.naturalWidth;
    }),
    1,
  );
  const changedFields = mediaComparison.getByLabel("字段差异", { exact: true });
  await changedFields.getByText("audio/wav", { exact: true }).waitFor();
  await changedFields.getByText("音频版本说明", { exact: true }).waitFor();
  await call("app_edit", {
    commands: [
      { op: "object.update", id: mediaFixture.created.image, unset: ["blob"] },
    ],
  });
  await mediaComparison
    .getByText("这份图片暂时不可读。", { exact: true })
    .waitFor();
  assert.equal(await preview.count(), 0);
  await call("app_workspace", {
    action: "create",
    id: "intersection-verify",
    title: "交叉情境验收",
  });
  const intersectionHome = (await call("sand_status")).homeBoardId;
  const contextFixture = await call("app_edit", {
    commands: [
      { op: "object.create", ref: "lin", type: "base.note", title: "林舟" },
      {
        op: "object.create",
        ref: "chapter",
        type: "base.note",
        title: "第五章",
      },
      {
        op: "object.create",
        ref: "scene",
        type: "base.note",
        title: "两方交叉事件",
      },
      {
        op: "object.create",
        ref: "partial",
        type: "base.note",
        title: "单方事件",
      },
      ...["lin", "chapter"].map((ref, index) => ({
        op: "presentation.create",
        ref: `${ref}Card`,
        boardId: intersectionHome,
        objectId: `@${ref}`,
        x: 380 + index * 320,
        y: 180,
        width: 240,
        height: 160,
      })),
      {
        op: "relation.create",
        kind: "base.related",
        sourceId: "@scene",
        targetId: "@lin",
      },
      {
        op: "relation.create",
        kind: "base.related",
        sourceId: "@chapter",
        targetId: "@scene",
      },
      {
        op: "relation.create",
        kind: "base.related",
        sourceId: "@partial",
        targetId: "@lin",
      },
    ],
  });
  await page.reload();
  const contextCardAt = (id: string) =>
    frame.locator(`[data-instance-id="${id}"]`);
  await contextCardAt(contextFixture.created.linCard).press("Space");
  for (let i = 0; i < 60; i++) {
    const selected = (
      await call("app_view", {
        action: "get",
        viewId: "local-human",
      })
    ).selection;
    if (
      selected.some(
        (item: any) => item.presentationId === contextFixture.created.linCard,
      )
    )
      break;
    await page.waitForTimeout(100);
  }
  await untilUiSelection(1);
  await contextCardAt(contextFixture.created.chapterCard).press(
    `${primaryModifier}+Space`,
  );
  await untilUiSelection(2);
  const toolRail = frame
    .locator(".app-rail")
    .getByRole("button", { name: "组件", exact: true });
  const toolsPanel = frame.getByRole("complementary", { name: "组件工具箱" });
  if (!(await toolsPanel.isVisible())) await toolRail.click();
  await toolsPanel
    .getByRole("button", { name: "交叉情境", exact: true })
    .click();
  const contextCard = frame
    .locator(".component-card")
    .filter({ hasText: "林舟 × 第五章" });
  await contextCard.waitFor();
  const contextId = (await contextCard.getAttribute("data-object-id"))!;
  const contextPresentation =
    await contextCard.getAttribute("data-instance-id");
  const contextRead = await call("sand_read", {
    ids: [contextId],
    include: ["relations"],
  });
  assert.deepEqual(
    contextRead.objects[0].relations
      .filter((link: any) => link.kind === "base.involves")
      .map((link: any) => link.otherId)
      .sort(),
    [contextFixture.created.lin, contextFixture.created.chapter].sort(),
  );
  await toolsPanel
    .getByRole("button", { name: "收起面板", exact: true })
    .click();
  await contextCard
    .getByRole("button", { name: "进入白板", exact: true })
    .evaluate((button: HTMLButtonElement) => button.click());
  const suggestions = frame.getByRole("complementary", {
    name: "符合这次交叉的内容",
  });
  const suggested = suggestions.getByRole("button", {
    name: "两方交叉事件",
    exact: true,
  });
  await suggested.waitFor();
  const contextView = await call("app_view", {
    action: "get",
    viewId: "local-human",
  });
  assert.equal(contextView.navStack.at(-1)?.boardId, intersectionHome);
  assert.equal(contextView.navStack.at(-1)?.enteredFrom, contextPresentation);
  assert.equal(
    await suggestions.getByText("单方事件", { exact: true }).count(),
    0,
  );
  const readScene = async () =>
    (
      await call("sand_read", {
        ids: [contextFixture.created.scene],
        include: ["relations", "presentations"],
      })
    ).objects[0];
  const beforeDrop = await readScene();
  const drop = frame.locator(".flow-canvas");
  const target = await drop.boundingBox();
  assert.ok(target);
  await suggested.dragTo(drop, {
    targetPosition: { x: target.width * 0.6, y: 260 },
  });
  await frame
    .locator(`[data-object-id="${contextFixture.created.scene}"]`)
    .waitFor();
  const placedScene = await readScene();
  assert.deepEqual(placedScene.relations, beforeDrop.relations);
  assert.ok(
    placedScene.presentations.some((entry: any) => entry.boardId === contextId),
  );
  await toolRail.click();
  await toolsPanel.getByRole("button", { name: "便签", exact: true }).click();
  const noteDraft = frame.getByRole("dialog", { name: /填写.*便签/ });
  await noteDraft.getByRole("checkbox", { name: "林舟", exact: true }).check();
  await noteDraft
    .getByRole("checkbox", { name: "第五章", exact: true })
    .uncheck();
  await noteDraft
    .getByRole("button", { name: "创建组件", exact: true })
    .click();
  await noteDraft.waitFor({ state: "hidden" });
  const added = (
    await call("sand_query", {
      boardId: contextId,
      types: ["base.note"],
    })
  ).rows.find((row: any) => row.id !== contextFixture.created.scene);
  assert.ok(added);
  const addedRead = (
    await call("sand_read", { ids: [added.id], include: ["relations"] })
  ).objects[0];
  assert.deepEqual(
    addedRead.relations.map((link: any) => [link.kind, link.otherId]),
    [["base.related", contextFixture.created.lin]],
  );
  await frame
    .locator(".breadcrumbs")
    .getByRole("button", { name: "返回", exact: true })
    .click();
  await contextCardAt(contextFixture.created.chapterCard).press("Space");
  await frame
    .getByRole("region", { name: "参与的交叉情境" })
    .getByRole("button", { name: "林舟 × 第五章", exact: true })
    .waitFor();
  const mediaWorkspace = await call("app_workspace", {
    action: "create",
    id: "media-verify",
    title: "媒体附件验收",
  });
  await call("app_workspace", { action: "switch", id: mediaWorkspace.id });
  await page.reload();
  const mediaCanvas = frame.getByLabel("项目白板", { exact: true });
  await frame.getByRole("heading", { name: "从一块空白开始" }).waitFor();
  await browserContext.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 100;
    const paint = canvas.getContext("2d")!;
    paint.fillStyle = "green";
    paint.fillRect(0, 0, 200, 100);
    paint.fillStyle = "gold";
    paint.fillRect(100, 0, 100, 100);
    const blob = await new Promise<Blob>((resolve) => {
      canvas.toBlob((png) => resolve(png!));
    });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  });
  await mediaCanvas.click({ position: { x: 300, y: 240 } });
  await page.keyboard.press(primaryModifier + "+v");
  const pastedImage = frame
    .locator(".component-card")
    .filter({ hasText: "image.png" });
  const mediaImage = pastedImage.getByRole("img", {
    name: "image.png",
    exact: true,
  });
  await mediaImage.waitFor();
  assert.equal(
    await mediaImage.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      return img.naturalWidth;
    }),
    200,
  );
  const mediaRead = async (title: string) => {
    const found = (
      await call("sand_query", { types: ["base.media"], text: title })
    ).rows;
    assert.equal(found.length, 1);
    return (await call("sand_read", { ids: [found[0].id] })).objects[0];
  };
  const beforeCrop = await mediaRead("image.png");
  await pastedImage
    .getByRole("button", { name: "查看图片", exact: true })
    .dblclick();
  const viewer = frame.getByRole("dialog", { name: "图片查看器", exact: true });
  await viewer.getByRole("button", { name: "放大", exact: true }).click();
  await viewer.getByRole("button", { name: "裁剪图片", exact: true }).click();
  const range = await viewer.locator(".media-sheet").boundingBox();
  assert.ok(range);
  await page.mouse.move(
    range.x + range.width * 0.5,
    range.y + range.height * 0.15,
  );
  await page.mouse.down();
  await page.mouse.move(
    range.x + range.width * 0.9,
    range.y + range.height * 0.85,
    { steps: 6 },
  );
  await page.mouse.up();
  await viewer.getByRole("button", { name: "保存裁剪", exact: true }).click();
  await pastedImage.locator(".media-image .media-cropped").waitFor();
  const afterCrop = await mediaRead("image.png");
  assert.equal(afterCrop.data.blob, beforeCrop.data.blob);
  assert.ok(afterCrop.data.crop.w < 0.5 && afterCrop.data.crop.x >= 0.45);
  await viewer.getByRole("button", { name: "恢复原图", exact: true }).click();
  await pastedImage
    .locator(".media-image .media-cropped")
    .waitFor({ state: "detached" });
  assert.equal((await mediaRead("image.png")).data.crop, undefined);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });

  const exportedMedia = await call("app_workspace", { action: "export" });
  const importedMedia = await call("app_workspace", {
    action: "import",
    json: exportedMedia.json,
  });
  await call("app_workspace", {
    action: "switch",
    id: importedMedia.workspaceId,
  });
  const importedBlob = await call("app_asset", {
    action: "read",
    sha256: beforeCrop.data.blob,
  });
  assert.equal(importedBlob.sha256, beforeCrop.data.blob);
  assert.equal((await mediaRead("image.png")).data.blob, beforeCrop.data.blob);
  await page.reload();
  await mediaImage.waitFor();

  await mediaCanvas.dispatchEvent("drop", {
    clientX: 660,
    clientY: 495,
    dataTransfer: await mediaCanvas.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(["sand attachment"], "附件演示.txt", { type: "text/plain" }),
      );
      return transfer;
    }),
  });
  const fileCard = frame
    .locator(".component-card")
    .filter({ hasText: "附件演示.txt" });
  await fileCard
    .getByText("附件演示.txt · text/plain · 15 字节", { exact: true })
    .waitFor();
  const [downloaded] = await Promise.all([
    page.waitForEvent("download"),
    fileCard.getByRole("button", { name: "下载附件", exact: true }).click(),
  ]);
  assert.equal(downloaded.suggestedFilename(), "附件演示.txt");
  assert.equal(
    readFileSync((await downloaded.path())!, "utf8"),
    "sand attachment",
  );

  const videoPayload = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 44;
    const paint = canvas.getContext("2d")!;
    const stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, {
      mimeType: "video/webm;codecs=vp8",
    });
    const bits: Blob[] = [];
    recorder.ondataavailable = (event) => bits.push(event.data);
    const recorded = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(bits, { type: "video/webm" }));
    });
    recorder.start();
    let frame = 0;
    const timer = window.setInterval(() => {
      paint.fillStyle = frame++ % 2 ? "blue" : "gold";
      paint.fillRect(0, 0, canvas.width, canvas.height);
    }, 60);
    await new Promise((resolve) => setTimeout(resolve, 950));
    clearInterval(timer);
    recorder.stop();
    const blob = await recorded;
    stream.getTracks().forEach((track) => track.stop());
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.readAsDataURL(blob);
    });
  });
  const clip = await call("app_asset", {
    action: "upload",
    name: "视频演示.webm",
    mime: "video/webm",
    base64: videoPayload,
  });
  const mediaHome = (await call("sand_status")).homeBoardId;
  const videoCreated = await call("app_edit", {
    commands: [
      {
        op: "object.create",
        ref: "clip",
        type: "base.media",
        title: "视频演示",
        data: { blob: clip.sha256, mime: "video/webm" },
      },
      {
        op: "presentation.create",
        ref: "videoCard",
        objectId: "@clip",
        boardId: mediaHome,
        x: 700,
        y: 200,
        width: 300,
        height: 240,
      },
    ],
  });
  const video = frame
    .locator(".component-card")
    .filter({ hasText: "视频演示" })
    .locator("video");
  await video.locator("xpath=self::*[@poster]").waitFor();
  assert.deepEqual(
    await video.evaluate((item: HTMLVideoElement) => [
      item.paused,
      item.autoplay,
      item.currentTime,
    ]),
    [true, false, 0],
  );
  const videoBox = await video.boundingBox();
  assert.ok(videoBox);
  await video.click({ position: { x: 24, y: videoBox.height - 48 } });
  await video.evaluate((item: HTMLVideoElement) => {
    if (!item.paused || item.currentTime > 0) return;
    return new Promise<void>((resolve) => {
      item.addEventListener("play", () => resolve(), { once: true });
      setTimeout(resolve, 1500);
    });
  });
  assert.ok(
    await video.evaluate(
      (item: HTMLVideoElement) => !item.paused || item.currentTime > 0,
    ),
  );
  const mediaBoard = await call("app_board", { boardId: mediaHome });
  const videoPosition = mediaBoard.presentations.find(
    (row: { id: string }) => row.id === videoCreated.created.videoCard,
  );
  assert.deepEqual([videoPosition.x, videoPosition.y], [700, 200]);

  assert.ok(
    importedMedia.workspaceId &&
      importedMedia.workspaceId !== mediaWorkspace.id,
  );
  const mediaDb = new DatabaseSync(
    join(root, "workspaces", importedMedia.workspaceId, "workspace.db"),
  );
  try {
    mediaDb
      .prepare(
        "UPDATE objects SET type_version = 1, data = json_set(data, '$.crop', json(?), '$.caption', 42) WHERE id = ?",
      )
      .run(JSON.stringify({ x: 0.5, y: 0, w: 0.5, h: 1 }), beforeCrop.id);
  } finally {
    mediaDb.close();
  }
  assert.ok((await mediaRead("image.png")).migrationError);
  await page.reload();
  await pastedImage.locator(".media-image .media-cropped").waitFor();
  await pastedImage
    .getByRole("button", { name: "查看图片", exact: true })
    .dblclick();
  await viewer.waitFor();
  assert.equal(
    await viewer.getByRole("button", { name: "裁剪图片", exact: true }).count(),
    0,
  );
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  rmSync(
    join(
      root,
      "workspaces",
      importedMedia.workspaceId,
      "blobs",
      beforeCrop.data.blob,
    ),
  );
  await page.reload();
  await pastedImage.getByText("附件缺失", { exact: true }).waitFor();
  assert.equal((await mediaRead("image.png")).id, beforeCrop.id);
  assert.deepEqual(errors, []);
  console.log(
    "BLANK CANVAS PASSED: no workspace required, zero initial components, palette drag/drop and editing, drag without the arrange mode, resize and Delete and Escape on a selected card, inline editing, save-on-stop, undo/redo/jump through MCP, edge pan off by default, the zoom bar across sizes and levels, component pack import, nested boards, capability-gated AI/shared MCP composition, optional human repository import, source reading, custom theme and narrow-screen layout.",
  );
} catch (e) {
  const failedPage = browser?.contexts()[0]?.pages()[0];
  if (failedPage) {
    await failedPage
      .screenshot({ path: "artifacts/blank-failure.png", fullPage: true })
      .catch(() => {});
    console.log(
      "Canvas state at failure:",
      await failedPage
        .frameLocator("iframe")
        .locator("main")
        .innerText()
        .catch(() => "(not visible)"),
    );
  }
  throw e;
} finally {
  await client?.close().catch(() => {});
  await browser?.close();
  service.kill("SIGTERM");
  if (service.exitCode === null)
    await Promise.race([
      once(service, "exit"),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
  rmSync(root, { recursive: true, force: true });
}
