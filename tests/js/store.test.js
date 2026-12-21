import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { KEYS } from "../../assets/js/core/storage.js";
import { changedFields, createStore, ops } from "../../assets/js/core/store.js";
import { createTask } from "../../assets/js/core/tasks.js";
import { FakeStorage } from "./helpers.js";

// ---- helpers ------------------------------------------------------------------
const NOW = new Date("2026-12-07T10:00:00.000Z");
let n = 0;
const task = (title, over = {}) => ({ ...createTask({ title, description: "", priority: "Medium", dueDate: "2099-01-01" }, NOW), id: `id-${++n}`, ...over });

/** FakeStorage that counts writes and can be made unreadable. */
class SpyStorage extends FakeStorage {
  writes = [];
  failReads = false;
  getItem(k) { if (this.failReads) throw new Error("blocked"); return super.getItem(k); }
  setItem(k, v) { super.setItem(k, v); this.writes.push(k); }
}
const seeded = (tasks = [], prefs = { sort: "manual" }) =>
  new SpyStorage({ [KEYS.v2]: JSON.stringify({ version: 2, tasks, prefs }) });
const tab = (storage, extra = {}) => createStore({ storage, now: () => NOW, ...extra });
const titles = (storage) => JSON.parse(storage.getItem(KEYS.v2)).tasks.map((t) => t.title);
const stored = (storage) => JSON.parse(storage.getItem(KEYS.v2));

// ---- the three Phase 1 bugs -----------------------------------------------------
describe("stale tabs never clobber newer data", () => {
  it("a stale tab's add keeps what another tab added (lost update)", () => {
    const s = seeded();
    const a = tab(s), b = tab(s); // both open, both empty
    assert.ok(a.dispatch(ops.addTask(task("From A"))).ok);
    assert.ok(b.dispatch(ops.addTask(task("From B"))).ok); // B never saw A's task
    assert.deepEqual(titles(s), ["From A", "From B"]);
    assert.deepEqual(b.state.tasks.map((t) => t.title), ["From A", "From B"], "the writer adopts the merged result");
  });

  it("a task deleted in one tab is not resurrected by a stale tab's later write", () => {
    const shared = task("Shared");
    const s = seeded([shared]);
    const a = tab(s), b = tab(s);
    assert.ok(a.dispatch(ops.deleteTask(shared.id)).ok);
    assert.ok(b.dispatch(ops.addTask(task("Other"))).ok); // B still holds "Shared"
    assert.deepEqual(titles(s), ["Other"]);
  });

  it("every kind of stale write leaves a deleted task deleted", () => {
    const gone = task("Gone"), keep = task("Keep");
    for (const op of [ops.setSort("dueAsc"), ops.setCompleted(keep.id, true), ops.addTask(task("New")), ops.importTasks([task("Imp")]), ops.editTask(keep.id, { priority: "High" }, keep)]) {
      const s = seeded([gone, keep]);
      const a = tab(s), b = tab(s);
      a.dispatch(ops.deleteTask(gone.id));
      b.dispatch(op);
      assert.ok(!titles(s).includes("Gone"), "resurrected by a stale write");
    }
  });

  it("a stale tab changing the sort order does not roll tasks back", () => {
    const s = seeded([task("One")]);
    const a = tab(s), b = tab(s);
    a.dispatch(ops.addTask(task("Two")));
    b.dispatch(ops.setSort("priorityDesc"));
    assert.deepEqual(titles(s), ["One", "Two"]);
    assert.equal(stored(s).prefs.sort, "priorityDesc");
  });

  it("other tabs see changes after refresh()", () => {
    const s = seeded();
    const a = tab(s), b = tab(s);
    a.dispatch(ops.addTask(task("X")));
    assert.equal(b.state.tasks.length, 0);
    assert.equal(b.refresh(), true);
    assert.deepEqual(b.state.tasks.map((t) => t.title), ["X"]);
    assert.equal(b.refresh(), false, "nothing new: no change reported");
  });
});

