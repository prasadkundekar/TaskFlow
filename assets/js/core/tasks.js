// Task model: creation, validation, duplicate detection, sorting.
// Pure functions only (no DOM, no storage) so they can be unit tested and
// mirrored by the PHP backend in a later phase.

import { isPastDate, isValidDateString, todayLocal } from "./dates.js";

export const PRIORITIES = ["Low", "Medium", "High"];
export const STATUSES = ["todo", "in_progress", "on_hold", "completed"];
export const LIMITS = { title: 200, description: 2000 };
export const ERR_DUPLICATE = "This task is already present.";

const PRIORITY_RANK = { Low: 1, Medium: 2, High: 3 };

export function newId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  // crypto.randomUUID needs a secure context; plain-http deployments lack it.
  const bytes = new Uint8Array(16);
  if (c && c.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const isCompleted = (task) => task.status === "completed";

/** Canonical form used for duplicate comparison. */
export function normalizeTitle(title) {
  return String(title ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/** Is there another task with the same (normalized) title? */
export function findDuplicate(tasks, title, excludeId = null) {
  const key = normalizeTitle(title);
  if (!key) return null;
  return tasks.find((t) => t.id !== excludeId && normalizeTitle(t.title) === key) ?? null;
}

/**
 * Validate user input for creating/editing a task.
 * Returns { ok, errors: string[], value }. `value` holds cleaned fields.
 *
 * options:
 *  - tasks:      existing tasks (duplicate check)
 *  - existing:   the task being edited (null when creating)
 *  - today:      "YYYY-MM-DD", injectable for tests
 */
export function validateTaskInput(input, { tasks = [], existing = null, today = todayLocal() } = {}) {
  const errors = [];
  const title = String(input.title ?? "").trim().replace(/\s+/g, " ");
  const description = String(input.description ?? "").trim();
  const priority = input.priority || existing?.priority || "Medium";
  const dueDate = input.dueDate ? String(input.dueDate).trim() : null;

  if (!title) errors.push("Task title should be filled!");
  else if (title.length > LIMITS.title) errors.push(`Title must be at most ${LIMITS.title} characters.`);

  if (description.length > LIMITS.description) {
    errors.push(`Description must be at most ${LIMITS.description} characters.`);
  }

  if (!PRIORITIES.includes(priority)) errors.push("Please select a valid priority.");

  // A task whose date could not be migrated may stay undated; otherwise required.
  const dueRequired = !existing || existing.dueDate !== null;
  if (!dueDate) {
    if (dueRequired) errors.push("Please specify a due date!");
  } else if (!isValidDateString(dueDate)) {
    errors.push("Due date is not a valid date (use YYYY-MM-DD).");
  } else if (isPastDate(dueDate, today) && dueDate !== existing?.dueDate) {
    // Past dates are rejected only when the date is new or changed, so overdue
    // tasks can still be edited without touching their date.
    errors.push("Due date has already passed!");
  }

  if (title && findDuplicate(tasks, title, existing?.id ?? null)) {
    errors.push(ERR_DUPLICATE);
  }

  return { ok: errors.length === 0, errors, value: { title, description, priority, dueDate } };
}

export function createTask(fields, now = new Date()) {
  const ts = now.toISOString();
  return {
    id: newId(),
    title: fields.title,
    description: fields.description ?? "",
    priority: fields.priority ?? "Medium",
    status: "todo",
    dueDate: fields.dueDate ?? null,
    createdAt: ts,
    updatedAt: ts,
    completedAt: null,
  };
}

export function updateTask(task, fields, now = new Date()) {
  return { ...task, ...fields, updatedAt: now.toISOString() };
}

export function setCompleted(task, completed, now = new Date()) {
  const ts = now.toISOString();
  return {
    ...task,
    status: completed ? "completed" : "todo",
    completedAt: completed ? ts : null,
    updatedAt: ts,
  };
}

// ---- Sorting (view-level; never rewrites stored order) --------------------

export const SORT_MODES = ["manual", "priorityDesc", "priorityAsc", "dueAsc", "dueDesc"];

/** Undated tasks always sort last, whichever direction is chosen. */
function byDue(a, b, dir) {
  if (a.dueDate === b.dueDate) return 0;
  if (a.dueDate === null) return 1;
  if (b.dueDate === null) return -1;
  return a.dueDate < b.dueDate ? -dir : dir;
}

export function sortTasks(tasks, mode = "manual") {
  const list = [...tasks]; // Array#sort is stable (ES2019); equal items keep order.
  switch (mode) {
    case "priorityDesc":
      return list.sort((a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]);
    case "priorityAsc":
      return list.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    case "dueAsc":
      return list.sort((a, b) => byDue(a, b, 1));
    case "dueDesc":
      return list.sort((a, b) => byDue(a, b, -1));
    default:
      return list;
  }
}

export function searchTasks(tasks, term) {
  const q = String(term ?? "").trim().toLocaleLowerCase();
  if (!q) return tasks;
  return tasks.filter(
    (t) => t.title.toLocaleLowerCase().includes(q) || t.description.toLocaleLowerCase().includes(q)
  );
}
