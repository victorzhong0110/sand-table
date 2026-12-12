import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(
  new URL("../../workbench/package.json", import.meta.url),
)("playwright");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const url = new URL("./Sand-Table-Freeform.html", import.meta.url).href;
const failures = [];
const approx = (a, b, m = 1.6) => assert(Math.abs(a - b) < m, `${a} ≠ ${b}`);
async function start(width, height) {
  const p = await browser.newPage({
    viewport: { width, height },
    hasTouch: width < 750,
    acceptDownloads: true,
  });
  p.setDefaultTimeout(3500);
  p.on("pageerror", (e) => failures.push(e.stack));
  p.on("request", (r) => {
    if (!/^(file|blob|data):/.test(r.url())) failures.push(r.url());
  });
  await p.goto(url);
  assert.equal(await p.locator(".obj").count(), 6);
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth === innerWidth),
  );
  return p;
}
function helpers(p) {
  const mid = async (s, x = 0.5, y = 0.5) => {
    const b = await p.locator(s).first().boundingBox();
    assert(b, s);
    return [b.x + b.width * x, b.y + b.height * y];
  };
  const drag = async (a, z, abort = false) => {
    await p.mouse.move(...a);
    await p.mouse.down();
    await p.mouse.move(...z, { steps: 8 });
    if (abort) await p.keyboard.press("Escape");
    await p.mouse.up();
  };
  const type = async (value) => {
    assert(await p.locator("#edit").isVisible(), "应已打开原地编辑");
    await p.fill("#edit", value);
    await p.keyboard.press("Enter");
  };
  const state = () =>
    p.evaluate(() => ({
      doc,
      camera,
      selection,
      playing,
      total: analysis.total,
      cycle: analysis.cycle,
    }));
  const op = (name) => `[data-op="${name}"]`;
  const action = (name) => p.locator(`#menu [data-act="${name}"]`).click();
  const pointOf = async (id, amount = 0.5) =>
    p.evaluate(
      ([k, t]) => {
        const el = document.querySelectorAll(".arrow-hit")[k],
          pt = el
            .getPointAtLength(el.getTotalLength() * t)
            .matrixTransform(el.getScreenCTM());
        return [pt.x, pt.y];
      },
      [id, amount],
    );
  return { mid, drag, type, state, op, action, pointOf };
}
try {
  const p = await start(1366, 888),
    { mid, drag, type, state, op, action, pointOf } = helpers(p);
  const mouse = p.mouse,
    keys = p.keyboard;
  const obj = (k) => `.obj[data-kind="${k}"]`;
  const first = obj("task");
  const nodesBefore = (await state()).doc.objects;
  const [heading, A, B, C, result, chart] = nodesBefore;
  const byId = (n) => `.obj[data-id="${n.id}"]`;
  assert.equal((await state()).total, 7);
  await mouse.dblclick(...(await mid(byId(heading), 0.21)));
  await type("哪一段在等待？");
  assert.equal((await state()).doc.objects[0].text, "哪一段在等待？");
  await p.click("#play");
  await p.waitForFunction(() => playing && localTime > 0);
  const [x, y] = await mid(first, 0.57, 0.35);
  await drag([x, y], [x + 27, y + 26]);
  let s = await state();
  assert(!s.playing);
  approx(s.doc.objects[1].x, 27 / s.camera.z);
  assert.equal(s.total, 7);
  const corner = await mid(op("scale:2"));
  await drag(corner, [corner[0] + 40, corner[1] + 25]);
  s = await state();
  assert(s.doc.objects[1].w > A.w + 25 && s.doc.objects[1].h > A.h + 14);
  const right = await mid(op("resize:e"));
  await drag(right, [right[0] - 23, right[1]]);
  assert((await state()).doc.objects[1].w < s.doc.objects[1].w - 10);
  const spin = await mid(op("rotate"));
  await drag(spin, [spin[0] - 68, spin[1] + 12]);
  assert(Math.abs((await state()).doc.objects[1].angle) > 5);
  await p.click("#undo");
  const aPort = await mid(`[data-op="connect:${A.id}:s"]`);
  await drag(aPort, await mid(byId(B)));
  s = await state();
  assert.equal(s.doc.edges.length, 4);
  assert.equal(s.total, 9);
  assert.equal(s.doc.edges.at(-1).b.id, B.id);
  await p.click("#reverse");
  s = await state();
  assert.equal(s.doc.edges.at(-1).a.id, B.id);
  assert.equal(s.total, 9);
  const end = await mid(op("endpoint:b"));
  await drag(end, [823, 191]);
  s = await state();
  assert(!s.doc.edges.at(-1).b.id);
  assert.equal(s.total, 7);
  await drag(await mid(op("endpoint:b")), await mid(byId(A)));
  assert.equal((await state()).total, 9);
  await drag(await mid(op("endpoint:a")), await mid(byId(C)));
  assert.equal((await state()).cycle, true);
  await p.click("#undo");
  assert.equal((await state()).cycle, false);
  const bend = await mid(op("bend"));
  await drag(bend, [bend[0] + 57, bend[1]]);
  s = await state();
  assert(s.doc.edges.at(-1).manual);
  await p.click("#editItem");
  await type("等待结果");
  assert.equal((await state()).doc.edges.at(-1).text, "等待结果");
  await p.click("#delete");
  assert.equal((await state()).total, 7);
  await mouse.click(...(await pointOf(2, 0.48)));
  await p.click("#reverse");
  assert.equal((await state()).doc.edges[2].a.id, result.id);
  await p.click("#undo");
  await mouse.dblclick(...(await mid(byId(B) + " [data-sec]")));
  await type("4.5");
  assert.equal((await state()).total, 8.5);
  await p.click("#undo");
  const sec = await mid(byId(B) + " [data-sec]");
  await drag(sec, [sec[0] - 14, sec[1]]);
  assert.equal((await state()).total, 7);
  const bar = await mid(byId(chart) + " .bar");
  await drag(bar, [bar[0] + 70, bar[1]]);
  assert((await state()).total > 7);
  await p.click("#more");
  await action("detach");
  s = await state();
  assert(!s.doc.objects.some((n) => n.kind === "chart"));
  assert.equal(s.doc.objects.filter((n) => n.kind === "shape").length, 3);
  await keys.press("Control+z");
  assert.equal((await state()).doc.objects.length, 6);
  console.log(
    "已有内容 · 文字、缩放、旋转、暂停、反向、两端改接、改弧度、环路、改值、拆分与撤销通过",
  );
  await p.click("#blank");
  assert.equal((await state()).doc.objects.length, 0);
  await p.click("#undo");
  assert.equal((await state()).doc.objects.length, 6);
  await p.click("#redo");
  assert.equal((await state()).doc.objects.length, 0);
  const add = async (tool, at, name) => {
    await p.click("#" + tool);
    await mouse.click(...at);
    if (name) await type(name);
  };
  const wire = async (a, b) => {
    await p.click("#line");
    await drag(a, b);
  };
  await mouse.dblclick(320, 123);
  await type("一条全新的路径");
  const tasks = [
    ["备料", 288, 285],
    ["调色", 650, 285],
    ["印刷", 988, 285],
    ["装订", 982, 542],
  ];
  for (const [name, x, y] of tasks) await add("task", [x, y], name);
  for (let i = 0; i < 3; i++)
    await wire(tasks[i].slice(1), tasks[i + 1].slice(1));
  s = await state();
  assert.equal(s.total, 12);
  assert.equal(s.doc.edges.length, 3);
  await p.click("#reverse");
  s = await state();
  assert.equal(s.total, 9);
  await p.click("#plus");
  await action("chart");
  await mouse.click(516, 621);
  await p.click("#plus");
  await action("result");
  await mouse.click(1155, 725);
  assert.equal((await state()).doc.objects.at(-1).kind, "result");
  await p.click("#select");
  await mouse.click(285, 277);
  await keys.down("Shift");
  await mouse.click(649, 280);
  await keys.up("Shift");
  assert.equal((await state()).selection.length, 2);
  await keys.press("Control+g");
  await drag([277, 277], [250, 316]);
  s = await state();
  assert(
    s.doc.objects[1].group && s.doc.objects[1].group === s.doc.objects[2].group,
  );
  approx(s.doc.objects[1].y, s.doc.objects[2].y);
  await keys.press("Control+d");
  s = await state();
  assert.equal(s.doc.objects.length, 9);
  assert.equal(s.doc.edges.length, 4);
  assert.equal(s.doc.edges.at(-1).a.id, s.doc.objects.at(-2).id);
  await keys.press("Backspace");
  assert.equal((await state()).doc.objects.length, 7);
  await add("shape", [434, 435], "检查");
  await p.click("#round");
  assert((await state()).doc.objects.at(-1).round);
  await p.click("#draw");
  await drag([736, 411], [863, 501]);
  await keys.press("v");
  s = await state();
  assert.equal(s.doc.objects.at(-1).kind, "draw");
  await drag([795, 459], [821, 470]);
  const moved = await state();
  approx(moved.doc.objects.at(-1).x, s.doc.objects.at(-1).x + 26);
  await p.click("#box");
  await drag([110, 168], [825, 395]);
  assert((await state()).selection.length >= 2);
  await keys.press("Escape");
  await drag([1160, 439], [1115, 500]);
  s = await state();
  const anchor = [305, 455];
  await mouse.move(...anchor);
  await mouse.wheel(0, -195);
  await p.waitForFunction(() => camera.z > 1);
  const after = await state();
  approx(
    (anchor[0] - s.camera.x) / s.camera.z,
    (anchor[0] - after.camera.x) / after.camera.z,
    0.1,
  );
  const a = await mid(first, 0.55, 0.31);
  assert(
    a[0] > 80 && a[0] < 1280 && a[1] > 90 && a[1] < 800,
    "被测对象应在视口内",
  );
  await drag(a, [a[0] + 18, a[1] + 14], true);
  assert.deepEqual((await state()).doc, s.doc);
  await drag(a, [a[0] + 18, a[1] + 14]);
  approx(
    (await state()).doc.objects[1].x,
    s.doc.objects[1].x + 18 / after.camera.z,
  );
  await p.click("#fit");
  const save = await state();
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    keys.press("Control+s"),
  ]);
  await p.reload();
  assert.deepEqual((await state()).doc, save.doc);
  await p.click("#blank");
  await p.setInputFiles("#boardFile", await download.path());
  await p.waitForFunction(() => doc.objects.length > 0);
  assert.deepEqual((await state()).doc, save.doc);
  console.log(
    "从空白创建四任务、组合复制、笔迹、框选、缩放锚点、导入导出和重开通过",
  );
  await p.close();
  for (const [width, height] of [
    [320, 660],
    [390, 844],
    [768, 1024],
    [1440, 900],
  ]) {
    const p = await start(width, height);
    const { state, mid, type, op, pointOf } = helpers(p);
    const hit = await p.evaluate(() =>
      [...document.querySelectorAll(".obj")].every((node) => {
        const rect = node.getBoundingClientRect();
        return (
          rect.x >= 0 &&
          rect.y > 50 &&
          rect.right <= innerWidth &&
          rect.bottom < innerHeight - 60
        );
      }),
    );
    assert(hit, `视野无法显示 ${width} 的初始内容`);
    const tasks = await state(),
      [a, b, c] = tasks.doc.objects.slice(1, 4);
    const one = `[data-id="${a.id}"]`,
      two = `[data-id="${b.id}"]`;
    if (width < 740) {
      const session = await p.context().newCDPSession(p);
      const touch = (type, pts) =>
        session.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })),
        });
      const move = async (a, b) => {
        await touch("touchStart", [a]);
        for (let k = 1; k <= 5; k++)
          await touch("touchMove", [
            [a[0] + ((b[0] - a[0]) * k) / 5, a[1] + ((b[1] - a[1]) * k) / 5],
          ]);
        await touch("touchEnd", []);
      };
      await p.touchscreen.tap(...(await mid(one, 0.48, 0.32)));
      assert.equal((await state()).selection[0], a.id);
      const port = await mid(op("connect:" + a.id + ":e"));
      await move(port, await mid(two));
      assert.equal((await state()).total, 9);
      await p.tap("#reverse");
      assert.equal((await state()).doc.edges.at(-1).a.id, b.id);
      await move(await mid(op("endpoint:b")), [width - 23, height * 0.4]);
      assert(!(await state()).doc.edges.at(-1).b.id);
      await p.tap("#undo");
      await p.tap("#undo");
      await p.tap("#undo");
      assert.equal((await state()).total, 7);
      const start = await mid(one, 0.45, 0.32);
      await move(start, [start[0] + 26, start[1] + 17]);
      const news = await state();
      approx((news.doc.objects[1].x - a.x) * news.camera.z, 26);
      const sz = await mid(op("scale:2"));
      await move(sz, [sz[0] - 20, sz[1] - 15]);
      assert((await state()).doc.objects[1].w < a.w);
      const before = await state();
      const cy = height * 0.6,
        cx = width * 0.5;
      await touch("touchStart", [
        [cx - 38, cy],
        [cx + 38, cy],
      ]);
      await touch("touchMove", [
        [cx - 70, cy],
        [cx + 70, cy],
      ]);
      await touch("touchEnd", []);
      const after = await state();
      assert(after.camera.z > before.camera.z * 1.5, "双指放大");
      approx(
        (cx - before.camera.x) / before.camera.z,
        (cx - after.camera.x) / after.camera.z,
      );
      assert.deepEqual(before.doc, after.doc);
      await p.tap("#fit");
      await p.tap("#blank");
      await p.touchscreen.tap(cx, cy);
      await p.touchscreen.tap(cx, cy);
      await type("触屏编辑");
      assert.equal((await state()).doc.objects[0].text, "触屏编辑");
      await p.tap("#fileMenu");
      await p.tap('[data-act="previous"]');
      assert.equal((await state()).doc.objects.length, 6);
    } else {
      await p.mouse.click(...(await pointOf(0, 0.43)));
      assert.equal((await state()).selection[0], tasks.doc.edges[0].id);
      await p.click("#pathStyle");
      await p.click('[data-act="normal"]');
      assert.equal((await state()).total, 6);
      await p.click("#undo");
      assert.equal((await state()).total, 7);
      await p.emulateMedia({ reducedMotion: "reduce" });
      for (const second of [2, 3, 7, 2]) {
        await p.click("#play");
        assert.equal(await p.evaluate(() => localTime), second);
        assert(!(await state()).playing);
      }
    }
    console.log(`${width} × ${height} 通过`);
    await p.close();
  }
  const px = await start(1120, 804);
  const h = helpers(px);
  await px.click("#blank");
  await px.click("#task");
  await px.mouse.click(495, 368);
  await h.type("圈中的卡片");
  await px.mouse.dblclick(...(await h.mid(".tag")));
  await h.type("甲");
  assert.equal(await px.innerText(".tag"), "甲");
  await px.click("#draw");
  await px.mouse.move(653, 368);
  await px.mouse.down();
  for (let i = 1; i <= 60; i++)
    await px.mouse.move(
      495 + 158 * Math.cos((i * Math.PI) / 30),
      368 + 125 * Math.sin((i * Math.PI) / 30),
    );
  await px.mouse.up();
  await px.keyboard.press("v");
  await px.mouse.click(496, 366);
  assert.equal(
    (await h.state()).selection[0],
    (await h.state()).doc.objects[0].id,
  );
  await px.mouse.dblclick(480, 344);
  await h.type("仍然可以编辑");
  assert.equal((await h.state()).doc.objects[0].text, "仍然可以编辑");
  await px.mouse.click(340, 368);
  assert.equal(
    (await h.state()).selection[0],
    (await h.state()).doc.objects[1].id,
  );
  const thumb = await px.locator('[data-kind="task"]').screenshot();
  await px.setInputFiles("#imageFile", {
    name: "photo.png",
    mimeType: "image/png",
    buffer: thumb,
  });
  await px.waitForSelector('[data-kind="image"]');
  const img = await h.state();
  assert.equal(img.doc.objects.at(-1).kind, "image");
  await px.click("#line");
  await h.drag([748, 175], [877, 329]);
  let conn = (await h.state()).doc.edges[0];
  assert(!conn.a.id && !conn.b.id);
  await h.drag(await h.mid(h.op("endpoint:b")), [556, 406]);
  conn = (await h.state()).doc.edges[0];
  assert.equal(conn.b.id, img.doc.objects.at(-1).id);
  await px.click("#fit");
  await px.reload();
  assert.deepEqual((await h.state()).doc.edges[0], conn);
  await px.close();
  console.log("空心笔迹、改标记、图片、自由箭头和重新吸附通过");
} finally {
  await browser.close();
  assert.deepEqual(failures, []);
}
