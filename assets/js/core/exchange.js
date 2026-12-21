// JSON export / import with validation.

import { migrateLegacyTasks } from "./legacy.js";
import { sanitizeTask } from "./schema.js";
import { findDuplicate } from "./tasks.js";
import { SCHEMA_VERSION } from "./storage.js";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_TASKS = 5000;

export function buildExport(tasks, now = new Date()) {
  return { app: "taskflow", schemaVersion: SCHEMA_VERSION, exportedAt: now.toISOString(), tasks };
}

export const serializeExport = (tasks, now) => JSON.stringify(buildExport(tasks, now), null, 2);

export function exportFilename(now = new Date()) {
  return `taskflow-export-${now.toISOString().slice(0, 10)}.json`;
}

/**
 * Parse and validate import text. Accepts a TaskFlow export or the raw legacy
 * array. Never throws.
 * @returns {{tasks: object[], errors: string[], warnings: string[]}}
 */
export function parseImport(text, now = new Date()) {
  const fail = (msg) => ({ tasks: [], errors: [msg], warnings: [] });
  if (typeof text !== "string" || !text.trim()) return fail("The file is empty.");
  if (text.length > MAX_IMPORT_BYTES) return fail("The file is too large (limit 5 MB).");

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("The file is not valid JSON.");
  }

  let rawTasks;
  const warnings = [];
  if (Array.isArray(data)) {
    // Legacy array export (contents of the old "tasks" key).
    const m = migrateLegacyTasks(data, now);
    rawTasks = m.tasks;
    warnings.push(...m.warnings);
  } else if (data && typeof data === "object" && data.app === "taskflow") {
    if (!Number.isInteger(data.schemaVersion) || data.schemaVersion > SCHEMA_VERSION) {
      return fail("This file was created by a newer or unknown version of TaskFlow.");
    }
    if (!Array.isArray(data.tasks)) return fail("The file has no task list.");
    rawTasks = data.tasks;
  } else {
    return fail("This does not look like a TaskFlow export.");
  }
  if (rawTasks.length > MAX_IMPORT_TASKS) return fail(`Too many tasks (limit ${MAX_IMPORT_TASKS}).`);

  const tasks = [];
  const errors = [];
  rawTasks.forEach((raw, i) => {
    const r = sanitizeTask(raw, { strict: true, now });
    if (r.task) tasks.push(r.task);
    else errors.push(`Task #${i + 1}: ${r.error}`);
  });
  return { tasks, errors, warnings };
}

/**
 * Merge imported tasks into existing ones without overwriting anything.
 * Skips tasks whose id or title already exists.
 */
export function mergeImported(existing, incoming) {
  const merged = [...existing];
  const ids = new Set(existing.map((t) => t.id));
  let skipped = 0;
  for (const t of incoming) {
    if (ids.has(t.id) || findDuplicate(merged, t.title)) {
      skipped++;
      continue;
    }
    merged.push(t);
    ids.add(t.id);
  }
  return { merged, added: merged.length - existing.length, skipped };
}
