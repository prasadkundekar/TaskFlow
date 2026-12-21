// Application entry point: wires the DOM to the task state.
// State lives in memory (`state`); the DOM is a pure render of it.

import { todayLocal } from "./core/dates.js";
import { MAX_IMPORT_BYTES, exportFilename, parseImport, serializeExport } from "./core/exchange.js";
import { KEYS } from "./core/storage.js";
import { changedFields, createStore, ops } from "./core/store.js";
import { ERR_DUPLICATE, createTask, validateTaskInput } from "./core/tasks.js";
import { makeContext, selectAllTasks, viewCounts } from "./core/selectors.js";
import { createRouter } from "./ui/router.js";
import { createShell } from "./ui/shell.js";
import { renderTask } from "./ui/task-item.js";
import { renderDashboard } from "./ui/dashboard.js";
import { renderViews } from "./ui/views.js";
import { createThemeController } from "./ui/theme.js";
import { showError, showNotice, showSuccess } from "./ui/messages.js";
import { alertDialog, confirmDelete, confirmDeleteAll } from "./ui/modal.js";

const $ = (id) => document.getElementById(id);
const el = {
  form: $("addForm"),
  title: $("item"),
  description: $("description"),
  priority: $("priority"),
  dueDate: $("dueDate"),
  add: $("submitBtn"),
  edit: $("editTask"),
  cancelEdit: $("cancelEdit"),
  heading: $("maintitle"),
  list: $("taskList"),
  actions: $("taskActions"),
  empty: $("emptyState"),
  noMatches: $("noMatches"),
  count: $("resultCount"),
  search: $("searchBar"),
  sort: $("sortSelect"),
  clearAll: $("clearAllTasks"),
  themeSwitch: $("theme-switcher"),
  newTask: $("newTaskBtn"),
  exportBtn: $("exportBtn"),
  importBtn: $("importBtn"),
  importFile: $("importFile"),
  main: $("main"),
};

let storage = null;
try {
  storage = window.localStorage;
} catch {
  /* storage blocked */
}

// All task changes go through the store (core/store.js): operations applied to the
// latest stored data, so another open tab's changes are never overwritten.
const store = createStore({ storage });
let state = store.state;
let editingId = null;
let editBase = null; // the task as it was when editing began (for field-level merging)
let editWarned = false;
let searchTerm = "";

const setDue = (v) => (el.dueDate.value = v ?? "");

// ---- state changes ----------------------------------------------------------

const STORE_ERRORS = {
  "read-only": "Data is read-only (written by a newer version).",
  storage: "Could not save: browser storage is full or blocked. Export your tasks to keep a copy.",
};

/** Explain a refused operation. The store has already adopted the newer data (if any). */
function reportStoreFailure(res, gone = "That task no longer exists (it was deleted in another tab).") {
  showError(res.reason === "missing" ? gone : (STORE_ERRORS[res.reason] ?? "Could not complete that change."));
}

/**
 * Every change goes through the store's cross-tab write lock, which makes it asynchronous.
 * `data-busy` on <body> says "a change is being saved" (used by tests; harmless to users).
 */
let inflight = 0;
async function commit(op, options) {
  inflight++;
  document.body.dataset.busy = "true";
  try {
    return await store.run(op, options);
  } finally {
    if (--inflight === 0) delete document.body.dataset.busy;
  }
}

async function setSort(mode) {
  const res = await commit(ops.setSort(mode), { keepOnWriteFailure: true });
  if (!res.ok && res.reason !== "storage") reportStoreFailure(res);
  render(); // also resets the <select> if the change was refused
}

/** Tell assistive technology (not sighted users) that another tab changed the list. */
function announce(text) {
  const live = $("syncStatus");
  live.textContent = "";
  requestAnimationFrame(() => (live.textContent = text));
}

/** Another tab (or a re-sync) changed the data: keep the open edit form honest. */
function onRemoteChange(next) {
  announce("The task list was updated from another tab.");
  if (!editingId) return;
  const current = next.tasks.find((t) => t.id === editingId);
  if (!current) {
    resetForm();
    showNotice({ level: "warn", text: "The task you were editing was deleted in another tab." });
  } else if (editBase && current.updatedAt !== editBase.updatedAt && !editWarned) {
    editWarned = true;
    showNotice({ level: "info", text: "This task was changed in another tab. When you save, only the fields you edited are applied." });
  }
}

let renderedToday = null;

/** Re-read storage (focus regained, missed event) and refresh a view left open past midnight. */
function resync() {
  const changed = store.refresh();
  if (!changed && renderedToday !== todayLocal()) render();
}

