import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DATES } from "./harness.js";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();

describe("storage write discipline", () => {
  it("loading, reloading and browsing existing v2 data performs ZERO storage writes", async (t) => {
    const raw = v2Raw([mkTask({ id: "1", title: "A" }), mkTask({ id: "2", title: "B", status: "completed", completedAt: "2026-12-01T00:00:00.000Z" })]);
    const d = await app(t, { storage: { "taskflow:v2": raw }, trackWrites: true });
    await d.reload();
    await d.search("a");
    await d.search("");
    await d.openSortControl();
    await d.page.keyboard.press("Escape");
    for (const route of ["dashboard", "my-day", "upcoming", "completed", "all"]) await d.navigate(route);
    assert.deepEqual(await d.writes(), []);
    assert.equal(await d.getItem("taskflow:v2"), raw, "bytes identical");
  });

  it("a first visit with no data writes nothing", async (t) => {
    const d = await app(t, { trackWrites: true });
    await d.reload();
    assert.deepEqual(await d.writes(), []);
    assert.deepEqual(await d.keys(), []);
  });

  it("each user action writes only the v2 key", async (t) => {
    const d = await app(t, { storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "A" })]) }, trackWrites: true });
    await d.addTask({ title: "B", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    await d.toggleComplete("A");
    await d.sortBy("dueAsc");
    await d.deleteTask("B");
    const keys = new Set((await d.writes()).map((w) => `${w.op}:${w.key}`));
    assert.deepEqual([...keys], ["set:taskflow:v2"]);
  });

  it("theme toggle writes only the theme key", async (t) => {
    const raw = v2Raw([mkTask({ id: "1", title: "A" })]);
    const d = await app(t, { storage: { "taskflow:v2": raw }, trackWrites: true });
    await d.toggleTheme();
    assert.deepEqual([...new Set((await d.writes()).map((w) => `${w.op}:${w.key}`))], ["set:taskflow:theme"]);
    assert.equal(await d.getItem("taskflow:v2"), raw);
  });
});

describe("failure handling", () => {
  it("storage full/blocked: add is refused with a message, UI and stored data unchanged", async (t) => {
    const raw = v2Raw([mkTask({ id: "1", title: "Existing" })]);
    const d = await app(t, { storage: { "taskflow:v2": raw }, failWritesFor: "^taskflow:v2$" });
    await d.addTask({ title: "Will not save", due: DATES.future });
    await d.waitForToast(/Could not save/i, "error");
    assert.deepEqual(await d.titles(), ["Existing"], "UI does not show an unsaved task");
    assert.equal(await d.getItem("taskflow:v2"), raw);
  });

  it("storage full: completing a task reverts the checkbox", async (t) => {
    const d = await app(t, { storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "A" })]) }, failWritesFor: "^taskflow:v2$" });
    await d.toggleComplete("A");
    await d.waitForToast(/Could not save/i, "error");
    assert.equal(await d.isCompleted("A"), false);
  });

  it("storage full during migration: tasks still shown, user warned, legacy data intact", async (t) => {
    const legacy = JSON.stringify([{ text: "Old", createdAt: "Created: 25/11/2026, 10:00:00 am", dueDate: "Due Date: 2099-01-01", priority: "Low", description: "" }]);
    const d = await app(t, { storage: { tasks: legacy }, failWritesFor: "^taskflow:" });
    assert.deepEqual(await d.titles(), ["Old"]);
    assert.match((await d.toast()).error, /could not be saved/i);
    assert.equal(await d.getItem("tasks"), legacy);
  });

  it("corrupt v2 payload: app starts, raw copy preserved, error shown, later writes allowed", async (t) => {
    const d = await app(t, { storage: { "taskflow:v2": "{broken json" } });
    assert.match((await d.toast()).error, /unreadable/i);
    assert.deepEqual(await d.titles(), []);
    const corruptKey = (await d.keys()).find((k) => k.startsWith("taskflow:corrupt:"));
    assert.ok(corruptKey, "corrupt copy stored");
    assert.equal(await d.getItem(corruptKey), "{broken json");
    await d.addTask({ title: "Fresh start", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    assert.equal((await d.v2()).tasks.length, 1);
    assert.equal(await d.getItem(corruptKey), "{broken json", "backup survives subsequent saves");
  });

  it("data from a newer app version is read-only: shown, never overwritten", async (t) => {
    const raw = JSON.stringify({ version: 99, tasks: [{ title: "From the future", priority: "High" }], extra: "kept" });
    const d = await app(t, { storage: { "taskflow:v2": raw } });
    assert.match((await d.toast()).error, /newer version/i);
    assert.deepEqual(await d.titles(), ["From the future"]);
    await d.addTask({ title: "Attempt", due: DATES.future });
    await d.waitForToast(/read-only/i, "error");
    await d.toggleComplete("From the future");
    await d.settle();
    assert.equal(await d.getItem("taskflow:v2"), raw, "newer-format data byte-identical");
  });

  it("invalid stored tasks are dropped from view with a warning; valid ones kept", async (t) => {
    const raw = JSON.stringify({ version: 2, tasks: [{ id: "1", title: "Good", priority: "low" }, { nope: true }, 42], prefs: { sort: "manual" } });
    const d = await app(t, { storage: { "taskflow:v2": raw } });
    assert.deepEqual(await d.titles(), ["Good"]);
    assert.match((await d.toast()).error, /2 stored task/i);
  });
});
