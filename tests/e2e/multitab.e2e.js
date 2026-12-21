// Stage 5: multi-tab synchronisation, tested with real tabs in one browser profile.
//
// "live" tabs receive `storage` events like a user's tabs do. "stale" tabs are made
// deliberately blind with d.freezeSync(): they keep an old in-memory copy, which is
// exactly the situation that used to destroy data.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppDriver } from "./app-driver.js";
import { DATES } from "./harness.js";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const add = async (d, title, extra = {}) => {
  await d.addTask({ title, due: DATES.future, ...extra });
  // A previous success toast may still be on screen, so wait for the task itself, not just the toast.
  await d.card(title).waitFor();
  await d.waitForToast(/added/i, "success");
};
const seed = (...titles) => ({ "taskflow:v2": v2Raw(titles.map((t, i) => mkTask({ id: `s${i}-${t}`, title: t }))) });
const two = async (t, opts) => { const a = await app(t, opts); return [a, await AppDriver.open(a.session)]; };

describe("two tabs, same browser profile", () => {
  it("fresh tab after a reload sees the other tab's task and both survive", async (t) => {
    const a = await app(t);
    await add(a, "From A");
    const b = await AppDriver.open(a.session);
    assert.deepEqual(await b.titles(), ["From A"]);
    await add(b, "From B");
    assert.deepEqual(await b.storedTitles(), ["From A", "From B"]);
  });

  // The three former Phase 1 KNOWN-ISSUE todos, now real requirements:
  it("a stale tab must not clobber changes made in another tab", async (t) => {
    const [a, b] = await two(t);
    await b.freezeSync(); // B never hears about A's task
    await add(a, "From A");
    await add(b, "From B");
    assert.deepEqual(await b.storedTitles(), ["From A", "From B"], "lost update");
    await b.expectTitles(["From A", "From B"]); // and B's own screen caught up when it saved
  });

  it("an open tab shows another tab's changes without reload", async (t) => {
    const [a, b] = await two(t);
    await add(a, "From A");
    await b.expectTitles(["From A"]);
  });

  it("deleting in one tab is not undone by a stale tab", async (t) => {
    const a = await app(t);
    await add(a, "Shared");
    const b = await AppDriver.open(a.session);
    await b.freezeSync();
    await a.deleteTask("Shared");
    await add(b, "Other"); // stale B still holds "Shared"
    assert.deepEqual(await b.storedTitles(), ["Other"], "deleted task resurrected");
    await b.expectTitles(["Other"]);
    await a.expectTitles(["Other"]);
  });
});

