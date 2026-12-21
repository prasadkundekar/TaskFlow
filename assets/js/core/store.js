// Multi-tab-safe task store.
//
// THE PROBLEM. localStorage is shared by every open tab, but each tab keeps its
// own in-memory copy. The Phase 1 app wrote its whole in-memory list on every
// change, so a tab holding stale data silently overwrote newer data (lost
// updates) and re-created tasks deleted elsewhere.
//
// THE STRATEGY (no schema change; `taskflow:v2` is written exactly as before):
//
//  1. Writes are OPERATIONS, not snapshots. dispatch(op) re-reads storage,
//     applies the operation to that fresh data and writes the result. A tab's
//     stale in-memory list is never written back. Operations on different
//     tasks therefore commute; a delete can never be undone by another tab,
//     because nothing ever writes a tab's idea of "all tasks".
//  2. Other tabs follow along: the app calls refresh() on the `storage` event
//     (and when the tab regains focus). refresh() only READS, so syncing can
//     never trigger writes or loops.
//  3. Per-operation rules (see `ops`):
//       add        refused if the title is now a duplicate (checked on fresh data)
//       edit       merged FIELD BY FIELD: only fields the user changed are applied.
//                  If another tab changed the same field to a different value the
//                  later save wins and the result reports it (never silent).
//                  Editing a task deleted elsewhere is refused: no resurrection.
//       complete   idempotent: an already-completed task keeps its original completedAt
//       delete     idempotent: deleting a vanished task succeeds
//       delete-many removes only the ids the caller knew about; tasks added
//                  elsewhere in the meantime are kept (and counted)
//       import     merged into the fresh list (id/title duplicates skipped)
//       set-sort   changes prefs.sort only; tasks are taken from fresh data
//  4. Fail safe: if storage cannot be READ, the operation is refused instead of
//     writing from stale or empty data. Unchanged results are not written.
//
// LIMIT. localStorage has no atomic compare-and-swap. Reading and writing happen
// in one synchronous step, which makes a lost update require two tabs to write
// within the same few milliseconds (browser cache propagation); it cannot be
// ruled out entirely without a backend.

import { mergeImported } from "./exchange.js";
import { KEYS, emptyState, loadState, saveState } from "./storage.js";
import { SORT_MODES, findDuplicate, isCompleted, setCompleted, updateTask } from "./tasks.js";

const EDITABLE = ["title", "description", "priority", "dueDate"];
const fingerprint = (s) => JSON.stringify([s.tasks, s.prefs]);
const same = (a, b) => (a ?? null) === (b ?? null);

/** A view of `storage` that can be read but never written (used for read-only refreshes). */
const readOnlyView = (storage) => ({ getItem: (k) => storage.getItem(k), setItem() {}, removeItem() {} });

function validJson(raw) {
  try {
    const doc = JSON.parse(raw);
    return !!doc && typeof doc === "object";
  } catch {
    return false;
  }
}

// ---- operations --------------------------------------------------------------
// An operation is (doc, {now}) => { tasks?, prefs?, rejected?, meta? } over FRESH data.

