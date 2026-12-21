// Stage 7: undo, focus handling, duplicate-submit protection, lazy rendering, theme smoothness.
// Fixed clock: Monday 2026-12-07 15:20 IST.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppDriver } from "./app-driver.js";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const T = (id, title, over = {}) => mkTask({ id, title, dueDate: "2026-12-20", ...over });
const LIST = [T("a", "Alpha"), T("b", "Bravo", { status: "in_progress" }), T("c", "Charlie"), T("d", "Delta")];
const seed = (tasks = LIST) => ({ "taskflow:v2": v2Raw(tasks) });
const open = (t, tasks = LIST, opts = {}) => app(t, { ...opts, storage: { ...seed(tasks), ...opts.storage } });
const two = async (t, tasks = LIST) => { const a = await open(t, tasks); return [a, await AppDriver.open(a.session)]; };
const stored = async (d) => (await d.v2()).tasks;
const ids = async (d) => (await stored(d)).map((x) => x.id);

describe("undo: delete", () => {
  it("brings the task back exactly as it was, in the same position", async (t) => {
    const d = await open(t);
    const before = await stored(d);
    await d.deleteTask("Charlie");
    assert.deepEqual(await ids(d), ["a", "b", "d"]);
    await d.undo();
    assert.deepEqual(await stored(d), before, "every field of every task identical, same order");
    await d.waitForToast(/Restored "Charlie"/, "success");
    await d.expectTitles(["Alpha", "Bravo", "Charlie", "Delta"]);
  });
  it("is offered on the toast, works with Ctrl+Z, and disappears once used", async (t) => {
    const d = await open(t);
    await d.deleteTask("Alpha");
    assert.equal(await d.undoButton().count(), 1);
    await d.page.keyboard.press("Control+z");
    await d.page.waitForFunction(() => document.querySelectorAll("#taskList li").length === 4);
    assert.equal(await d.undoButton().count(), 0, "the restored toast has no undo of its own");
    await d.page.keyboard.press("Control+z");
    assert.equal((await stored(d)).length, 4, "a second Ctrl+Z does nothing");
  });
  it("Ctrl+Z inside a text field is left to the browser", async (t) => {
    const d = await open(t);
    await d.deleteTask("Alpha");
    await d.page.focus("#item");
    await d.page.keyboard.press("Control+z");
    assert.equal((await stored(d)).length, 3);
  });
  it("only the latest change can be undone", async (t) => {
    const d = await open(t);
    await d.deleteTask("Alpha");
    await d.deleteTask("Bravo");
    await d.undo();
    assert.deepEqual(await ids(d), ["b", "c", "d"], "Bravo (the latest) is back; Alpha stays deleted");
  });
  it("never overwrites newer data from another tab: both survive", async (t) => {
    const [a, b] = await two(t);
    await a.deleteTask("Charlie");
    await b.page.waitForFunction(() => document.querySelectorAll("#taskList li").length === 3);
    await b.addTask({ title: "Echo", due: "2026-12-25" });
    await b.waitForToast(/added/i, "success");
    await a.undo();
    assert.deepEqual((await stored(a)).map((x) => x.title).sort(), ["Alpha", "Bravo", "Charlie", "Delta", "Echo"]);
  });
  it("refuses when a task with that title exists now, and says why", async (t) => {
    const [a, b] = await two(t);
    await a.deleteTask("Charlie");
    await b.page.waitForFunction(() => document.querySelectorAll("#taskList li").length === 3);
    await b.addTask({ title: "Charlie", due: "2026-12-25" });
    await b.waitForToast(/added/i, "success");
    await a.undo();
    await a.waitForToast(/Could not undo: a task with that title exists/, "error");
    assert.equal((await stored(a)).filter((x) => x.title === "Charlie").length, 1);
  });
  it("refuses to restore twice when another tab already did", async (t) => {
    const [a, b] = await two(t);
    await a.deleteTask("Delta");
    await b.page.waitForFunction(() => document.querySelectorAll("#taskList li").length === 3);
    // tab A's undo, then (stale) the same toast action again is impossible; simulate via a second restore through the store
    await a.undo();
    assert.equal((await stored(a)).length, 4);
    const res = await b.page.evaluate(async () => {
      const { createStore, ops } = await import("/assets/js/core/store.js");
      const s = createStore({ storage: localStorage });
      return s.dispatch(ops.restoreTask({ ...s.state.tasks.find((x) => x.id === "d") }, 3)).reason;
    });
    assert.equal(res, "exists");
    assert.equal((await stored(a)).length, 4, "no duplicate created");
  });
  it("a failed write on undo says so and changes nothing", async (t) => {
    const d = await open(t);
    await d.deleteTask("Alpha");
    await d.page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) { if (k === "taskflow:v2") throw new DOMException("quota", "QuotaExceededError"); return set.call(this, k, v); };
    });
    await d.undo();
    await d.waitForToast(/Could not save/i, "error");
    assert.deepEqual(await ids(d), ["b", "c", "d"]);
  });
});

