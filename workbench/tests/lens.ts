import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Locator } from "playwright";
import { startLocal } from "../local/service.ts";
import { request, readConnection } from "../local/session.ts";
import { resultData } from "../board/data-client/results.ts";

const dir = mkdtempSync(join(tmpdir(), "sand-lens-"));
const sessionFile = join(dir, "session.json");
const server = await startLocal({
  workspaces: [],
  workspaceDir: join(dir, "ws"),
  sessionFile,
  workspaceId: "views-test",
});
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await server.callTool(name, args);
  if (r.isError)
    throw Error(name + " " + JSON.stringify(r.content).slice(0, 500));
  return resultData(r);
}
async function snapshot() {
  return JSON.parse((await call("app_workspace", { action: "export" })).json);
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const primaryContext = await browser.newContext({
  viewport: { width: 1512, height: 985 },
});
const page = await primaryContext.newPage();
page.setDefaultTimeout(6500);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
const f = page.frameLocator("iframe");
const button = (loc: Locator, name: string) =>
  loc.getByRole("button", { name, exact: true });
const snap = async (key: string) => {
  if (process.env.SAND_LENS_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.SAND_LENS_SCREENSHOTS, "lens-" + key + ".png"),
    });
};
const item = (id: string) => f.locator('[data-object-id="' + id + '"]');
const fields = {
  part: "部件",
  mass: "质量",
  family: "系列",
  px: "横向",
  py: "纵向",
  pz: "深度",
  w: "宽",
  h: "高",
  d: "厚",
};
const rows = [
  {
    key: "lid",
    cells: {
      part: "上盖",
      mass: 35,
      family: "外壳",
      px: 0,
      py: -23,
      pz: 0,
      w: 84,
      h: 5,
      d: 60,
    },
  },
  {
    key: "cell",
    cells: {
      part: "电池",
      mass: 72,
      family: "供电",
      px: -18,
      py: -7,
      pz: 0,
      w: 43,
      h: 20,
      d: 48,
    },
  },
  {
    key: "plug",
    cells: {
      part: "接口",
      mass: 12,
      family: "供电",
      px: 27,
      py: -7,
      pz: 0,
      w: 15,
      h: 17,
      d: 24,
    },
  },
  {
    key: "board",
    cells: {
      part: "电路板",
      mass: 28,
      family: "控制",
      px: 0,
      py: 7,
      pz: 0,
      w: 75,
      h: 4,
      d: 58,
    },
  },
  {
    key: "base",
    cells: {
      part: "底座",
      mass: 41,
      family: "外壳",
      px: 0,
      py: 17,
      pz: 0,
      w: 84,
      h: 11,
      d: 60,
    },
  },
];
const columns = Object.entries(fields).map(([key, label]) => ({
  key,
  label,
  type: key === "part" || key === "family" ? "text" : "number",
}));
const config = {
  layout: "space",
  unit: "g",
  value: "mass",
  label: "part",
  group: "family",
  x: "px",
  y: "py",
  z: "pz",
  width: "w",
  height: "h",
  depth: "d",
  spread: 0.5,
};
async function drag(target: Locator, dx: number, dy: number) {
  const box = await target.boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}
