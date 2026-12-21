import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ranges from "../../assets/js/core/ranges.js";
import * as selectors from "../../assets/js/core/selectors.js";
import * as vm from "../../assets/js/core/view-models.js";
import { deepFreeze, guarded } from "./no-clock.js";

const V = guarded(vm);
const S = guarded(selectors);
const IST = ranges.fixedOffsetDateConverter(330);
const TODAY = "2026-12-08"; // Tuesday
const ctx = S.makeContext({ today: TODAY, toLocalDate: IST });

let seq = 0;
const mk = (over = {}) => ({
  id: `t${String(++seq).padStart(3, "0")}`, title: `Task ${seq}`, description: "", priority: "Medium", status: "todo",
  dueDate: null, createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", completedAt: null, ...over,
});
const done = (over = {}) => mk({ status: "completed", completedAt: "2026-12-05T10:00:00.000Z", ...over });
const ids = (list) => list.map((t) => t.id);

const DATA = deepFreeze([
  mk({ id: "od1", dueDate: "2026-12-01", priority: "High", title: "Pay invoice" }),
  mk({ id: "od2", dueDate: "2026-12-07", priority: "Low" }),
  mk({ id: "dt1", dueDate: "2026-12-08", priority: "Medium", title: "Review code" }),
  mk({ id: "tm1", dueDate: "2026-12-09" }),
  mk({ id: "wk1", dueDate: "2026-12-13" }),   // Sunday: end of this week
  mk({ id: "lt1", dueDate: "2026-12-14" }),   // next Monday
  mk({ id: "far", dueDate: "2027-06-01" }),
  mk({ id: "nod", dueDate: null, title: "Someday" }),
  done({ id: "c1", dueDate: "2026-12-06", completedAt: "2026-12-05T10:00:00.000Z" }),   // 1 day early
  done({ id: "c2", dueDate: "2026-12-01", completedAt: "2026-12-04T10:00:00.000Z" }),   // 3 days late
  done({ id: "c3", dueDate: null, completedAt: "2026-12-07T10:00:00.000Z" }),
  done({ id: "c4", dueDate: "2026-12-02", completedAt: null }),                          // migrated: unknown
]);

describe("My Day model", () => {
  const m = V.buildMyDay(DATA, ctx);
  it("groups overdue then due today, oldest first", () => {
    assert.deepEqual(m.groups.map((g) => [g.key, ids(g.tasks)]), [["overdue", ["od1", "od2"]], ["dueToday", ["dt1"]]]);
    assert.equal(m.base, 3);
    assert.equal(m.shown, 3);
    assert.equal(m.overdue, 2);
    assert.equal(m.dueToday, 1);
    assert.equal(m.empty, "none");
  });
  it("never lists completed, future or undated tasks", () => {
    const listed = new Set(m.groups.flatMap((g) => ids(g.tasks)));
    for (const id of ["tm1", "nod", "c1", "c2", "c4"]) assert.ok(!listed.has(id), id);
  });
  it("base equals the sidebar badge number", () => assert.equal(m.base, S.viewCounts(DATA, ctx).myDay));
  it("search narrows shown but not base, and drops empty groups", () => {
    const s = V.buildMyDay(DATA, ctx, { search: "code" });
    assert.deepEqual(s.groups.map((g) => g.key), ["dueToday"]);
    assert.equal(s.shown, 1);
    assert.equal(s.base, 3);
  });
  it("empty reasons", () => {
    assert.equal(V.buildMyDay([], ctx).empty, "no-tasks");
    assert.equal(V.buildMyDay([mk({ dueDate: "2026-12-20" })], ctx).empty, "view-empty");
    assert.equal(V.buildMyDay(DATA, ctx, { search: "zzz" }).empty, "no-match");
    assert.equal(V.buildMyDay([mk({ dueDate: "2026-12-20" })], ctx, { search: "zzz" }).empty, "view-empty", "nothing to match against");
    assert.equal(V.buildMyDay(DATA, ctx, { search: "   " }).empty, "none", "blank search is no search");
  });
  it("a due-today task that is completed leaves the view", () => {
    const m2 = V.buildMyDay([mk({ id: "x", dueDate: TODAY, status: "completed", completedAt: "2026-12-08T01:00:00.000Z" })], ctx);
    assert.equal(m2.base, 0);
  });
  it("invalid dates count as undated and stay out", () => {
    assert.equal(V.buildMyDay([mk({ dueDate: "2026-02-30" }), mk({ dueDate: "garbage" })], ctx).base, 0);
  });
});