describe("live sync: every kind of change reaches the other tab by itself", () => {
  it("add, edit, complete, uncomplete, delete", async (t) => {
    const [a, b] = await two(t, { storage: seed("Existing") });
    await b.expectTitles(["Existing"]);

    await add(a, "Alpha", { priority: "Low" });
    await b.expectTitles(["Existing", "Alpha"]);

    await a.startEdit("Alpha");
    await a.saveEdit({ title: "Alpha 2", priority: "High" });
    await a.waitForToast(/edited/i, "success");
    await b.expectTitles(["Existing", "Alpha 2"]);
    assert.match(await b.cardText("Alpha 2"), /High/);

    await a.toggleComplete("Alpha 2");
    await b.page.waitForFunction(() => document.querySelector("#taskList li.task--done"));
    assert.equal(await b.isCompleted("Alpha 2"), true);
    await a.toggleComplete("Alpha 2");
    await b.page.waitForFunction(() => !document.querySelector("#taskList li.task--done"));
    assert.equal(await b.isCompleted("Alpha 2"), false);

    await a.deleteTask("Alpha 2");
    await b.expectTitles(["Existing"]);
  });

  it("clear all, and the empty state appears", async (t) => {
    const [a, b] = await two(t, { storage: seed("One", "Two") });
    await a.clearAll();
    await b.expectTitles([]);
    assert.equal(await b.page.isVisible("#emptyState"), true);
    assert.equal(await b.tasksPanelVisible(), false);
  });

  it("import", async (t) => {
    const src = await app(t, { storage: seed("I1", "I2", "I3") });
    const { text } = await src.exportJson();
    const [a, b] = await two(t, { storage: seed("Mine") });
    await a.importFile("backup.json", text);
    await a.waitForToast(/Imported 3/i);
    await b.expectTitles(["Mine", "I1", "I2", "I3"]);
    assert.deepEqual(await a.storedTitles(), await b.storedTitles());
  });

  it("sort preference is shared, with tasks untouched", async (t) => {
    const [a, b] = await two(t, { storage: seed("One", "Two") });
    await a.sortBy("priorityDesc");
    await b.page.waitForFunction(() => document.getElementById("sortSelect").value === "priorityDesc");
    assert.equal((await b.v2()).tasks.length, 2);
  });

  it("three tabs all converge", async (t) => {
    const [a, b] = await two(t);
    const c = await AppDriver.open(a.session);
    await add(a, "A1");
    await add(b, "B1");
    await add(c, "C1");
    for (const d of [a, b, c]) await d.expectTitles(["A1", "B1", "C1"]);
    await b.deleteTask("A1");
    for (const d of [a, b, c]) await d.expectTitles(["B1", "C1"]);
  });

  it("every view and badge follows, including while another view is open and a search is active", async (t) => {
    const [a, b] = await two(t);
    await b.navigate("my-day");
    await b.page.fill("#searchBar", "ship");
    await add(a, "Ship release", { due: DATES.today });
    await add(a, "Unrelated", { due: DATES.today });
    await b.page.waitForFunction(() => document.querySelectorAll("#body-my-day li").length === 1);
    assert.deepEqual(await b.viewTitles("my-day"), ["Ship release"]);
    assert.equal(await b.badge("myDay"), 2, "badge is the real total");
    await b.page.fill("#searchBar", "");
    assert.equal((await b.viewTitles("my-day")).length, 2);
    await a.toggleComplete("Ship release");
    await b.page.waitForFunction(() => document.querySelectorAll("#body-my-day li").length === 1);
    assert.equal(await b.badge("completed"), 1);
  });

  it("receiving a change writes nothing, so tabs can never ping-pong", async (t) => {
    const [a, b] = await two(t, { trackWrites: true });
    await add(a, "Ping");
    await b.expectTitles(["Ping"]);
    await b.settle(500);
    assert.deepEqual(await b.writes(), [], "B only read");
    assert.equal((await a.writes()).filter((w) => w.key === "taskflow:v2").length, 1, "A wrote exactly once");
  });

  it("screen readers are told, without a visible toast", async (t) => {
    const [a, b] = await two(t);
    await add(a, "Heard");
    await b.expectTitles(["Heard"]);
    await b.page.waitForFunction(() => /another tab/i.test(document.getElementById("syncStatus").textContent));
    assert.equal(await b.page.isVisible("#lblsuccess"), false);
    assert.equal(await b.page.isVisible("#lblerror"), false);
  });
});

