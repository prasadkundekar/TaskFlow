import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { migrateLegacyTasks } from "../../assets/js/core/legacy.js";
import * as rangesModule from "../../assets/js/core/ranges.js";
import * as selectorsModule from "../../assets/js/core/selectors.js";
import { deepFreeze, guarded } from "./no-clock.js";

// Every call below runs under a guard that throws if the system clock is read.
const S = guarded(selectorsModule);
const R = guarded(rangesModule);

const TODAY = "2026-12-08"; // Tuesday. A constant: no test reads the clock.
const IST = R.fixedOffsetDateConverter(330);
const ctx = S.makeContext({ today: TODAY, toLocalDate: IST });

let seq = 0;
const mk = (over = {}) => ({
  id: `t${String(++seq).padStart(4, "0")}`,
  title: `Task ${seq}`,
  description: "",
  priority: "Medium",
  status: "todo",
  dueDate: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  completedAt: null,
  ...over,
});
const done = (over = {}) => mk({ status: "completed", completedAt: "2026-12-05T10:00:00.000Z", ...over });
const ids = (tasks) => tasks.map((t) => t.id);

// Reference dataset with a known answer (see EXPECTED below).
const REF = [
  mk({ id: "A", dueDate: "2026-12-01", priority: "High" }),                         // overdue
  mk({ id: "B", dueDate: "2026-12-07", priority: "Low" }),                          // overdue (yesterday)
  mk({ id: "C", dueDate: "2026-12-08", priority: "Medium" }),                       // due today
  mk({ id: "D", dueDate: "2026-12-08", priority: "High", status: "in_progress" }),  // due today
  mk({ id: "E", dueDate: "2026-12-09", priority: "Low" }),                          // upcoming (tomorrow)
  mk({ id: "F", dueDate: "2026-12-15", priority: "Medium", status: "on_hold" }),    // upcoming (last day of window)
  mk({ id: "G", dueDate: "2026-12-16", priority: "High" }),                         // later
  mk({ id: "H", dueDate: "2099-01-01", priority: "Low" }),                          // later
  mk({ id: "I", dueDate: null, priority: "Medium" }),                               // no date
  mk({ id: "J", dueDate: "garbage", priority: "Low" }),                             // invalid date => no date
  done({ id: "K", dueDate: "2026-12-01", priority: "High", completedAt: "2026-12-05T10:00:00.000Z" }),
  done({ id: "L", dueDate: null, priority: "Medium", completedAt: null }),
  done({ id: "M", dueDate: "2026-12-08", priority: "Low", completedAt: "2026-12-07T10:00:00.000Z" }),
];

describe("makeContext", () => {
  it("validates today and precomputes the upcoming horizon", () => {
    assert.equal(ctx.today, TODAY);
    assert.equal(ctx.horizon, "2026-12-15");
    assert.ok(Object.isFrozen(ctx));
    for (const bad of [undefined, null, "", "2026-02-31", "2026-12-8", "12/08/2026", 20261208, new Date(0), {}]) {
      assert.throws(() => S.makeContext({ today: bad }), TypeError, String(bad));
    }
    assert.throws(() => S.makeContext(), TypeError);
  });

  it("selectors accept a plain { today } and reject an invalid one", () => {
    assert.equal(S.computeStats(REF, { today: TODAY, toLocalDate: IST }).total, 13);
    assert.throws(() => S.computeStats(REF, { today: "nope" }), TypeError);
    assert.throws(() => S.selectMyDay(REF, undefined), TypeError);
  });
});