// ---- rendering --------------------------------------------------------------
// Only the visible view is painted. Any data/search/date change marks every view stale;
// a stale view is painted when it is next shown. (At 2,000 tasks this is ~5x less DOM work.)

let shell = null;
let router = null;
let focusFormOnRoute = false;
const ROUTE_IDS = ["dashboard", "my-day", "upcoming", "all", "completed"];
const stale = new Set(ROUTE_IDS);

function paintAllTasks(ctx) {
  const visible = selectAllTasks(state.tasks, { sortMode: state.prefs.sort, search: searchTerm });
  el.list.replaceChildren(...visible.map((t) => renderTask(t, { ctx })));
  const has = state.tasks.length > 0;
  el.actions.style.display = has ? "flex" : "none";
  el.empty.hidden = has;
  el.noMatches.hidden = !has || visible.length > 0;
  el.count.textContent = has ? `Showing ${visible.length} of ${state.tasks.length} task${state.tasks.length === 1 ? "" : "s"}` : "";
  el.sort.value = state.prefs.sort;
}

/** Paint the visible view if it is out of date. Cheap when nothing changed. */
function paint() {
  const id = router?.current?.id;
  if (!id || !stale.has(id)) return;
  stale.delete(id);
  const ctx = makeContext({ today: todayLocal() });
  if (id === "all") paintAllTasks(ctx);
  else if (id === "dashboard") renderDashboard({ tasks: state.tasks, ctx });
  else renderViews({ tasks: state.tasks, ctx, search: searchTerm, only: id });
}

function render() {
  const ctx = makeContext({ today: todayLocal() });
  renderedToday = ctx.today;
  for (const id of ROUTE_IDS) stale.add(id);
  shell?.setCounts(viewCounts(state.tasks, ctx));
  paint();
}

// ---- keyboard focus after the DOM under it is rebuilt -------------------------

/** Remember where focus was in a task row, and which row is its neighbour. Call BEFORE the change. */
function focusPlan(li, selector) {
  const sibling = li.nextElementSibling ?? li.previousElementSibling;
  return { id: li.dataset.id, neighborId: sibling?.dataset.id ?? null, selector, view: router.current.id };
}

/**
 * A list is rebuilt after every change, which would drop keyboard focus to <body>. Put it back on the
 * same control of the same task, else the neighbouring task, else the first empty-state action,
 * else the page heading. Leaves focus alone if the user has since moved it somewhere real.
 */
function restoreFocus(plan) {
  const active = document.activeElement;
  if (!plan || (active && active !== document.body && active.isConnected)) return;
  const root = document.querySelector(`[data-view="${plan.view}"]`);
  const find = (id) => (id ? root?.querySelector(`li[data-id="${CSS.escape(id)}"] ${plan.selector}`) : null);
  (find(plan.id) ?? find(plan.neighborId) ?? root?.querySelector(".empty a, .empty button") ?? $("page-title")).focus();
}

// ---- form -------------------------------------------------------------------

function resetForm() {
  editingId = null;
  editBase = null;
  editWarned = false;
  el.title.value = "";
  el.description.value = "";
  el.priority.value = "";
  setDue("");
  el.heading.textContent = "Add a task";
  el.edit.style.display = "none";
  el.cancelEdit.style.display = "none";
  el.add.style.display = "inline-flex";
  el.add.disabled = true;
}

/** Scroll to and focus the form. It lives on All Tasks, so go there first if needed. */
function focusForm() {
  if (router.current?.id === "all") {
    el.form.scrollIntoView({ block: "start" });
    el.title.focus();
  } else {
    focusFormOnRoute = true;
    router.navigate("all");
  }
}

function startEdit(task) {
  editingId = task.id;
  editBase = { ...task };
  editWarned = false;
  el.title.value = task.title;
  el.description.value = task.description;
  el.priority.value = task.priority;
  setDue(task.dueDate);
  el.heading.textContent = "Edit task";
  el.edit.style.display = "inline-flex";
  el.cancelEdit.style.display = "inline-flex";
  el.add.style.display = "none";
  el.add.disabled = false; // keep Enter-to-submit working: the (hidden) default button must be enabled
  focusForm();
}

async function reportErrors(errors) {
  if (errors.includes(ERR_DUPLICATE)) await alertDialog(ERR_DUPLICATE);
  else showError(errors.join(" "));
}

let submitting = false;

async function onSubmit(event) {
  event.preventDefault();
  if (submitting) return; // a double click / double Enter must not submit twice
  submitting = true;
  el.form.setAttribute("aria-busy", "true");
  try {
    await submitForm();
  } finally {
    submitting = false;
    el.form.removeAttribute("aria-busy");
  }
}