describe("stale tabs: conflicts are resolved, never silent", () => {
  it("editing a task another tab deleted: refused, not resurrected, screen corrected", async (t) => {
    const [a, b] = await two(t, { storage: seed("Doomed", "Keep") });
    await b.freezeSync();
    await a.deleteTask("Doomed");
    await b.startEdit("Doomed");
    await b.saveEdit({ title: "Zombie" });
    await b.waitForToast(/deleted in another tab/i, "error");
    assert.deepEqual(await b.storedTitles(), ["Keep"]);
    await b.expectTitles(["Keep"]);
    assert.equal(await b.isEditing(), false);
  });

  it("ticking or deleting a task another tab already deleted does no harm", async (t) => {
    const [a, b] = await two(t, { storage: seed("Doomed", "Keep") });
    await b.freezeSync();
    await a.deleteTask("Doomed");
    await b.toggleComplete("Doomed");
    await b.waitForToast(/deleted in another tab/i, "error");
    assert.deepEqual(await b.storedTitles(), ["Keep"]);
    await b.expectTitles(["Keep"]);
    // deleting something already gone is just fine
    const [a2, b2] = await two(t, { storage: seed("Doomed2") });
    await b2.freezeSync();
    await a2.deleteTask("Doomed2");
    await b2.deleteTask("Doomed2");
    await b2.waitForToast(/deleted successfully/i, "success");
    assert.deepEqual(await b2.storedTitles(), []);
  });

  it("different fields edited in two tabs: both edits survive", async (t) => {
    const [a, b] = await two(t, { storage: seed("Report") });
    await b.freezeSync();
    await a.startEdit("Report");
    await a.saveEdit({ priority: "High" });
    await a.waitForToast(/edited/i, "success");
    await b.startEdit("Report");
    await b.saveEdit({ title: "Report v2" }); // B still believes the priority is Medium
    await b.waitForToast(/edited/i, "success");
    const task = (await b.v2()).tasks[0];
    assert.equal(task.title, "Report v2");
    assert.equal(task.priority, "High", "A's newer change must not be rolled back");
  });

  it("the same field edited in two tabs: later save wins and the user is told", async (t) => {
    const [a, b] = await two(t, { storage: seed("Report") });
    await b.freezeSync();
    await a.startEdit("Report");
    await a.saveEdit({ priority: "High" });
    await a.waitForToast(/edited/i, "success");
    await b.startEdit("Report");
    await b.saveEdit({ priority: "Low" });
    await b.waitForToast(/same field.*priority/i, "any");
    assert.equal((await b.v2()).tasks[0].priority, "Low");
    await a.page.waitForFunction(() => document.querySelector('#taskList li [data-field="due"]'));
  });

  it("a title that became a duplicate in another tab is caught on save", async (t) => {
    const [a, b] = await two(t);
    await b.freezeSync();
    await add(a, "Same");
    await b.addTask({ title: "same", due: DATES.future });
    await b.page.waitForSelector("#duplicate-task:not([hidden])");
    await b.dismissDuplicateDialog();
    assert.deepEqual(await b.storedTitles(), ["Same"]);
  });

  it("clear all keeps tasks that another tab added meanwhile, and says so", async (t) => {
    const [a, b] = await two(t, { storage: seed("Old1", "Old2") });
    await b.freezeSync();
    await add(a, "Fresh from A");
    await b.clearAll();
    await b.waitForToast(/1 task\(s\) added in another tab were kept/i, "any");
    assert.deepEqual(await b.storedTitles(), ["Fresh from A"]);
    await b.expectTitles(["Fresh from A"]);
  });

  it("changing the sort in a stale tab does not roll tasks back", async (t) => {
    const [a, b] = await two(t, { storage: seed("One") });
    await b.freezeSync();
    await add(a, "Two");
    await b.sortBy("dueDesc");
    assert.deepEqual(await b.storedTitles(), ["One", "Two"]);
    assert.equal((await b.v2()).prefs.sort, "dueDesc");
  });

  it("importing from a stale tab merges with, not over, the newer list", async (t) => {
    const src = await app(t, { storage: seed("Imp1", "Imp2") });
    const { text } = await src.exportJson();
    const [a, b] = await two(t);
    await b.freezeSync();
    await add(a, "Newer");
    await b.importFile("x.json", text);
    await b.waitForToast(/Imported 2/i);
    assert.deepEqual(await b.storedTitles(), ["Imp1", "Imp2", "Newer"]);
  });

  it("a blind tab catches up when it regains focus (missed-event safety net)", async (t) => {
    const [a, b] = await two(t);
    await b.freezeSync();
    await add(a, "Missed");
    assert.deepEqual(await b.titles(), [], "still blind");
    await b.resumeSync();
    await b.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await b.expectTitles(["Missed"]);
  });
});