describe("Upcoming model", () => {
  const m = V.buildUpcoming(DATA, ctx);
  it("groups by Tomorrow / This week / Later / No date", () => {
    assert.deepEqual(m.groups.map((g) => [g.key, ids(g.tasks)]), [
      ["tomorrow", ["tm1"]], ["thisWeek", ["wk1"]], ["later", ["lt1", "far"]], ["noDate", ["nod"]],
    ]);
  });
  it("base equals the sidebar badge and the sum of groups", () => {
    assert.equal(m.base, 5);
    assert.equal(m.base, S.viewCounts(DATA, ctx).upcoming);
    assert.equal(m.shown, 5);
  });
  it("My Day + Upcoming cover every open task exactly once", () => {
    const open = DATA.filter((t) => t.status !== "completed");
    const day = V.buildMyDay(DATA, ctx).groups.flatMap((g) => ids(g.tasks));
    const up = m.groups.flatMap((g) => ids(g.tasks));
    assert.equal(new Set([...day, ...up]).size, day.length + up.length, "no overlap");
    assert.deepEqual([...day, ...up].sort(), ids(open).sort());
  });
  it("last day of the week: no 'This week' group, everything after tomorrow is Later", () => {
    const sunday = S.makeContext({ today: "2026-12-13", toLocalDate: IST });
    const r = V.buildUpcoming([mk({ id: "a", dueDate: "2026-12-14" }), mk({ id: "b", dueDate: "2026-12-16" })], sunday);
    assert.deepEqual(r.groups.map((g) => [g.key, ids(g.tasks)]), [["tomorrow", ["a"]], ["later", ["b"]]]);
  });
  it("search filters inside groups; empty reasons", () => {
    const s = V.buildUpcoming(DATA, ctx, { search: "someday" });
    assert.deepEqual(s.groups.map((g) => g.key), ["noDate"]);
    assert.equal(V.buildUpcoming([], ctx).empty, "no-tasks");
    assert.equal(V.buildUpcoming([mk({ dueDate: "2026-12-01" })], ctx).empty, "view-empty");
    assert.equal(V.buildUpcoming(DATA, ctx, { search: "qqq" }).empty, "no-match");
  });
});

describe("completionInfo", () => {
  const info = (over) => V.completionInfo(done(over), ctx);
  it("early, on the day, late", () => {
    assert.deepEqual(info({ dueDate: "2026-12-06", completedAt: "2026-12-05T10:00:00.000Z" }), { completedOn: "2026-12-05", timing: "onTime", days: 1 });
    assert.deepEqual(info({ dueDate: "2026-12-05", completedAt: "2026-12-05T10:00:00.000Z" }), { completedOn: "2026-12-05", timing: "onTime", days: 0 });
    assert.deepEqual(info({ dueDate: "2026-12-01", completedAt: "2026-12-04T10:00:00.000Z" }), { completedOn: "2026-12-04", timing: "late", days: 3 });
  });
  it("uses the LOCAL date: 23:30 UTC is already tomorrow in IST", () => {
    assert.equal(info({ dueDate: "2026-12-05", completedAt: "2026-12-05T23:30:00.000Z" }).timing, "late");
    assert.equal(info({ dueDate: "2026-12-05", completedAt: "2026-12-05T23:30:00.000Z" }).completedOn, "2026-12-06");
  });
  it("no due date, no or broken completion time", () => {
    assert.equal(info({ dueDate: null }).timing, "noDue");
    assert.equal(info({ completedAt: null }).timing, "unknown");
    assert.equal(info({ completedAt: "not a date" }).timing, "unknown");
    assert.equal(info({ dueDate: "garbage" }).timing, "noDue");
  });
});

describe("Completed model", () => {
  const m = V.buildCompleted(DATA, ctx);
  it("most recent first, unknown completion time last", () => {
    assert.deepEqual(ids(m.items.map((i) => i.task)), ["c3", "c1", "c2", "c4"]);
  });
  it("base equals the badge; summary counts", () => {
    assert.equal(m.base, 4);
    assert.equal(m.base, S.viewCounts(DATA, ctx).completed);
    assert.equal(m.onTime, 1);
    assert.equal(m.withDue, 2);
  });
  it("search and empty reasons", () => {
    assert.equal(V.buildCompleted(DATA, ctx, { search: "zzz" }).empty, "no-match");
    assert.equal(V.buildCompleted([mk()], ctx).empty, "view-empty");
    assert.equal(V.buildCompleted([], ctx).empty, "no-tasks");
  });
});

describe("robustness", () => {
  it("junk input never throws and yields empty models", () => {
    for (const junk of [null, undefined, "x", 5, [null, 1, [], "s"]]) {
      assert.equal(V.buildMyDay(junk, ctx).base, 0);
      assert.equal(V.buildUpcoming(junk, ctx).base, 0);
      assert.equal(V.buildCompleted(junk, ctx).base, 0);
    }
  });
  it("every task lands in exactly one of My Day / Upcoming / Completed over a randomised set", () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const dates = [null, "2026-11-30", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-13", "2026-12-14", "2027-01-01", "bad"];
    const tasks = Array.from({ length: 300 }, (_, i) => mk({ id: `r${i}`, dueDate: dates[Math.floor(rnd() * dates.length)], ...(rnd() < 0.3 ? { status: "completed", completedAt: "2026-12-04T10:00:00.000Z" } : {}) }));
    const a = V.buildMyDay(tasks, ctx).base;
    const b = V.buildUpcoming(tasks, ctx).base;
    const c = V.buildCompleted(tasks, ctx).base;
    assert.equal(a + b + c, tasks.length);
  });
  it("does not mutate its input (frozen data)", () => {
    assert.doesNotThrow(() => V.buildCompleted(DATA, ctx, { search: "t" }));
  });
});