describe("undo: completion", () => {
  it("restores the previous state exactly, including a non-'todo' status", async (t) => {
    const d = await open(t);
    const before = (await stored(d)).find((x) => x.id === "b");
    await d.toggleComplete("Bravo");
    const mid = (await stored(d)).find((x) => x.id === "b");
    assert.equal(mid.status, "completed");
    await d.waitForToast(/Completed "Bravo"/, "success");
    await d.undo();
    assert.deepEqual((await stored(d)).find((x) => x.id === "b"), before, "status in_progress, no completedAt, original updatedAt");
    assert.equal(await d.isCompleted("Bravo"), false);
  });
  it("undoing a reopen restores the original completion time", async (t) => {
    const done = T("z", "Zulu", { status: "completed", completedAt: "2026-12-05T10:00:00.000Z", updatedAt: "2026-12-05T10:00:00.000Z" });
    const d = await open(t, [done]);
    await d.toggleComplete("Zulu");
    await d.waitForToast(/Reopened "Zulu"/, "success");
    await d.undo();
    assert.deepEqual((await stored(d))[0], done);
  });
  it("is refused when another tab changed the task meanwhile, keeping the newer data", async (t) => {
    const [a, b] = await two(t);
    await a.toggleComplete("Alpha");
    await b.page.waitForFunction(() => document.querySelector("#taskList li input:checked"));
    await b.toggleComplete("Alpha"); // B reopens it: newer than A's completion
    await a.page.waitForFunction(() => !document.querySelector("#taskList li input:checked"));
    const reopened = (await stored(a)).find((x) => x.id === "a");
    assert.equal(await a.undoButton().count(), 1, "A's toast is still up (a remote change must not clear it)");
    await a.undo();
    await a.waitForToast(/Could not undo: the task was changed in another tab/, "error");
    assert.deepEqual((await stored(a)).find((x) => x.id === "a"), reopened, "B's newer state is not rolled back");
  });
  it("is refused when the task was deleted elsewhere", async (t) => {
    const [a, b] = await two(t);
    await a.toggleComplete("Alpha");
    await b.page.waitForFunction(() => document.querySelector("#taskList li input:checked"));
    await b.deleteTask("Alpha");
    await a.page.waitForFunction(() => document.querySelectorAll("#taskList li").length === 3);
    assert.equal(await a.undoButton().count(), 1);
    await a.undo();
    await a.waitForToast(/deleted in another tab/, "error");
    assert.ok(!(await ids(a)).includes("a"), "not resurrected");
  });
  it("completing from My Day can be undone there", async (t) => {
    const d = await open(t, [T("m", "Morning", { dueDate: "2026-12-07" })]);
    await d.navigate("my-day");
    await d.viewCard("my-day", "Morning").locator('input[type="checkbox"]').click();
    await d.idle();
    await d.undo();
    assert.equal((await stored(d))[0].status, "todo");
    assert.deepEqual(await d.viewTitles("my-day"), ["Morning"]);
  });
});

