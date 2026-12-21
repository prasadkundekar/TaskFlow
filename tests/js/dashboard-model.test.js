import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as modelModule from "../../assets/js/core/dashboard-model.js";
import * as rangesModule from "../../assets/js/core/ranges.js";
import { makeContext, viewCounts } from "../../assets/js/core/selectors.js";
import { deepFreeze, guarded } from "./no-clock.js";

const M = guarded(modelModule);
const R = guarded(rangesModule);
const TODAY = "2026-12-08"; // Tuesday
const IST = R.fixedOffsetDateConverter(330);
const ctx = makeContext({ today: TODAY, toLocalDate: IST });

let seq = 0;
const mk = (over = {}) => ({
  id: `t${String(++seq).padStart(3, "0")}`, title: `Task ${seq}`, description: "", priority: "Medium", status: "todo",
  dueDate: null, createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", completedAt: null, ...over,
});
const done = (completedAt, over = {}) => mk({ status: "completed", completedAt, updatedAt: completedAt, ...over });
const days = (m) => Object.fromEntries(m.weekly.days.map((d) => [d.date, d.count]));

describe("buildDashboardModel: empty and junk input", () => {
  for (const [name, input] of [["[]", []], ["undefined", undefined], ["null", null], ["junk entries", [null, 1, "x", [], undefined]]]) {
    it(`handles ${name}`, () => {
      const m = M.buildDashboardModel(input, ctx);
      assert.equal(m.hasTasks, false);
      assert.deepEqual(m.summary, { total: 0, completed: 0, pending: 0, overdue: 0, dueToday: 0, completionRate: null });
      assert.equal(m.weekly.days.length, 7);
      assert.equal(m.weekly.total, 0);
      assert.equal(m.weekly.max, 0);
      assert.equal(m.trend.changePct, null);
      assert.deepEqual(m.recent, { completed: [], updated: [] });
      assert.equal(m.status.every((r) => r.count === 0), true);
      assert.equal(m.priority.every((r) => r.total === 0), true);
    });
  }
  it("a bad context is a caller bug and throws", () => {
    assert.throws(() => M.buildDashboardModel([], { today: "nope" }), TypeError);
  });
});

describe("summary cards never double count", () => {
  const data = [
    mk({ dueDate: "2026-12-01" }),                                   // overdue
    mk({ dueDate: "2026-12-07", priority: "High", status: "in_progress" }), // overdue, in progress
    mk({ dueDate: "2026-12-08", priority: "Low" }),                  // today
    mk({ dueDate: "2026-12-20", status: "on_hold" }),                // later
    mk({}),                                                          // no date
    done("2026-12-08T04:00:00.000Z", { dueDate: "2026-11-01" }),    // completed, was overdue date: must NOT count as overdue
    done("2026-12-03T04:00:00.000Z", { priority: "High" }),
  ];
  const m = M.buildDashboardModel(data, ctx);
  it("total = completed + pending, and overdue only counts open tasks", () => {
    assert.deepEqual(
      [m.summary.total, m.summary.completed, m.summary.pending, m.summary.overdue, m.summary.dueToday],
      [7, 2, 5, 2, 1]
    );
    assert.equal(m.summary.total, m.summary.completed + m.summary.pending);
    assert.equal(m.summary.completionRate, 2 / 7);
  });
  it("agrees with the sidebar badges", () => {
    const c = viewCounts(data, ctx);
    assert.equal(c.all, m.summary.total);
    assert.equal(c.completed, m.summary.completed);
    assert.equal(c.overdue, m.summary.overdue);
  });
  it("priority rows and status rows each add up to the total", () => {
    assert.equal(m.priority.reduce((n, r) => n + r.total, 0), 7);
    assert.equal(m.status.reduce((n, r) => n + r.count, 0), 7);
    assert.deepEqual(m.priority.map((r) => [r.key, r.total, r.open, r.done]), [["High", 2, 1, 1], ["Medium", 4, 3, 1], ["Low", 1, 1, 0]]);
    assert.deepEqual(m.status.map((r) => [r.key, r.count]), [["todo", 3], ["in_progress", 1], ["on_hold", 1], ["completed", 2]]);
  });
  it("completed status count equals the completed summary", () => {
    assert.equal(m.status.find((r) => r.key === "completed").count, m.summary.completed);
  });
  it("unknown priorities and statuses are reported, not dropped", () => {
    const odd = M.buildDashboardModel([mk({ priority: "Urgent" }), mk({ status: "weird" })], ctx);
    assert.equal(odd.priority.find((r) => r.key === "other").total, 1);
    assert.equal(odd.status.find((r) => r.key === "other").count, 1);
    assert.equal(odd.priority.reduce((n, r) => n + r.total, 0), 2);
    assert.equal(odd.status.reduce((n, r) => n + r.count, 0), 2);
  });
  it("no 'other' rows when everything is known", () => {
    assert.equal(m.priority.some((r) => r.key === "other"), false);
    assert.equal(m.status.some((r) => r.key === "other"), false);
  });
});