export const ops = {
  addTask: (task) => (doc) => {
    if (doc.tasks.some((t) => t.id === task.id)) return { meta: { alreadyThere: true } };
    if (findDuplicate(doc.tasks, task.title)) return { rejected: "duplicate" };
    return { tasks: [...doc.tasks, task] };
  },

  /**
   * @param {string} id
   * @param {object} patch  only the fields the user changed
   * @param {object} base   the task as it was when editing began
   */
  editTask: (id, patch, base) => (doc, { now }) => {
    const cur = doc.tasks.find((t) => t.id === id);
    if (!cur) return { rejected: "missing" };
    const fields = EDITABLE.filter((k) => k in patch);
    if (fields.includes("title") && findDuplicate(doc.tasks, patch.title, id)) return { rejected: "duplicate" };
    // Same field changed elsewhere to something different: ours wins, but say so.
    const conflicts = fields.filter((k) => base && !same(cur[k], base[k]) && !same(cur[k], patch[k]));
    const effective = fields.filter((k) => !same(cur[k], patch[k]));
    if (!effective.length) return { meta: { conflicts } };
    const changes = Object.fromEntries(effective.map((k) => [k, patch[k]]));
    return { tasks: doc.tasks.map((t) => (t.id === id ? updateTask(t, changes, now) : t)), meta: { conflicts } };
  },

  setCompleted: (id, completed) => (doc, { now }) => {
    const cur = doc.tasks.find((t) => t.id === id);
    if (!cur) return { rejected: "missing" };
    if (isCompleted(cur) === completed) return {}; // already in that state: keep its timestamps
    const after = setCompleted(cur, completed, now);
    // meta lets the caller offer an undo that restores exactly what this change replaced.
    return { tasks: doc.tasks.map((t) => (t.id === id ? after : t)), meta: { before: { ...cur }, after: { status: after.status, completedAt: after.completedAt, updatedAt: after.updatedAt } } };
  },

  deleteTask: (id) => (doc) => {
    if (!doc.tasks.some((t) => t.id === id)) return { meta: { alreadyGone: true } };
    const index = doc.tasks.findIndex((t) => t.id === id);
    // The task as it was STORED (not as one tab last saw it), so an undo never restores stale data.
    return { tasks: doc.tasks.filter((t) => t.id !== id), meta: { removed: { ...doc.tasks[index] }, index } };
  },

  /**
   * Undo of a delete: put the task back exactly as it was, near its old position.
   * Refuses (never overwrites) if the id is back already or the title is now taken.
   */
  restoreTask: (task, index = Infinity) => (doc) => {
    if (doc.tasks.some((t) => t.id === task.id)) return { rejected: "exists" };
    if (findDuplicate(doc.tasks, task.title)) return { rejected: "duplicate" };
    const at = Math.max(0, Math.min(Number.isInteger(index) ? index : doc.tasks.length, doc.tasks.length));
    return { tasks: [...doc.tasks.slice(0, at), { ...task }, ...doc.tasks.slice(at)] };
  },

  /**
   * Undo of a completion change: put back the previous status/completedAt/updatedAt, but ONLY if the
   * task is still exactly as that change left it (same status, completedAt AND updatedAt: comparing
   * updatedAt alone would be fooled by two changes in the same millisecond). If another tab touched
   * it since, the undo is refused ("changed") and nothing is overwritten.
   */
  restoreSnapshot: (id, before, expected) => (doc) => {
    const cur = doc.tasks.find((t) => t.id === id);
    if (!cur) return { rejected: "missing" };
    if (cur.updatedAt !== expected.updatedAt || cur.status !== expected.status || (cur.completedAt ?? null) !== (expected.completedAt ?? null)) return { rejected: "changed" };
    const restored = { ...cur, status: before.status, completedAt: before.completedAt, updatedAt: before.updatedAt };
    return { tasks: doc.tasks.map((t) => (t.id === id ? restored : t)) };
  },

  /** Delete exactly these ids. Tasks the caller never saw survive. */
  deleteTasks: (ids) => (doc) => {
    const gone = new Set(ids);
    const tasks = doc.tasks.filter((t) => !gone.has(t.id));
    return { tasks, meta: { kept: tasks.length } };
  },

  importTasks: (incoming) => (doc) => {
    const { merged, added, skipped } = mergeImported(doc.tasks, incoming);
    return { tasks: merged, meta: { added, skipped } };
  },

  setSort: (mode) => (doc) => {
    if (!SORT_MODES.includes(mode)) return { rejected: "invalid" };
    return { prefs: { ...doc.prefs, sort: mode } };
  },
};

/** Fields of `value` that differ from `base` (for building an editTask patch). */
export function changedFields(base, value) {
  const patch = {};
  for (const k of EDITABLE) if (k in value && !same(base?.[k], value[k])) patch[k] = value[k];
  return patch;
}

// ---- the store -----------------------------------------------------------------

const LOCK_NAME = "taskflow:v2:write";

/** The browser's Web Locks manager, or null where it does not exist (older browsers, insecure origins). */
function defaultLocks() {
  try {
    return typeof navigator !== "undefined" && navigator.locks?.request ? navigator.locks : null;
  } catch {
    return null;
  }
}

/**
 * @param {{storage: Storage|null, now?: () => Date, locks?: {request: Function}|null}} opts
 *   storage null = memory only. locks null = no cross-tab write lock (dispatch still works).
 */