describe("toasts", () => {
  it("have a labelled Dismiss button and the right live-region role", async (t) => {
    const d = await open(t);
    await d.deleteTask("Alpha");
    assert.equal(await d.page.getAttribute("#lblsuccess", "role"), "status");
    assert.equal(await d.page.getAttribute("#lblerror", "role"), "alert");
    const close = d.page.locator('#lblsuccess button[aria-label="Dismiss message"]');
    assert.equal(await close.count(), 1);
    await close.click();
    assert.equal(await d.page.isVisible("#lblsuccess"), false);
    assert.equal(await d.undoButton().count(), 0, "a dismissed toast takes its Undo with it");
    await d.page.keyboard.press("Control+z");
    assert.equal((await stored(d)).length, 3);
  });
  it("a toast with an action stays while it holds keyboard focus", async (t) => {
    const d = await open(t);
    await d.deleteTask("Alpha");
    await d.undoButton().focus();
    await d.page.waitForTimeout(8600); // longer than the 8s an action toast is shown for
    assert.equal(await d.page.isVisible("#lblsuccess"), true);
    await d.page.locator("#lblsuccess").evaluate((n) => n.contains(document.activeElement) && document.activeElement.blur());
    await d.page.waitForFunction(() => document.getElementById("lblsuccess").style.display === "none", null, { timeout: 12000 });
  });
});

describe("double submit", () => {
  it("pressing Enter twice quickly adds one task and shows no duplicate warning", async (t) => {
    const d = await open(t, []);
    await d.page.fill("#item", "Once only");
    await d.page.fill("#dueDate", "2026-12-25");
    await Promise.all([d.page.keyboard.press("Enter"), d.page.keyboard.press("Enter")]);
    await d.idle();
    assert.deepEqual((await stored(d)).map((x) => x.title), ["Once only"]);
    assert.equal(await d.duplicateDialogVisible(), false);
  });
  it("double-clicking Add adds one task", async (t) => {
    const d = await open(t, []);
    await d.page.fill("#item", "Clicked");
    await d.page.fill("#dueDate", "2026-12-25");
    await d.page.dblclick("#submitBtn");
    await d.idle();
    assert.equal((await stored(d)).length, 1);
    assert.equal(await d.duplicateDialogVisible(), false);
  });
  it("saving an edit twice quickly saves once", async (t) => {
    const d = await open(t, LIST, { trackWrites: true });
    await d.startEdit("Alpha");
    await d.page.fill("#item", "Alpha 2");
    await Promise.all([d.page.keyboard.press("Enter"), d.page.keyboard.press("Enter")]);
    await d.idle();
    assert.equal((await d.writes()).length, 1);
    assert.equal((await stored(d))[0].title, "Alpha 2");
  });
  it("the form reports it is busy only while saving", async (t) => {
    const d = await open(t, []);
    await d.addTask({ title: "Quick", due: "2026-12-25" });
    await d.idle();
    assert.equal(await d.page.getAttribute("#addForm", "aria-busy"), null);
  });
});

