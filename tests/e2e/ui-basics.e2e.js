import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DATES } from "./harness.js";
import { legacyRaw, mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();

describe("theme", () => {
  it("follows the OS when nothing is saved", async (t) => {
    assert.equal(await (await app(t, { colorScheme: "dark" })).isDark(), true);
    assert.equal(await (await app(t, { colorScheme: "light" })).isDark(), false);
  });

  it("explicit choice persists across reloads and overrides the OS", async (t) => {
    const d = await app(t, { colorScheme: "light" });
    await d.toggleTheme();
    assert.equal(await d.isDark(), true);
    assert.equal(await d.getItem("taskflow:theme"), "dark");
    await d.reload();
    assert.equal(await d.isDark(), true);
    await d.toggleTheme();
    await d.reload();
    assert.equal(await d.isDark(), false);
    assert.equal(await d.getItem("taskflow:theme"), "light");
  });

  it("saved theme wins over the OS", async (t) => {
    const d = await app(t, { colorScheme: "dark", storage: { "taskflow:theme": "light" } });
    assert.equal(await d.isDark(), false);
  });

  it("theme survives Clear All (old code wiped all of localStorage)", async (t) => {
    const d = await app(t, { storage: { "taskflow:theme": "dark", "taskflow:v2": v2Raw([mkTask({ id: "1", title: "A" })]) } });
    await d.clearAll();
    assert.equal(await d.getItem("taskflow:theme"), "dark");
    assert.equal(await d.isDark(), true);
  });
});

describe("clear all", () => {
  it("removes tasks only: legacy key and its backup are preserved", async (t) => {
    const raw = legacyRaw();
    const d = await app(t, { storage: { tasks: raw } });
    await d.clearAll();
    assert.deepEqual(await d.titles(), []);
    assert.equal(await d.tasksPanelVisible(), false);
    assert.deepEqual((await d.v2()).tasks, []);
    assert.equal(await d.getItem("tasks"), raw);
    assert.equal(await d.getItem("taskflow:legacy-backup"), raw);
  });

  it("No keeps everything", async (t) => {
    const raw = v2Raw([mkTask({ id: "1", title: "A" })]);
    const d = await app(t, { storage: { "taskflow:v2": raw } });
    await d.clearAll({ confirm: false });
    assert.deepEqual(await d.titles(), ["A"]);
    assert.equal(await d.getItem("taskflow:v2"), raw);
  });

  it("repeated dialogs never stack handlers (old code leaked one per click)", async (t) => {
    const d = await app(t);
    await d.addTask({ title: "One", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    await d.clearAll({ confirm: false });
    await d.clearAll({ confirm: false });
    await d.clearAll({ confirm: true });
    assert.deepEqual(await d.titles(), []);
    await d.addTask({ title: "Two", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    await d.clearAll({ confirm: false });
    assert.deepEqual(await d.titles(), ["Two"], "a stale 'yes' handler must not delete after 'No'");
  });
});

describe("form behaviour", () => {
  it("Add button is disabled until a title is typed", async (t) => {
    const d = await app(t);
    assert.equal(await d.page.isDisabled("#submitBtn"), true);
    await d.page.fill("#item", "x");
    assert.equal(await d.page.isDisabled("#submitBtn"), false);
    await d.page.fill("#item", "  ");
    assert.equal(await d.page.isDisabled("#submitBtn"), true);
  });

  it("form clears after a successful add", async (t) => {
    const d = await app(t);
    await d.addTask({ title: "Clear me", description: "desc", priority: "High", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    assert.deepEqual(await d.formValues(), { title: "", description: "", priority: "", due: "" });
  });

  it("task list panel is hidden with no tasks and shown with tasks", async (t) => {
    const d = await app(t);
    assert.equal(await d.tasksPanelVisible(), false);
    await d.addTask({ title: "A", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    assert.equal(await d.tasksPanelVisible(), true);
  });

  it("overdue open tasks are flagged; completed ones are not", async (t) => {
    const d = await app(t, {
      storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "Late", dueDate: DATES.past }), mkTask({ id: "2", title: "Done late", dueDate: DATES.past, status: "completed", completedAt: "2026-12-02T00:00:00.000Z" })]) },
    });
    assert.match(await d.cardText("Late"), /overdue/i);
    assert.doesNotMatch(await d.cardText("Done late"), /overdue/i);
  });
});