// ---- per-operation conflict rules -------------------------------------------
describe("edit conflicts", () => {
  const base = task("Report", { priority: "Low", description: "d0" });
  const setup = () => { const s = seeded([base]); return { s, a: tab(s), b: tab(s) }; };

  it("different fields changed in two tabs: both changes survive", () => {
    const { s, a, b } = setup();
    a.dispatch(ops.editTask(base.id, { priority: "High" }, base));
    const r = b.dispatch(ops.editTask(base.id, { title: "Report v2" }, base)); // stale: still thinks priority is Low
    assert.deepEqual(r.meta.conflicts, []);
    const t = stored(s).tasks[0];
    assert.equal(t.title, "Report v2");
    assert.equal(t.priority, "High", "the other tab's newer change was not undone");
  });

  it("the same field changed in both: the later save wins AND it is reported", () => {
    const { s, a, b } = setup();
    a.dispatch(ops.editTask(base.id, { priority: "High" }, base));
    const r = b.dispatch(ops.editTask(base.id, { priority: "Medium" }, base));
    assert.deepEqual(r.meta.conflicts, ["priority"]);
    assert.equal(stored(s).tasks[0].priority, "Medium");
  });

  it("both tabs set the same value: no conflict", () => {
    const { a, b } = setup();
    a.dispatch(ops.editTask(base.id, { priority: "High" }, base));
    assert.deepEqual(b.dispatch(ops.editTask(base.id, { priority: "High" }, base)).meta.conflicts, []);
  });

  it("editing a task deleted elsewhere is refused and does not bring it back", () => {
    const { s, a, b } = setup();
    a.dispatch(ops.deleteTask(base.id));
    const r = b.dispatch(ops.editTask(base.id, { title: "Zombie" }, base));
    assert.deepEqual([r.ok, r.reason], [false, "missing"]);
    assert.deepEqual(stored(s).tasks, []);
    assert.deepEqual(b.state.tasks, [], "the refused tab learned the truth");
  });

  it("a title that became a duplicate elsewhere is refused", () => {
    const s = seeded([base]);
    const a = tab(s), b = tab(s);
    a.dispatch(ops.addTask(task("Taken")));
    assert.equal(b.dispatch(ops.editTask(base.id, { title: "taken" }, base)).reason, "duplicate");
  });

  it("an edit that changes nothing writes nothing and keeps updatedAt", () => {
    const s = seeded([base]);
    const st = tab(s);
    s.writes.length = 0;
    const r = st.dispatch(ops.editTask(base.id, {}, base));
    assert.deepEqual([r.ok, r.written, s.writes.length], [true, false, 0]);
    assert.equal(stored(s).tasks[0].updatedAt, base.updatedAt);
  });

  it("only changed fields bump updatedAt; untouched fields are never rewritten", () => {
    const s = seeded([base]);
    tab(s).dispatch(ops.editTask(base.id, { description: "d1" }, base));
    const t = stored(s).tasks[0];
    assert.equal(t.description, "d1");
    assert.equal(t.priority, "Low");
    assert.equal(t.updatedAt, NOW.toISOString());
  });

  it("changedFields compares against the base", () => {
    assert.deepEqual(changedFields(base, { title: "Report", description: "x", priority: "Low", dueDate: base.dueDate }), { description: "x" });
    assert.deepEqual(changedFields(base, { dueDate: null }), { dueDate: null });
  });
});

