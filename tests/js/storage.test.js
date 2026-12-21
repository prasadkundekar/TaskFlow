import test from "node:test";
import assert from "node:assert/strict";
import { FakeStorage } from "./helpers.js";
import { KEYS, loadState, loadTheme, saveState } from "../../assets/js/core/storage.js";
import { createTask, setCompleted } from "../../assets/js/core/tasks.js";

const LEGACY = JSON.stringify([
  { text: "Pay rent", completed: false, createdAt: "Created: 25/11/2026, 10:15:00 am", dueDate: "Due Date: 2026-12-10", priority: "High", description: "Description: landlord" },
  { text: "Gym", completed: false, createdAt: "Created: 26/11/2026, 7:00:00 am", dueDate: "Due Date: 2026-12-11", priority: "Low", description: "" },
]);

test("first run: empty state, nothing written", () => {
  const s = new FakeStorage();
  const r = loadState(s);
  assert.deepEqual(r.state.tasks, []);
  assert.equal(s.keys().length, 0);
});

test("migrates legacy data, keeps the original key and a verbatim backup", () => {
  const s = new FakeStorage({ tasks: LEGACY });
  const r = loadState(s);
  assert.equal(r.state.tasks.length, 2);
  assert.equal(s.getItem(KEYS.legacy), LEGACY, "legacy key untouched");
  assert.equal(s.getItem(KEYS.legacyBackup), LEGACY, "backup is verbatim");
  assert.ok(s.getItem(KEYS.v2));
  assert.equal(r.notices[0].level, "info");
  assert.match(r.notices[0].text, /Migrated 2/);
});

test("migration runs once: later loads use v2 even if legacy key changes", () => {
  const s = new FakeStorage({ tasks: LEGACY });
  const first = loadState(s);
  s.setItem(KEYS.legacy, "[]");
  const second = loadState(s);
  assert.deepEqual(second.state.tasks.map((t) => t.id), first.state.tasks.map((t) => t.id));
  assert.equal(second.notices.length, 0);
});

test("REGRESSION: description and completed state survive save -> load", () => {
  const s = new FakeStorage();
  let t = createTask({ title: "T", description: "details here", priority: "High", dueDate: "2026-12-10" });
  t = setCompleted(t, true);
  assert.equal(saveState(s, { version: 2, tasks: [t], prefs: { sort: "dueAsc" } }).ok, true);
  const back = loadState(s).state;
  assert.equal(back.tasks[0].description, "details here");
  assert.equal(back.tasks[0].status, "completed");
  assert.equal(back.prefs.sort, "dueAsc");
});

test("reload cycles never mutate or lose data (old code grew whitespace / erased descriptions)", () => {
  const s = new FakeStorage({ tasks: LEGACY });
  const a = loadState(s).state;
  saveState(s, a);
  const b = loadState(s).state;
  saveState(s, b);
  const c = loadState(s).state;
  assert.deepEqual(c.tasks, a.tasks);
  assert.equal(c.tasks[0].description, "landlord");
});

test("corrupt v2 payload is preserved, app starts empty and says so", () => {
  const s = new FakeStorage({ [KEYS.v2]: "{not json" });
  const r = loadState(s, new Date(1000));
  assert.deepEqual(r.state.tasks, []);
  assert.equal(s.getItem(`${KEYS.corruptPrefix}1000`), "{not json");
  assert.equal(r.notices[0].level, "error");
});

test("corrupt legacy payload is left untouched and not overwritten", () => {
  const s = new FakeStorage({ tasks: "garbage" });
  const r = loadState(s);
  assert.equal(r.state.tasks.length, 0);
  assert.equal(s.getItem(KEYS.legacy), "garbage");
  assert.equal(s.getItem(KEYS.v2), null);
  assert.equal(r.notices[0].level, "error");
});

test("newer schema version loads read-only", () => {
  const s = new FakeStorage({ [KEYS.v2]: JSON.stringify({ version: 99, tasks: [{ title: "x" }] }) });
  const r = loadState(s);
  assert.equal(r.readOnly, true);
  assert.equal(r.state.tasks.length, 1);
});

test("invalid stored tasks are dropped with a warning, valid ones kept", () => {
  const s = new FakeStorage({ [KEYS.v2]: JSON.stringify({ version: 2, tasks: [{ title: "good", priority: "low" }, { nope: 1 }] }) });
  const r = loadState(s);
  assert.equal(r.state.tasks.length, 1);
  assert.equal(r.state.tasks[0].priority, "Low");
  assert.equal(r.notices[0].level, "warn");
});

test("save failure (quota) is reported, not thrown", () => {
  const s = new FakeStorage({}, { failWrites: true });
  assert.equal(saveState(s, { version: 2, tasks: [], prefs: {} }).ok, false);
});

test("theme: new key, legacy 'enabled' honoured, junk ignored", () => {
  assert.equal(loadTheme(new FakeStorage({ [KEYS.theme]: "light" })), "light");
  assert.equal(loadTheme(new FakeStorage({ "dark-mode": "enabled" })), "dark");
  assert.equal(loadTheme(new FakeStorage({ "dark-mode": "null" })), null);
  assert.equal(loadTheme(new FakeStorage()), null);
});