describe("classifyTask", () => {
  const c = (over) => S.classifyTask(mk(over), ctx);

  it("splits open tasks around today and the 7-day horizon (inclusive)", () => {
    assert.equal(c({ dueDate: "2026-12-07" }), "overdue");
    assert.equal(c({ dueDate: "2026-12-08" }), "dueToday");
    assert.equal(c({ dueDate: "2026-12-09" }), "upcoming");
    assert.equal(c({ dueDate: "2026-12-15" }), "upcoming");
    assert.equal(c({ dueDate: "2026-12-16" }), "later");
    assert.equal(c({ dueDate: "2020-01-01" }), "overdue");
    assert.equal(c({ dueDate: "2099-01-01" }), "later");
  });

  it("treats missing or malformed due dates as no date", () => {
    for (const bad of [null, undefined, "", "garbage", "2026-02-31", "2026-12-8", "08-12-2026", 20261208, {}, []]) {
      assert.equal(c({ dueDate: bad }), "noDate", JSON.stringify(bad));
    }
  });

  it("completed wins over every date state", () => {
    for (const dueDate of ["2020-01-01", "2026-12-08", "2026-12-09", "2099-01-01", null, "garbage"]) {
      assert.equal(c({ status: "completed", dueDate }), "completed");
    }
  });

  it("in_progress and on_hold are pending", () => {
    assert.equal(c({ status: "in_progress", dueDate: "2026-12-01" }), "overdue");
    assert.equal(c({ status: "on_hold", dueDate: "2026-12-08" }), "dueToday");
  });

  it("unknown status values are treated as open", () => {
    assert.equal(c({ status: "weird", dueDate: "2026-12-08" }), "dueToday");
  });

  it("the year/month rollover is handled (today = Dec 31)", () => {
    const c2 = S.makeContext({ today: "2026-12-31" });
    assert.equal(S.classifyTask(mk({ dueDate: "2027-01-07" }), c2), "upcoming");
    assert.equal(S.classifyTask(mk({ dueDate: "2027-01-08" }), c2), "later");
  });
});

describe("computeStats", () => {
  it("empty and invalid datasets give zeros, never NaN or a fake percentage", () => {
    for (const empty of [[], undefined, null, "tasks", 42, {}]) {
      const s = S.computeStats(empty, ctx);
      assert.equal(s.total, 0);
      assert.equal(s.pending, 0);
      assert.equal(s.completed, 0);
      assert.equal(s.completionRate, null);
      assert.deepEqual(s.priority.High, { total: 0, open: 0 });
    }
  });

  it("ignores non-object entries in the list", () => {
    const s = S.computeStats([null, undefined, 5, "x", [], mk({ dueDate: TODAY })], ctx);
    assert.equal(s.total, 1);
    assert.equal(s.dueToday, 1);
  });

  it("known answer for the reference dataset", () => {
    const s = S.computeStats(REF, ctx);
    assert.deepEqual(
      { total: s.total, completed: s.completed, pending: s.pending, overdue: s.overdue, dueToday: s.dueToday, upcoming: s.upcoming, later: s.later, noDate: s.noDate },
      { total: 13, completed: 3, pending: 10, overdue: 2, dueToday: 2, upcoming: 2, later: 2, noDate: 2 }
    );
    assert.equal(s.completionRate, 3 / 13);
    assert.deepEqual(s.priority.High, { total: 4, open: 3 });
    assert.deepEqual(s.priority.Medium, { total: 4, open: 3 });
    assert.deepEqual(s.priority.Low, { total: 5, open: 4 });
    assert.deepEqual(s.priority.other, { total: 0, open: 0 });
  });

  it("completed tasks are never counted as overdue / due today / upcoming", () => {
    const s = S.computeStats([done({ dueDate: "2020-01-01" }), done({ dueDate: TODAY }), done({ dueDate: "2026-12-09" })], ctx);
    assert.equal(s.completed, 3);
    assert.equal(s.overdue + s.dueToday + s.upcoming + s.later + s.noDate, 0);
    assert.equal(s.completionRate, 1);
  });

  it("unknown or missing priority goes to 'other' so totals still add up", () => {
    const s = S.computeStats([mk({ priority: "Urgent" }), mk({ priority: undefined }), mk({ priority: "High" })], ctx);
    assert.deepEqual(s.priority.other, { total: 2, open: 2 });
    assert.equal(s.priority.High.total + s.priority.Medium.total + s.priority.Low.total + s.priority.other.total, s.total);
  });

  it("today boundary: the same task flips state exactly at local midnight", () => {
    const task = [mk({ dueDate: "2026-12-08" })];
    assert.equal(S.computeStats(task, S.makeContext({ today: "2026-12-08" })).dueToday, 1);
    assert.equal(S.computeStats(task, S.makeContext({ today: "2026-12-09" })).overdue, 1);
    assert.equal(S.computeStats(task, S.makeContext({ today: "2026-12-07" })).upcoming, 1);
  });
});

