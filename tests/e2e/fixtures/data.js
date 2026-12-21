// Fixtures: exactly what the pre-TaskFlow app wrote, including its quirks.

/** Old-format `tasks` payload (display strings scraped from the DOM). */
export const LEGACY_TASKS = [
  { text: "Pay rent", completed: false, createdAt: "Created: 25/11/2026, 10:15:00 am", dueDate: "Due Date: 2099-12-10", priority: "High", description: "Description: landlord" },
  { text: "Gym", completed: false, createdAt: "Created: 26/11/2026, 7:00:00 am", dueDate: "Due Date: 2099-12-05", priority: "Low", description: "" },
  // quirks from the old reload bug: repeated label prefix + extra whitespace
  { text: "Buy milk", completed: false, createdAt: "Created:  3/4/2026, 1:00:00 PM", dueDate: "Due Date:  2099-01-20", priority: "Medium", description: "Description:  Description:  2 litres" },
];
export const legacyRaw = () => JSON.stringify(LEGACY_TASKS);

/** Voice-added task: free-text due date, ambiguous creation date, odd priority. */
export const LEGACY_WITH_WARNINGS = [
  { text: "Voice task", completed: false, createdAt: "Created: 3/4/2026, 1:00:00 PM", dueDate: "Due Date: tomorrow", priority: "urgent", description: "" },
  { text: "Normal", completed: false, createdAt: "Created: 25/11/2026, 10:15:00 am", dueDate: "Due Date: 2099-01-01", priority: "Low", description: "" },
];

const iso = "2026-11-30T10:00:00.000Z";
export const mkTask = (over = {}) => ({
  id: over.id ?? `id-${Math.random().toString(36).slice(2, 10)}`,
  title: "Task", description: "", priority: "Medium", status: "todo",
  dueDate: "2099-01-01", createdAt: iso, updatedAt: iso, completedAt: null, ...over,
});

/** Build a v2 storage entry. Pretty-printed on purpose: any silent re-write by
 *  the app would change the bytes and be caught by byte-equality assertions. */
export const v2Raw = (tasks, prefs = { sort: "manual" }) =>
  JSON.stringify({ version: 2, tasks, prefs }, null, 1);
