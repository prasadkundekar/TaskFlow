import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LEGACY_TASKS, LEGACY_WITH_WARNINGS, legacyRaw, mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();

describe("legacy -> v2 migration", () => {
  it("migrates every old task and shows descriptions", async (t) => {
    const d = await app(t, { storage: { tasks: legacyRaw() } });
    assert.deepEqual((await d.titles()).sort(), ["Buy milk", "Gym", "Pay rent"]);
    assert.match(await d.cardText("Pay rent"), /Description: landlord/);
    assert.match(await d.cardText("Buy milk"), /Description: 2 litres/, "repeated label prefix stripped");
    assert.match(await d.cardText("Buy milk"), /Due Date: 2099-01-20/);
    // "Buy milk" has an ambiguous creation date (3/4/2026), so the notice is a warning.
    assert.match(await d.waitForToast(/Migrated 3 task/, "error"), /creation time/);
  });

  it("clean legacy data shows a plain success notice (no warning)", async (t) => {
    const clean = JSON.stringify(LEGACY_TASKS.slice(0, 2));
    const d = await app(t, { storage: { tasks: clean } });
    assert.match(await d.waitForToast(/Migrated 2 task/, "success"), /backup/);
    assert.equal((await d.toast()).error, "");
  });

  it("never modifies the old key, keeps a verbatim backup, writes v2", async (t) => {
    const raw = legacyRaw();
    const d = await app(t, { storage: { tasks: raw }, trackWrites: true });
    assert.equal(await d.getItem("tasks"), raw, "legacy key byte-identical");
    assert.equal(await d.getItem("taskflow:legacy-backup"), raw, "backup verbatim");
    const v2 = await d.v2();
    assert.equal(v2.version, 2);
    assert.equal(v2.tasks.length, LEGACY_TASKS.length);
    const writes = await d.writes();
    assert.deepEqual(
      [...new Set(writes.map((w) => `${w.op}:${w.key}`))].sort(),
      ["set:taskflow:legacy-backup", "set:taskflow:v2"],
      "migration writes exactly the backup and v2 keys, nothing else, never touches `tasks`"
    );
  });

  it("migrated tasks have the full v2 shape with preserved values", async (t) => {
    const d = await app(t, { storage: { tasks: legacyRaw() } });
    const rent = (await d.v2()).tasks.find((x) => x.title === "Pay rent");
    assert.match(rent.id, /^[0-9a-f-]{36}$/);
    assert.equal(rent.description, "landlord");
    assert.equal(rent.priority, "High");
    assert.equal(rent.dueDate, "2099-12-10");
    assert.equal(rent.status, "todo");
    assert.equal(rent.completedAt, null);
    assert.equal(new Date(rent.createdAt).getUTCDate(), 25, "unambiguous dd/mm creation date parsed");
  });

  it("is idempotent: reloads never re-migrate or rewrite data", async (t) => {
    const d = await app(t, { storage: { tasks: legacyRaw() } });
    const first = await d.getItem("taskflow:v2");
    await d.reload();
    await d.reload();
    assert.equal(await d.getItem("taskflow:v2"), first, "v2 document byte-identical after reloads");
    assert.equal((await d.toast()).success, "", "migration notice is shown once");
    assert.equal((await d.titles()).length, 3);
  });

  it("keeps tasks whose data cannot be understood, and warns", async (t) => {
    const d = await app(t, { storage: { tasks: JSON.stringify(LEGACY_WITH_WARNINGS) } });
    assert.deepEqual((await d.titles()).sort(), ["Normal", "Voice task"]);
    const task = (await d.v2()).tasks.find((x) => x.title === "Voice task");
    assert.equal(task.dueDate, null);
    assert.equal(task.priority, "Medium");
    assert.ok(task.legacy.notes.dueDate, "provenance note kept");
    assert.match((await d.toast()).error, /Migrated 2/, "warnings surface as a warning toast");
  });

  it("unreadable legacy data is left untouched and nothing is written to v2", async (t) => {
    const d = await app(t, { storage: { tasks: "garbage{" } });
    assert.equal(await d.getItem("tasks"), "garbage{");
    assert.equal(await d.getItem("taskflow:v2"), null);
    assert.match((await d.toast()).error, /could not be read/i);
    assert.deepEqual(await d.titles(), []);
  });

  it("existing v2 data wins over a legacy key (no double migration)", async (t) => {
    const raw = v2Raw([mkTask({ id: "a", title: "Already v2" })]);
    const d = await app(t, { storage: { "taskflow:v2": raw, tasks: legacyRaw() } });
    assert.deepEqual(await d.titles(), ["Already v2"]);
    assert.equal(await d.getItem("taskflow:v2"), raw);
  });

  it("old theme key is honoured after migration", async (t) => {
    const d = await app(t, { storage: { tasks: legacyRaw(), "dark-mode": "enabled" } });
    assert.equal(await d.isDark(), true);
  });
});