describe("My Day / Overdue", () => {
  it("My Day = overdue then due today; oldest first, then priority, then creation, then id", () => {
    assert.deepEqual(ids(S.selectMyDay(REF, ctx)), ["A", "B", "D", "C"]);
  });

  it("excludes completed, upcoming, later and undated tasks", () => {
    const out = ids(S.selectMyDay(REF, ctx));
    for (const excluded of ["E", "F", "G", "H", "I", "J", "K", "L", "M"]) assert.ok(!out.includes(excluded), excluded);
  });

  it("ties break by priority (High first), then older createdAt, then id", () => {
    const t = [
      mk({ id: "p3", dueDate: TODAY, priority: "Low" }),
      mk({ id: "p2", dueDate: TODAY, priority: "High", createdAt: "2026-12-03T00:00:00Z" }),
      mk({ id: "p1", dueDate: TODAY, priority: "High", createdAt: "2026-12-02T00:00:00Z" }),
      mk({ id: "p0", dueDate: TODAY, priority: "High", createdAt: "2026-12-02T00:00:00Z" }),
    ];
    assert.deepEqual(ids(S.selectMyDay(t, ctx)), ["p0", "p1", "p2", "p3"]);
  });

  it("selectOverdue returns only overdue open tasks, oldest first", () => {
    assert.deepEqual(ids(S.selectOverdue(REF, ctx)), ["A", "B"]);
    assert.deepEqual(S.selectOverdue([], ctx), []);
  });
});

describe("Upcoming", () => {
  const flat = (groups) => groups.flatMap((g) => ids(g.tasks));

  it("always returns the four groups in fixed order, even when empty", () => {
    const groups = S.selectUpcoming([], ctx);
    assert.deepEqual(groups.map((g) => g.key), ["tomorrow", "thisWeek", "later", "noDate"]);
    assert.deepEqual(groups.map((g) => g.label), ["Tomorrow", "This week", "Later", "No date"]);
    assert.ok(groups.every((g) => Array.isArray(g.tasks) && g.tasks.length === 0));
  });

  it("reference dataset (Tuesday)", () => {
    const g = Object.fromEntries(S.selectUpcoming(REF, ctx).map((x) => [x.key, ids(x.tasks)]));
    assert.deepEqual(g, { tomorrow: ["E"], thisWeek: [], later: ["F", "G", "H"], noDate: ["I", "J"] });
  });

  it("groups by tomorrow / rest of this week / later on a Tuesday", () => {
    const t = [
      mk({ id: "a", dueDate: "2026-12-09" }), mk({ id: "b", dueDate: "2026-12-10" }), mk({ id: "c", dueDate: "2026-12-13" }),
      mk({ id: "d", dueDate: "2026-12-14" }), mk({ id: "e", dueDate: "2027-06-01" }),
    ];
    const g = Object.fromEntries(S.selectUpcoming(t, ctx).map((x) => [x.key, ids(x.tasks)]));
    assert.deepEqual(g, { tomorrow: ["a"], thisWeek: ["b", "c"], later: ["d", "e"], noDate: [] });
  });

  it("on a Sunday 'this week' is empty; on a Saturday tomorrow is Sunday", () => {
    const sunday = S.makeContext({ today: "2026-12-13" });
    const t = [mk({ id: "a", dueDate: "2026-12-14" }), mk({ id: "b", dueDate: "2026-12-15" })];
    const g = Object.fromEntries(S.selectUpcoming(t, sunday).map((x) => [x.key, ids(x.tasks)]));
    assert.deepEqual(g, { tomorrow: ["a"], thisWeek: [], later: ["b"], noDate: [] });
  });

  it("excludes overdue, due-today and completed tasks", () => {
    const t = [mk({ id: "o", dueDate: "2026-12-01" }), mk({ id: "t", dueDate: TODAY }), done({ id: "c", dueDate: "2026-12-20" }), mk({ id: "u", dueDate: "2026-12-20" })];
    assert.deepEqual(flat(S.selectUpcoming(t, ctx)), ["u"]);
  });

  it("sorts each group by due date, then priority, and undated by priority", () => {
    const t = [
      mk({ id: "l2", dueDate: "2027-01-02", priority: "High" }), mk({ id: "l1", dueDate: "2027-01-01", priority: "Low" }),
      mk({ id: "n2", priority: "Low" }), mk({ id: "n1", priority: "High" }),
    ];
    const g = Object.fromEntries(S.selectUpcoming(t, ctx).map((x) => [x.key, ids(x.tasks)]));
    assert.deepEqual(g.later, ["l1", "l2"]);
    assert.deepEqual(g.noDate, ["n1", "n2"]);
  });
});