describe("add, complete, delete", () => {
  it("a duplicate title added elsewhere is caught on fresh data", () => {
    const s = seeded();
    const a = tab(s), b = tab(s);
    a.dispatch(ops.addTask(task("Same")));
    const r = b.dispatch(ops.addTask(task("  same ")));
    assert.deepEqual([r.ok, r.reason], [false, "duplicate"]);
    assert.deepEqual(titles(s), ["Same"]);
  });
  it("adding the same task object twice is idempotent", () => {
    const s = seeded(); const t = task("Once"); const a = tab(s);
    a.dispatch(ops.addTask(t));
    assert.equal(a.dispatch(ops.addTask(t)).written, false);
    assert.equal(titles(s).length, 1);
  });
  it("completing an already-completed task keeps the first completedAt", () => {
    const t = task("T");
    const s = seeded([t]);
    const a = createStore({ storage: s, now: () => new Date("2026-12-07T10:00:00Z") });
    const b = createStore({ storage: s, now: () => new Date("2026-12-08T10:00:00Z") });
    a.dispatch(ops.setCompleted(t.id, true));
    const first = stored(s).tasks[0].completedAt;
    const r = b.dispatch(ops.setCompleted(t.id, true));
    assert.equal(r.written, false);
    assert.equal(stored(s).tasks[0].completedAt, first);
  });
  it("complete / uncomplete a task deleted elsewhere: refused, no resurrection", () => {
    const t = task("T"); const s = seeded([t]);
    const a = tab(s), b = tab(s);
    a.dispatch(ops.deleteTask(t.id));
    assert.equal(b.dispatch(ops.setCompleted(t.id, true)).reason, "missing");
    assert.deepEqual(stored(s).tasks, []);
  });
  it("uncompleting clears completedAt", () => {
    const t = task("T"); const s = seeded([t]); const a = tab(s);
    a.dispatch(ops.setCompleted(t.id, true));
    a.dispatch(ops.setCompleted(t.id, false));
    assert.deepEqual([stored(s).tasks[0].status, stored(s).tasks[0].completedAt], ["todo", null]);
  });
  it("deleting a task someone else already deleted succeeds quietly", () => {
    const t = task("T"); const s = seeded([t]);
    const a = tab(s), b = tab(s);
    a.dispatch(ops.deleteTask(t.id));
    s.writes.length = 0;
    const r = b.dispatch(ops.deleteTask(t.id));
    assert.deepEqual([r.ok, r.meta.alreadyGone, s.writes.length], [true, true, 0]);
  });
  it("clear-all removes what the tab knew, but keeps tasks another tab added meanwhile", () => {
    const t1 = task("Known1"), t2 = task("Known2"); const s = seeded([t1, t2]);
    const a = tab(s), b = tab(s);
    b.dispatch(ops.addTask(task("Added in B")));
    const r = a.dispatch(ops.deleteTasks(a.state.tasks.map((t) => t.id)));
    assert.deepEqual(titles(s), ["Added in B"]);
    assert.equal(r.meta.kept, 1);
    assert.deepEqual(a.state.tasks.map((t) => t.title), ["Added in B"]);
  });
});

describe("import", () => {
  it("merges into fresh data, skipping duplicates by id and title", () => {
    const have = task("Have"); const s = seeded([have]);
    const a = tab(s), b = tab(s);
    a.dispatch(ops.addTask(task("New in A")));
    const r = b.dispatch(ops.importTasks([task("Imported"), { ...have }, task("new in a"), task("Imported 2")]));
    assert.deepEqual(r.meta, { added: 2, skipped: 2 });
    assert.deepEqual(titles(s), ["Have", "New in A", "Imported", "Imported 2"]);
  });
  it("an import that adds nothing writes nothing", () => {
    const have = task("Have"); const s = seeded([have]); const a = tab(s);
    s.writes.length = 0;
    const r = a.dispatch(ops.importTasks([{ ...have }]));
    assert.deepEqual([r.ok, r.written, s.writes.length], [true, false, 0]);
  });
});

