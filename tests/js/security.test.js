// Stage 8: hostile-input checks for the import path and the stored document.
// These never touch the frozen files; they only call their public functions.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_IMPORT_BYTES, MAX_IMPORT_TASKS, mergeImported, parseImport } from "../../assets/js/core/exchange.js";
import { createStore, ops } from "../../assets/js/core/store.js";
import { KEYS } from "../../assets/js/core/storage.js";
import { FakeStorage } from "./helpers.js";

const NOW = new Date("2026-12-07T10:00:00Z");
const envelope = (tasks) => JSON.stringify({ app: "taskflow", schemaVersion: 2, tasks });
const good = (over = {}) => ({ id: "x1", title: "Hello", description: "", priority: "Low", status: "todo", dueDate: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", completedAt: null, ...over });

describe("import: hostile input never throws and never pollutes", () => {
  it("ignores __proto__ / constructor keys and leaves Object.prototype untouched", () => {
    const txt = `{"app":"taskflow","schemaVersion":2,"__proto__":{"polluted":1},"tasks":[{"__proto__":{"polluted":2},"constructor":{"prototype":{"polluted":3}},"id":"a","title":"T","priority":"Low","status":"todo"}]}`;
    const r = parseImport(txt, NOW);
    assert.equal({}.polluted, undefined);
    for (const t of r.tasks) assert.equal(Object.getPrototypeOf(t), Object.prototype);
    for (const t of r.tasks) assert.deepEqual(Object.keys(t).sort(), ["completedAt", "createdAt", "description", "dueDate", "id", "priority", "status", "title", "updatedAt"]);
  });
  it("drops unknown fields instead of storing them", () => {
    const r = parseImport(envelope([good({ evil: "<script>", extra: { a: 1 } })]), NOW);
    assert.equal(r.tasks.length, 1);
    assert.equal("evil" in r.tasks[0], false);
    assert.equal("extra" in r.tasks[0], false);
  });
  it("keeps HTML in titles and descriptions as inert text (rendering escapes it)", () => {
    const r = parseImport(envelope([good({ title: "<img src=x onerror=alert(1)>", description: "<script>alert(2)</script>" })]), NOW);
    assert.equal(r.tasks[0].title, "<img src=x onerror=alert(1)>");
  });
  for (const [name, text] of [
    ["empty", ""], ["whitespace", "   "], ["null", "null"], ["a number", "42"], ["a string", '"hi"'], ["truncated JSON", '{"app":"taskflow","tasks":['],
    ["wrong app", '{"app":"other","schemaVersion":2,"tasks":[]}'], ["newer schema", '{"app":"taskflow","schemaVersion":99,"tasks":[]}'],
    ["tasks not an array", '{"app":"taskflow","schemaVersion":2,"tasks":{"a":1}}'], ["binary-looking", "\u0000\u0001\u0002"],
  ]) it(`rejects ${name} without throwing and imports nothing`, () => {
    const r = parseImport(text, NOW);
    assert.equal(r.tasks.length, 0);
    assert.ok(r.errors.length >= 1);
  });
  it("skips non-object entries and reports them", () => {
    const r = parseImport(envelope([null, 5, "str", [], good({ id: "ok" })]), NOW);
    assert.equal(r.tasks.length, 1);
    assert.equal(r.errors.length, 4);
  });
  it("rejects missing titles and invalid priorities; normalises unknown status/date values to safe defaults", () => {
    const r = parseImport(envelope([good({ id: "a", title: 5 }), good({ id: "b", priority: "Urgent" }), good({ id: "c", status: "weird" }), good({ id: "d", dueDate: "2026-02-31" })]), NOW);
    assert.deepEqual(r.tasks.map((t) => t.id), ["c", "d"]);
    assert.equal(r.errors.length, 2);
    // lenient normalisation (frozen behaviour): never stores an unknown status or an impossible date
    assert.equal(r.tasks[0].status, "todo");
    assert.equal(r.tasks[1].dueDate, null);
  });
  it("enforces the title and description length limits", () => {
    const r = parseImport(envelope([good({ id: "a", title: "x".repeat(5000) }), good({ id: "b", description: "y".repeat(200000) })]), NOW);
    assert.equal(r.tasks.length, 0);
  });
  it("rejects a file over the size limit, and over the task-count limit", () => {
    assert.equal(parseImport("x".repeat(MAX_IMPORT_BYTES + 1), NOW).tasks.length, 0);
    const many = Array.from({ length: MAX_IMPORT_TASKS + 1 }, (_, i) => good({ id: "i" + i, title: "t" + i }));
    const r = parseImport(envelope(many), NOW);
    assert.equal(r.tasks.length, 0);
    assert.match(r.errors[0], /Too many tasks/);
  });
  it("survives deeply nested JSON without a stack overflow", () => {
    const nest = (n) => "[".repeat(n) + "]".repeat(n);
    assert.doesNotThrow(() => parseImport(nest(100000), NOW));
    const txt = `{"app":"taskflow","schemaVersion":2,"tasks":[{"id":"a","title":"ok","priority":"Low","status":"todo","extra":${nest(5000)}}]}`;
    assert.doesNotThrow(() => parseImport(txt, NOW));
  });
  it("a duplicate id inside one file is collapsed by the merge, so ids stay unique", () => {
    const r = parseImport(envelope([good({ id: "same", title: "One" }), good({ id: "same", title: "Two" })]), NOW);
    const m = mergeImported([], r.tasks);
    assert.equal(m.merged.length, 1);
    assert.equal(m.skipped, 1);
  });
});

describe("store: importing hostile data cannot corrupt what is already saved", () => {
  it("an imported task whose id matches an existing one never replaces it", () => {
    const mine = { ...good({ id: "mine", title: "Mine" }) };
    const storage = new FakeStorage({ [KEYS.v2]: JSON.stringify({ version: 2, tasks: [mine], prefs: { sort: "manual" } }) });
    const store = createStore({ storage, now: () => NOW });
    const r = parseImport(envelope([good({ id: "mine", title: "Attacker" }), good({ id: "new", title: "Fine" })]), NOW);
    const res = store.dispatch(ops.importTasks(r.tasks));
    assert.equal(res.ok, true);
    const titles = JSON.parse(storage.getItem(KEYS.v2)).tasks.map((t) => t.title);
    assert.deepEqual(titles, ["Mine", "Fine"]);
  });
  it("a corrupt stored document is preserved as a copy and the app still starts", () => {
    const storage = new FakeStorage({ [KEYS.v2]: "{not json" });
    const store = createStore({ storage, now: () => NOW });
    assert.deepEqual(store.state.tasks, []);
    assert.ok(storage.keys().some((k) => k.startsWith("taskflow:corrupt:")));
  });
});
