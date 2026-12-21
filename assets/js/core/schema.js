// Normalizes untrusted task objects (from storage, import files) into the
// current task shape. Never throws; returns { task } or { error }.

import { isValidDateString } from "./dates.js";
import { LIMITS, PRIORITIES, STATUSES, newId } from "./tasks.js";

const isIso = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));

function canonicalPriority(value) {
  const hit = PRIORITIES.find((p) => p.toLowerCase() === String(value ?? "").trim().toLowerCase());
  return hit ?? null;
}

/**
 * @param {unknown} raw
 * @param {{strict?: boolean, now?: Date}} opts  strict: enforce length limits
 *        and reject unknown priorities (used for imports).
 */
export function sanitizeTask(raw, { strict = false, now = new Date() } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "not an object" };

  const title = typeof raw.title === "string" ? raw.title.trim().replace(/\s+/g, " ") : "";
  if (!title) return { error: "missing title" };
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (strict) {
    if (title.length > LIMITS.title) return { error: `title longer than ${LIMITS.title} characters` };
    if (description.length > LIMITS.description) {
      return { error: `description longer than ${LIMITS.description} characters` };
    }
  }

  let priority = canonicalPriority(raw.priority);
  if (!priority) {
    if (strict && raw.priority !== undefined) return { error: `invalid priority "${raw.priority}"` };
    priority = "Medium";
  }

  const status = STATUSES.includes(raw.status) ? raw.status : "todo";
  const nowIso = now.toISOString();
  const createdAt = isIso(raw.createdAt) ? new Date(raw.createdAt).toISOString() : nowIso;
  const updatedAt = isIso(raw.updatedAt) ? new Date(raw.updatedAt).toISOString() : createdAt;
  const completedAt =
    status === "completed" ? (isIso(raw.completedAt) ? new Date(raw.completedAt).toISOString() : updatedAt) : null;

  const task = {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 64) : newId(),
    title,
    description,
    priority,
    status,
    dueDate: isValidDateString(raw.dueDate) ? raw.dueDate : null,
    createdAt,
    updatedAt,
    completedAt,
  };
  // Preserve provenance notes from migration (never shown, never lost).
  if (raw.legacy && typeof raw.legacy === "object") task.legacy = raw.legacy;
  return { task };
}
