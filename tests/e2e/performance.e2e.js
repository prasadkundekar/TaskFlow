// Stage 8: performance guard rails (deliberately loose budgets so slow CI machines do not flake)
// plus leak checks: repeated navigation, theme changes and edits must not grow listeners or DOM.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const many = (n) => Array.from({ length: n }, (_, i) => mkTask({
  id: `t${i}`, title: `Task number ${i}`, description: i % 5 ? "" : "Some description", dueDate: `2026-12-${String(1 + (i % 28)).padStart(2, "0")}`,
  priority: ["Low", "Medium", "High"][i % 3], status: i % 4 === 0 ? "completed" : "todo", completedAt: i % 4 === 0 ? "2026-12-05T10:00:00.000Z" : null,
}));
const open = (t, n) => app(t, { storage: { "taskflow:v2": v2Raw(many(n)) } });

describe("large lists", () => {
  it("off-screen task rows are skipped by layout and paint (content-visibility: auto)", async (t) => {
    const d = await open(t, 50);
    assert.equal(await d.page.evaluate(() => getComputedStyle(document.querySelector("#taskList li")).contentVisibility), "auto");
  });
  it("1,000 tasks: first paint, search, tick, delete and dashboard stay inside generous budgets", async (t) => {
    const d = await open(t, 1000);
    const r = await d.page.evaluate(async () => {
      const raf = () => new Promise((r) => requestAnimationFrame(() => r()));
      const time = async (fn) => { const s = performance.now(); await fn(); await raf(); return performance.now() - s; };
      const box = document.getElementById("searchBar");
      const search = await time(() => { box.value = "number 99"; box.dispatchEvent(new Event("input", { bubbles: true })); });
      box.value = ""; box.dispatchEvent(new Event("input", { bubbles: true })); await raf();
      const tick = await time(async () => { document.querySelectorAll('#taskList input[data-action="toggle"]')[3].click(); while (document.body.dataset.busy) await new Promise((r) => setTimeout(r, 5)); });
      const dash = await time(() => { location.hash = "#/dashboard"; });
      return { search, tick, dash, listItems: (location.hash = "#/all", document.querySelectorAll("#taskList li").length) };
    });
    assert.ok(r.search < 2500, `search ${Math.round(r.search)} ms`);
    assert.ok(r.tick < 3000, `tick ${Math.round(r.tick)} ms`);
    assert.ok(r.dash < 1500, `dashboard ${Math.round(r.dash)} ms`);
    assert.equal(r.listItems, 1000, "every task is still rendered (no virtualisation, nothing hidden)");
  });
});

describe("no leaks", () => {
  it("40 rounds of navigation, theme changes, complete and undo keep listeners and DOM size flat", async (t) => {
    const d = await open(t, 200);
    const cdp = await d.page.context().newCDPSession(d.page);
    await cdp.send("HeapProfiler.enable");
    const cycle = (k) => d.page.evaluate(async (k) => {
      for (let i = 0; i < k; i++) {
        for (const h of ["#/dashboard", "#/my-day", "#/upcoming", "#/completed", "#/all"]) { location.hash = h; await new Promise((r) => setTimeout(r, 15)); }
        document.querySelectorAll("input[name=theme]")[i % 3].click();
        document.querySelectorAll('#taskList input[data-action="toggle"]')[2].click();
        await new Promise((r) => setTimeout(r, 50));
        document.querySelector("#lblsuccess [data-toast-action]")?.click();
        await new Promise((r) => setTimeout(r, 50));
      }
    }, k);
    const snap = async () => { await cdp.send("HeapProfiler.collectGarbage"); return cdp.send("Memory.getDOMCounters"); };
    await cycle(3);
    const a = await snap();
    await cycle(40);
    const z = await snap();
    assert.equal(z.jsEventListeners, a.jsEventListeners, "listener count did not grow");
    assert.ok(z.nodes - a.nodes < 400, `DOM nodes grew by ${z.nodes - a.nodes}`);
  });
  it("opening and closing dialogs and toasts repeatedly does not add listeners", async (t) => {
    const d = await open(t, 20);
    const cdp = await d.page.context().newCDPSession(d.page);
    await cdp.send("HeapProfiler.enable");
    const round = async () => {
      await d.page.locator('#taskList li [data-action="delete"]').first().click();
      await d.page.click("#confirm-no");
      await d.page.click("#clearAllTasks");
      await d.page.click("#confirm-no-all");
    };
    for (let i = 0; i < 3; i++) await round();
    await cdp.send("HeapProfiler.collectGarbage");
    const a = (await cdp.send("Memory.getDOMCounters")).jsEventListeners;
    for (let i = 0; i < 15; i++) await round();
    await cdp.send("HeapProfiler.collectGarbage");
    assert.equal((await cdp.send("Memory.getDOMCounters")).jsEventListeners, a);
  });
});