// ---- schema is untouched -----------------------------------------------------
describe("storage format", () => {
  it("writes the same v2 document shape as before; no extra keys anywhere", () => {
    const s = new SpyStorage();
    const a = tab(s);
    a.dispatch(ops.addTask(task("Shape")));
    a.dispatch(ops.setSort("dueAsc"));
    assert.deepEqual(s.keys(), [KEYS.v2]);
    const doc = stored(s);
    assert.deepEqual(Object.keys(doc).sort(), ["prefs", "tasks", "version"]);
    assert.equal(doc.version, 2);
    assert.deepEqual(Object.keys(doc.prefs), ["sort"]);
    assert.deepEqual(Object.keys(doc.tasks[0]).sort(), ["completedAt", "createdAt", "description", "dueDate", "id", "priority", "status", "title", "updatedAt"]);
  });
  it("legacy migration still happens at startup (and only there)", () => {
    const legacy = JSON.stringify([{ text: "Pay rent", completed: false, createdAt: "Created: 25/11/2026, 10:15:00 am", dueDate: "Due Date: 2099-12-10", priority: "High", description: "" }]);
    const s = new SpyStorage({ tasks: legacy });
    const a = tab(s);
    assert.equal(a.state.tasks.length, 1);
    assert.equal(s.getItem("tasks"), legacy, "legacy data untouched");
    assert.equal(s.getItem(KEYS.legacyBackup), legacy);
    assert.ok(a.notices.length > 0);
  });
});

// ---- no loops / no unnecessary writes ---------------------------------------
describe("no loops, no needless writes", () => {
  it("refresh never writes, even when data is missing, unreadable or legacy", () => {
    const cases = [new SpyStorage(), new SpyStorage({ [KEYS.v2]: "{broken" }), new SpyStorage({ tasks: "[]" }), seeded([task("x")])];
    for (const s of cases) {
      const a = tab(s);
      s.writes.length = 0;
      a.refresh(); a.refresh();
      assert.deepEqual(s.writes, []);
    }
  });
  it("two tabs refreshing in response to each other's writes settle immediately", () => {
    const s = seeded(); const a = tab(s), b = tab(s);
    let notifications = 0;
    b.subscribe(() => notifications++);
    a.dispatch(ops.addTask(task("X")));
    s.writes.length = 0;
    b.refresh(); a.refresh(); b.refresh(); a.refresh();
    assert.equal(notifications, 1);
    assert.deepEqual(s.writes, []);
  });
  it("a no-op sort change writes nothing", () => {
    const s = seeded(); const a = tab(s);
    s.writes.length = 0;
    a.dispatch(ops.setSort("manual"));
    assert.deepEqual(s.writes, []);
  });
  it("invalid sort mode is rejected", () => {
    assert.equal(tab(seeded()).dispatch(ops.setSort("bogus")).reason, "invalid");
  });
  it("subscribers hear about local and remote changes with a source", () => {
    const s = seeded(); const a = tab(s), b = tab(s);
    const seen = [];
    b.subscribe((e) => seen.push([e.source, e.state.tasks.length, e.previous.tasks.length]));
    b.dispatch(ops.addTask(task("mine")));
    a.dispatch(ops.addTask(task("theirs")));
    b.refresh();
    assert.deepEqual(seen, [["local", 1, 0], ["remote", 2, 1]]);
  });
  it("unsubscribe works", () => {
    const s = seeded(); const a = tab(s);
    let k = 0; const off = a.subscribe(() => k++);
    off(); a.dispatch(ops.addTask(task("z")));
    assert.equal(k, 0);
  });
});

