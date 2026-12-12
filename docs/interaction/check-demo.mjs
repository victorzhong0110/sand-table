import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(
  new URL("../../workbench/package.json", import.meta.url),
)("playwright");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const url = new URL("./Sand-Table.html", import.meta.url).href;
try {
  for (const [width, height] of [
    [1280, 850],
    [390, 844],
    [320, 660],
    [768, 1024],
    [1440, 900],
  ]) {
    const phone = width <= 720;
    const p = await browser.newPage({
      viewport: { width, height },
      hasTouch: phone,
    });
    p.setDefaultTimeout(5000);
    const errors = [],
      requests = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => requests.push(r.url()));
    await p.goto(url);
    const text = (s) => p.locator(s).innerText();
    async function mid(s) {
      const { x, y, width, height } = await p.locator(s).boundingBox();
      return [x + width / 2, y + height / 2];
    }
    async function drag(a, z, abort = false) {
      await p.mouse.move(...a);
      await p.mouse.down();
      await p.mouse.move(...z, { steps: 9 });
      if (abort) await p.keyboard.press("Escape");
      await p.mouse.up();
    }
    async function total(n) {
      assert.equal(
        await text("#total"),
        String(n),
        width + " · " + (await text("#hint")),
      );
    }
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    await total(7);
    const A = '[data-index="0"]',
      B = '[data-index="1"]',
      a = await mid(A + " .pin"),
      b = await mid(B + " .pin");
    await p.click("#play");
    await p.waitForFunction(
      () => document.querySelector("#ruler").valueAsNumber > 0,
    );
    await drag(a, b);
    await total(9);
    assert.equal(
      await p.locator("#play").getAttribute("aria-label"),
      "播放讲解",
    );
    await p.click("#undo");
    await total(7);
    await p.click("#redo");
    await total(9);
    await p.click("#unlink circle");
    await total(7);
    await drag(b, a);
    await total(9);
    assert.equal(
      await p.locator("[data-order=ba]").getAttribute("aria-pressed"),
      "true",
    );
    await p.click("[data-order=parallel]");
    const f = '[data-time="0"]';
    const [x2, y2] = await mid('[data-time="1"]');
    await drag([x2, y2], [x2 - 12, y2]);
    await total(7);
    assert((await text("#explain")).includes("不会更早"));
    await p.click("#undo");
    const [x, y] = await mid(f);
    await drag([x, y], [x + 24, y]);
    await total(9);
    await p.keyboard.press("Control+z");
    await total(7);
    await drag([x, y], [x + 24, y], true);
    await total(7);
    await p.focus(f);
    await p.keyboard.press("ArrowRight");
    await total(8);
    await p.click("#reset");
    await total(7);
    const [i, j] = await mid(A + " .plate");
    await p.click("#draw");
    await p.mouse.move(i + 28, j);
    await p.mouse.down();
    for (let k = 1; k <= 24; k++)
      await p.mouse.move(
        i + 28 * Math.cos((Math.PI * k) / 12),
        j + 27 * Math.sin((Math.PI * k) / 12),
      );
    await p.mouse.up();
    assert((await text("#hint")).includes("正在解释 A"), await text("#hint"));
    await drag([i, j], await mid(B + " .plate"));
    await total(9);
    await drag([i, j], [i + 31, j + 2]);
    assert.equal(await p.locator("#ink path").count(), 1);
    await p.click("#move");
    await drag([i, j], [i + 8, j + 8]);
    await total(9);
    assert(Math.abs((await mid(A + " .plate"))[0] - i - 8) < 1);
    await p.click("#see");
    assert((await text("#info-body")).includes("第 9 秒"));
    await p.keyboard.press("Escape");
    await p.click("#reset");
    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.waitForFunction(
      () => document.querySelector("#play").title === "下一步讲解",
    );
    for (const n of [2, 3, 7, 2]) {
      await p.click("#play");
      assert.equal(await p.locator("#ruler").inputValue(), String(n));
    }
    if (phone) {
      await p.tap("[data-order=ab]");
      await total(9);
      await p.tap("#undo");
      await total(7);
      const cd = await p.context().newCDPSession(p);
      const [sx, sy] = await mid(A + " .pin"),
        [ex, ey] = await mid(B + " .pin");
      for (const [type, t] of [
        ["touchStart", 0],
        ["touchMove", 0.5],
        ["touchMove", 1],
        ["touchEnd", 1],
      ]) {
        await cd.send("Input.dispatchTouchEvent", {
          type,
          touchPoints:
            type === "touchEnd"
              ? []
              : [{ x: sx + (ex - sx) * t, y: sy + (ey - sy) * t }],
        });
      }
      await total(9);
    }
    assert.deepEqual(errors, []);
    assert(requests.every((s) => s.startsWith("file:")));
    console.log(width, height, "通过");
    await p.close();
  }
} finally {
  await browser.close();
}
