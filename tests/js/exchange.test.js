import test from "node:test";
import assert from "node:assert/strict";
import { exportFilename, mergeImported, parseImport, serializeExport } from "../../assets/js/core/exchange.js";
import { createTask } from "../../assets/js/core/tasks.js";

const mk = (title, extra = {}) => createTask({ title, priority: "Medium", dueDate: "2026-12-10", ...extra });

test("export -> import round-trips exactly", () => {
  const tasks = [mk("A", { description: "d" }), mk("B", { priority: "High" })];
  const r = parseImport(serializeExport(tasks));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.tasks, tasks);
});

test("imports the raw legacy array too", () => {
  const legacy = JSON.stringify([{ text: "Old", createdAt: "Created: 25/11/2026, 10:00:00 am", dueDate: "Due Date: 2026-12-10", priority: "Low", description: "" }]);
  const r = parseImport(legacy);
  assert.equal(r.tasks.length, 1);
  assert.equal(r.tasks[0].title, "Old");
});

test("rejects bad input without throwing", () => {
  for (const bad of ["", "   ", "{oops", "[1,2", '{"hello":1}', '{"app":"taskflow","schemaVersion":99,"tasks":[]}', '{"app":"taskflow","schemaVersion":2}']) {
    const r = parseImport(bad);
    assert.equal(r.tasks.length, 0, bad);
    assert.ok(r.errors.length, bad);
  }
});

test("per-task validation: invalid entries are reported, valid ones kept", () => {
  const good = mk("Good");
  const text = JSON.stringify({
    app: "taskflow", schemaVersion: 2,
    tasks: [good, { title: "" }, { title: "x".repeat(500) }, { title: "bad prio", priority: "Urgent" }, "str"],
  });
  const r = parseImport(text);
  assert.equal(r.tasks.length, 1);
  assert.equal(r.errors.length, 4);
});

test("size limits", () => {
  const many = JSON.stringify({ app: "taskflow", schemaVersion: 2, tasks: Array.from({ length: 5001 }, (_, i) => ({ title: `t${i}` })) });
  assert.match(parseImport(many).errors[0], /Too many/);
});

test("merge never overwrites: skips same id or same title", () => {
  const a = mk("Keep");
  const existing = [a];
  const incoming = [{ ...a, title: "Changed title, same id" }, mk("keep"), mk("New one")];
  const { merged, added, skipped } = mergeImported(existing, incoming);
  assert.equal(added, 1);
  assert.equal(skipped, 2);
  assert.equal(merged[0].title, "Keep");
});

test("exportFilename", () => {
  assert.equal(exportFilename(new Date("2026-12-07T10:00:00Z")), "taskflow-export-2026-12-07.json");
});
