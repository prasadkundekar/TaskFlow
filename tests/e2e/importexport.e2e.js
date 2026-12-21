import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DATES } from "./harness.js";
import { legacyRaw, mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();

const SEED = [
  mkTask({ id: "a", title: "Alpha", description: "first", priority: "High", dueDate: DATES.future }),
  mkTask({ id: "b", title: "Beta", priority: "Low", dueDate: "2099-02-02", status: "completed", completedAt: "2026-12-01T00:00:00.000Z" }),
  mkTask({ id: "c", title: "Gamma", dueDate: null }),
];

describe("export", () => {
  it("downloads a valid, complete TaskFlow JSON file", async (t) => {
    const d = await app(t, { storage: { "taskflow:v2": v2Raw(SEED) } });
    const { filename, json } = await d.exportJson();
    assert.equal(filename, "taskflow-export-2026-12-07.json");
    assert.equal(json.app, "taskflow");
    assert.equal(json.schemaVersion, 2);
    assert.equal(json.tasks.length, 3);
    assert.deepEqual(json.tasks.map((x) => x.id), ["a", "b", "c"]);
    assert.equal(json.tasks[1].status, "completed");
    assert.equal(json.tasks[2].dueDate, null);
  });

  it("exporting does not change stored data", async (t) => {
    const raw = v2Raw(SEED);
    const d = await app(t, { storage: { "taskflow:v2": raw }, trackWrites: true });
    await d.exportJson();
    assert.equal(await d.getItem("taskflow:v2"), raw);
    assert.deepEqual(await d.writes(), []);
  });

  it("exports migrated legacy data too", async (t) => {
    const d = await app(t, { storage: { tasks: legacyRaw() } });
    const { json } = await d.exportJson();
    assert.deepEqual(json.tasks.map((x) => x.title).sort(), ["Buy milk", "Gym", "Pay rent"]);
  });
});

describe("import", () => {
  it("round trip: export from one browser profile, import into a fresh one", async (t) => {
    const src = await app(t, { storage: { "taskflow:v2": v2Raw(SEED) } });
    const { text } = await src.exportJson();
    const dst = await app(t);
    await dst.importFile("backup.json", text);
    await dst.waitForToast(/Imported 3/, "any");
    const got = (await dst.v2()).tasks;
    assert.deepEqual(
      got.map(({ id, title, description, priority, status, dueDate, completedAt }) => ({ id, title, description, priority, status, dueDate, completedAt })),
      SEED.map(({ id, title, description, priority, status, dueDate, completedAt }) => ({ id, title, description, priority, status, dueDate, completedAt }))
    );
    await dst.reload();
    assert.deepEqual((await dst.titles()).sort(), ["Alpha", "Beta", "Gamma"]);
    assert.equal(await dst.isCompleted("Beta"), true);
  });

  it("accepts a raw legacy array (contents of the old `tasks` key)", async (t) => {
    const d = await app(t);
    await d.importFile("old.json", legacyRaw());
    await d.waitForToast(/Imported 3/, "any");
    assert.deepEqual((await d.titles()).sort(), ["Buy milk", "Gym", "Pay rent"]);
    assert.match(await d.cardText("Buy milk"), /2 litres/);
  });

  it("merging never overwrites: same id or same title is skipped, existing edits survive", async (t) => {
    const mine = mkTask({ id: "a", title: "Alpha", description: "MY LATER EDIT" });
    const d = await app(t, { storage: { "taskflow:v2": v2Raw([mine]) } });
    const incoming = {
      app: "taskflow", schemaVersion: 2,
      tasks: [
        mkTask({ id: "a", title: "Alpha renamed by file", description: "from file" }), // same id
        mkTask({ id: "z", title: "  alpha ", description: "dup title" }),               // same title
        mkTask({ id: "n", title: "Genuinely new" }),
      ],
    };
    await d.importFile("in.json", JSON.stringify(incoming));
    const msg = await d.waitForToast(/Imported 1/, "any");
    assert.match(msg, /2 duplicate/);
    const tasks = (await d.v2()).tasks;
    assert.deepEqual(tasks.map((x) => x.title), ["Alpha", "Genuinely new"]);
    assert.equal(tasks[0].description, "MY LATER EDIT");
  });

  it("importing the same file twice adds nothing the second time", async (t) => {
    const d = await app(t);
    const file = JSON.stringify({ app: "taskflow", schemaVersion: 2, tasks: SEED });
    await d.importFile("in.json", file);
    await d.waitForToast(/Imported 3/, "any");
    const after1 = await d.getItem("taskflow:v2");
    await d.page.waitForTimeout(3100); // let the first toast expire
    await d.importFile("in.json", file);
    await d.waitForToast(/Imported 0.*3 duplicate/, "any");
    assert.equal(await d.getItem("taskflow:v2"), after1);
  });

  it("partially valid file: valid tasks imported, invalid ones reported", async (t) => {
    const d = await app(t);
    const file = JSON.stringify({
      app: "taskflow", schemaVersion: 2,
      tasks: [mkTask({ id: "ok", title: "Valid" }), { title: "" }, { title: "x".repeat(500) }, { title: "bad prio", priority: "Urgent" }, "not an object"],
    });
    await d.importFile("mixed.json", file);
    const msg = await d.waitForToast(/Imported 1/, "any");
    assert.match(msg, /4 invalid/);
    assert.deepEqual(await d.titles(), ["Valid"]);
  });

  const REJECTED = [
    ["empty file", ""],
    ["not JSON", "{oops"],
    ["JSON of the wrong shape", '{"hello": 1}'],
    ["another app's export", '{"app":"other","schemaVersion":2,"tasks":[]}'],
    ["newer schema version", '{"app":"taskflow","schemaVersion":99,"tasks":[]}'],
    ["no task list", '{"app":"taskflow","schemaVersion":2}'],
    ["file over 5 MB", "x".repeat(5 * 1024 * 1024 + 10)],
  ];
  for (const [name, content] of REJECTED) {
    it(`rejects ${name} and leaves stored data byte-identical`, async (t) => {
      const raw = v2Raw([mkTask({ id: "1", title: "Existing" })]);
      const d = await app(t, { storage: { "taskflow:v2": raw }, trackWrites: true });
      await d.importFile("bad.json", content);
      await d.waitForToast(/Nothing imported/i, "error");
      assert.equal(await d.getItem("taskflow:v2"), raw);
      assert.deepEqual(await d.writes(), []);
      assert.deepEqual(await d.titles(), ["Existing"]);
    });
  }

  it("imports into an empty app and the task list appears without reload", async (t) => {
    const d = await app(t);
    assert.equal(await d.tasksPanelVisible(), false);
    await d.importFile("in.json", JSON.stringify({ app: "taskflow", schemaVersion: 2, tasks: SEED }));
    await d.waitForToast(/Imported/, "any");
    assert.equal(await d.tasksPanelVisible(), true);
  });
});
