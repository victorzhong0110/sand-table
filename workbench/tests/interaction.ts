import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import { startLocal } from "../local/service.ts";
import { resultData } from "../board/data-client/results.ts";

const dir = mkdtempSync(join(tmpdir(), "sand-interaction-"));
const viewport = { width: 1440, height: 900 };
const samples: Record<string, unknown>[] = [];
let browser, service;
const round = (n: number) => Math.round(n * 10) / 10;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// 帧回调间隔、脚本驱动拖动的总耗时和保存结果分别报告。三者都不是笔尖到屏幕的物理延迟。
async function drag(page: Page, card: Locator, dx: number) {
  const box = await card.boundingBox();
  assert(box);
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  const handle = await card.evaluateHandle((el) => {
    const palette = document.querySelector(".palette-item");
    if (!palette) throw Error("未找到组件列表");
    const stats = {
      intervals: [] as number[],
      lostCard: 0,
      lostTool: 0,
      active: true,
    };
    let last = 0;
    function step(t: number) {
      if (!stats.active) return;
      if (last) stats.intervals.push(t - last);
      last = t;
      if (!el.isConnected) stats.lostCard++;
      if (!palette?.isConnected) stats.lostTool++;
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
    return stats;
  });
  const start = performance.now();
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dx / 2, { steps: 54 });
  await page.mouse.up();
  const elapsedMs = round(performance.now() - start);
  const stats = await handle.evaluate((s) => {
    s.active = false;
    return s;
  });
  await handle.dispose();
  const sorted = stats.intervals.sort((a, b) => a - b);
  assert(sorted.length, "拖动未采集到帧");
  const error = async () => {
    const after = await card.boundingBox();
    assert(after);
    return round(Math.hypot(after.x - box.x - dx, after.y - box.y - dx / 2));
  };
  const immediatePx = await error();
  await wait(750);
  return {
    elapsedMs,
    frames: sorted.length,
    p95ms: round(sorted[Math.ceil(0.95 * sorted.length) - 1]),
    over33ms: sorted.filter((t) => t > 33.5).length,
    detachedFrames: stats.lostCard,
    toolDetachedFrames: stats.lostTool,
    immediatePx,
    after750msPx: await error(),
  };
}

try {
  service = await startLocal({
    workspaces: [],
    sessionFile: join(dir, "connection.json"),
    workspaceDir: join(dir, "workspaces"),
    workspaceId: "drag",
  });
  const local = service;
  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = await local.callTool(name, args);
    assert(!result.isError, `工具调用失败 ${name}`);
    return resultData(result);
  }
  const boardId = (await tool("sand_status")).homeBoardId;
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  });
  let count = 0,
    first = "",
    second = "",
    firstObject = "";
  const readPosition = async () => {
    const board = await tool("app_board", { boardId });
    const row = board.presentations.find((p: { id: string }) => p.id === first);
    assert(row);
    return {
      x: row.x as number,
      y: row.y as number,
      version: row.version as number,
    };
  };
  for (const total of [12, 200, 201, 600]) {
    while (count < total) {
      const commands: Record<string, unknown>[] = [];
      for (; count < total && commands.length < 160; count++) {
        const i = count;
        commands.push(
          {
            op: "object.create",
            type: "base.note",
            ref: "n" + i,
            title: "便签 " + (i + 1),
            data: { body: "这是第 " + (i + 1) + " 条观察记录。" },
          },
          {
            op: "presentation.create",
            ref: "p" + i,
            objectId: "@n" + i,
            boardId,
            x: 360 + (i % 4) * 280,
            y: 100 + Math.floor(i / 4) * 168,
            width: 194,
            height: 116,
          },
        );
      }
      const result = await tool("sand_edit", { commands });
      first ||= result.created.p0;
      second ||= result.created.p1;
      firstObject ||= result.created.n0;
    }
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(20000);
    await page.goto(local.url);
    const frame = page.frameLocator("iframe");
    const card = frame.locator(`[data-instance-id="${first}"]`);
    await card.waitFor();
    await page.waitForTimeout(900);
    const dom = await frame.locator(".component-card").count();
    const moves = [];
    const startBox = await card.boundingBox();
    assert(startBox);
    // 每轮换向，避免累加位移使相邻展示遮住选区点击目标。
    const delta = samples.length % 2 === 0 ? 72 : -72;
    for (const dx of [delta, -delta, delta]) {
      const before = await readPosition();
      const stats = await drag(page, card, dx);
      let saved = await readPosition();
      const until = Date.now() + 5000;
      while (saved.version === before.version && Date.now() < until) {
        await wait(100);
        saved = await readPosition();
      }
      const result = {
        ...stats,
        dx,
        savedDx: saved.x - before.x,
        savedDy: saved.y - before.y,
        versions: saved.version - before.version,
      };
      moves.push(result);
      console.log(total, result);
      assert.equal(result.savedDx, dx, `${total} 张便签，水平落点不符`);
      assert.equal(result.savedDy, dx / 2, `${total} 张便签，垂直落点不符`);
      assert.equal(
        result.versions,
        1,
        `${total} 张便签，一次拖动应只更新一个展示版本`,
      );
    }
    // 明确在两份不同展示间切换。重开后允许恢复上次的选区。
    const waitForSelection = async (id: string, initial: any) => {
      let current = initial;
      const deadline = performance.now() + 5000;
      while (
        current.selection[0]?.presentationId !== id &&
        performance.now() < deadline
      ) {
        await wait(25);
        current = await tool("sand_context");
      }
      assert.equal(
        current.selection[0]?.presentationId,
        id,
        total + " 张便签，选区与 MCP 不一致",
      );
      return current;
    };
    await frame.locator(`[data-instance-id="${second}"]`).click();
    const beforeClick = await waitForSelection(
      second,
      await tool("sand_context"),
    );
    await card.click();
    const clicked = performance.now();
    const immediate = await tool("sand_context");
    const current = await waitForSelection(first, immediate);
    const selectedAfterMs = round(performance.now() - clicked);
    const read = await tool("sand_read", {
      ids: [firstObject],
      include: ["presentations"],
    });
    const fields = Object.keys(
      read.objects[0].presentations.find((p: { id: string }) => p.id === first),
    );
    await page.reload();
    await card.waitFor();
    await page.waitForTimeout(600);
    const reloaded = await card.boundingBox();
    assert(reloaded);
    const reloadErrorPx = round(
      Math.hypot(
        reloaded.x - startBox.x - delta,
        reloaded.y - startBox.y - delta / 2,
      ),
    );
    const row = {
      total,
      dom,
      moves,
      selectionBeforeClick: beforeClick.selection.length,
      firstReadMatched: immediate.selection[0]?.presentationId === first,
      selectedAfterMs,
      selectionFields: Object.keys(current.selection[0]),
      presentationFields: fields,
      reloadErrorPx,
    };
    samples.push(row);
    console.log(JSON.stringify(row));
    assert(reloadErrorPx <= 2, `${total} 张便签，重载后落点不符`);
    await page.close();
  }
} finally {
  mkdirSync("artifacts", { recursive: true });
  writeFileSync(
    "artifacts/interaction.json",
    JSON.stringify(
      {
        node: process.version,
        platform: process.platform,
        browser: browser?.version(),
        viewport,
        samples,
      },
      null,
      2,
    ) + "\n",
  );
  await browser?.close();
  await service?.close();
  rmSync(dir, { recursive: true, force: true });
}