describe("Completed", () => {
  it("most recently completed first; unknown completion time last; ties by updatedAt then id", () => {
    const t = [
      done({ id: "K", completedAt: "2026-12-05T10:00:00Z" }),
      done({ id: "L", completedAt: null }),
      done({ id: "M", completedAt: "2026-12-07T10:00:00Z" }),
      done({ id: "N", completedAt: "garbage" }),
      done({ id: "O", completedAt: "2026-12-05T10:00:00Z", updatedAt: "2026-12-06T00:00:00Z" }),
    ];
    assert.deepEqual(ids(S.selectCompleted(t)), ["M", "O", "K", "L", "N"]);
  });

  it("returns only completed tasks; empty input gives an empty list", () => {
    assert.deepEqual(ids(S.selectCompleted(REF)), ["M", "K", "L"]); // M completed Dec 7, K Dec 5, L unknown
    assert.deepEqual(S.selectCompleted([]), []);
    assert.deepEqual(S.selectCompleted(undefined), []);
  });
});

describe("All Tasks / filters", () => {
  const T = [
    mk({ id: "a", title: "Alpha", priority: "High", dueDate: "2026-12-10" }),
    done({ id: "b", title: "Beta", priority: "Low", dueDate: "2026-12-09" }),
    mk({ id: "c", title: "Gamma", priority: "Medium", dueDate: null, description: "buy MILK" }),
    mk({ id: "d", title: "Delta", priority: "High", dueDate: "2026-12-08" }),
  ];

  it("manual order keeps input order, with completed tasks moved to the bottom", () => {
    assert.deepEqual(ids(S.selectAllTasks(T)), ["a", "c", "d", "b"]);
  });

  it("applies the sort mode first, then puts completed tasks last", () => {
    assert.deepEqual(ids(S.selectAllTasks(T, { sortMode: "dueAsc" })), ["d", "a", "c", "b"]);
    assert.deepEqual(ids(S.selectAllTasks(T, { sortMode: "dueDesc" })), ["a", "d", "c", "b"]);
    assert.deepEqual(ids(S.selectAllTasks(T, { sortMode: "priorityDesc" })), ["a", "d", "c", "b"]);
    assert.deepEqual(ids(S.selectAllTasks(T, { sortMode: "priorityAsc" })), ["c", "a", "d", "b"]);
    assert.deepEqual(ids(S.selectAllTasks(T, { sortMode: "not-a-mode" })), ["a", "c", "d", "b"]);
  });

  it("filters by priority and search together", () => {
    assert.deepEqual(ids(S.selectAllTasks(T, { priorities: ["High"] })), ["a", "d"]);
    assert.deepEqual(ids(S.selectAllTasks(T, { priorities: ["High", "Low"] })), ["a", "d", "b"]);
    assert.deepEqual(ids(S.selectAllTasks(T, { search: "milk" })), ["c"]);
    assert.deepEqual(ids(S.selectAllTasks(T, { search: "ALP", priorities: ["High"] })), ["a"]);
    assert.deepEqual(ids(S.selectAllTasks(T, { search: "zzz" })), []);
  });

  it("filterByPriority: empty or non-array means no filter; unknown values match nothing", () => {
    assert.equal(S.filterByPriority(T, []).length, 4);
    assert.equal(S.filterByPriority(T, undefined).length, 4);
    assert.equal(S.filterByPriority(T, "High").length, 4);
    assert.equal(S.filterByPriority(T, ["Urgent"]).length, 0);
    assert.notEqual(S.filterByPriority(T, []), T, "returns a copy");
  });
});

describe("viewCounts (sidebar badges)", () => {
  it("equal the lengths of the lists the views show", () => {
    const counts = S.viewCounts(REF, ctx);
    assert.deepEqual(counts, { myDay: 4, upcoming: 6, all: 13, completed: 3, overdue: 2 });
    assert.equal(counts.myDay, S.selectMyDay(REF, ctx).length);
    assert.equal(counts.upcoming, S.selectUpcoming(REF, ctx).flatMap((g) => g.tasks).length);
    assert.equal(counts.completed, S.selectCompleted(REF).length);
  });

  it("empty", () => {
    assert.deepEqual(S.viewCounts([], ctx), { myDay: 0, upcoming: 0, all: 0, completed: 0, overdue: 0 });
  });
});