describe("focus when the list changes under the keyboard", () => {
  it("ticking a task in All Tasks keeps focus on that checkbox", async (t) => {
    const d = await open(t);
    await d.focusTaskControl("Bravo", 'input[type="checkbox"]');
    await d.page.keyboard.press("Space");
    await d.idle();
    assert.deepEqual(await d.focused(), { ...(await d.focused()), tag: "input", action: "toggle", taskId: "b" });
  });
  it("deleting a task by keyboard moves focus to the next task's delete button", async (t) => {
    const d = await open(t);
    await d.focusTaskControl("Bravo", 'button[data-action="delete"]');
    await d.page.keyboard.press("Enter");
    await d.page.keyboard.press("Tab"); // dialog opens on "No"; go to "Yes, delete"
    await d.page.keyboard.press("Enter");
    await d.idle();
    const f = await d.focused();
    assert.deepEqual([f.action, f.taskId, f.inDialog], ["delete", "c", false]);
  });
  it("deleting the last task moves focus to the previous one", async (t) => {
    const d = await open(t);
    await d.focusTaskControl("Delta", 'button[data-action="delete"]');
    await d.page.keyboard.press("Enter");
    await d.page.keyboard.press("Tab");
    await d.page.keyboard.press("Enter");
    await d.idle();
    assert.equal((await d.focused()).taskId, "c");
  });
  it("deleting the only task leaves focus on the empty state's action, not on <body>", async (t) => {
    const d = await open(t, [T("only", "Only one")]);
    await d.focusTaskControl("Only one", 'button[data-action="delete"]');
    await d.page.keyboard.press("Enter");
    await d.page.keyboard.press("Tab");
    await d.page.keyboard.press("Enter");
    await d.idle();
    const f = await d.focused();
    assert.notEqual(f.tag, "body");
    assert.match(f.name, /Add a task|All Tasks/);
  });
  it("completing a task in My Day (it leaves the list) moves focus to its neighbour", async (t) => {
    const d = await open(t, [T("m1", "First", { dueDate: "2026-12-07" }), T("m2", "Second", { dueDate: "2026-12-07" })]);
    await d.navigate("my-day");
    await d.viewCard("my-day", "First").locator('input[type="checkbox"]').focus();
    await d.page.keyboard.press("Space");
    await d.idle();
    const f = await d.focused();
    assert.deepEqual([f.action, f.taskId], ["toggle", "m2"]);
  });
  it("after Undo, focus returns to the restored task", async (t) => {
    const d = await open(t);
    await d.focusTaskControl("Bravo", 'button[data-action="delete"]');
    await d.page.keyboard.press("Enter");
    await d.page.keyboard.press("Tab");
    await d.page.keyboard.press("Enter");
    await d.idle();
    await d.page.keyboard.press("Control+z");
    await d.idle();
    assert.equal((await d.focused()).taskId, "b");
  });
  it("empty All Tasks offers an Add a task action that focuses the title field", async (t) => {
    const d = await open(t, []);
    await d.page.click('#emptyState [data-new-task]');
    assert.equal((await d.focused()).id, "item");
  });
});

