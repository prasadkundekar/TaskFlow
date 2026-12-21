import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DATES, FIXED_NOW } from "./harness.js";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const NOW_ISO = FIXED_NOW.toISOString();

describe("persistence of every task operation", () => {
  it("add: stores every field, survives reload (description regression)", async (t) => {
    const d = await app(t);
    await d.addTask({ title: "Write report", description: "Q4 numbers", priority: "High", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    for (let i = 0; i < 2; i++) await d.reload();
    assert.deepEqual(await d.titles(), ["Write report"]);
    assert.match(await d.cardText("Write report"), /Description: Q4 numbers/);
    const [task] = (await d.v2()).tasks;
    assert.equal(task.title, "Write report");
    assert.equal(task.description, "Q4 numbers");
    assert.equal(task.priority, "High");
    assert.equal(task.dueDate, DATES.future);
    assert.equal(task.status, "todo");
    assert.equal(task.createdAt, NOW_ISO);
    assert.equal(task.updatedAt, NOW_ISO);
  });

  it("add without description / without priority (defaults to Medium)", async (t) => {
    const d = await app(t);
    await d.addTask({ title: "Quick one", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    const [task] = (await d.v2()).tasks;
    assert.equal(task.description, "");
    assert.equal(task.priority, "Medium");
  });

  it("complete and un-complete persist (completed-state regression)", async (t) => {
    const d = await app(t, { storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "Gym" })]) } });
    await d.toggleComplete("Gym");
    await d.reload();
    assert.equal(await d.isCompleted("Gym"), true);
    const done = (await d.v2()).tasks[0];
    assert.equal(done.status, "completed");
    assert.equal(done.completedAt, NOW_ISO);
    await d.toggleComplete("Gym");
    await d.reload();
    assert.equal(await d.isCompleted("Gym"), false);
    const back = (await d.v2()).tasks[0];
    assert.equal(back.status, "todo");
    assert.equal(back.completedAt, null);
  });

  it("edit pre-fills every field, saves, persists; id and createdAt unchanged", async (t) => {
    const seed = mkTask({ id: "keep-id", title: "Pay rent", description: "landlord", priority: "High", dueDate: DATES.future });
    const d = await app(t, { storage: { "taskflow:v2": v2Raw([seed]) } });
    await d.startEdit("Pay rent");
    assert.deepEqual(await d.formValues(), { title: "Pay rent", description: "landlord", priority: "High", due: DATES.future });
    assert.equal(await d.isEditing(), true);
    await d.saveEdit({ title: "Pay rent (Dec)", description: "landlord + parking", priority: "Low" });
    await d.waitForToast(/edited/i, "success");
    await d.reload();
    assert.match(await d.cardText("Pay rent (Dec)"), /landlord \+ parking/);
    const task = (await d.v2()).tasks[0];
    assert.equal(task.id, "keep-id");
    assert.equal(task.createdAt, seed.createdAt);
    assert.equal(task.updatedAt, NOW_ISO);
    assert.equal(task.priority, "Low");
    assert.equal(await d.isEditing(), false);
  });

  it("Escape cancels an edit without changing the task", async (t) => {
    const raw = v2Raw([mkTask({ id: "1", title: "Stay" })]);
    const d = await app(t, { storage: { "taskflow:v2": raw } });
    await d.startEdit("Stay");
    await d.fillForm({ title: "Changed but cancelled" });
    await d.cancelEditWithEscape();
    assert.equal(await d.isEditing(), false);
    assert.equal(await d.getItem("taskflow:v2"), raw);
  });

  it("delete: No keeps the task, Yes removes it, both persist", async (t) => {
    const d = await app(t, { storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "A" }), mkTask({ id: "2", title: "B" })]) } });
    await d.deleteTask("A", { confirm: false });
    await d.reload();
    assert.deepEqual((await d.titles()).sort(), ["A", "B"]);
    await d.deleteTask("A", { confirm: true });
    await d.reload();
    assert.deepEqual(await d.titles(), ["B"]);
    assert.deepEqual((await d.v2()).tasks.map((x) => x.id), ["2"]);
  });

  it("sort order persists, never reorders stored tasks, and is correct", async (t) => {
    const tasks = [
      mkTask({ id: "1", title: "late", dueDate: "2099-12-20", priority: "Low" }),
      mkTask({ id: "2", title: "soon", dueDate: "2026-12-08", priority: "High" }),
      mkTask({ id: "3", title: "undated", dueDate: null, priority: "Medium" }),
      mkTask({ id: "4", title: "later", dueDate: "2100-01-01", priority: "High" }),
    ];
    const d = await app(t, { storage: { "taskflow:v2": v2Raw(tasks) } });
    await d.sortBy("dueAsc");
    assert.deepEqual(await d.titles(), ["soon", "late", "later", "undated"]);
    await d.sortBy("dueDesc");
    assert.deepEqual(await d.titles(), ["later", "late", "soon", "undated"]);
    await d.sortBy("priorityDesc");
    assert.deepEqual(await d.titles(), ["soon", "later", "undated", "late"]);
    await d.sortBy("priorityAsc");
    assert.deepEqual(await d.titles(), ["late", "undated", "soon", "later"]);
    await d.sortBy("dueAsc");
    await d.reload();
    assert.deepEqual(await d.titles(), ["soon", "late", "later", "undated"], "sort preference persists");
    const v2 = await d.v2();
    assert.equal(v2.prefs.sort, "dueAsc");
    assert.deepEqual(v2.tasks.map((x) => x.id), ["1", "2", "3", "4"], "stored order untouched");
  });

  it("search matches title and description, case-insensitively, and is not persisted", async (t) => {
    const d = await app(t, {
      storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "Buy milk" }), mkTask({ id: "2", title: "Gym", description: "leg day" })]) },
      trackWrites: true,
    });
    await d.search("MILK");
    assert.deepEqual(await d.titles(), ["Buy milk"]);
    await d.search("leg");
    assert.deepEqual(await d.titles(), ["Gym"]);
    await d.search("zzz");
    assert.deepEqual(await d.titles(), []);
    assert.equal(await d.tasksPanelVisible(), true, "search box stays when nothing matches");
    await d.search("");
    assert.equal((await d.titles()).length, 2);
    assert.deepEqual(await d.writes(), []);
  });

  it("many reload cycles never mutate stored tasks", async (t) => {
    const raw = v2Raw([mkTask({ id: "1", title: "A", description: "d" })]);
    const d = await app(t, { storage: { "taskflow:v2": raw } });
    for (let i = 0; i < 4; i++) await d.reload();
    assert.equal(await d.getItem("taskflow:v2"), raw);
  });
});
