import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DATES } from "./harness.js";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();

describe("date handling (clock fixed to 15:20 IST, 2026-12-07)", () => {
  it("a task due today is accepted (old code rejected it in IST)", async (t) => {
    const d = await app(t);
    await d.addTask({ title: "Due today", priority: "Medium", due: DATES.today });
    await d.waitForToast(/added/i, "success");
    assert.deepEqual(await d.titles(), ["Due today"]);
  });

  it("yesterday is rejected and nothing is stored", async (t) => {
    const d = await app(t);
    await d.addTask({ title: "Too late", due: DATES.yesterday });
    assert.match(await d.waitForToast(/already passed/i, "error"), /already passed/i);
    assert.deepEqual(await d.titles(), []);
    assert.equal(await d.getItem("taskflow:v2"), null);
  });

  it("local midnight rollover: at 00:05 IST on Dec 8, Dec 7 is past and Dec 8 is today", async (t) => {
    const d = await app(t, { now: new Date("2026-12-07T18:35:00Z") });
    await d.addTask({ title: "Yesterday task", due: "2026-12-07" });
    await d.waitForToast(/already passed/i, "error");
    await d.addTask({ title: "Today task", due: "2026-12-08" });
    await d.waitForToast(/added/i, "success");
    assert.deepEqual(await d.titles(), ["Today task"]);
  });

  it("due date is required on add", async (t) => {
    const d = await app(t);
    await d.addTask({ title: "No date", due: "" });
    await d.waitForToast(/due date/i, "error");
    assert.deepEqual(await d.titles(), []);
  });

  it("overdue task: title editable with date unchanged; moving to another past date is rejected", async (t) => {
    const d = await app(t, { storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "Overdue", dueDate: DATES.past })]) } });
    assert.match(await d.cardText("Overdue"), /overdue/i);
    await d.startEdit("Overdue");
    await d.saveEdit({ title: "Overdue renamed" });
    await d.waitForToast(/edited/i, "success");
    await d.startEdit("Overdue renamed");
    await d.saveEdit({ due: "2026-12-02" });
    await d.waitForToast(/already passed/i, "error");
    assert.equal((await d.v2()).tasks[0].dueDate, DATES.past, "date unchanged after rejected edit");
  });
});

describe("duplicate detection", () => {
  it("detects duplicates case/space-insensitively, with or without description", async (t) => {
    const d = await app(t, {
      storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "Gym" }), mkTask({ id: "2", title: "Call Bob", description: "about the car" })]) },
    });
    for (const dup of ["gym", "  GYM ", "call   bob"]) {
      await d.addTask({ title: dup, due: DATES.future });
      assert.equal(await d.duplicateDialogVisible(), true, `duplicate "${dup}"`);
      await d.dismissDuplicateDialog();
    }
    assert.equal((await d.v2()).tasks.length, 2);
  });

  it("editing a task does not flag itself, but flags another", async (t) => {
    const d = await app(t, { storage: { "taskflow:v2": v2Raw([mkTask({ id: "1", title: "A" }), mkTask({ id: "2", title: "B" })]) } });
    await d.startEdit("A");
    await d.saveEdit({ description: "same title, new text" });
    await d.waitForToast(/edited/i, "success");
    await d.startEdit("A");
    await d.saveEdit({ title: "b" });
    assert.equal(await d.duplicateDialogVisible(), true);
    await d.dismissDuplicateDialog();
    assert.deepEqual((await d.v2()).tasks.map((x) => x.title), ["A", "B"]);
  });

  it("empty title is rejected", async (t) => {
    const d = await app(t);
    await d.fillForm({ title: "   ", due: DATES.future });
    await d.page.evaluate(() => document.getElementById("addForm").requestSubmit());
    await d.waitForToast(/title/i, "error");
    assert.deepEqual(await d.titles(), []);
  });
});

describe("output safety", () => {
  it("HTML in a title or description is rendered as text, never executed", async (t) => {
    const d = await app(t);
    const evil = "<img src=x onerror=window.__pwn=1>";
    await d.addTask({ title: evil, description: "<script>window.__pwn=2</script>", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    await d.reload();
    assert.equal(await d.page.evaluate(() => window.__pwn), undefined);
    assert.deepEqual(await d.titles(), [evil]);
    assert.equal(await d.page.locator("#taskList img, #taskList script").count(), 0);
  });
});