// ---- failure modes ----------------------------------------------------------------
describe("storage failures", () => {
  it("unreadable storage: operations are refused, nothing is written, memory is kept", () => {
    const s = seeded([task("A")]); const a = tab(s);
    s.failReads = true; s.writes.length = 0;
    const r = a.dispatch(ops.addTask(task("B")));
    assert.deepEqual([r.ok, r.reason], [false, "storage"]);
    assert.deepEqual(s.writes, []);
    assert.equal(a.refresh(), false);
    assert.equal(a.state.tasks.length, 1, "a read error must not empty the tab");
  });
  it("write failure: not applied, and a stale tab adopts the fresh data it just read", () => {
    const s = seeded(); const a = tab(s), b = tab(s);
    a.dispatch(ops.addTask(task("A")));
    s.failWrites = true;
    const r = b.dispatch(ops.addTask(task("B")));
    assert.deepEqual([r.ok, r.reason, r.persisted], [false, "storage", false]);
    assert.deepEqual(b.state.tasks.map((t) => t.title), ["A"]);
    assert.deepEqual(titles(s), ["A"]);
  });
  it("keepOnWriteFailure keeps a preference change in memory only", () => {
    const s = seeded(); const a = tab(s);
    s.failWrites = true;
    const r = a.dispatch(ops.setSort("dueAsc"), { keepOnWriteFailure: true });
    assert.equal(r.ok, false);
    assert.equal(a.state.prefs.sort, "dueAsc");
    assert.equal(stored(s).prefs.sort, "manual");
  });
  it("corrupt stored data: refresh keeps the tab's data; a write backs the corrupt copy up first", () => {
    const s = seeded([task("A")]); const a = tab(s);
    s.setItem(KEYS.v2, "{garbage"); s.writes.length = 0;
    assert.equal(a.refresh(), false);
    assert.equal(a.state.tasks.length, 1);
    assert.deepEqual(s.writes, []);
    const r = a.dispatch(ops.addTask(task("B")));
    assert.equal(r.ok, true);
    assert.ok(s.keys().some((k) => k.startsWith(KEYS.corruptPrefix)), "corrupt copy preserved");
  });
  it("newer-version data is read-only and never written", () => {
    const s = new SpyStorage({ [KEYS.v2]: JSON.stringify({ version: 9, tasks: [task("Future")], prefs: { sort: "manual" } }) });
    const a = tab(s);
    assert.equal(a.readOnly, true);
    s.writes.length = 0;
    assert.equal(a.dispatch(ops.addTask(task("x"))).reason, "read-only");
    assert.deepEqual(s.writes, []);
  });
  it("another tab upgrading the data makes this tab read-only on refresh", () => {
    const s = seeded(); const a = tab(s);
    s.setItem(KEYS.v2, JSON.stringify({ version: 9, tasks: [], prefs: { sort: "manual" } }));
    a.refresh();
    assert.equal(a.readOnly, true);
    assert.equal(a.dispatch(ops.addTask(task("x"))).reason, "read-only");
  });
  it("no storage at all: works in memory and says nothing was persisted", () => {
    const a = createStore({ storage: null, now: () => NOW });
    const r = a.dispatch(ops.addTask(task("Mem")));
    assert.deepEqual([r.ok, r.persisted], [true, false]);
    assert.equal(a.state.tasks.length, 1);
    assert.equal(a.refresh(), false);
    assert.equal(a.dispatch(ops.addTask(task("mem"))).reason, "duplicate");
  });
  it("storage emptied behind our back: refresh follows, later writes start from what is stored", () => {
    const s = seeded([task("A")]); const a = tab(s);
    s.map.delete(KEYS.v2);
    assert.equal(a.refresh(), true);
    assert.equal(a.state.tasks.length, 0);
  });
});

