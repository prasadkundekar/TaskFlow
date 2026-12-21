// Migration from the pre-TaskFlow LocalStorage format (key "tasks").
//
// The old app scraped its DOM, so values are display strings:
//   { text, completed, createdAt: "Created: 12/7/2026, 3:17:00 PM",
//     dueDate: "Due Date: 2026-12-07", priority: "High",
//     description: "Description: ..." | "" }
// Known quirks handled here: label prefixes (sometimes repeated), stray
// whitespace, locale-formatted creation times, `completed` always false
// (completion was never persisted), voice-added free-text due dates.

import { dateToLocalString, isValidDateString } from "./dates.js";
import { PRIORITIES, newId } from "./tasks.js";

const stripLabel = (value, label) => {
  let s = String(value ?? "").trim();
  const re = new RegExp(`^${label}\\s*:\\s*`, "i");
  while (re.test(s)) s = s.replace(re, "").trim();
  return s;
};

/**
 * Parse "12/7/2026, 3:17:00 PM"-style strings. Day/month order is ambiguous
 * (en-US vs en-IN); we only trust the result when one number is > 12.
 * Returns an ISO string, or null when it cannot be determined safely.
 */
export function parseLegacyCreated(raw) {
  const s = stripLabel(raw, "Created");
  if (!s) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(s);
  if (!m) {
    const direct = Date.parse(s);
    return Number.isNaN(direct) ? null : new Date(direct).toISOString();
  }
  const [a, b, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let month, day;
  if (a > 12 && b <= 12) [day, month] = [a, b];
  else if (b > 12 && a <= 12) [month, day] = [a, b];
  else return null; // ambiguous (or invalid)
  let hour = Number(m[4]);
  const ampm = m[7]?.toLowerCase();
  if (ampm === "pm" && hour < 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  const d = new Date(year, month - 1, day, hour, Number(m[5]), Number(m[6] ?? 0));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseLegacyDue(raw) {
  const s = stripLabel(raw, "Due Date");
  if (!s) return { value: null, note: null };
  if (isValidDateString(s)) return { value: s, note: null };
  const parsed = dateToLocalString(new Date(s));
  // Free text like "December 5" parses without a year; only trust full dates.
  if (parsed && /\d{4}/.test(s)) return { value: parsed, note: null };
  return { value: null, note: `due date "${s}" could not be understood` };
}

/**
 * @param {unknown} legacy parsed JSON of the old "tasks" key
 * @returns {{tasks: object[], warnings: string[]}}
 */
export function migrateLegacyTasks(legacy, now = new Date()) {
  const warnings = [];
  const tasks = [];
  if (!Array.isArray(legacy)) {
    return { tasks, warnings: ["Legacy data is not a list of tasks; nothing was migrated."] };
  }
  const nowIso = now.toISOString();

  legacy.forEach((entry, i) => {
    const label = `Task #${i + 1}`;
    const title = typeof entry?.text === "string" ? entry.text.trim().replace(/\s+/g, " ") : "";
    if (!title) {
      warnings.push(`${label}: skipped (no title).`);
      return;
    }
    const notes = {};

    const priority = PRIORITIES.find(
      (p) => p.toLowerCase() === stripLabel(entry.priority, "Priority").toLowerCase()
    );
    if (!priority) notes.priority = `unknown priority "${entry.priority}", set to Medium`;

    const due = parseLegacyDue(entry.dueDate);
    if (due.note) notes.dueDate = due.note;

    const createdIso = parseLegacyCreated(entry.createdAt);
    if (!createdIso) notes.createdAt = `original creation time "${entry.createdAt}" kept as text`;

    const completed = entry.completed === true;
    const createdAt = createdIso ?? nowIso;
    tasks.push({
      id: newId(),
      title,
      description: stripLabel(entry.description, "Description"),
      priority: priority ?? "Medium",
      status: completed ? "completed" : "todo",
      dueDate: due.value,
      createdAt,
      updatedAt: createdAt,
      completedAt: completed ? createdAt : null,
      legacy: { index: i, migratedAt: nowIso, ...(Object.keys(notes).length ? { notes } : {}) },
    });
    for (const n of Object.values(notes)) warnings.push(`${label} "${title}": ${n}.`);
  });
  return { tasks, warnings };
}
