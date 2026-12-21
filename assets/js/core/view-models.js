// Pure view models for the My Day, Upcoming and Completed pages (Stage 4).
//
// Built on the Stage 1 selectors; no DOM, storage or system clock ("today"
// comes in through ctx). Every model reports two numbers:
//   base   tasks in the view ignoring search  (what the sidebar badge shows)
//   shown  tasks in the view after search     (what the page lists)
// so badge, heading and list can never disagree.

import { isValidDateString } from "./dates.js";
import { diffDays } from "./ranges.js";
import { DUE_STATE, classifyTask, makeContext, selectCompleted, selectMyDay, selectUpcoming } from "./selectors.js";
import { searchTasks } from "./tasks.js";

const ctxOf = (c) => (c && c.horizon ? c : makeContext(c));
const clean = (tasks) => (Array.isArray(tasks) ? tasks.filter((t) => t && typeof t === "object" && !Array.isArray(t)) : []);
const sum = (groups) => groups.reduce((n, g) => n + g.tasks.length, 0);

/**
 * Why a view shows nothing:
 *   none       it shows something
 *   no-tasks   the user has no tasks at all
 *   view-empty tasks exist, but none belong in this view
 *   no-match   the view has tasks but the search hides them all
 */
export function emptyReason({ total, base, shown, search }) {
  if (shown > 0) return "none";
  if (String(search ?? "").trim() && base > 0) return "no-match";
  return total === 0 ? "no-tasks" : "view-empty";
}

/** My Day: overdue first, then due today. */
export function buildMyDay(tasks, ctx, { search = "" } = {}) {
  const c = ctxOf(ctx);
  const all = clean(tasks);
  const split = (list) => {
    const overdue = [];
    const dueToday = [];
    for (const t of list) (classifyTask(t, c) === DUE_STATE.OVERDUE ? overdue : dueToday).push(t);
    return [
      { key: "overdue", label: "Overdue", tasks: overdue },
      { key: "dueToday", label: "Due today", tasks: dueToday },
    ];
  };
  const baseGroups = split(selectMyDay(all, c));
  const shownGroups = split(selectMyDay(searchTasks(all, search), c));
  const base = sum(baseGroups);
  const shown = sum(shownGroups);
  return {
    base,
    shown,
    overdue: baseGroups[0].tasks.length,
    dueToday: baseGroups[1].tasks.length,
    groups: shownGroups.filter((g) => g.tasks.length),
    empty: emptyReason({ total: all.length, base, shown, search }),
  };
}

/** Upcoming: Tomorrow / This week / Later / No date (empty groups omitted). */
export function buildUpcoming(tasks, ctx, { search = "" } = {}) {
  const c = ctxOf(ctx);
  const all = clean(tasks);
  const base = sum(selectUpcoming(all, c));
  const groups = selectUpcoming(searchTasks(all, search), c);
  const shown = sum(groups);
  return { base, shown, groups: groups.filter((g) => g.tasks.length), empty: emptyReason({ total: all.length, base, shown, search }) };
}

/**
 * How a finished task compares with its due date.
 *   onTime   finished on or before the due date (days = how many days early)
 *   late     finished after it (days = how many days late)
 *   noDue    task had no due date
 *   unknown  no usable completion time (e.g. migrated from the old app)
 */
export function completionInfo(task, ctx) {
  const c = ctxOf(ctx);
  const completedOn = typeof task.completedAt === "string" ? c.toLocalDate(task.completedAt) : null;
  if (!completedOn) return { completedOn: null, timing: "unknown", days: 0 };
  if (!isValidDateString(task.dueDate)) return { completedOn, timing: "noDue", days: 0 };
  const late = diffDays(completedOn, task.dueDate);
  return late > 0 ? { completedOn, timing: "late", days: late } : { completedOn, timing: "onTime", days: Math.max(0, -late) };
}

/** Completed: most recently completed first, each with its completion info. */
export function buildCompleted(tasks, ctx, { search = "" } = {}) {
  const c = ctxOf(ctx);
  const all = clean(tasks);
  const base = selectCompleted(all);
  const shownTasks = selectCompleted(searchTasks(all, search));
  const items = shownTasks.map((task) => ({ task, info: completionInfo(task, c) }));
  const onTime = base.filter((t) => completionInfo(t, c).timing === "onTime").length;
  const withDue = base.filter((t) => ["onTime", "late"].includes(completionInfo(t, c).timing)).length;
  return {
    base: base.length,
    shown: items.length,
    onTime,
    withDue,
    items,
    empty: emptyReason({ total: all.length, base: base.length, shown: items.length, search }),
  };
}
