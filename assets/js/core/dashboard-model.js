// Pure model for the Dashboard page (Stage 6). No DOM, storage or system clock:
// "today" arrives through ctx like in every other selector.
//
// Everything is derived from the Stage 1 selectors (computeStats, completionsByDay,
// completionTrend, recentActivity) so the Dashboard, the sidebar badges and the
// task views can never disagree. The only new logic is the breakdown by status
// and splitting "recently completed" from "recently updated".
//
// Honesty rules: nothing is invented. The app records one completedAt and one
// updatedAt per task, so "recent activity" is exactly that: no history of
// deleted tasks, no earlier states of a task.

import { STATUSES, isCompleted } from "./tasks.js";
import { PRIORITIES } from "./tasks.js";
import { completionInfo } from "./view-models.js";
import { completionTrend, completionsByDay, computeStats, makeContext, recentActivity } from "./selectors.js";

const ctxOf = (c) => (c && c.horizon ? c : makeContext(c));
const clean = (tasks) => (Array.isArray(tasks) ? tasks.filter((t) => t && typeof t === "object" && !Array.isArray(t)) : []);
const ms = (v) => {
  const n = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(n) ? null : n;
};
const idOf = (t) => String(t.id ?? "");

export const STATUS_LABELS = Object.freeze({
  todo: "To do",
  in_progress: "In progress",
  on_hold: "On hold",
  completed: "Completed",
});

/** Rows for the priority chart, High first. `other` only appears if some task has an unknown priority. */
function priorityRows(stats) {
  const rows = [...PRIORITIES].reverse().map((key) => ({ key, total: stats.priority[key].total, open: stats.priority[key].open }));
  if (stats.priority.other.total) rows.push({ key: "other", total: stats.priority.other.total, open: stats.priority.other.open });
  return rows.map((r) => ({ ...r, done: r.total - r.open }));
}

/** Count of tasks per status. Sums to the number of tasks; unknown statuses are reported, not dropped. */
export function statusBreakdown(tasks) {
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  let other = 0;
  for (const t of clean(tasks)) {
    if (Object.hasOwn(counts, t.status)) counts[t.status]++;
    else other++;
  }
  const rows = STATUSES.map((key) => ({ key, label: STATUS_LABELS[key], count: counts[key] }));
  if (other) rows.push({ key: "other", label: "Other", count: other });
  return rows;
}

/** Newest completions that have a usable completion time, with on-time info. */
export function recentlyCompleted(tasks, ctx, limit = 5) {
  const c = ctxOf(ctx);
  return clean(tasks)
    .filter((t) => isCompleted(t) && ms(t.completedAt) !== null)
    .sort((a, b) => ms(b.completedAt) - ms(a.completedAt) || (idOf(a) < idOf(b) ? -1 : 1))
    .slice(0, limit)
    .map((task) => ({ task, at: task.completedAt, info: completionInfo(task, c) }));
}

/**
 * Tasks changed after they were created. A task's own completion is not an "update"
 * (it already appears under completed), and a task that was never touched has none.
 * Uses the same rule as recentActivity so the two can't drift apart.
 */
export function recentlyUpdated(tasks, limit = 5) {
  const all = clean(tasks);
  const byId = new Map(all.map((t) => [idOf(t), t]));
  return recentActivity(all, { limit: Math.max(all.length * 3, 1) })
    .filter((e) => e.type === "updated" && byId.has(e.taskId))
    .slice(0, limit)
    .map((e) => ({ task: byId.get(e.taskId), at: e.at }));
}

/**
 * @returns the whole Dashboard in one consistent pass:
 *   summary    total / completed / pending / overdue (+ dueToday, completionRate)
 *   weekly     last 7 local days of completions, with `max` for scaling and `unplaced`
 *   trend      this 7 days vs the 7 before
 *   priority   rows High/Medium/Low (open + done)
 *   status     rows To do / In progress / On hold / Completed
 *   recent     { completed, updated }
 */
export function buildDashboardModel(tasks, ctx, { recentLimit = 5 } = {}) {
  const c = ctxOf(ctx);
  const all = clean(tasks);
  const stats = computeStats(all, c);
  const weekly = completionsByDay(all, c, 7);
  return {
    today: c.today,
    hasTasks: stats.total > 0,
    summary: {
      total: stats.total,
      completed: stats.completed,
      pending: stats.pending,
      overdue: stats.overdue,
      dueToday: stats.dueToday,
      completionRate: stats.completionRate,
    },
    weekly: { ...weekly, max: Math.max(0, ...weekly.days.map((d) => d.count)) },
    trend: completionTrend(all, c),
    priority: priorityRows(stats),
    status: statusBreakdown(all),
    recent: { completed: recentlyCompleted(all, c, recentLimit), updated: recentlyUpdated(all, recentLimit) },
  };
}

/** Y-axis ticks for a count chart: whole numbers only, at most ~4 intervals. */
export function niceTicks(max) {
  const top = Math.max(1, Math.ceil(max));
  const step = Math.max(1, Math.ceil(top / 4));
  const last = Math.ceil(top / step) * step;
  const ticks = [];
  for (let v = 0; v <= last; v += step) ticks.push(v);
  return ticks;
}
