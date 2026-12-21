import test from "node:test";
import assert from "node:assert/strict";
import {
  ERR_DUPLICATE, createTask, findDuplicate, searchTasks, setCompleted, sortTasks, updateTask, validateTaskInput,
} from "../../assets/js/core/tasks.js";

const TODAY = "2026-12-07";
const mk = (over = {}) => ({ ...createTask({ title: "A", priority: "Medium", dueDate: "2026-12-10" }), ...over });
const ok = (input, opts = {}) => validateTaskInput(input, { today: TODAY, ...opts });

test("valid input passes and is cleaned", () => {
  const r = ok({ title: "  Buy   milk ", description: " 2L ", priority: "High", dueDate: "2026-12-07" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { title: "Buy milk", description: "2L", priority: "High", dueDate: "2026-12-07" });
});

test("title, due date required on create", () => {
  assert.equal(ok({ title: "  ", dueDate: "2026-12-10" }).ok, false);
  assert.equal(ok({ title: "x", dueDate: "" }).ok, false);
});

test("past due date rejected on create; today accepted", () => {
  assert.equal(ok({ title: "x", dueDate: "2026-12-06" }).ok, false);
  assert.equal(ok({ title: "x", dueDate: "2026-12-07" }).ok, true);
});

test("impossible / malformed dates rejected", () => {
  assert.equal(ok({ title: "x", dueDate: "2026-02-31" }).ok, false);
  assert.equal(ok({ title: "x", dueDate: "12/10/2026" }).ok, false);
});

test("missing priority defaults to Medium; unknown priority rejected", () => {
  assert.equal(ok({ title: "x", dueDate: "2026-12-10" }).value.priority, "Medium");
  assert.equal(ok({ title: "x", dueDate: "2026-12-10", priority: "Urgent" }).ok, false);
});

test("length limits", () => {
  assert.equal(ok({ title: "x".repeat(201), dueDate: "2026-12-10" }).ok, false);
  assert.equal(ok({ title: "x", description: "d".repeat(2001), dueDate: "2026-12-10" }).ok, false);
});

test("REGRESSION: duplicates detected whether or not a description exists, case/space-insensitive", () => {
  const tasks = [mk({ title: "Pay rent" }), mk({ title: "Call Bob", description: "about the car" })];
  assert.ok(findDuplicate(tasks, "  pay   RENT "));
  assert.ok(findDuplicate(tasks, "call bob"));
  assert.equal(findDuplicate(tasks, "Something else"), null);
  const r = ok({ title: "PAY RENT", dueDate: "2026-12-10" }, { tasks });
  assert.equal(r.ok, false);
  assert.ok(r.errors.includes(ERR_DUPLICATE));
});

test("editing a task does not flag itself as duplicate, but flags another", () => {
  const a = mk({ title: "A" }), b = mk({ title: "B" });
  assert.equal(ok({ title: "A", dueDate: "2026-12-10" }, { tasks: [a, b], existing: a }).ok, true);
  assert.equal(ok({ title: "b", dueDate: "2026-12-10" }, { tasks: [a, b], existing: a }).ok, false);
});

test("REGRESSION: overdue task can be edited when its date is unchanged, not when changed to another past date", () => {
  const overdue = mk({ title: "Old", dueDate: "2026-12-01" });
  assert.equal(ok({ title: "Old renamed", dueDate: "2026-12-01" }, { tasks: [overdue], existing: overdue }).ok, true);
  assert.equal(ok({ title: "Old", dueDate: "2026-12-02" }, { tasks: [overdue], existing: overdue }).ok, false);
  assert.equal(ok({ title: "Old", dueDate: "2026-12-09" }, { tasks: [overdue], existing: overdue }).ok, true);
});

test("undated (unmigratable) task can be edited without inventing a date", () => {
  const undated = mk({ title: "U", dueDate: null });
  assert.equal(ok({ title: "U2", dueDate: "" }, { tasks: [undated], existing: undated }).ok, true);
});

test("edit keeps existing priority when none supplied", () => {
  const t = mk({ priority: "Low" });
  assert.equal(ok({ title: "A", dueDate: "2026-12-10" }, { tasks: [t], existing: t }).value.priority, "Low");
});

test("createTask / updateTask / setCompleted", () => {
  const t = createTask({ title: "T", description: "d", priority: "High", dueDate: "2026-12-10" }, new Date("2026-12-07T10:00:00Z"));
  assert.equal(t.status, "todo");
  assert.equal(t.createdAt, "2026-12-07T10:00:00.000Z");
  const done = setCompleted(t, true, new Date("2026-12-08T10:00:00Z"));
  assert.equal(done.status, "completed");
  assert.equal(done.completedAt, "2026-12-08T10:00:00.000Z");
  assert.equal(t.status, "todo", "original not mutated");
  const back = setCompleted(done, false);
  assert.equal(back.status, "todo");
  assert.equal(back.completedAt, null);
  assert.equal(updateTask(t, { title: "T2" }).title, "T2");
});

test("REGRESSION: sort by due date works (old code produced Invalid Date)", () => {
  const a = mk({ title: "a", dueDate: "2026-12-20" });
  const b = mk({ title: "b", dueDate: "2026-12-08" });
  const c = mk({ title: "c", dueDate: null });
  const d = mk({ title: "d", dueDate: "2027-01-01" });
  assert.deepEqual(sortTasks([a, b, c, d], "dueAsc").map((t) => t.title), ["b", "a", "d", "c"]);
  assert.deepEqual(sortTasks([a, b, c, d], "dueDesc").map((t) => t.title), ["d", "a", "b", "c"]);
});

test("sort by priority is stable and non-mutating", () => {
  const list = [mk({ title: "l1", priority: "Low" }), mk({ title: "h1", priority: "High" }), mk({ title: "m", priority: "Medium" }), mk({ title: "h2", priority: "High" })];
  const copy = [...list];
  assert.deepEqual(sortTasks(list, "priorityDesc").map((t) => t.title), ["h1", "h2", "m", "l1"]);
  assert.deepEqual(sortTasks(list, "priorityAsc").map((t) => t.title), ["l1", "m", "h1", "h2"]);
  assert.deepEqual(list, copy);
  assert.deepEqual(sortTasks(list, "manual"), list);
});

test("search matches title and description, case-insensitively", () => {
  const list = [mk({ title: "Buy milk" }), mk({ title: "Gym", description: "leg day" })];
  assert.equal(searchTasks(list, "MILK").length, 1);
  assert.equal(searchTasks(list, "leg").length, 1);
  assert.equal(searchTasks(list, "").length, 2);
});
