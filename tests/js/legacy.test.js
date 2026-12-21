import test from "node:test";
import assert from "node:assert/strict";
import { migrateLegacyTasks, parseLegacyCreated } from "../../assets/js/core/legacy.js";

const NOW = new Date("2026-12-07T10:00:00Z");

test("migrates the exact shape written by the old app", () => {
  const { tasks, warnings } = migrateLegacyTasks([
    { text: "Pay rent", completed: false, createdAt: "Created: 25/11/2026, 10:15:00 am", dueDate: "Due Date: 2026-12-10", priority: "High", description: "Description: landlord" },
  ], NOW);
  assert.equal(tasks.length, 1);
  const t = tasks[0];
  assert.equal(t.title, "Pay rent");
  assert.equal(t.description, "landlord");
  assert.equal(t.dueDate, "2026-12-10");
  assert.equal(t.priority, "High");
  assert.equal(t.status, "todo");
  assert.ok(t.id);
  assert.deepEqual(warnings, []);
  assert.equal(new Date(t.createdAt).getDate(), 25);
});

test("strips repeated label prefixes and stray whitespace the old reload bug produced", () => {
  const { tasks } = migrateLegacyTasks([
    { text: "  X  ", createdAt: "Created:   1/1/2026", dueDate: "Due Date:  2026-12-10", priority: "Low", description: "Description:  Description:  hi" },
  ], NOW);
  assert.equal(tasks[0].description, "hi");
  assert.equal(tasks[0].dueDate, "2026-12-10");
});

test("keeps tasks with unparseable data instead of dropping them, and warns", () => {
  const { tasks, warnings } = migrateLegacyTasks([
    { text: "Voice task", createdAt: "Created: 3/4/2026, 1:00:00 PM", dueDate: "Due Date: tomorrow", priority: "urgent", description: "" },
  ], NOW);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].dueDate, null);
  assert.equal(tasks[0].priority, "Medium");
  assert.equal(tasks[0].createdAt, NOW.toISOString(), "ambiguous creation time falls back to migration time");
  assert.ok(warnings.length >= 2);
  assert.ok(tasks[0].legacy.notes.dueDate);
});

test("skips entries without a title, tolerates garbage", () => {
  const { tasks, warnings } = migrateLegacyTasks([null, 5, { text: "" }, { text: "ok", dueDate: "Due Date: 2026-12-10", priority: "Low" }], NOW);
  assert.equal(tasks.length, 1);
  assert.equal(warnings.filter((w) => w.includes("skipped")).length, 3);
});

test("non-array legacy data yields nothing and a warning", () => {
  assert.equal(migrateLegacyTasks({ a: 1 }, NOW).tasks.length, 0);
});

test("parseLegacyCreated: unambiguous day/month only", () => {
  assert.ok(parseLegacyCreated("Created: 13/2/2026, 3:00:00 PM")); // day first
  assert.ok(parseLegacyCreated("Created: 2/13/2026, 3:00:00 PM")); // month first
  assert.equal(parseLegacyCreated("Created: 3/4/2026, 3:00:00 PM"), null);
  assert.equal(parseLegacyCreated(""), null);
});