async function submitForm() {
  const existing = editingId ? state.tasks.find((t) => t.id === editingId) : null;
  if (editingId && !existing) {
    resetForm();
    return;
  }
  const input = {
    title: el.title.value,
    description: el.description.value,
    priority: el.priority.value,
    dueDate: el.dueDate.value,
  };
  const result = validateTaskInput(input, { tasks: state.tasks, existing });
  if (!result.ok) {
    await reportErrors(result.errors);
    return;
  }
  if (existing) {
    const base = editBase ?? existing;
    const res = await commit(ops.editTask(existing.id, changedFields(base, result.value), base));
    if (res.ok) {
      if (res.meta?.conflicts?.length) {
        showNotice({ level: "warn", text: `Another tab changed the same field(s) (${res.meta.conflicts.join(", ")}) of this task. Your edit replaced that newer change.` });
      } else showSuccess("Task edited successfully!");
      resetForm();
    } else if (res.reason === "duplicate") await alertDialog(ERR_DUPLICATE);
    else if (res.reason === "missing") {
      resetForm();
      showError("This task was deleted in another tab, so your changes were not saved.");
    } else reportStoreFailure(res);
  } else {
    const res = await commit(ops.addTask(createTask(result.value)));
    if (res.ok) {
      showSuccess("Task added successfully!");
      resetForm();
    } else if (res.reason === "duplicate") await alertDialog(ERR_DUPLICATE); // became a duplicate in another tab
    else reportStoreFailure(res);
  }
}

// ---- undo -------------------------------------------------------------------
// Undo is just another store operation (never a rollback of the whole list), and it is guarded:
//  - delete:   puts the stored task back near its old position; refused if its id or title is taken.
//  - complete: restores the previous state only if nobody has touched the task since.
// Only the most recent change can be undone, and only while its toast is on screen.

const UNDO_ERRORS = {
  missing: "Could not undo: the task was deleted in another tab.",
  changed: "Could not undo: the task was changed in another tab, so your newer data was kept.",
  duplicate: "Could not undo: a task with that title exists now.",
  exists: "That task was already restored.",
};

async function runUndo(op, doneText, plan) {
  const res = await commit(op);
  if (res.ok) {
    showSuccess(doneText);
    restoreFocus(plan);
  } else if (UNDO_ERRORS[res.reason]) showError(UNDO_ERRORS[res.reason]);
  else reportStoreFailure(res);
}

const short = (title) => (title.length > 40 ? `${title.slice(0, 40)}…` : title);

// ---- list actions -----------------------------------------------------------

async function onListClick(event) {
  if (event.target.closest("[data-new-task]")) {
    focusForm();
    return;
  }
  const target = event.target.closest("[data-action]");
  const li = event.target.closest("li[data-id]");
  if (!target || !li) return;
  const task = state.tasks.find((t) => t.id === li.dataset.id);
  if (!task) return;

  if (target.dataset.action === "edit") startEdit(task);
  else if (target.dataset.action === "delete") {
    const plan = focusPlan(li, 'button[data-action="delete"]');
    if (await confirmDelete("Are you sure you want to delete this task?")) {
      const res = await commit(ops.deleteTask(task.id));
      if (res.ok) {
        if (editingId === task.id) resetForm();
        const removed = res.meta?.removed;
        const undo = removed && { label: "Undo", onClick: () => runUndo(ops.restoreTask(removed, res.meta.index), `Restored "${short(removed.title)}".`, { ...plan, id: removed.id }) };
        showSuccess("Task deleted successfully!", 5000, undo);
      } else reportStoreFailure(res);
      restoreFocus(plan);
    }
  }
}

async function onListChange(event) {
  const target = event.target;
  if (target.dataset?.action !== "toggle") return;
  const li = target.closest("li[data-id]");
  const id = li?.dataset.id;
  const plan = focusPlan(li, 'input[data-action="toggle"]');
  const completing = target.checked;
  const title = state.tasks.find((t) => t.id === id)?.title ?? "";
  const res = await commit(ops.setCompleted(id, completing));
  if (!res.ok) reportStoreFailure(res);
  if (!res.ok || !res.written) render(); // revert or re-sync the checkbox
  const m = res.meta;
  if (res.ok && res.written && m?.before) {
    const undo = { label: "Undo", onClick: () => runUndo(ops.restoreSnapshot(id, m.before, m.after), `Restored "${short(title)}".`, plan) };
    showSuccess(completing ? `Completed "${short(title)}".` : `Reopened "${short(title)}".`, 5000, undo);
  }
  restoreFocus(plan);
}

// ---- export / import --------------------------------------------------------