// ---- randomised interleaving ------------------------------------------------------------
describe("random interleavings of three tabs", () => {
  it("never loses an added task, never resurrects a deleted one, never duplicates", () => {
    let seed = 20261219;
    const rnd = (k) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return Math.floor((seed / 4294967296) * k); };
    for (let round = 0; round < 40; round++) {
      const s = seeded();
      const tabs = [tab(s), tab(s), tab(s)];
      const added = new Set(), deleted = new Set();
      let id = 0;
      for (let step = 0; step < 40; step++) {
        const t = tabs[rnd(3)];
        const r = rnd(10);
        if (rnd(3) === 0) t.refresh();
        if (r < 5) {
          const x = task(`T${++id}`);
          if (t.dispatch(ops.addTask(x)).ok) added.add(x.id);
        } else if (r < 8 && t.state.tasks.length) {
          const victim = t.state.tasks[rnd(t.state.tasks.length)];
          if (t.dispatch(ops.deleteTask(victim.id)).ok) deleted.add(victim.id);
        } else if (t.state.tasks.length) {
          const x = t.state.tasks[rnd(t.state.tasks.length)];
          t.dispatch(ops.setCompleted(x.id, rnd(2) === 0));
        }
      }
      const final = stored(s).tasks.map((x) => x.id);
      assert.equal(new Set(final).size, final.length, "duplicate id");
      assert.deepEqual([...added].filter((i) => !deleted.has(i)).sort(), final.sort(), `round ${round}`);
    }
  });
});