describe("a tab that is editing while another tab changes the task", () => {
  it("deleted elsewhere: the form closes with a warning and cannot resurrect it", async (t) => {
    const [a, b] = await two(t, { storage: seed("Target") });
    await b.startEdit("Target");
    assert.equal(await b.isEditing(), true);
    await a.deleteTask("Target");
    await b.waitForToast(/you were editing was deleted/i, "any");
    assert.equal(await b.isEditing(), false);
    await b.expectTitles([]);
  });

  it("changed elsewhere: the user is warned, and saving applies only the fields they edited", async (t) => {
    const [a, b] = await two(t, { storage: seed("Target") });
    await b.startEdit("Target");
    await a.startEdit("Target");
    await a.saveEdit({ priority: "High" });
    await a.waitForToast(/edited/i, "success");
    await b.waitForToast(/changed in another tab/i, "any");
    assert.equal(await b.isEditing(), true, "the user's edit in progress is kept");
    await b.saveEdit({ title: "Target renamed" });
    await b.waitForToast(/edited successfully/i, "success");
    const task = (await b.v2()).tasks[0];
    assert.deepEqual([task.title, task.priority], ["Target renamed", "High"]);
  });
});

describe("storage trouble in one tab", () => {
  it("a tab that cannot write reports it and leaves the other tab's data alone", async (t) => {
    const [a, b] = await two(t);
    await add(a, "Safe");
    await b.page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) { if (k === "taskflow:v2") throw new DOMException("quota", "QuotaExceededError"); return set.call(this, k, v); };
    });
    await b.addTask({ title: "Never saved", due: DATES.future });
    await b.waitForToast(/Could not save/i, "error");
    assert.deepEqual(await a.storedTitles(), ["Safe"]);
    await b.expectTitles(["Safe"]);
  });

  it("a tab that cannot READ storage refuses to write rather than save from stale or empty data", async (t) => {
    const [a, b] = await two(t, { storage: seed("Precious") });
    await b.page.evaluate(() => {
      const get = Storage.prototype.getItem;
      window.__readsBlocked = true;
      Storage.prototype.getItem = function (k) { if (window.__readsBlocked && k === "taskflow:v2") throw new Error("blocked"); return get.call(this, k); };
    });
    await b.addTask({ title: "Blind write", due: DATES.future });
    await b.waitForToast(/Could not save/i, "error");
    assert.deepEqual(await a.storedTitles(), ["Precious"]);
    assert.deepEqual(await b.titles(), ["Precious"], "the screen keeps its data instead of going empty");
    await b.page.evaluate(() => (window.__readsBlocked = false));
    await b.addTask({ title: "After recovery", due: DATES.future });
    await b.waitForToast(/added/i, "success");
    assert.deepEqual(await a.storedTitles(), ["After recovery", "Precious"]);
  });

  it("corrupt data written by another tab never wipes this tab's screen", async (t) => {
    const [a, b] = await two(t, { storage: seed("Mine") });
    await a.page.evaluate(() => localStorage.setItem("taskflow:v2", "{not json"));
    await b.settle(400);
    assert.deepEqual(await b.titles(), ["Mine"]);
  });
});

