// Stage 8: one continuous user journey across every feature, as a final integration check.
// Fixed clock: Monday 2026-12-07 15:20 IST.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppDriver } from "./app-driver.js";
import { setup } from "./setup.js";

const { app } = await setup();
const VIEWS = ["dashboard", "my-day", "upcoming", "all", "completed"];

describe("release smoke: a whole session", () => {
  it("add, edit, complete, reopen, undo, search, sort, export, clear, import, themes, views, reload and a second tab", async (t) => {
    const d = await app(t, { storage: {} });
    await d.navigate("all");

    // add with priorities and due dates
    await d.addTask({ title: "Write report", priority: "High", due: "2026-12-07" });
    await d.addTask({ title: "Buy milk", priority: "Low", due: "2026-12-20" });
    await d.addTask({ title: "Call Sam", priority: "Medium", due: "2026-12-08" });
    await d.expectTitles(["Write report", "Buy milk", "Call Sam"], { ordered: true });

    // duplicate titles are refused with a dialog
    await d.page.fill("#item", "buy milk");
    await d.page.fill("#dueDate", "2026-12-21");
    await d.page.click("#submitBtn");
    await d.page.waitForFunction(() => !document.getElementById("duplicate-task").hidden);
    await d.dismissDuplicateDialog();
    await d.page.fill("#item", ""); await d.page.fill("#dueDate", "");

    // edit
    await d.startEdit("Buy milk");
    await d.saveEdit({ title: "Buy oat milk", priority: "Medium" });
    await d.expectTitles(["Write report", "Buy oat milk", "Call Sam"], { ordered: true });

    // complete, undo, reopen, undo
    await d.toggleComplete("Call Sam");
    assert.equal(await d.isCompleted("Call Sam"), true);
    await d.undo();
    assert.equal(await d.isCompleted("Call Sam"), false);
    await d.toggleComplete("Call Sam");
    await d.toggleComplete("Call Sam"); // reopen
    assert.equal(await d.isCompleted("Call Sam"), false);
    await d.undo(); // undo the reopen
    assert.equal(await d.isCompleted("Call Sam"), true);

    // delete and undo
    await d.deleteTask("Buy oat milk");
    await d.expectTitles(["Write report", "Call Sam"], { ordered: true });
    await d.undo();
    await d.expectTitles(["Write report", "Buy oat milk", "Call Sam"], { ordered: true });

    // search and sort
    await d.search("sam");
    await d.expectTitles(["Call Sam"]);
    await d.search("");
    await d.sortBy("priorityDesc");
    await d.expectTitles(["Write report", "Buy oat milk", "Call Sam"], { ordered: true }); // High first; equal priorities keep their order
    await d.sortBy("dueAsc");
    await d.expectTitles(["Write report", "Buy oat milk", "Call Sam"], { ordered: true }); // open tasks by due date, completed last

    // every view renders and the badges agree with the data
    for (const v of VIEWS) { await d.navigate(v); assert.equal(await d.hash(), `#/${v}`); }
    await d.navigate("dashboard");
    assert.deepEqual(await d.dashStats(), { total: 3, completed: 1, pending: 2, overdue: 0 });
    await d.navigate("completed");
    assert.deepEqual(await d.viewTitles("completed"), ["Call Sam"]);
    await d.navigate("all");

    // themes
    for (const th of ["dark", "light", "system"]) { await d.setTheme(th); assert.equal(await d.page.getAttribute("html", "data-theme-pref"), th); }

    // export, clear all, import round trip
    const out = await d.exportJson();
    assert.equal(out.json.tasks.length, 3);
    await d.clearAll();
    await d.expectTitles([]);
    assert.equal((await d.v2()).tasks.length, 0);
    await d.importFile("backup.json", out.text);
    await d.expectTitles(["Call Sam", "Write report", "Buy oat milk"]);
    const after = (await d.v2()).tasks;
    assert.deepEqual(after.map((x) => x.id).sort(), out.json.tasks.map((x) => x.id).sort(), "ids survive the round trip");
    assert.deepEqual(after.find((x) => x.title === "Call Sam").status, "completed");

    // reload keeps everything, the legacy key is never written
    await d.reload();
    await d.expectTitles(["Call Sam", "Write report", "Buy oat milk"]);
    assert.equal(await d.getItem("tasks"), null, "the legacy `tasks` key is untouched");

    // a second tab sees changes and writes do not collide
    const b = await AppDriver.open(d.session);
    await b.navigate("all");
    await Promise.all([d.addTask({ title: "From tab A", due: "2026-12-25" }), b.addTask({ title: "From tab B", due: "2026-12-26" })]);
    await d.expectTitles(["Call Sam", "Write report", "Buy oat milk", "From tab A", "From tab B"], { timeout: 8000 });
    await b.expectTitles(["Call Sam", "Write report", "Buy oat milk", "From tab A", "From tab B"], { timeout: 8000 });
    assert.deepEqual(d.problems(), [], "no console, CSP or network problems in the whole session");
  });
});