// ---- cross-tab write lock (Web Locks) ---------------------------------------
import { describe as describeLock, it as itLock } from "node:test";
describeLock("store.run: cross-tab write lock", () => {
  const mk = (task) => ops.addTask({ id: task, title: task, description: "", priority: "Low", status: "todo", dueDate: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", completedAt: null });

  itLock("runs the operation while holding the named lock, one at a time", async () => {
    const log = [];
    let active = 0;
    const locks = {
      queue: Promise.resolve(),
      request(name, fn) {
        log.push(name);
        const run = this.queue.then(async () => { active++; assert.equal(active, 1, "never two holders"); try { return await fn(); } finally { active--; } });
        this.queue = run.catch(() => {});
        return run;
      },
    };
    const storage = new SpyStorage();
    const a = createStore({ storage, locks });
    const b = createStore({ storage, locks });
    const results = await Promise.all([a.run(mk("a1")), b.run(mk("b1")), a.run(mk("a2")), b.run(mk("b2"))]);
    assert.ok(results.every((r) => r.ok));
    assert.deepEqual(log, Array(4).fill("taskflow:v2:write"));
    assert.deepEqual(JSON.parse(storage.getItem("taskflow:v2")).tasks.map((x) => x.id).sort(), ["a1", "a2", "b1", "b2"]);
  });

  itLock("without Web Locks it still works (plain dispatch)", async () => {
    const storage = new SpyStorage();
    const s = createStore({ storage, locks: null });
    assert.equal((await s.run(mk("x"))).ok, true);
    assert.equal(JSON.parse(storage.getItem("taskflow:v2")).tasks.length, 1);
  });

  itLock("a failing lock request falls back to a plain dispatch instead of losing the change", async () => {
    const storage = new SpyStorage();
    const s = createStore({ storage, locks: { request: () => Promise.reject(new Error("denied")) } });
    assert.equal((await s.run(mk("x"))).ok, true);
    assert.equal(JSON.parse(storage.getItem("taskflow:v2")).tasks.length, 1);
  });

  itLock("memory-only stores skip the lock", async () => {
    let asked = 0;
    const s = createStore({ storage: null, locks: { request: () => { asked++; } } });
    assert.equal((await s.run(mk("x"))).ok, true);
    assert.equal(asked, 0);
  });
});

// ---- undo operations (Stage 7) --------------------------------------------------
describe("undo operations", () => {
  const base = (id, title, over = {}) => ({ id, title, description: "", priority: "Medium", status: "todo", dueDate: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", completedAt: null, ...over });
  const NOW = () => new Date("2026-02-02T10:00:00.000Z");
  const seeded = (tasks) => {
    const storage = new SpyStorage();
    storage.setItem("taskflow:v2", JSON.stringify({ version: 2, tasks, prefs: { sort: "manual" } }));
    storage.writes.length = 0;
    return { storage, tabs: [createStore({ storage, now: NOW }), createStore({ storage, now: NOW })] };
  };
  const ids = (storage) => JSON.parse(storage.getItem("taskflow:v2")).tasks.map((t) => t.id);

  it("delete reports the task as stored and its position", () => {
    const { tabs: [a] } = seeded([base("1", "A"), base("2", "B"), base("3", "C")]);
    const r = a.dispatch(ops.deleteTask("2"));
    assert.deepEqual([r.meta.index, r.meta.removed.title], [1, "B"]);
  });
  it("restoreTask puts the exact task back at its old index", () => {
    const { storage, tabs: [a] } = seeded([base("1", "A"), base("2", "B", { priority: "High" }), base("3", "C")]);
    const { meta } = a.dispatch(ops.deleteTask("2"));
    assert.equal(a.dispatch(ops.restoreTask(meta.removed, meta.index)).ok, true);
    assert.deepEqual(ids(storage), ["1", "2", "3"]);
    assert.equal(JSON.parse(storage.getItem("taskflow:v2")).tasks[1].priority, "High");
  });
  it("restoreTask clamps a stale index and keeps tasks other tabs added", () => {
    const { storage, tabs: [a, b] } = seeded([base("1", "A"), base("2", "B"), base("3", "C")]);
    const { meta } = a.dispatch(ops.deleteTask("3"));
    b.dispatch(ops.deleteTask("1"));
    b.dispatch(ops.addTask(base("9", "Nine")));
    a.dispatch(ops.restoreTask(meta.removed, meta.index));
    assert.deepEqual(ids(storage).sort(), ["2", "3", "9"]);
  });
  it("restoreTask refuses an id that exists or a title that is taken, and writes nothing", () => {
    const { storage, tabs: [a, b] } = seeded([base("1", "A"), base("2", "B")]);
    const { meta } = a.dispatch(ops.deleteTask("2"));
    b.dispatch(ops.addTask(base("8", "b")));
    storage.writes.length = 0;
    assert.equal(a.dispatch(ops.restoreTask(meta.removed, meta.index)).reason, "duplicate");
    assert.equal(a.dispatch(ops.restoreTask(base("1", "Other"), 0)).reason, "exists");
    assert.equal(storage.writes.length, 0);
  });
  it("restoreSnapshot restores status, completedAt and updatedAt exactly", () => {
    const orig = base("1", "A", { status: "in_progress" });
    const { storage, tabs: [a] } = seeded([orig]);
    const { meta } = a.dispatch(ops.setCompleted("1", true));
    assert.equal(JSON.parse(storage.getItem("taskflow:v2")).tasks[0].status, "completed");
    assert.equal(a.dispatch(ops.restoreSnapshot("1", meta.before, meta.after)).ok, true);
    assert.deepEqual(JSON.parse(storage.getItem("taskflow:v2")).tasks[0], orig);
  });
  it("restoreSnapshot refuses if another tab changed the task, even in the same millisecond", () => {
    const { storage, tabs: [a, b] } = seeded([base("1", "A")]);
    const { meta } = a.dispatch(ops.setCompleted("1", true));
    b.refresh();
    b.dispatch(ops.setCompleted("1", false)); // same fixed clock: identical updatedAt
    const after = storage.getItem("taskflow:v2");
    assert.equal(a.dispatch(ops.restoreSnapshot("1", meta.before, meta.after)).reason, "changed");
    assert.equal(storage.getItem("taskflow:v2"), after, "nothing written");
    b.dispatch(ops.deleteTask("1"));
    assert.equal(a.dispatch(ops.restoreSnapshot("1", meta.before, meta.after)).reason, "missing");
  });
  it("completing something already complete offers no undo data and writes nothing", () => {
    const { storage, tabs: [a] } = seeded([base("1", "A", { status: "completed", completedAt: "2026-01-02T00:00:00.000Z" })]);
    const r = a.dispatch(ops.setCompleted("1", true));
    assert.deepEqual([r.written, r.meta?.before, storage.writes.length], [false, undefined, 0]);
  });
});