describe("theme and UI preferences stay independent of task data", () => {
  it("task changes in one tab never write the theme or UI keys, and vice versa", async (t) => {
    const [a, b] = await two(t, { trackWrites: true });
    await add(a, "Task");
    await b.expectTitles(["Task"]);
    assert.deepEqual((await a.writes()).map((w) => w.key), ["taskflow:v2"]);
    await a.setTheme("dark");
    await a.page.click("#sidebarToggle");
    await a.settle(300);
    assert.deepEqual((await a.writes()).map((w) => w.key), ["taskflow:v2", "taskflow:theme", "taskflow:ui"]);
    assert.equal((await b.v2()).tasks.length, 1);
    assert.deepEqual(await b.writes(), [], "theme/sidebar changes caused no write in the other tab");
    await b.expectTitles(["Task"]);
  });

  it("a theme or sidebar change in one tab does not alter the other tab's page or task list", async (t) => {
    const [a, b] = await two(t, { storage: seed("Stay") });
    const before = await b.v2();
    await a.setTheme("dark");
    await a.page.click("#sidebarToggle");
    await b.settle(400);
    assert.equal(await b.isDark(), false, "each tab keeps its own theme until reloaded");
    assert.equal(await b.page.locator("#app").getAttribute("data-sidebar"), "expanded");
    assert.deepEqual(await b.v2(), before);
    await b.expectTitles(["Stay"]);
  });
});

describe("single-tab behaviour is unchanged", () => {
  it("each action is exactly one write of one key; nothing else is touched", async (t) => {
    const d = await app(t, { trackWrites: true });
    await add(d, "Solo");
    await d.startEdit("Solo");
    await d.saveEdit({ title: "Solo 2" });
    await d.waitForToast(/edited/i, "success");
    await d.toggleComplete("Solo 2");
    await d.deleteTask("Solo 2");
    await d.waitForToast(/deleted/i, "success");
    assert.deepEqual((await d.writes()).map((w) => `${w.op}:${w.key}`), Array(4).fill("set:taskflow:v2"));
    assert.deepEqual(await d.keys(), ["taskflow:v2"]);
  });

  it("no-op actions write nothing", async (t) => {
    const d = await app(t, { storage: seed("Same"), trackWrites: true });
    await d.sortBy("manual"); // already manual
    await d.startEdit("Same");
    await d.saveEdit({}); // nothing changed
    await d.waitForToast(/edited/i, "success");
    assert.deepEqual(await d.writes(), []);
  });
});

describe("races between tabs", () => {
  /** Run the real store in two tabs at once, as fast as the browser allows. */
  async function hammer(a, b, perTab) {
    const run = (page, tag) => page.evaluate(async ({ tag, n }) => {
      const { createStore, ops } = await import("/assets/js/core/store.js");
      const { createTask } = await import("/assets/js/core/tasks.js");
      const store = createStore({ storage: localStorage });
      let ok = 0;
      for (let i = 0; i < n; i++) {
        const res = await store.run(ops.addTask(createTask({ title: `${tag}-${i}`, dueDate: null })));
        if (res.ok) ok++;
        await new Promise((r) => setTimeout(r, 3)); // browsers' cross-tab reads lag a few ms: this is the danger zone
      }
      return ok;
    }, { tag, n: perTab });
    return Promise.all([run(a.page, "A"), run(b.page, "B")]);
  }

  it("UI-speed concurrent adds from two tabs: nothing lost, nothing duplicated", async (t) => {
    const [a, b] = await two(t);
    const N = 8;
    for (let i = 0; i < N; i++) await Promise.all([add(a, `A${i}`), add(b, `B${i}`)]);
    await a.settle(600);
    const expected = Array.from({ length: N }, (_, i) => [`A${i}`, `B${i}`]).flat().sort();
    assert.deepEqual(await a.storedTitles(), expected);
    await a.expectTitles(expected);
    await b.expectTitles(expected);
  });

  it("two tabs adding every 3 ms for 300 adds: the write lock prevents lost adds", async (t) => {
    const [a, b] = await two(t);
    const [okA, okB] = await hammer(a, b, 150);
    assert.equal(okA + okB, 300);
    await a.settle(800); // a tab's reads lag a few ms behind another tab's last write
    const stored = (await a.v2()).tasks.length;
    assert.equal(new Set((await a.v2()).tasks.map((x) => x.id)).size, stored, "no duplicate ids");
    assert.equal(stored, 300, `${300 - stored} of 300 adds were lost to a cross-tab race`);
  });
});
