// Pure selectors: view filtering, dashboard statistics, activity.
//
// Rules (Phase 2, Stage 1):
//  - PURE: no DOM, no storage, no system clock. "Today" comes from a context
//    (`makeContext({ today })`); inputs are never mutated; same input => same
//    output regardless of input order (all sorts end in an `id` tiebreak).
//  - NO DOUBLE COUNTING: every task is classified into exactly one DUE_STATE
//    (see classifyTask). All counters are sums over that partition, so
//        total     = completed + pending
//        pending   = overdue + dueToday + upcoming + later + noDate
//    and "My Day" + "Upcoming" together contain every open task exactly once.
//  - Defensive about data, strict about "today": a malformed `dueDate` counts
//    as "no date", but an invalid `today` throws (it is a caller bug).
//
// Definitions (approved for Phase 2):
//   pending     any status except "completed" (todo, in_progress, on_hold)
//   overdue     pending, due before today
//   dueToday    pending, due today
//   upcoming    pending, due in the next 7 days (tomorrow .. today+7)
//   later       pending, due after today+7
//   noDate      pending, no valid due date
//   My Day      overdue + dueToday
//   Upcoming    every pending task due after today, plus pending undated ones,
//               grouped Tomorrow / This week / Later / No date

import { isValidDateString } from "./dates.js";
import {
  MONDAY,
  UPCOMING_DAYS,
  addDays,
  bucketUpcoming,
  lastNDays,
  localDateOfTimestamp,
} from "./ranges.js";
import { PRIORITIES, isCompleted, searchTasks, sortTasks } from "./tasks.js";

export const DUE_STATE = Object.freeze({
  COMPLETED: "completed",
  OVERDUE: "overdue",
  DUE_TODAY: "dueToday",
  UPCOMING: "upcoming",
  LATER: "later",
  NO_DATE: "noDate",
});

export const UPCOMING_GROUPS = Object.freeze([
  { key: "tomorrow", label: "Tomorrow" },
  { key: "thisWeek", label: "This week" },
  { key: "later", label: "Later" },
  { key: "noDate", label: "No date" },
]);

// ---- context ----------------------------------------------------------------

/**
 * @param {{today: string, toLocalDate?: (iso:string)=>string|null, weekStartsOn?: number}} opts
 *   today        local calendar date "YYYY-MM-DD" (the caller supplies it)
 *   toLocalDate  maps an ISO instant to a local date; inject a fixed-offset
 *                converter in tests (default: the runtime's timezone)
 */
export function makeContext({ today, toLocalDate = localDateOfTimestamp, weekStartsOn = MONDAY } = {}) {
  if (!isValidDateString(today)) {
    throw new TypeError(`context.today must be a valid "YYYY-MM-DD" date, got ${JSON.stringify(today)}`);
  }
  return Object.freeze({ today, toLocalDate, weekStartsOn, horizon: addDays(today, UPCOMING_DAYS) });
}

const ctxOf = (c) => (c && c.horizon ? c : makeContext(c));

// ---- small helpers ----------------------------------------------------------