try {
  const { homeBoardId: boardId } = await call("sand_status");
  await call("sand_context");
  const { created } = await call("sand_edit", {
    label: "装配示意",
    commands: [
      {
        op: "object.create",
        ref: "parts",
        type: "base.table",
        title: "试制件",
        data: { columns, rows },
      },
      {
        op: "presentation.create",
        boardId,
        objectId: "@parts",
        x: 234,
        y: 564,
        width: 762,
        height: 299,
      },
      {
        op: "object.create",
        ref: "lens",
        type: "base.lens",
        title: "试制件装配",
        data: config,
      },
      {
        op: "presentation.create",
        boardId,
        objectId: "@lens",
        x: 234,
        y: 106,
        width: 560,
        height: 412,
      },
      {
        op: "relation.create",
        kind: "base.observes",
        sourceId: "@lens",
        targetId: "@parts",
      },
    ],
  });
  const { url, token } = readConnection(sessionFile);
  await page.goto(url + "#session=" + token);
  await f.getByRole("button", { name: "浏览", exact: true }).click();
  const lens = item(created.lens);
  const table = item(created.parts);
  const mode = (target: Locator, k: string) =>
    target.locator('svg[data-mode="' + k + '"]').waitFor();
  await mode(lens, "space");
  await button(lens, "并排").click();
  const peer = f.locator(
    '.lens-surface:not([data-object-id="' + created.lens + '"])',
  );
  await mode(peer, "structure");
  const row = (l: Locator, key: string) =>
    l.locator('[data-row="' + key + '"]');
  const marked = (l: Locator, key: string) =>
    l.locator('[data-row="' + key + '"][aria-pressed=true]').waitFor();
  const find = (out: any, id: string) =>
    out.objects.find((r: { id: string }) => r.id === id);
  const data = async (id: string) => find(await snapshot(), id).data;
  const wait = async (predicate: () => Promise<boolean>, what: string) => {
    for (let i = 0; i < 80; i++) {
      if (await predicate()) return;
      await page.waitForTimeout(85);
    }
    throw Error("未看到" + what);
  };
  const commit = async (id: string, key: string, value: unknown) =>
    wait(async () => (await data(id))[key] === value, "保存 " + key);
  const peerId = (await peer.getAttribute("data-object-id"))!;
  const initial = await snapshot();
  const before = find(initial, created.parts);
  assert.equal(
    initial.objects.filter((o: { type: string }) => o.type === "base.table")
      .length,
    1,
  );
  assert.equal(
    initial.relations.filter(
      (r: { targetId: string }) => r.targetId === created.parts,
    ).length,
    2,
  );
  await commit(peerId, "layout", "structure");
  await page.mouse.move(40, 45);
  await snap("two");
  await page.setViewportSize({ width: 1100, height: 750 });
  await f.getByRole("button", { name: "适应", exact: true }).click();
  const visibleTogether = async () => {
    const boxes = await Promise.all([
      lens.boundingBox(),
      peer.boundingBox(),
      table.boundingBox(),
    ]);
    return boxes.every(
      (box) =>
        box &&
        box.x >= 0 &&
        box.x + box.width <= 1100.5 &&
        box.y >= 0 &&
        box.y + box.height <= 750.5,
    );
  };
  await wait(visibleTogether, "并排视角和原表应同时完整可见");
  const settings = f.getByRole("dialog", { name: "设置", exact: true });
  const openSettings = button(f.locator(".app-rail"), "设置");
  const browse = f.getByRole("button", { name: "浏览", exact: true });
  const transform = () =>
    f
      .locator(".react-flow__viewport")
      .evaluate((el) => el.getAttribute("style"));
  const fitted = await transform();
  await openSettings.click();
  await settings.waitFor();
  await wait(async () => {
    const box = await settings.boundingBox();
    const left = await lens.boundingBox();
    return (
      !!box &&
      !!left &&
      left.x >= box.x + box.width &&
      (await visibleTogether())
    );
  }, "适应后打开面板应为两幅图留出完整空间");
  await browse.click();
  await wait(async () => (await transform()) === fitted, "收起面板后恢复构图");
  await button(f.locator(".zoom"), "缩小").click();
  await wait(async () => (await transform()) !== fitted, "手动缩小");
  const adjusted = await transform();
  await openSettings.click();
  await settings.waitFor();
  assert.equal(await transform(), adjusted);
  await browse.click();
  await settings.waitFor({ state: "detached" });
  assert.equal(await transform(), adjusted);
  await page.setViewportSize({ width: 1512, height: 985 });
  await f.getByRole("button", { name: "复位", exact: true }).click();
  await row(peer, "cell").press("Enter");
  await marked(lens, "cell");
  await button(peer, "数值").click();
  await mode(peer, "bars");
  await commit(peerId, "layout", "bars");
  await marked(peer, "cell");
  await page.waitForTimeout(380);
  await snap("bars");
  const originalView = await data(created.lens);
  await lens.locator("svg[data-mode]").hover();
  await button(lens, "放大视角").click();
  const magnified = await lens
    .locator("svg[data-mode]")
    .getAttribute("viewBox");
  assert.notEqual(magnified, "0 0 528 262");
  await button(lens, "显示全部").click();
  assert.equal(
    await lens.locator("svg[data-mode]").getAttribute("viewBox"),
    "0 0 528 262",
  );
  assert.deepEqual(await data(created.lens), originalView);
  const cell = row(peer, "cell").locator("[data-adjust]");
  await drag(cell, -72, 0);
  await button(peer, "写回源表").waitFor();
  assert.deepEqual(await data(created.parts), before.data);
  await button(peer, "取消").click();
  await drag(cell, -48, 0);
  await button(peer, "写回源表").click();
  await wait(
    async () => (await data(created.parts)).rows[1].cells.mass !== 72,
    "修改质量",
  );
  const changed = await data(created.parts);
  assert.ok(changed.rows[1].cells.mass < 72);
  const n = changed.rows[1].cells.mass;
  await lens.getByText("电池 · " + n + "g", { exact: true }).waitFor();
  await call("sand_history", { action: "undo" });
  assert.deepEqual(await data(created.parts), before.data);
  await lens.getByText("电池 · 72g", { exact: true }).waitFor();
  console.log("拖动试算、取消、写回、撤销", 72, n, 72);
  const slider = lens.getByRole("slider");
  await button(lens, "拆开").evaluate(async (button: HTMLButtonElement) => {
    const range = button
      .closest("dialog")!
      .querySelector<HTMLInputElement>('input[type="range"]')!;
    button.click();
    for (let i = 0; i < 120; i++) {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      if (Number(range.value) > 53 && button.textContent === "暂停") {
        button.click();
        return;
      }
    }
    throw Error("未能在播放中接管");
  });
  const paused = Number(await slider.inputValue());
  assert.ok(paused < 100 && paused > 50);
  assert.equal((await data(created.lens)).spread, 0.5);
  await slider.press("Home");
  await commit(created.lens, "spread", 0);
  await button(lens, "拆开").click();
  await commit(created.lens, "spread", 1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await button(lens, "合拢").click();
  assert.equal(await button(lens, "暂停").count(), 0);
  await commit(created.lens, "spread", 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await lens.locator('input[type="range"]:enabled').waitFor();
  await drag(lens.locator("svg[data-mode]"), 71, 11);
  await wait(
    async () => typeof (await data(created.lens)).yaw === "number",
    "旋转",
  );
  assert.deepEqual(await data(created.parts), before.data);
  console.log("接管", paused, "正常播放、减少动效、旋转均通过");
  await button(peer, "全屏查看").click();
  await peer.locator("dialog:modal").waitFor();
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const header = peer.locator(".lens-tools");
  const title = await header.locator("strong").boundingBox();
  const tabs = await header.locator(".lens-tabs").boundingBox();
  assert.ok(
    title && tabs && tabs.y >= title.y + title.height,
    "窄屏标题和布局切换分行",
  );
  assert.ok(
    await header.evaluate((el) => el.scrollWidth <= el.clientWidth),
    "窄屏无需横滚工具栏",
  );
  await button(peer, "自由").click();
  await page.setViewportSize(desktop);
  await commit(peerId, "layout", "free");
  await button(peer, "映射").click();
  await peer.locator('[name="formula"]').fill("[mass] * 2");
  await peer.locator('[name="marks"]').fill(
    JSON.stringify([
      { shape: "circle", w: "[mass] / 4" },
      { shape: "text", y: 32, field: "part" },
    ]),
  );
  await button(peer, "应用映射").click();
  await commit(peerId, "formula", "[mass] * 2");
  await row(peer, "cell").locator('.lens-marks circle[r="18"]').waitFor();
  await peer.locator('button[data-layout="free"]:enabled').waitFor();
  await drag(row(peer, "cell").locator(".lens-marks circle"), 68, 34);
  const binding = (out: any) =>
    out.relations.find((r: { sourceId: string }) => r.sourceId === peerId);
  await wait(
    async () => binding(await snapshot()).attributes.pins?.[0]?.row === "cell",
    "拖动保存的局部位置",
  );
  const pin = binding(await snapshot()).attributes.pins[0];
  assert.equal(pin.mode, "free");
  assert.deepEqual(await data(created.parts), before.data);
  await button(peer, "退出全屏").click();
  async function checkRegion(expected: string) {
    const pick = f.getByRole("button", { name: "框选给 AI", exact: true });
    await pick.click();
    await page.keyboard.press("Escape");
    await pick.click();
    const overlay = f.locator(".region-picker");
    const area = await overlay.boundingBox();
    assert.ok(area);
    await page.mouse.move(
      area.x + area.width * 0.6,
      area.y + area.height * 0.6,
    );
    await page.mouse.down();
    await page.mouse.move(
      area.x + area.width * 0.3,
      area.y + area.height * 0.4,
      {
        steps: 8,
      },
    );
    await page.mouse.up();
    await wait(
      async () =>
        !!(await call("sand_context", { viewId: "local-human" })).selection[0]
          ?.region,
      "局部框选",
    );
    const picked = (await call("sand_context")).selection[0];
    assert.equal(picked.objectId, expected);
    assert.equal(picked.subject, undefined);
    console.log("框选读回", expected, picked.region);
    for (const [k, v] of Object.entries({
      left: 0.3,
      top: 0.4,
      right: 0.6,
      bottom: 0.6,
    }))
      assert.ok(Math.abs(picked.region[k] - v) < 0.015);
    const inspect = f.getByRole("button", { name: "核对局部", exact: true });
    let frozen: string | null = null;
    if (expected === peerId) {
      await inspect.click();
      const img = f.getByAltText("框选时的视角图局部");
      await img.waitFor();
      const src = await img.getAttribute("src");
      frozen = src;
      assert.ok(src && src.startsWith("data:image/png;base64,"));
      await img.evaluate(async (el) => {
        await (el as HTMLImageElement).decode();
      });
      const size = await img.evaluate((el) => [
        (el as HTMLImageElement).naturalWidth,
        (el as HTMLImageElement).naturalHeight,
      ]);
      assert.ok(
        size[0] > 0 &&
          size[0] <= area.width * 0.62 &&
          size[1] > 0 &&
          size[1] <= area.height * 0.42,
      );
      assert.ok(
        await img.evaluate((el) => {
          const image = el as HTMLImageElement;
          const canvas = document.createElement("canvas");
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(image, 0, 0);
          const pixels = ctx.getImageData(
            0,
            0,
            canvas.width,
            canvas.height,
          ).data;
          return new Set(new Uint32Array(pixels.buffer)).size > 1;
        }),
        "重绘应包含可见图形",
      );
      await snap("preview");
      await button(f.locator("body"), "返回原图").click();
      const ask = (pointing: string) =>
        request(sessionFile, "/agent/rpc", {
          connectionId: "lens-probe",
          method: "tools/call",
          params: { name: "sand_context", arguments: { pointing } },
        });
      const ticket = resultData(await ask("request"));
      await page
        .getByRole("button", { name: "核对指认 · " + ticket.code })
        .click();
      const preview = page.getByAltText("待发送的局部重绘");
      await preview.waitFor();
      assert.equal(await preview.getAttribute("src"), src);
      await page.getByRole("button", { name: "附图发送", exact: true }).click();
      await preview.waitFor({ state: "detached" });
      const delivered = await ask(ticket.claim);
      assert.deepEqual(resultData(delivered).region, picked.region);
      assert.deepEqual(delivered.content[1], {
        type: "image",
        mimeType: "image/png",
        data: src.split(",")[1],
      });
      assert.equal((await ask(ticket.claim)).isError, true);
      const scene = peer.locator("svg[data-mode]");
      const before = await scene.getAttribute("viewBox");
      await scene.hover();
      await button(peer, "放大视角").click();
      assert.notEqual(await scene.getAttribute("viewBox"), before);
      await inspect.click();
      assert.equal(await img.getAttribute("src"), src);
      assert.ok(!JSON.stringify(await snapshot()).includes(src));
      await button(f.locator("body"), "返回原图").click();
    } else assert.equal(await inspect.count(), 0);
    await f.getByRole("button", { name: /询问选区/ }).click();
    await button(f.locator("body"), "收起 AI 协作").click();
    const clear = f.getByText("清除区域", { exact: true });
    await clear.waitFor();
    if (expected === peerId) {
      await inspect.click();
      assert.equal(
        await f.getByAltText("框选时的视角图局部").getAttribute("src"),
        frozen,
      );
      await button(f.locator("body"), "返回原图").click();
      for (const context of [
        page.context(),
        await browser.newContext({ viewport: { width: 1512, height: 985 } }),
      ]) {
        const other = await context.newPage();
        other.setDefaultTimeout(8000);
        await other.goto(url + "#session=" + token);
        const otherFrame = other.frameLocator("iframe");
        const otherLens = otherFrame.locator(
          '[data-object-id="' + created.lens + '"]',
        );
        await otherLens.locator("svg[data-mode]").waitFor();
        const viewId = await other.locator("iframe").getAttribute("name");
        assert.ok(viewId && viewId !== "local-human");
        await otherFrame
          .getByRole("button", { name: "适应", exact: true })
          .click();
        await row(otherLens, "cell").press("Enter");
        await button(otherLens, "指给 AI").click();
        const readOther = async () =>
          (await call("sand_context", { viewId })).selection[0];
        await wait(
          async () => (await readOther())?.subject?.rowKey === "cell",
          "第二窗口选择",
        );
        await other.reload();
        await otherLens.locator("svg[data-mode]").waitFor();
        assert.equal(
          await other.locator("iframe").getAttribute("name"),
          viewId,
        );
        assert.equal((await readOther()).objectId, created.lens);
        assert.deepEqual(
          (await call("sand_context", { viewId: "local-human" })).selection[0]
            .region,
          picked.region,
        );
        await other.close();
      }
    }
    if (expected === created.parts) {
      await page.reload();
      await clear.waitFor();
      await f.getByRole("button", { name: "适应", exact: true }).click();
    }
    assert.deepEqual(
      (await call("sand_context", { viewId: "local-human" })).selection[0]
        .region,
      picked.region,
    );
    await clear.click();
    await inspect.waitFor({ state: "detached" });
    await clear.waitFor({ state: "detached" });
    await wait(
      async () =>
        !(await call("sand_context", { viewId: "local-human" })).selection[0]
          ?.region,
      "清除框选",
    );
  }
  await button(peer, "指给 AI").click();
  await wait(
    async () => !!(await call("sand_context")).selection[0]?.subject,
    "视角选区",
  );
  const chosen = (await call("sand_context")).selection[0];
  assert.equal(chosen.objectId, peerId);
  assert.deepEqual(chosen.subject, {
    objectId: created.parts,
    version: find(await snapshot(), created.parts).version,
    rowKey: "cell",
  });
  console.log("sand_context", chosen.subject);
  await checkRegion(peerId);
  await button(peer, "指给 AI").click();
  await wait(
    async () => !!(await call("sand_context")).selection[0]?.subject,
    "重新指认来源",
  );
  await call("sand_edit", {
    label: "外部修订",
    commands: [
      {
        op: "object.update",
        id: created.parts,
        title: "试制件二版",
        expectedVersion: chosen.subject.version,
      },
    ],
  });
  assert.equal((await call("sand_context")).selection[0]?.subject, undefined);
  await call("sand_history", { action: "undo" });
  await page.reload();
  await mode(peer, "free");
  await mode(lens, "space");
  assert.deepEqual(binding(await snapshot()).attributes.pins[0], pin);
  await f.getByRole("button", { name: "适应", exact: true }).click();
  await row(lens, "cell").press("Enter");
  await marked(peer, "cell");
  await button(lens, "原件").click();
  await wait(
    async () =>
      (await call("sand_context")).selection[0]?.objectId === created.parts,
    "返回原件",
  );
  await checkRegion(created.parts);
  await table
    .getByText("试制件", { exact: true })
    .first()
    .click({ button: "right" });
  await f.getByRole("menuitem", { name: "用视角观察", exact: true }).click();
  await wait(
    async () =>
      (await snapshot()).objects.filter(
        (r: { type: string }) => r.type === "base.lens",
      ).length === 3,
    "选区创建视角",
  );
  const userCreated = await snapshot();
  assert.equal(
    userCreated.relations.filter(
      (r: { targetId: string }) => r.targetId === created.parts,
    ).length,
    3,
  );
  await call("sand_history", { action: "undo" });
  const out = await snapshot();
  assert.equal(
    out.relations.filter(
      (r: { targetId: string }) => r.targetId === created.parts,
    ).length,
    2,
  );
  const report = await call("app_workspace", {
    action: "import",
    json: JSON.stringify(out),
  });
  assert.deepEqual(report.degraded, []);
  await call("app_workspace", { action: "switch", id: report.workspaceId });
  const restored = await snapshot();
  assert.deepEqual(binding(restored).attributes.pins[0], pin);
  assert.deepEqual(find(restored, created.parts).data, before.data);
  await page.setViewportSize({ width: 1100, height: 750 });
  await page.reload();
  await mode(peer, "free");
  await wait(visibleTogether, "首次打开导入的并排视角应完整可见");
  await page.setViewportSize({ width: 1512, height: 985 });
  await row(peer, "cell").locator('.lens-marks circle[r="18"]').waitFor();
  console.log("重开、返回原件、右键创建、单步撤销、导入导出通过");
  const { created: g } = await call("sand_edit", {
    label: "采集链路",
    commands: [
      {
        op: "object.create",
        ref: "detail",
        type: "base.board",
        title: "观测记录",
      },
      {
        op: "presentation.create",
        boardId,
        objectId: "@detail",
        x: 1030,
        y: 565,
        width: 247,
        height: 122,
      },
      {
        op: "object.create",
        ref: "sensor",
        type: "base.note",
        title: "传感器",
      },
      { op: "object.create", ref: "store", type: "base.note", title: "记录簿" },
      {
        op: "object.create",
        ref: "flow",
        type: "base.lens",
        title: "数据走向",
        data: { layout: "path" },
      },
      {
        op: "presentation.create",
        boardId: "@detail",
        objectId: "@flow",
        x: 205,
        y: 130,
        width: 563,
        height: 410,
      },
      {
        op: "relation.create",
        sourceId: "@flow",
        targetId: "@sensor",
        kind: "base.observes",
        attributes: { icon: "metric" },
      },
      {
        op: "relation.create",
        sourceId: "@flow",
        targetId: "@store",
        kind: "base.observes",
      },
      {
        op: "relation.create",
        ref: "edge",
        sourceId: "@sensor",
        targetId: "@store",
        kind: "base.related",
        attributes: { label: "上报" },
      },
    ],
  });
  await button(item(g.detail), "进入白板").click();
  const flow = item(g.flow);
  await mode(flow, "path");
  await flow.locator(".lens-edge-name").filter({ hasText: "上报" }).waitFor();
  const source = flow.locator('[data-source="' + g.sensor + '"]');
  await source.locator("circle").first().click();
  await flow.locator(".lens-traced").waitFor();
  await button(flow, "并排").click();
  const paired = f.locator('.lens-surface svg[data-mode="structure"]');
  await paired
    .locator('[aria-pressed=true][data-source="' + g.sensor + '"]')
    .waitFor();
  await call("sand_edit", {
    label: "撤去上报",
    commands: [{ op: "relation.delete", id: g.edge }],
  });
  await flow.locator("[data-link]").waitFor({ state: "detached" });
  await call("sand_history", { action: "undo" });
  await flow.locator(".lens-edge-name").filter({ hasText: "上报" }).waitFor();
  // A horizontal SVG path has a zero-height bounding box even with a visible stroke.
  assert.ok(
    await flow
      .locator('[data-link="base.related"]')
      .evaluate((edge: SVGPathElement) => {
        const style = getComputedStyle(edge);
        return (
          edge.getTotalLength() > 0 &&
          style.stroke !== "none" &&
          style.visibility === "visible" &&
          Number.parseFloat(style.strokeWidth) > 0
        );
      }),
  );
  await drag(source.locator("circle").first(), 15, 57);
  await button(flow, "复位").waitFor();
  assert.equal(
    (await snapshot()).relations.find((r: { id: string }) => r.id === g.edge)
      .targetId,
    g.store,
  );
  await snap("direction");
  console.log("子板、真实关系、联动、关系撤销和位置分离通过");
  assert.deepEqual(errors, []);
} catch (e) {
  await snap("error");
  console.error(errors, (await f.locator("body").innerText()).slice(0, 680));
  throw e;
} finally {
  await browser.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
}