export function createStore({ storage, now = () => new Date(), locks = defaultLocks() }) {
  const loaded = storage ? loadState(storage, now()) : { state: emptyState(), notices: [], readOnly: false };
  let state = loaded.state;
  let readOnly = loaded.readOnly;
  const listeners = new Set();

  /** Read the latest stored data. `repair` lets loadState migrate/back up (writes); refreshes never repair. */
  function readFresh({ repair }) {
    let raw;
    try {
      raw = storage.getItem(KEYS.v2);
    } catch {
      return { unavailable: true };
    }
    if (raw !== null && !validJson(raw)) {
      return repair ? loadState(storage, now()) : { unreadable: true };
    }
    if (raw === null && repair) return loadState(storage, now());
    return loadState(readOnlyView(storage), now());
  }

  function adopt(next, ro, source) {
    const changed = fingerprint(next) !== fingerprint(state);
    const roChanged = ro !== readOnly;
    const previous = state;
    state = next;
    readOnly = ro;
    if (changed || roChanged) for (const fn of [...listeners]) fn({ state, previous, source, changed });
    return changed;
  }

  return {
    get state() { return state; },
    get readOnly() { return readOnly; },
    get notices() { return loaded.notices; },

    /** Called with {state, previous, source: "local"|"remote"} whenever the visible data changes. */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * Apply an operation to the latest stored data.
     * @returns {{ok:boolean, reason?:string, written?:boolean, persisted:boolean, meta?:object, error?:unknown}}
     *   reasons: "read-only" | "storage" (cannot read/write) | "duplicate" | "missing" | "invalid"
     */
    dispatch(op, { keepOnWriteFailure = false } = {}) {
      if (readOnly) return { ok: false, reason: "read-only", persisted: false };

      let base = { state, readOnly: false };
      if (storage) {
        const fresh = readFresh({ repair: true });
        if (fresh.unavailable || fresh.unreadable) return { ok: false, reason: "storage", persisted: false };
        base = fresh;
        if (base.readOnly) {
          adopt(base.state, true, "remote");
          return { ok: false, reason: "read-only", persisted: false };
        }
      }

      const out = op(base.state, { now: now() });
      if (out.rejected) {
        if (storage) adopt(base.state, false, "remote"); // we learned the data is newer than our copy
        return { ok: false, reason: out.rejected, persisted: !!storage, meta: out.meta };
      }

      const next = { ...base.state, tasks: out.tasks ?? base.state.tasks, prefs: out.prefs ?? base.state.prefs };
      if (fingerprint(next) === fingerprint(base.state)) {
        adopt(base.state, false, storage ? "remote" : "local");
        return { ok: true, written: false, persisted: !!storage, meta: out.meta };
      }

      if (storage) {
        const res = saveState(storage, next);
        if (!res.ok) {
          if (keepOnWriteFailure) adopt(next, false, "local");
          else adopt(base.state, false, "remote");
          return { ok: false, reason: "storage", persisted: false, error: res.error };
        }
      }
      // Whatever other tabs changed that we had not seen is part of `next`.
      adopt(next, false, "local");
      return { ok: true, written: true, persisted: !!storage, meta: out.meta };
    },

    /**
     * dispatch() inside a cross-tab write lock (Web Locks). This is what the app uses.
     *
     * Why: localStorage has no compare-and-swap, and a tab's reads can lag a few tens of ms behind
     * another tab's write. Two tabs writing inside that window each read the old list and one add is
     * lost. Measured with two tabs adding every 3-30 ms: ~155/200 survived without the lock, 200/200 with it.
     * Without Web Locks (or if the lock request fails) it falls back to a plain dispatch.
     */
    async run(op, options) {
      if (!storage || !locks) return this.dispatch(op, options);
      try {
        return await locks.request(LOCK_NAME, () => this.dispatch(op, options));
      } catch {
        return this.dispatch(op, options);
      }
    },

    /** Re-read storage after another tab (or focus) may have changed it. Never writes. @returns {boolean} changed */
    refresh() {
      if (!storage) return false;
      const fresh = readFresh({ repair: false });
      if (fresh.unavailable || fresh.unreadable) return false; // keep what we have; never replace data with nothing
      return adopt(fresh.state, fresh.readOnly, "remote");
    },
  };
}