const list = (tasks) => (Array.isArray(tasks) ? tasks.filter((t) => t && typeof t === "object" && !Array.isArray(t)) : []);
const validDue = (t) => (isValidDateString(t.dueDate) ? t.dueDate : null);
const priorityRank = (p) => PRIORITIES.indexOf(p); // Low 0 < Medium 1 < High 2; unknown -1
const instant = (v) => {
  if (typeof v !== "string") return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
};
const idOf = (t) => String(t.id ?? "");
const byId = (a, b) => (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Chronological compare with missing/invalid instants always last. */
function cmpInstant(a, b, dir = 1) {
  const x = instant(a), y = instant(b);
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return (x < y ? -1 : 1) * dir;
}

/** Sort key: due date, then priority (high first), then oldest first, then id. */
function byDueThenPriority(a, b) {
  const da = validDue(a), db = validDue(b);
  if (da !== db) {
    if (da === null) return 1;
    if (db === null) return -1;
    return cmp(da, db);
  }
  return priorityRank(b.priority) - priorityRank(a.priority) || cmpInstant(a.createdAt, b.createdAt) || byId(a, b);
}

// ---- classification ---------------------------------------------------------

/** The single DUE_STATE a task belongs to. Every task has exactly one. */
export function classifyTask(task, ctx) {
  const { today, horizon } = ctxOf(ctx);
  if (isCompleted(task)) return DUE_STATE.COMPLETED;
  const due = validDue(task);
  if (due === null) return DUE_STATE.NO_DATE;
  if (due < today) return DUE_STATE.OVERDUE;
  if (due === today) return DUE_STATE.DUE_TODAY;
  return due <= horizon ? DUE_STATE.UPCOMING : DUE_STATE.LATER;
}

// ---- views ------------------------------------------------------------------

/** Open tasks that are overdue, oldest first. */
export function selectOverdue(tasks, ctx) {
  const c = ctxOf(ctx);
  return list(tasks).filter((t) => classifyTask(t, c) === DUE_STATE.OVERDUE).sort(byDueThenPriority);
}

/** My Day = overdue + due today (overdue first, then by priority). */
export function selectMyDay(tasks, ctx) {
  const c = ctxOf(ctx);
  return list(tasks)
    .filter((t) => {
      const s = classifyTask(t, c);
      return s === DUE_STATE.OVERDUE || s === DUE_STATE.DUE_TODAY;
    })
    .sort(byDueThenPriority);
}

/**
 * Upcoming page: always returns the four groups in fixed order (empty ones
 * included, so the UI decides whether to hide them).
 * @returns {{key:string,label:string,tasks:object[]}[]}
 */
export function selectUpcoming(tasks, ctx) {
  const c = ctxOf(ctx);
  const groups = Object.fromEntries(UPCOMING_GROUPS.map((g) => [g.key, []]));
  for (const t of list(tasks)) {
    const state = classifyTask(t, c);
    if (state === DUE_STATE.NO_DATE) groups.noDate.push(t);
    else if (state === DUE_STATE.UPCOMING || state === DUE_STATE.LATER) {
      groups[bucketUpcoming(validDue(t), c.today, c.weekStartsOn)].push(t);
    }
  }
  return UPCOMING_GROUPS.map(({ key, label }) => ({ key, label, tasks: groups[key].sort(byDueThenPriority) }));
}

/** Completed tasks, most recently completed first (unknown completion time last). */
export function selectCompleted(tasks) {
  return list(tasks)
    .filter(isCompleted)
    .sort((a, b) => cmpInstant(a.completedAt, b.completedAt, -1) || cmpInstant(a.updatedAt, b.updatedAt, -1) || byId(a, b));
}

/** Keep tasks whose priority is in `priorities`. Empty/absent list = no filter. */
export function filterByPriority(tasks, priorities) {
  const all = list(tasks);
  if (!Array.isArray(priorities) || priorities.length === 0) return [...all];
  const set = new Set(priorities);
  return all.filter((t) => set.has(t.priority));
}

/**
 * All Tasks: optional priority filter and search, the user's sort mode, then
 * open tasks first with completed ones at the bottom (relative order kept).
 */
export function selectAllTasks(tasks, { sortMode = "manual", priorities = [], search = "" } = {}) {
  const sorted = sortTasks(searchTasks(filterByPriority(tasks, priorities), search), sortMode);
  return [...sorted.filter((t) => !isCompleted(t)), ...sorted.filter(isCompleted)];
}

/** Sidebar badge counts. Each equals the length of the list its view shows. */
export function viewCounts(tasks, ctx) {
  const c = ctxOf(ctx);
  const all = list(tasks);
  return {
    myDay: selectMyDay(all, c).length,
    upcoming: selectUpcoming(all, c).reduce((n, g) => n + g.tasks.length, 0),
    all: all.length,
    completed: all.filter(isCompleted).length,
    overdue: selectOverdue(all, c).length,
  };
}

// ---- dashboard statistics ---------------------------------------------------

const emptyPriority = () => ({ total: 0, open: 0 });

/**
 * Headline numbers. Counters partition the task list (see header), so they can
 * never overlap. `completionRate` is completed/total (0..1), or null when there
 * are no tasks (so the UI shows "-" instead of a fake 0%).
 */
export function computeStats(tasks, ctx) {
  const c = ctxOf(ctx);
  const s = {
    total: 0, completed: 0, pending: 0,
    overdue: 0, dueToday: 0, upcoming: 0, later: 0, noDate: 0,
    completionRate: null,
    priority: { High: emptyPriority(), Medium: emptyPriority(), Low: emptyPriority(), other: emptyPriority() },
  };
  for (const t of list(tasks)) {
    const state = classifyTask(t, c);
    s.total++;
    if (state === DUE_STATE.COMPLETED) s.completed++;
    else {
      s.pending++;
      s[state]++; // overdue | dueToday | upcoming | later | noDate
    }
    const bucket = s.priority[PRIORITIES.includes(t.priority) ? t.priority : "other"];
    bucket.total++;
    if (state !== DUE_STATE.COMPLETED) bucket.open++;
  }
  s.completionRate = s.total ? s.completed / s.total : null;
  return s;
}

/**
 * Tasks completed per local day for the last `days` days ending today.
 * A task is counted at most once (it has one completedAt). Completions outside
 * the window are ignored. Completed tasks with a missing/invalid completion
 * time cannot be placed on a day and are reported in `unplaced`.
 * @returns {{days: {date:string,count:number}[], total:number, unplaced:number}}
 */
export function completionsByDay(tasks, ctx, days = 7) {
  const c = ctxOf(ctx);
  const window = lastNDays(c.today, days);
  const index = new Map(window.map((d, i) => [d, i]));
  const counts = new Array(window.length).fill(0);
  let unplaced = 0;
  for (const t of list(tasks)) {
    if (!isCompleted(t)) continue;
    const day = c.toLocalDate(t.completedAt);
    if (day === null || day === undefined) {
      unplaced++;
      continue;
    }
    const i = index.get(day);
    if (i !== undefined) counts[i]++;
  }
  return { days: window.map((date, i) => ({ date, count: counts[i] })), total: counts.reduce((a, b) => a + b, 0), unplaced };
}

/** Rolling 7 days vs the 7 days before. `changePct` is null when the earlier week is 0. */
export function completionTrend(tasks, ctx) {
  const { days } = completionsByDay(tasks, ctx, 14);
  const sum = (part) => part.reduce((n, d) => n + d.count, 0);
  const previous = sum(days.slice(0, 7));
  const last = sum(days.slice(7));
  return { last7: last, previous7: previous, change: last - previous, changePct: previous > 0 ? (last - previous) / previous : null };
}

// ---- activity ---------------------------------------------------------------

const ACTIVITY_RANK = { completed: 0, updated: 1, created: 2 };

/**
 * Recent activity derived from task timestamps (there is no event log yet, so
 * deletions are not visible). Per task: one "created" event, one "completed"
 * event if completed, and one "updated" event if it was modified at a time
 * other than creation/completion. Newest first.
 * @returns {{type:'created'|'completed'|'updated', at:string, taskId:string, title:string}[]}
 */
export function recentActivity(tasks, { limit = 10 } = {}) {
  const max = Number.isInteger(limit) && limit > 0 ? limit : 10;
  const events = [];
  const push = (type, ms, t) => events.push({ type, at: new Date(ms).toISOString(), ms, taskId: idOf(t), title: String(t.title ?? "") });
  for (const t of list(tasks)) {
    const created = instant(t.createdAt);
    const completed = isCompleted(t) ? instant(t.completedAt) : null;
    const updated = instant(t.updatedAt);
    if (created !== null) push("created", created, t);
    if (completed !== null) push("completed", completed, t);
    if (updated !== null && updated !== created && updated !== completed) push("updated", updated, t);
  }
  return events
    .sort((a, b) => b.ms - a.ms || ACTIVITY_RANK[a.type] - ACTIVITY_RANK[b.type] || cmp(a.taskId, b.taskId))
    .slice(0, max)
    .map(({ ms, ...event }) => event);
}

// ---- dashboard bundle -------------------------------------------------------

/** Everything the Dashboard view needs, computed in one consistent pass. */
export function buildDashboard(tasks, ctx, { activityLimit = 10 } = {}) {
  const c = ctxOf(ctx);
  const all = list(tasks);
  return {
    stats: computeStats(all, c),
    weekly: completionsByDay(all, c, 7),
    trend: completionTrend(all, c),
    needsAttention: selectMyDay(all, c),
    activity: recentActivity(all, { limit: activityLimit }),
    counts: viewCounts(all, c),
  };
}