function onExport() {
  const blob = new Blob([serializeExport(state.tasks)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = exportFilename();
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showSuccess(`Exported ${state.tasks.length} task(s).`);
}

async function onImportFile() {
  const file = el.importFile.files[0];
  el.importFile.value = "";
  if (!file) return;
  // Refuse oversized files before reading them into memory (parseImport checks again as a backstop).
  if (file.size > MAX_IMPORT_BYTES) {
    showError("Nothing imported. The file is too large (limit 5 MB).", 8000);
    return;
  }
  const { tasks, errors, warnings } = parseImport(await file.text());
  if (!tasks.length) {
    showError(`Nothing imported. ${errors.slice(0, 3).join(" ")}`, 8000);
    return;
  }
  const res = await commit(ops.importTasks(tasks));
  if (!res.ok) {
    reportStoreFailure(res);
    return;
  }
  const { added, skipped } = res.meta;
  const parts = [`Imported ${added} task(s).`];
  if (skipped) parts.push(`${skipped} duplicate(s) skipped.`);
  if (errors.length) parts.push(`${errors.length} invalid (${errors.slice(0, 2).join("; ")}).`);
  if (warnings.length) parts.push(`${warnings.length} note(s).`);
  showNotice({ level: errors.length || warnings.length ? "warn" : "info", text: parts.join(" ") });
}

// ---- misc wiring ------------------------------------------------------------

function init() {
  const theme = createThemeController({
    storage,
    onChange: ({ preference }) => {
      const radio = $(`theme-${preference}`);
      if (radio) radio.checked = true;
    },
  });
  el.themeSwitch.addEventListener("change", (e) => {
    const result = theme.setPreference(e.target.value);
    if (!result.persisted && storage) showError("Could not save your theme choice (browser storage is full or blocked).");
  });

  shell = createShell({ storage });
  router = createRouter({
    onRoute: (route, { initial }) => {
      shell.setRoute(route, { focus: !initial });
      paint();
      if (focusFormOnRoute && route.id === "all") {
        focusFormOnRoute = false;
        el.form.scrollIntoView({ block: "start" });
        el.title.focus();
      }
    },
  });

  $("skipLink").addEventListener("click", (e) => {
    e.preventDefault();
    el.main.focus();
  });
  el.newTask.addEventListener("click", focusForm);

  el.add.disabled = true;
  el.title.addEventListener("input", () => (el.add.disabled = !el.title.value.trim()));
  el.form.addEventListener("submit", onSubmit);
  el.form.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && editingId) resetForm();
  });
  el.cancelEdit.addEventListener("click", () => {
    resetForm();
    el.title.focus();
  });

  // One delegated pair serves every view that lists tasks.
  el.main.addEventListener("click", onListClick);
  el.main.addEventListener("change", onListChange);
  el.search.addEventListener("input", () => {
    searchTerm = el.search.value;
    // Search filters the view you are on. Only the Dashboard placeholder has no list: go to All Tasks.
    if (router.current?.id === "dashboard") router.navigate("all");
    render();
  });
  el.sort.addEventListener("change", () => setSort(el.sort.value));
  // Ctrl/Cmd+Z undoes the last delete/complete while its "Undo" toast is showing (not while typing).
  document.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
    const undo = document.querySelector("#lblsuccess [data-toast-action]");
    if (undo) {
      e.preventDefault();
      undo.click();
    }
  });

  el.clearAll.addEventListener("click", async () => {
    if (!state.tasks.length) return;
    if (await confirmDeleteAll("Are you sure you want to delete all tasks? Export first if you want a copy.")) {
      const res = await commit(ops.deleteTasks(state.tasks.map((t) => t.id)));
      if (res.ok) {
        resetForm();
        showSuccess("All tasks deleted.");
        // Tasks another tab added after this tab last synced are not ours to delete.
        if (res.meta.kept) showNotice({ level: "info", text: `${res.meta.kept} task(s) added in another tab were kept.` });
      } else reportStoreFailure(res);
    }
  });

  el.exportBtn.addEventListener("click", onExport);
  el.importBtn.addEventListener("click", () => el.importFile.click());
  el.importFile.addEventListener("change", onImportFile);

  // ---- multi-tab sync -------------------------------------------------------
  store.subscribe(({ state: next, source }) => {
    state = next;
    render();
    if (source === "remote") onRemoteChange(next);
  });
  // The `storage` event fires in OTHER tabs only, so a tab never reacts to its own write.
  window.addEventListener("storage", (e) => {
    if (storage && e.storageArea === storage && (e.key === null || e.key === KEYS.v2)) store.refresh();
  });
  // Safety net if an event was missed (throttled background tab, bfcache restore).
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && resync());
  window.addEventListener("focus", resync);
  window.addEventListener("pageshow", (e) => e.persisted && resync());

  store.notices.forEach(showNotice);
  render();
  router.start();
  document.body.dataset.ready = "true";
}

init();