describe("rendering only what is visible", () => {
  const MANY = Array.from({ length: 60 }, (_, i) => T(`t${i}`, `Task ${i}`, { dueDate: i % 2 ? "2026-12-07" : "2026-12-30" }));
  const rows = (d, view) => d.page.evaluate((v) => document.querySelectorAll(`[data-view="${v}"] li[data-id]`).length, view);
  it("hidden views are not painted, and are painted fresh when opened", async (t) => {
    const d = await open(t, MANY);
    assert.equal(await rows(d, "all"), 60);
    assert.equal(await rows(d, "my-day"), 0, "My Day not painted while All Tasks is showing");
    assert.equal(await rows(d, "upcoming"), 0);
    await d.addTask({ title: "Extra", due: "2026-12-07" });
    await d.waitForToast(/added/i, "success");
    await d.navigate("my-day");
    assert.equal(await rows(d, "my-day"), 31, "30 due today + the new one");
    assert.equal(await rows(d, "all"), 61, "All Tasks keeps its (still current) list");
    assert.equal(await d.badge("myDay"), 31);
  });
  it("a change made while another view is open is visible after navigating (no stale view)", async (t) => {
    const d = await open(t, MANY);
    await d.navigate("my-day");
    await d.viewCard("my-day", "Task 1").locator('input[type="checkbox"]').click();
    await d.idle();
    await d.navigate("completed");
    assert.deepEqual(await d.viewTitles("completed"), ["Task 1"]);
    await d.navigate("all");
    assert.equal(await d.isCompleted("Task 1"), true);
    await d.navigate("dashboard");
    assert.equal((await d.dashStats()).completed, 1);
  });
  it("a tab left on the Dashboard still follows other tabs, and other views are fresh when opened", async (t) => {
    const [a, b] = await two(t, MANY);
    await a.navigate("dashboard");
    await b.deleteTask("Task 0");
    await a.page.waitForFunction(() => document.querySelector('[data-stat="total"] .stat__value')?.textContent === "59");
    await a.navigate("upcoming");
    assert.ok(!(await a.viewTitles("upcoming")).includes("Task 0"));
  });
  it("searching repaints only the view you are on", async (t) => {
    const d = await open(t, MANY);
    await d.search("Task 5");
    assert.equal(await rows(d, "all"), 11); // 5, 50-59
    assert.equal(await rows(d, "my-day"), 0);
    await d.navigate("my-day");
    assert.deepEqual((await d.viewTitles("my-day")).sort(), ["Task 5", "Task 51", "Task 53", "Task 55", "Task 57", "Task 59"].sort());
  });
  it("search stays responsive with 1,500 tasks (budget is deliberately loose)", async (t) => {
    const big = Array.from({ length: 1500 }, (_, i) => T(`b${i}`, `Big task ${i}`));
    const d = await open(t, big);
    const ms = await d.page.evaluate(() => {
      const box = document.getElementById("searchBar");
      const times = [];
      for (const ch of "big tas") {
        box.value += ch;
        const s = performance.now();
        box.dispatchEvent(new Event("input", { bubbles: true }));
        times.push(performance.now() - s);
      }
      return Math.max(...times);
    });
    assert.ok(ms < 900, `slowest keystroke ${Math.round(ms)}ms`);
  });
});

describe("theme switching", () => {
  it("does not rebuild the lists (no re-render, no flicker, no writes to task data)", async (t) => {
    const d = await open(t, LIST, { trackWrites: true });
    await d.page.evaluate(() => (document.querySelector("#taskList li").__marker = "same node"));
    for (const theme of ["dark", "system", "light", "dark"]) await d.setTheme(theme);
    assert.equal(await d.page.evaluate(() => document.querySelector("#taskList li").__marker), "same node");
    assert.deepEqual((await d.writes()).filter((w) => w.key === "taskflow:v2"), []);
  });
  it("the page has no transition that would flash the whole document", async (t) => {
    const d = await open(t);
    const dur = await d.page.evaluate(() => [document.documentElement, document.body, document.getElementById("main")].map((n) => getComputedStyle(n).transitionDuration));
    assert.deepEqual(dur, ["0s", "0s", "0s"]);
  });
});

describe("no browser errors in normal use", () => {
  it("add, edit, complete, undo, delete, import, export, sort, search, theme, navigation: console and network stay clean", async (t) => {
    const d = await open(t, []);
    for (const v of ["dashboard", "my-day", "upcoming", "completed", "all"]) await d.navigate(v);
    await d.addTask({ title: "One", due: "2026-12-07" });
    await d.waitForToast(/added/i, "success");
    await d.addTask({ title: "Two", due: "2026-12-30", priority: "High" });
    await d.card("Two").waitFor();
    await d.startEdit("Two");
    await d.saveEdit({ title: "Two b" });
    await d.toggleComplete("One");
    await d.undo();
    await d.deleteTask("Two b");
    await d.undo();
    await d.sortBy("dueAsc");
    await d.search("one");
    await d.search("");
    await d.setTheme("dark");
    await d.setTheme("system");
    const { text } = await d.exportJson();
    await d.clearAll();
    await d.importFile("x.json", text);
    await d.waitForToast(/Imported/, "any");
    for (const v of ["dashboard", "my-day", "upcoming", "all", "completed"]) await d.navigate(v);
    assert.deepEqual(d.problems(), []);
  });
});
