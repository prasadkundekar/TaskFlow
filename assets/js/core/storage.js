// Versioned LocalStorage persistence.
//
//  taskflow:v2              current data  { version, tasks[], prefs }
//  tasks                    legacy data   (never modified or deleted by us)
//  taskflow:legacy-backup   verbatim copy of legacy data taken at migration
//  taskflow:corrupt:<ts>    verbatim copy of an unreadable v2 payload
//
// `storage` is injected (window.localStorage in the browser, a fake in tests).

import { migrateLegacyTasks } from "./legacy.js";
import { sanitizeTask } from "./schema.js";

export const SCHEMA_VERSION = 2;
export const KEYS = {
  v2: "taskflow:v2",
  legacy: "tasks",
  legacyBackup: "taskflow:legacy-backup",
  corruptPrefix: "taskflow:corrupt:",
  theme: "taskflow:theme",
  oldTheme: "dark-mode",
};

export const emptyState = () => ({ version: SCHEMA_VERSION, tasks: [], prefs: { sort: "manual" } });

function safeGet(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage, key, value) {
  try {
    storage.setItem(key, value);
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

function hydrate(doc, now) {
  const state = emptyState();
  const dropped = [];
  (Array.isArray(doc.tasks) ? doc.tasks : []).forEach((raw, i) => {
    const r = sanitizeTask(raw, { now });
    if (r.task) state.tasks.push(r.task);
    else dropped.push(`Stored task #${i + 1}: ${r.error}`);
  });
  if (typeof doc.prefs?.sort === "string") state.prefs.sort = doc.prefs.sort;
  return { state, dropped };
}

/**
 * Load state, migrating legacy data on first run.
 * @returns {{state, notices: {level:'info'|'warn'|'error', text:string}[], readOnly:boolean}}
 */
export function loadState(storage, now = new Date()) {
  const notices = [];
  const raw = safeGet(storage, KEYS.v2);

  if (raw !== null) {
    let doc;
    try {
      doc = JSON.parse(raw);
    } catch {
      doc = null;
    }
    if (!doc || typeof doc !== "object") {
      const key = `${KEYS.corruptPrefix}${now.getTime()}`;
      safeSet(storage, key, raw);
      notices.push({
        level: "error",
        text: `Saved data was unreadable. A copy was kept in browser storage under "${key}"; starting empty.`,
      });
      return { state: emptyState(), notices, readOnly: false };
    }
    if (Number(doc.version) > SCHEMA_VERSION) {
      notices.push({
        level: "error",
        text: "Saved data was written by a newer version of TaskFlow. It is shown read-only to avoid data loss.",
      });
      return { ...hydrate(doc, now), notices, readOnly: true };
    }
    const { state, dropped } = hydrate(doc, now);
    if (dropped.length) {
      notices.push({ level: "warn", text: `${dropped.length} stored task(s) were invalid and ignored: ${dropped.join("; ")}` });
    }
    return { state, notices, readOnly: false };
  }

  const legacyRaw = safeGet(storage, KEYS.legacy);
  if (legacyRaw !== null) {
    if (safeGet(storage, KEYS.legacyBackup) === null) safeSet(storage, KEYS.legacyBackup, legacyRaw);
    let parsed;
    try {
      parsed = JSON.parse(legacyRaw);
    } catch {
      notices.push({
        level: "error",
        text: `Old task data could not be read. It was left untouched in browser storage (keys "${KEYS.legacy}" and "${KEYS.legacyBackup}").`,
      });
      return { state: emptyState(), notices, readOnly: false };
    }
    const { tasks, warnings } = migrateLegacyTasks(parsed, now);
    const state = { ...emptyState(), tasks };
    const saved = persist(storage, state);
    if (!saved.ok) {
      notices.push({ level: "error", text: "Your old tasks were loaded but could not be saved (browser storage is full or blocked)." });
    } else if (tasks.length || warnings.length) {
      notices.push({
        level: warnings.length ? "warn" : "info",
        text: `Migrated ${tasks.length} task(s) from the previous version. Your original data is kept as a backup.` +
          (warnings.length ? ` Notes: ${warnings.join(" ")}` : ""),
      });
    }
    return { state, notices, readOnly: false };
  }

  return { state: emptyState(), notices, readOnly: false };
}

function persist(storage, state) {
  const doc = { version: SCHEMA_VERSION, tasks: state.tasks, prefs: state.prefs };
  return safeSet(storage, KEYS.v2, JSON.stringify(doc));
}

/** @returns {{ok:boolean, error?:unknown}} */
export function saveState(storage, state) {
  return persist(storage, state);
}

/** Theme preference: "dark" | "light" | null (follow the OS). */
export function loadTheme(storage) {
  const v = safeGet(storage, KEYS.theme);
  if (v === "dark" || v === "light") return v;
  const old = safeGet(storage, KEYS.oldTheme); // legacy key: "enabled" | "null"
  if (old === "enabled") return "dark";
  return null;
}

export function saveTheme(storage, theme) {
  return safeSet(storage, KEYS.theme, theme);
}