describe("completionsByDay (timezone boundaries, injected converter)", () => {
  const count = (tasks, c = ctx, days = 7) => Object.fromEntries(S.completionsByDay(tasks, c, days).days.map((d) => [d.date, d.count]));

  it("window is the 7 days ending today, oldest first", () => {
    const { days, total, unplaced } = S.completionsByDay([], ctx);
    assert.deepEqual(days.map((d) => d.date), ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"]);
    assert.ok(days.every((d) => d.count === 0));
    assert.equal(total, 0);
    assert.equal(unplaced, 0);
  });

  it("India midnight: 18:29:59Z is still Dec 7, 18:30:00Z is Dec 8", () => {
    const c = count([done({ completedAt: "2026-12-07T18:29:59Z" }), done({ completedAt: "2026-12-07T18:30:00Z" })]);
    assert.equal(c["2026-12-07"], 1);
    assert.equal(c["2026-12-08"], 1);
  });

  it("window edges: first second of the first day is in, last second before it is out", () => {
    const inside = S.completionsByDay([done({ completedAt: "2026-12-01T18:30:00Z" })], ctx); // IST Dec 2 00:00:00
    assert.equal(inside.days[0].count, 1);
    assert.equal(inside.total, 1);
    const outside = S.completionsByDay([done({ completedAt: "2026-12-01T18:29:59Z" })], ctx); // IST Dec 1 23:59:59
    assert.equal(outside.total, 0);
    assert.equal(outside.unplaced, 0, "placed on a day outside the window, not 'unplaced'");
  });

  it("future completion times are ignored", () => {
    assert.equal(S.completionsByDay([done({ completedAt: "2026-12-09T00:00:00Z" })], ctx).total, 0);
  });

  it("the same instants fall on different days under different timezones (only the converter matters)", () => {
    const t = [done({ completedAt: "2026-12-07T18:30:00Z" })];
    assert.equal(count(t, S.makeContext({ today: TODAY, toLocalDate: R.fixedOffsetDateConverter(330) }))["2026-12-08"], 1);
    assert.equal(count(t, S.makeContext({ today: TODAY, toLocalDate: R.fixedOffsetDateConverter(0) }))["2026-12-07"], 1);
    assert.equal(count(t, S.makeContext({ today: TODAY, toLocalDate: R.fixedOffsetDateConverter(-480) }))["2026-12-07"], 1);
  });

  it("completed tasks without a usable completion time are 'unplaced', not guessed", () => {
    const r = S.completionsByDay([done({ completedAt: null }), done({ completedAt: "garbage" }), done({ completedAt: undefined })], ctx);
    assert.equal(r.total, 0);
    assert.equal(r.unplaced, 3);
  });

  it("open tasks never count, even with a stale completedAt", () => {
    assert.equal(S.completionsByDay([mk({ status: "todo", completedAt: "2026-12-07T10:00:00Z" })], ctx).total, 0);
  });

  it("each task is counted once, so total equals the sum of the days", () => {
    const t = Array.from({ length: 20 }, (_, i) => done({ completedAt: `2026-12-0${(i % 7) + 2 > 9 ? 9 : (i % 7) + 2}T08:00:00Z`, updatedAt: "2026-12-08T00:00:00Z" }));
    const r = S.completionsByDay(t, ctx);
    assert.equal(r.total, r.days.reduce((n, d) => n + d.count, 0));
    assert.ok(r.total <= t.length);
  });

  it("custom window lengths; invalid lengths throw", () => {
    assert.equal(S.completionsByDay([], ctx, 1).days.length, 1);
    assert.equal(S.completionsByDay([], ctx, 30).days.length, 30);
    for (const bad of [0, -1, 1.5, "7"]) assert.throws(() => S.completionsByDay([], ctx, bad), RangeError, String(bad));
  });
});

describe("completionTrend (rolling 7 days vs the 7 before)", () => {
  const at = (iso) => done({ completedAt: iso });

  it("splits exactly at the 7-day boundary", () => {
    const t = [
      at("2026-12-02T06:30:00Z"), at("2026-12-02T06:30:00Z"), // Dec 2: first day of last 7
      at("2026-12-01T06:30:00Z"),                             // Dec 1: last day of previous 7
      at("2026-11-25T06:30:00Z"),                             // Nov 25: first day of previous 7
      at("2026-11-24T06:30:00Z"),                             // outside both
      at("2026-12-08T06:30:00Z"),                             // today
    ];
    assert.deepEqual(S.completionTrend(t, ctx), { last7: 3, previous7: 2, change: 1, changePct: 0.5 });
  });

  it("no earlier activity: percentage is null (not Infinity/NaN)", () => {
    assert.deepEqual(S.completionTrend([at("2026-12-07T06:30:00Z")], ctx), { last7: 1, previous7: 0, change: 1, changePct: null });
    assert.deepEqual(S.completionTrend([], ctx), { last7: 0, previous7: 0, change: 0, changePct: null });
  });

  it("negative change", () => {
    const t = [at("2026-11-30T06:30:00Z"), at("2026-11-29T06:30:00Z"), at("2026-12-07T06:30:00Z")];
    assert.deepEqual(S.completionTrend(t, ctx), { last7: 1, previous7: 2, change: -1, changePct: -0.5 });
  });
});

describe("recentActivity", () => {
  const T = [
    mk({ id: "t1", title: "One", createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z" }),
    mk({ id: "t2", title: "Two", status: "completed", createdAt: "2026-12-02T10:00:00Z", completedAt: "2026-12-05T09:00:00Z", updatedAt: "2026-12-05T09:00:00Z" }),
    mk({ id: "t3", title: "Three", createdAt: "2026-12-03T10:00:00Z", updatedAt: "2026-12-06T08:00:00Z" }),
    mk({ id: "t4", title: "Four (reopened)", createdAt: "2026-12-01T10:00:00Z", completedAt: null, updatedAt: "2026-12-07T12:00:00Z" }),
    mk({ id: "t5", title: "Bad timestamps", createdAt: "x", updatedAt: null, completedAt: null }),
  ];
  const summary = (ev) => ev.map((e) => `${e.type}:${e.taskId}`);

  it("newest first; one created per task, completed when completed, updated only for other edits", () => {
    assert.deepEqual(summary(S.recentActivity(T)), [
      "updated:t4", "updated:t3", "completed:t2", "created:t3", "created:t2", "created:t1", "created:t4",
    ]);
  });

  it("completing a task does not also produce an 'updated' event", () => {
    const ev = S.recentActivity([T[1]]);
    assert.deepEqual(summary(ev), ["completed:t2", "created:t2"]);
  });

  it("created, completed and updated at the same instant: completed first, no 'updated'", () => {
    const iso = "2026-12-04T10:00:00Z";
    const ev = S.recentActivity([done({ id: "m", createdAt: iso, updatedAt: iso, completedAt: iso })]);
    assert.deepEqual(summary(ev), ["completed:m", "created:m"]);
  });

  it("events carry normalized ISO timestamps and the title, nothing else", () => {
    const [e] = S.recentActivity([T[3]]);
    assert.deepEqual(e, { type: "updated", at: "2026-12-07T12:00:00.000Z", taskId: "t4", title: "Four (reopened)" });
  });

  it("skips invalid timestamps entirely", () => {
    assert.deepEqual(S.recentActivity([T[4]]), []);
  });

  it("limit applies; invalid limits fall back to 10; empty input is empty", () => {
    assert.equal(S.recentActivity(T, { limit: 3 }).length, 3);
    const many = Array.from({ length: 30 }, (_, i) => mk({ id: `m${String(i).padStart(2, "0")}`, createdAt: `2026-11-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`, updatedAt: `2026-11-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z` }));
    for (const bad of [0, -3, 1.5, "5", undefined, NaN]) assert.equal(S.recentActivity(many, { limit: bad }).length, 10, String(bad));
    assert.deepEqual(S.recentActivity([]), []);
    assert.deepEqual(S.recentActivity(undefined), []);
  });

  it("at most three events per task (no double counting)", () => {
    const t = [mk({ id: "x", status: "completed", createdAt: "2026-12-01T00:00:00Z", completedAt: "2026-12-02T00:00:00Z", updatedAt: "2026-12-03T00:00:00Z" })];
    assert.deepEqual(summary(S.recentActivity(t)), ["updated:x", "completed:x", "created:x"]);
  });
});

describe("buildDashboard", () => {
  it("bundles consistent numbers", () => {
    const d = S.buildDashboard(REF, ctx);
    assert.deepEqual(d.stats, S.computeStats(REF, ctx));
    assert.deepEqual(d.counts, S.viewCounts(REF, ctx));
    assert.deepEqual(ids(d.needsAttention), ["A", "B", "D", "C"]);
    assert.equal(d.weekly.days.length, 7);
    assert.equal(d.stats.overdue + d.stats.dueToday, d.counts.myDay);
    assert.equal(d.stats.pending, d.counts.myDay + d.counts.upcoming);
  });

  it("empty dataset: no NaN/Infinity anywhere", () => {
    const walk = (v, path = "") => {
      if (typeof v === "number") assert.ok(Number.isFinite(v), `${path} = ${v}`);
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    walk(S.buildDashboard([], ctx));
    walk(S.buildDashboard(undefined, ctx));
  });
});

describe("purity", () => {
  it("never mutates its input (deep-frozen data, strict mode)", () => {
    const frozen = deepFreeze(structuredClone(REF));
    const c = S.makeContext({ today: TODAY, toLocalDate: IST });
    assert.doesNotThrow(() => {
      S.computeStats(frozen, c);
      S.selectMyDay(frozen, c);
      S.selectOverdue(frozen, c);
      S.selectUpcoming(frozen, c);
      S.selectCompleted(frozen);
      S.selectAllTasks(frozen, { sortMode: "dueAsc", priorities: ["High"], search: "t" });
      S.viewCounts(frozen, c);
      S.completionsByDay(frozen, c);
      S.completionTrend(frozen, c);
      S.recentActivity(frozen);
      S.buildDashboard(frozen, c);
    });
  });

  it("results do not depend on the machine's timezone when a converter is injected", () => {
    const data = REF.map((t, i) => ({ ...t, completedAt: t.status === "completed" ? `2026-12-0${(i % 6) + 2}T18:30:00Z` : null }));
    const outputs = ["Asia/Kolkata", "America/Los_Angeles", "Pacific/Kiritimati", "UTC"].map((tz) => {
      const prev = process.env.TZ;
      process.env.TZ = tz;
      try {
        return JSON.stringify(S.buildDashboard(data, S.makeContext({ today: TODAY, toLocalDate: R.fixedOffsetDateConverter(330) })));
      } finally {
        process.env.TZ = prev;
      }
    });
    assert.equal(new Set(outputs).size, 1);
  });
});

// ---- randomized invariants ----------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rand, arr) => arr[Math.floor(rand() * arr.length)];
const shuffle = (rand, arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const DUES = [null, "garbage", "2026-02-31", "", "2020-01-01", "2026-12-01", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2027-01-01", "2099-01-01"];
const STATUSES = ["todo", "todo", "in_progress", "on_hold", "completed", "completed"];
const PRIOS = ["Low", "Medium", "High", "Low", "Medium", "High", "Urgent", undefined];
const COMPLETED_ATS = [null, "garbage", "2026-12-02T06:30:00.000Z", "2026-12-07T18:29:59Z", "2026-12-07T18:30:00Z", "2026-11-20T00:00:00Z", "2026-12-09T00:00:00Z"];

function randomTasks(rand, n) {
  return Array.from({ length: n }, (_, i) =>
    mk({
      id: `r${String(i).padStart(3, "0")}`,
      dueDate: pick(rand, DUES),
      status: pick(rand, STATUSES),
      priority: pick(rand, PRIOS),
      completedAt: pick(rand, COMPLETED_ATS),
      createdAt: `2026-11-${String(1 + Math.floor(rand() * 28)).padStart(2, "0")}T10:00:00Z`,
      updatedAt: `2026-12-0${1 + Math.floor(rand() * 8)}T10:00:00Z`,
    })
  );
}

describe("randomized invariants (300 datasets, seeded)", () => {
  const rand = mulberry32(20261208);
  const datasets = Array.from({ length: 300 }, (_, i) => randomTasks(rand, i % 7 === 0 ? 0 : Math.floor(rand() * 80)));

  it("counters partition the tasks; views cover every open task exactly once", () => {
    for (const [i, data] of datasets.entries()) {
      const label = `dataset ${i} (n=${data.length})`;
      const stats = S.computeStats(data, ctx);
      assert.equal(stats.total, data.length, label);
      assert.equal(stats.completed + stats.pending, stats.total, label);
      assert.equal(stats.overdue + stats.dueToday + stats.upcoming + stats.later + stats.noDate, stats.pending, label);
      const p = stats.priority;
      assert.equal(p.High.total + p.Medium.total + p.Low.total + p.other.total, stats.total, label);
      assert.equal(p.High.open + p.Medium.open + p.Low.open + p.other.open, stats.pending, label);

      // independent classification count agrees with the stats
      const byState = {};
      for (const t of data) byState[S.classifyTask(t, ctx)] = (byState[S.classifyTask(t, ctx)] ?? 0) + 1;
      assert.equal(byState.completed ?? 0, stats.completed, label);
      for (const k of ["overdue", "dueToday", "upcoming", "later", "noDate"]) assert.equal(byState[k] ?? 0, stats[k], `${label} ${k}`);

      // views
      const myDay = ids(S.selectMyDay(data, ctx));
      const upcoming = S.selectUpcoming(data, ctx).flatMap((g) => ids(g.tasks));
      const completed = ids(S.selectCompleted(data));
      const open = data.filter((t) => t.status !== "completed").map((t) => t.id);
      assert.equal(new Set(myDay).size, myDay.length, `${label}: My Day has duplicates`);
      assert.equal(new Set(upcoming).size, upcoming.length, `${label}: Upcoming has duplicates`);
      assert.equal(myDay.filter((id) => upcoming.includes(id)).length, 0, `${label}: My Day and Upcoming overlap`);
      assert.deepEqual([...myDay, ...upcoming].sort(), [...open].sort(), `${label}: open tasks covered exactly once`);
      assert.equal(myDay.length, stats.overdue + stats.dueToday, label);
      assert.equal(upcoming.length, stats.upcoming + stats.later + stats.noDate, label);
      assert.equal(completed.length, stats.completed, label);
      assert.equal(ids(S.selectOverdue(data, ctx)).length, stats.overdue, label);

      const counts = S.viewCounts(data, ctx);
      assert.deepEqual(counts, { myDay: myDay.length, upcoming: upcoming.length, all: data.length, completed: completed.length, overdue: stats.overdue }, label);

      const all = S.selectAllTasks(data);
      assert.equal(all.length, data.length, label);
      const firstDone = all.findIndex((t) => t.status === "completed");
      if (firstDone !== -1) assert.ok(all.slice(firstDone).every((t) => t.status === "completed"), `${label}: completed not all at the bottom`);

      // completions
      const w = S.completionsByDay(data, ctx, 7);
      assert.equal(w.total, w.days.reduce((n, d) => n + d.count, 0), label);
      assert.ok(w.total + w.unplaced <= stats.completed, `${label}: completions counted more than once`);
      const trend = S.completionTrend(data, ctx);
      assert.ok(trend.last7 + trend.previous7 <= stats.completed, label);
      assert.equal(trend.last7, w.total, `${label}: trend last7 matches the weekly chart`);
      assert.ok(S.recentActivity(data, { limit: 1000 }).length <= data.length * 3, label);
    }
  });

  it("output does not depend on input order (all views end in a total order)", () => {
    const rand2 = mulberry32(7);
    for (const [i, data] of datasets.entries()) {
      const shuffled = shuffle(rand2, data);
      const label = `dataset ${i}`;
      assert.deepEqual(S.computeStats(shuffled, ctx), S.computeStats(data, ctx), label);
      assert.deepEqual(ids(S.selectMyDay(shuffled, ctx)), ids(S.selectMyDay(data, ctx)), label);
      assert.deepEqual(ids(S.selectOverdue(shuffled, ctx)), ids(S.selectOverdue(data, ctx)), label);
      assert.deepEqual(ids(S.selectCompleted(shuffled)), ids(S.selectCompleted(data)), label);
      assert.deepEqual(
        S.selectUpcoming(shuffled, ctx).map((g) => ids(g.tasks)),
        S.selectUpcoming(data, ctx).map((g) => ids(g.tasks)),
        label
      );
      assert.deepEqual(S.completionsByDay(shuffled, ctx), S.completionsByDay(data, ctx), label);
      assert.deepEqual(S.recentActivity(shuffled, { limit: 50 }), S.recentActivity(data, { limit: 50 }), label);
    }
  });
});

describe("works on real migrated data (integration with the Phase 1 data layer)", () => {
  it("computes sensible numbers for tasks produced by the legacy migration", () => {
    const legacy = [
      { text: "Pay rent", createdAt: "Created: 25/11/2026, 10:15:00 am", dueDate: "Due Date: 2026-12-08", priority: "High", description: "" },
      { text: "Gym", createdAt: "Created: 26/11/2026, 7:00:00 am", dueDate: "Due Date: 2026-12-05", priority: "Low", description: "" },
      { text: "Voice task", createdAt: "Created: 3/4/2026, 1:00:00 PM", dueDate: "Due Date: tomorrow", priority: "urgent", description: "" },
      { text: "Far away", createdAt: "Created: 27/11/2026, 7:00:00 am", dueDate: "Due Date: 2099-01-01", priority: "Medium", description: "" },
    ];
    const { tasks } = migrateLegacyTasks(legacy, new Date("2026-12-08T00:00:00Z"));
    const s = S.computeStats(tasks, ctx);
    assert.deepEqual(
      { total: s.total, pending: s.pending, overdue: s.overdue, dueToday: s.dueToday, later: s.later, noDate: s.noDate, completed: s.completed },
      { total: 4, pending: 4, overdue: 1, dueToday: 1, later: 1, noDate: 1, completed: 0 }
    );
    assert.equal(S.selectMyDay(tasks, ctx).length, 2);
    assert.equal(S.recentActivity(tasks).length >= 4, true);
  });
});