describe("last 7 days of completions (real completion times, local days)", () => {
  it("the window is the 7 local days ending today, oldest first", () => {
    const m = M.buildDashboardModel([], ctx);
    assert.deepEqual(m.weekly.days.map((d) => d.date), ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"]);
  });
  it("midnight boundary uses the viewer's local day, not UTC", () => {
    const m = M.buildDashboardModel([
      done("2026-12-07T18:29:59.999Z"), // 23:59:59.999 IST on the 7th
      done("2026-12-07T18:30:00.000Z"), // 00:00 IST on the 8th
      done("2026-12-07T10:00:00.000Z"),
    ], ctx);
    assert.equal(days(m)["2026-12-07"], 2);
    assert.equal(days(m)["2026-12-08"], 1);
  });
  it("window edges: first day counts, the day before and tomorrow do not", () => {
    const m = M.buildDashboardModel([
      done("2026-12-01T18:29:59.000Z"), // 1 Dec 23:59:59 IST: outside
      done("2026-12-01T18:30:00.000Z"), // 2 Dec 00:00 IST: first day
      done("2026-12-08T18:29:59.000Z"), // 8 Dec 23:59:59 IST: last day
      done("2026-12-08T18:30:00.000Z"), // 9 Dec: tomorrow, outside
    ], ctx);
    assert.equal(m.weekly.total, 2);
    assert.equal(days(m)["2026-12-02"], 1);
    assert.equal(days(m)["2026-12-08"], 1);
  });
  it("counts each task once, ignores open tasks, and reports completions with no usable time", () => {
    const m = M.buildDashboardModel([
      done("2026-12-05T10:00:00.000Z"),
      mk({ completedAt: "2026-12-05T10:00:00.000Z" }), // open task with a stale completedAt: not a completion
      mk({ status: "completed", completedAt: null }),
      mk({ status: "completed", completedAt: "garbage" }),
    ], ctx);
    assert.equal(m.weekly.total, 1);
    assert.equal(m.weekly.unplaced, 2);
    assert.equal(m.weekly.max, 1);
  });
  it("max is the busiest day", () => {
    const m = M.buildDashboardModel([done("2026-12-05T05:00:00.000Z"), done("2026-12-05T06:00:00.000Z"), done("2026-12-06T06:00:00.000Z")], ctx);
    assert.equal(m.weekly.max, 2);
  });
  it("year boundary", () => {
    const c = makeContext({ today: "2027-01-02", toLocalDate: IST });
    const m = M.buildDashboardModel([done("2026-12-31T20:00:00.000Z")], c); // 1 Jan 01:30 IST
    assert.equal(m.weekly.days[0].date, "2026-12-27");
    assert.equal(Object.fromEntries(m.weekly.days.map((d) => [d.date, d.count]))["2027-01-01"], 1);
  });
});

describe("completion trend", () => {
  it("compares the last 7 days with the 7 before from real timestamps", () => {
    const m = M.buildDashboardModel([
      done("2026-12-08T05:00:00.000Z"), done("2026-12-05T05:00:00.000Z"), done("2026-12-03T05:00:00.000Z"), // last 7: 3
      done("2026-11-30T05:00:00.000Z"), done("2026-11-28T05:00:00.000Z"),                                  // previous: 2
      done("2026-11-20T05:00:00.000Z"),                                                                     // older: ignored
    ], ctx);
    assert.deepEqual(m.trend, { last7: 3, previous7: 2, change: 1, changePct: 0.5 });
  });
  it("no earlier activity means no percentage (not infinity)", () => {
    const m = M.buildDashboardModel([done("2026-12-08T05:00:00.000Z")], ctx);
    assert.equal(m.trend.previous7, 0);
    assert.equal(m.trend.changePct, null);
  });
});

describe("recent activity", () => {
  it("recently completed: newest first, limited, with on-time information", () => {
    const tasks = [
      done("2026-12-02T05:00:00.000Z", { id: "old" }),
      done("2026-12-07T05:00:00.000Z", { id: "late", dueDate: "2026-12-05" }),
      done("2026-12-08T05:00:00.000Z", { id: "new", dueDate: "2026-12-10" }),
      done("2026-12-06T05:00:00.000Z", { id: "mid" }),
    ];
    const r = M.recentlyCompleted(tasks, ctx, 3);
    assert.deepEqual(r.map((x) => x.task.id), ["new", "late", "mid"]);
    assert.deepEqual([r[0].info.timing, r[0].info.days], ["onTime", 2]);
    assert.deepEqual([r[1].info.timing, r[1].info.days], ["late", 2]);
    assert.equal(r[2].info.timing, "noDue");
  });
  it("completions without a usable time are not shown with an invented time", () => {
    const r = M.recentlyCompleted([mk({ status: "completed", completedAt: null }), mk({ status: "completed", completedAt: "x" }), mk({ completedAt: "2026-12-08T05:00:00.000Z" })], ctx);
    assert.deepEqual(r, []);
  });
  it("recently updated: only tasks edited after creation, newest first, not completions", () => {
    const tasks = [
      mk({ id: "untouched" }),
      mk({ id: "edited-old", updatedAt: "2026-12-03T05:00:00.000Z" }),
      mk({ id: "edited-new", updatedAt: "2026-12-07T05:00:00.000Z" }),
      done("2026-12-08T05:00:00.000Z", { id: "completed-only" }),
      mk({ id: "bad-time", updatedAt: "nope" }),
    ];
    assert.deepEqual(M.recentlyUpdated(tasks, 5).map((x) => x.task.id), ["edited-new", "edited-old"]);
    assert.equal(M.recentlyUpdated(tasks, 1).length, 1);
  });
  it("empty lists, never fabricated entries", () => {
    assert.deepEqual(M.recentlyUpdated([], 5), []);
    assert.deepEqual(M.recentlyCompleted([], ctx, 5), []);
  });
});

describe("niceTicks", () => {
  it("whole numbers from 0, at most 4 intervals, always covering the max", () => {
    assert.deepEqual(M.niceTicks(0), [0, 1]);
    assert.deepEqual(M.niceTicks(1), [0, 1]);
    assert.deepEqual(M.niceTicks(3), [0, 1, 2, 3]);
    assert.deepEqual(M.niceTicks(4), [0, 1, 2, 3, 4]);
    assert.deepEqual(M.niceTicks(9), [0, 3, 6, 9]);
    for (let max = 0; max < 200; max++) {
      const t = M.niceTicks(max);
      assert.ok(t[t.length - 1] >= max && t.length <= 6 && t.every(Number.isInteger), `max ${max}: ${t}`);
    }
  });
});

describe("purity", () => {
  const data = [mk({ dueDate: "2026-12-01" }), done("2026-12-08T05:00:00.000Z"), mk({ updatedAt: "2026-12-06T05:00:00.000Z" })];
  it("does not mutate its input and does not read the clock", () => {
    M.buildDashboardModel(deepFreeze(structuredClone(data)), ctx);
  });
  it("same answer whatever the input order", () => {
    const a = JSON.stringify(M.buildDashboardModel(data, ctx));
    const b = JSON.stringify(M.buildDashboardModel([...data].reverse(), ctx));
    assert.equal(a, b);
  });
});
