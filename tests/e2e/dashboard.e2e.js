// Stage 6: the Dashboard against the real app.
// Fixed clock: Monday 2026-12-07 15:20 IST. The 7-day window is Tue 1 Dec .. Mon 7 Dec;
// the 7 days before it are Tue 24 Nov .. Mon 30 Nov.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { AppDriver } from "./app-driver.js";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const axeSource = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const T = (id, title, over = {}) => mkTask({ id, title, ...over });
const done = (id, title, completedAt, over = {}) => T(id, title, { status: "completed", completedAt, updatedAt: completedAt, dueDate: null, ...over });
const DATA = [
  T("o1", "Overdue high", { priority: "High", dueDate: "2026-12-01" }),
  T("o2", "Overdue low", { priority: "Low", dueDate: "2026-12-06" }),
  T("d1", "Today medium", { priority: "Medium", dueDate: "2026-12-07" }),
  T("d2", "Today high", { priority: "High", dueDate: "2026-12-07", status: "in_progress" }),
  T("u1", "Tomorrow low", { priority: "Low", dueDate: "2026-12-08", updatedAt: "2026-12-06T08:00:00.000Z" }),
  T("u2", "Held high", { priority: "High", dueDate: "2026-12-20", status: "on_hold" }),
  T("u3", "Someday", { priority: "Medium", dueDate: null, updatedAt: "2026-12-05T08:00:00.000Z" }),
  // completions: 1st = 00:00 IST on the 7th, 2nd = 23:59:59 IST on the 6th (UTC dates differ from local ones)
  done("c1", "Done just after midnight", "2026-12-06T18:30:00.000Z", { dueDate: "2026-12-09", priority: "High" }),
  done("c2", "Done just before midnight", "2026-12-06T18:29:59.000Z", { dueDate: "2026-12-04", priority: "Medium" }),
  done("c3", "Done on the 3rd A", "2026-12-03T05:00:00.000Z", { priority: "Low" }),
  done("c4", "Done on the 3rd B", "2026-12-03T06:00:00.000Z", { priority: "Low" }),
  done("c5", "Done last week", "2026-11-28T05:00:00.000Z"),
  done("c6", "Done long ago", "2026-11-10T05:00:00.000Z"),
];
const st = (tasks = DATA, extra = {}) => ({ "taskflow:v2": v2Raw(tasks), ...extra });
const open = async (t, tasks = DATA, opts = {}) => {
  const d = await app(t, { ...opts, storage: st(tasks, opts.storage) });
  await d.goto("/index.php#/dashboard");
  return d;
};
const hasNoJunk = async (d) => {
  const text = await d.page.textContent("#body-dashboard");
  assert.doesNotMatch(text, /NaN|undefined|Infinity|null|\[object/);
};

describe("welcome and summary cards", () => {
  it("heading, today's date and a headline from real data", async (t) => {
    const d = await open(t);
    assert.equal(await d.page.textContent("#page-title"), "Dashboard");
    const welcome = await d.page.textContent('#body-dashboard [data-panel="welcome"]');
    assert.match(welcome, /Welcome back/);
    assert.match(welcome, /Monday,? 7 December 2026|Monday, December 7, 2026/);
    assert.equal(await d.page.getAttribute("#body-dashboard time", "datetime"), "2026-12-07");
    assert.equal(await d.dashText("headline"), "2 overdue · 2 due today");
  });
  it("total, completed, pending and overdue are right and add up", async (t) => {
    const d = await open(t);
    const s = await d.dashStats();
    assert.deepEqual(s, { total: 13, completed: 6, pending: 7, overdue: 2 });
    assert.equal(s.total, s.completed + s.pending);
    assert.match(await d.dashStatNote("completed"), /46% of all tasks/);
    assert.match(await d.dashStatNote("pending"), /2 due today/);
  });
  it("agrees with the sidebar badges and the lists", async (t) => {
    const d = await open(t);
    const s = await d.dashStats();
    assert.equal(await d.badge("all"), s.total);
    assert.equal(await d.badge("completed"), s.completed);
    assert.equal(await d.badge("myDay"), 4); // overdue + today
    await d.navigate("all");
    assert.equal((await d.titles()).length, s.total);
  });
  it("completed tasks that were overdue are not counted as overdue", async (t) => {
    const d = await open(t, [done("x", "Late but done", "2026-12-06T10:00:00.000Z", { dueDate: "2026-11-01" })]);
    assert.deepEqual(await d.dashStats(), { total: 1, completed: 1, pending: 0, overdue: 0 });
    assert.equal(await d.dashText("headline"), "You are all caught up. Every task is complete.");
  });
});

describe("productivity: last 7 days", () => {
  it("one column per local day, oldest first, today labelled", async (t) => {
    const d = await open(t);
    const cols = await d.dashChart();
    assert.deepEqual(cols.map((c) => c.date), ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"]);
    assert.equal(cols.at(-1).label, "Today");
  });
  it("counts come from real completion times, using local days at the midnight edge", async (t) => {
    const d = await open(t);
    const counts = Object.fromEntries((await d.dashChart()).map((c) => [c.date, c.count]));
    assert.deepEqual(counts, { "2026-12-01": 0, "2026-12-02": 0, "2026-12-03": 2, "2026-12-04": 0, "2026-12-05": 0, "2026-12-06": 1, "2026-12-07": 1 });
  });
  it("bar heights are proportional and zero days have no bar", async (t) => {
    const d = await open(t);
    const cols = await d.dashChart();
    const two = cols.find((c) => c.count === 2).barHeight;
    const one = cols.find((c) => c.count === 1).barHeight;
    assert.ok(two > 0 && Math.abs(two - 2 * one) < 0.01, `${two} vs ${one}`);
    assert.ok(cols.filter((c) => c.count === 0).every((c) => c.barHeight === 0));
  });
  it("has a text table with the same numbers for screen readers", async (t) => {
    const d = await open(t);
    const table = await d.dashChartTable();
    assert.deepEqual(table.map((r) => r[1]), ["0", "0", "2", "0", "0", "1", "1"]);
    assert.equal(await d.page.getAttribute('#body-dashboard [data-chart="weekly"]', "role"), "img");
    assert.match(await d.page.getAttribute('#body-dashboard [data-chart="weekly"]', "aria-label"), /4 tasks completed in the last 7 days/);
  });
  it("trend compares with the 7 days before, from real timestamps", async (t) => {
    const d = await open(t);
    assert.equal(await d.dashText("trend"), "4 tasks completed in the last 7 days, up 3 (300%) from the 1 in the 7 days before.");
    assert.equal(await d.page.getAttribute('#body-dashboard [data-role="trend"]', "data-direction"), "up");
  });
  it("down, flat and no-history wording", async (t) => {
    let d = await open(t, [done("a", "A", "2026-12-06T10:00:00.000Z"), done("b", "B", "2026-11-26T10:00:00.000Z"), done("c", "C", "2026-11-27T10:00:00.000Z")]);
    assert.equal(await d.dashText("trend"), "1 task completed in the last 7 days, down 1 (50%) from the 2 in the 7 days before.");
    d = await open(t, [done("a", "A", "2026-12-06T10:00:00.000Z"), done("b", "B", "2026-11-26T10:00:00.000Z")]);
    assert.equal(await d.dashText("trend"), "1 task completed in the last 7 days, the same as the 7 days before (1).");
    d = await open(t, [done("a", "A", "2026-12-06T10:00:00.000Z")]);
    assert.equal(await d.dashText("trend"), "1 task completed in the last 7 days. None in the 7 days before.");
  });
  it("completions outside the window are not drawn, and nothing is invented", async (t) => {
    const d = await open(t, [done("old", "Old", "2026-11-01T10:00:00.000Z"), T("n", "Open")]);
    assert.ok((await d.dashChart()).every((c) => c.count === 0));
    assert.equal(await d.dashText("trend"), "No tasks completed in the last 14 days.");
    assert.ok((await d.dashEmptyNotes()).includes("weekly"));
  });
});

describe("task breakdown", () => {
  it("by priority: High, Medium, Low with open and done, summing to the total", async (t) => {
    const d = await open(t);
    const rows = await d.dashRows("priority");
    assert.deepEqual(rows.map((r) => [r.key, r.count, r.text]), [
      ["High", 4, "4 (3 open, 1 done)"],
      ["Medium", 5, "5 (2 open, 3 done)"],
      ["Low", 4, "4 (2 open, 2 done)"],
    ]);
    assert.equal(rows.reduce((n, r) => n + r.count, 0), 13);
  });
  it("by status, summing to the total, completed matching the card", async (t) => {
    const d = await open(t);
    const rows = await d.dashRows("status");
    assert.deepEqual(rows.map((r) => [r.label, r.count]), [["To do", 5], ["In progress", 1], ["On hold", 1], ["Completed", 6]]);
    assert.equal(rows.reduce((n, r) => n + r.count, 0), 13);
    assert.equal(rows.find((r) => r.key === "completed").count, (await d.dashStats()).completed);
  });
  it("bar lengths are shares of all tasks", async (t) => {
    const d = await open(t);
    const widths = await d.page.evaluate(() => [...document.querySelectorAll('[data-bars="status"] [data-row="completed"] .bars__seg')].map((s) => s.style.width));
    assert.equal(widths.length, 1);
    assert.ok(Math.abs(parseFloat(widths[0]) - (6 / 13) * 100) < 0.001, widths[0]);
  });
});

describe("recent activity", () => {
  it("recently completed: newest first, with timing and no invented entries", async (t) => {
    const d = await open(t);
    const rows = await d.dashActivity("completed");
    assert.deepEqual(rows.map((r) => r.title), ["Done just after midnight", "Done just before midnight", "Done on the 3rd B", "Done on the 3rd A", "Done last week"]);
    assert.match(rows[0].meta, /^Completed .*· 2 days early$/);
    assert.match(rows[1].meta, /· 2 days late$/);
    assert.match(rows[2].meta, /^Completed [^·]*$/);
  });
  it("recently updated: only tasks edited after they were created, newest first", async (t) => {
    const d = await open(t);
    const rows = await d.dashActivity("updated");
    assert.deepEqual(rows.map((r) => r.title), ["Tomorrow low", "Someday"]);
    assert.ok(rows.every((r) => /^Updated /.test(r.meta)));
  });
  it("an edit made in the app shows up, a plain add does not", async (t) => {
    const d = await open(t, [T("a", "Fresh")]);
    assert.deepEqual(await d.dashActivity("updated"), []);
    await d.navigate("all");
    await d.startEdit("Fresh");
    await d.saveEdit({ title: "Fresh renamed" });
    await d.waitForToast(/edited successfully/i, "success");
    await d.navigate("dashboard");
    assert.deepEqual((await d.dashActivity("updated")).map((r) => r.title), ["Fresh renamed"]);
  });
  it("task titles are shown as text, never as markup", async (t) => {
    const evil = '<img src=x onerror="window.__pwned=1"><b>bold</b>';
    const d = await open(t, [done("e", evil, "2026-12-06T10:00:00.000Z")]);
    assert.equal((await d.dashActivity("completed"))[0].title, evil);
    assert.equal(await d.page.locator("#body-dashboard img, #body-dashboard b").count(), 0);
    assert.equal(await d.page.evaluate(() => window.__pwned), undefined);
  });
  it("at most five of each", async (t) => {
    const many = Array.from({ length: 9 }, (_, i) => done(`m${i}`, `M${i}`, `2026-12-0${i + 1}T10:00:00.000Z`));
    const d = await open(t, many);
    assert.equal((await d.dashActivity("completed")).length, 5);
  });
});

describe("empty and edge datasets", () => {
  it("no tasks: zeros, honest empty messages, no junk values", async (t) => {
    const d = await open(t, []);
    assert.deepEqual(await d.dashStats(), { total: 0, completed: 0, pending: 0, overdue: 0 });
    assert.equal(await d.dashText("headline"), "You have no tasks yet. Add one to start building your overview.");
    assert.match(await d.dashStatNote("completed"), /nothing to measure yet/);
    assert.deepEqual((await d.dashEmptyNotes()).sort(), ["completed", "priority", "status", "updated", "weekly"]);
    assert.equal((await d.dashChart()).length, 7);
    assert.deepEqual(await d.dashRows("priority"), []);
    await hasNoJunk(d);
  });
  it("only open tasks: completed zero, no 'completed' history", async (t) => {
    const d = await open(t, [T("a", "A", { dueDate: "2026-12-07" })]);
    assert.deepEqual(await d.dashStats(), { total: 1, completed: 0, pending: 1, overdue: 0 });
    assert.deepEqual(await d.dashActivity("completed"), []);
    await hasNoJunk(d);
  });
  it("a single task of each kind never double counts", async (t) => {
    const d = await open(t, [T("a", "A", { dueDate: "2026-12-06" }), done("b", "B", "2026-12-07T05:00:00.000Z", { dueDate: "2026-12-01" })]);
    const s = await d.dashStats();
    assert.deepEqual(s, { total: 2, completed: 1, pending: 1, overdue: 1 });
  });
  it("migrated legacy tasks with no completion time are still counted as completed", async (t) => {
    const d = await open(t, [T("L", "Legacy done", { status: "completed", completedAt: null, updatedAt: "2026-12-02T10:00:00.000Z" })]);
    const s = await d.dashStats();
    assert.equal(s.completed, 1);
    assert.equal((await d.dashRows("status")).find((r) => r.key === "completed").count, 1);
    await hasNoJunk(d);
  });
});

describe("quick actions and navigation", () => {
  for (const [label, hash] of [["My Day", "#/my-day"], ["Upcoming", "#/upcoming"], ["All Tasks", "#/all"], ["Completed", "#/completed"]]) {
    it(`${label} opens ${hash}`, async (t) => {
      const d = await open(t);
      await d.dashQuickAction(label).click();
      await d.page.waitForFunction((h) => location.hash === h, hash);
      await d.page.waitForFunction((h) => document.querySelector(`.l-app__sidebar a[href="${h}"]`)?.getAttribute("aria-current") === "page", hash);
    });
  }
  it("Add a task goes to All Tasks and focuses the title field", async (t) => {
    const d = await open(t);
    await d.dashQuickAction("Add a task").click();
    await d.page.waitForFunction(() => location.hash === "#/all");
    await d.page.waitForFunction(() => document.activeElement?.id === "item");
    await d.addTask({ title: "From the dashboard", due: "2099-01-01" });
    await d.waitForToast(/added/i, "success");
    await d.navigate("dashboard");
    assert.equal((await d.dashStats()).total, 14);
  });
  it("is reachable from the sidebar, the topbar title follows, and quick actions work by keyboard", async (t) => {
    const d = await open(t);
    await d.navigate("all");
    await d.navigate("dashboard");
    assert.equal(await d.page.textContent("#page-title"), "Dashboard");
    await d.dashQuickAction("Completed").focus();
    await d.page.keyboard.press("Enter");
    await d.page.waitForFunction(() => location.hash === "#/completed");
  });
});

describe("live data", () => {
  it("completing a task updates the Dashboard next time it is shown", async (t) => {
    const d = await open(t);
    await d.navigate("all");
    await d.toggleComplete("Today medium");
    await d.navigate("dashboard");
    assert.deepEqual(await d.dashStats(), { total: 13, completed: 7, pending: 6, overdue: 2 });
    assert.equal((await d.dashChart()).at(-1).count, 2);
    assert.equal((await d.dashActivity("completed"))[0].title, "Today medium");
  });
  it("a Dashboard left open in one tab follows changes made in another tab, without reload", async (t) => {
    const a = await open(t);
    const b = await AppDriver.open(a.session, { path: "/index.php#/all" });
    await b.toggleComplete("Overdue high");
    await a.page.waitForFunction(() => document.querySelector('#body-dashboard [data-stat="completed"] .stat__value')?.textContent === "7");
    assert.deepEqual(await a.dashStats(), { total: 13, completed: 7, pending: 6, overdue: 1 });
    await b.deleteTask("Someday");
    await a.page.waitForFunction(() => document.querySelector('#body-dashboard [data-stat="total"] .stat__value')?.textContent === "12");
    assert.equal((await a.dashRows("priority")).reduce((n, r) => n + r.count, 0), 12);
  });
  it("looking at the Dashboard never writes to storage", async (t) => {
    const d = await open(t, DATA, { trackWrites: true });
    await d.navigate("all");
    await d.navigate("dashboard");
    await d.settle(300);
    assert.deepEqual(await d.writes(), []);
    assert.deepEqual((await d.v2()).tasks.length, 13);
  });
});

describe("themes and accessibility", () => {
  for (const [name, theme, os] of [["light", "light", "light"], ["dark", "dark", "light"], ["system with a dark OS", undefined, "dark"]]) {
    it(`${name}: right theme and zero axe violations, populated and empty`, async (t) => {
      for (const tasks of [DATA, []]) {
        const d = await open(t, tasks, { storage: theme ? { "taskflow:theme": theme } : {}, colorScheme: os });
        assert.equal(await d.page.evaluate(() => document.documentElement.dataset.theme), theme ?? os);
        await d.page.addScriptTag({ content: axeSource });
        const res = await d.page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
        assert.deepEqual(res.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), [], tasks.length ? "populated" : "empty");
      }
    });
  }
  it("charts use the theme tokens: bar and card colours change between light and dark", async (t) => {
    const grab = async (theme) => {
      const d = await open(t, DATA, { storage: { "taskflow:theme": theme } });
      return d.page.evaluate(() => ({
        bar: getComputedStyle(document.querySelector("#body-dashboard .chart__bar")).fill,
        card: getComputedStyle(document.querySelector("#body-dashboard .stat")).backgroundColor,
        value: getComputedStyle(document.querySelector("#body-dashboard .chart__value")).fill,
      }));
    };
    const [light, dark] = [await grab("light"), await grab("dark")];
    assert.notEqual(light.bar, dark.bar);
    assert.notEqual(light.card, dark.card);
    assert.notEqual(light.value, dark.value);
  });
  it("has a proper heading outline and labelled regions", async (t) => {
    const d = await open(t);
    const outline = await d.page.evaluate(() => [...document.querySelectorAll('[data-view="dashboard"] h2, [data-view="dashboard"] h3')].map((h) => `${h.tagName} ${h.textContent.trim()}`));
    assert.deepEqual(outline, [
      "H2 Welcome back", "H2 Quick actions", "H2 Productivity, last 7 days", "H2 Tasks by priority", "H2 Tasks by status",
      "H2 Recent activity", "H3 Recently completed", "H3 Recently updated",
    ]);
    const unlabeled = await d.page.evaluate(() => [...document.querySelectorAll("#body-dashboard section")].filter((s) => !document.getElementById(s.getAttribute("aria-labelledby"))).length);
    assert.equal(unlabeled, 0);
  });
});

describe("responsive layout", () => {
  const cols = (d, sel) => d.page.evaluate((s) => getComputedStyle(document.querySelector(s)).gridTemplateColumns.split(" ").length, sel);
  for (const [w, h, stats, panels] of [[1280, 900, 4, 2], [820, 1000, 4, 1], [375, 800, 2, 1], [320, 700, 2, 1]]) {
    it(`${w}px: ${stats}-column cards, ${panels}-column panels, no horizontal overflow`, async (t) => {
      const d = await open(t, DATA, { viewport: { width: w, height: h } });
      assert.equal(await cols(d, ".dash-stats"), stats);
      assert.equal(await cols(d, ".dash-grid"), panels);
      const over = await d.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0, `overflow ${over}`);
      const clipped = await d.page.evaluate(() => [...document.querySelectorAll("#body-dashboard .card")].filter((c) => c.scrollWidth > c.clientWidth + 1).length);
      assert.equal(clipped, 0, "content wider than its card");
      const chart = await d.page.evaluate(() => { const r = document.querySelector("#body-dashboard .chart").getBoundingClientRect(); return { w: r.width, h: r.height }; });
      assert.ok(chart.w > 200 && chart.h > 100, JSON.stringify(chart));
      if (w < 720) {
        await d.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        const { last, nav } = await d.page.evaluate(() => ({ last: [...document.querySelectorAll("#body-dashboard .card")].at(-1).getBoundingClientRect().bottom, nav: document.querySelector(".bottom-nav").getBoundingClientRect().top }));
        assert.ok(last <= nav + 1, `last card bottom ${last} under nav ${nav}`);
      }
    });
  }
  it("long task titles wrap instead of overflowing on a phone", async (t) => {
    const long = "A".repeat(120);
    const d = await open(t, [done("l", long, "2026-12-06T10:00:00.000Z")], { viewport: { width: 320, height: 700 } });
    const over = await d.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 0, `overflow ${over}`);
  });
});

describe("timezones other than the default", () => {
  // 2026-12-08 03:00 UTC is still Monday 7 December 19:00 in Los Angeles: UTC and local dates differ.
  const LA = { timezoneId: "America/Los_Angeles", now: new Date("2026-12-08T03:00:00.000Z") };
  it("America/Los_Angeles: today, the window and completion days follow the local calendar", async (t) => {
    const tasks = [
      done("a", "Just before local midnight", "2026-12-07T07:59:00.000Z"), // Sun 6 Dec 23:59 PST
      done("b", "Just after local midnight", "2026-12-07T08:01:00.000Z"),  // Mon 7 Dec 00:01 PST
      done("c", "Evening local", "2026-12-08T02:00:00.000Z"),              // Mon 7 Dec 18:00 PST (UTC says the 8th)
    ];
    const d = await open(t, tasks, LA);
    assert.match(await d.page.textContent('#body-dashboard [data-panel="welcome"]'), /Monday,? (7 December|December 7),? 2026/);
    const cols = await d.dashChart();
    assert.equal(cols.at(-1).date, "2026-12-07");
    assert.equal(cols.at(-1).label, "Today");
    assert.deepEqual(Object.fromEntries(cols.map((c) => [c.date, c.count])), {
      "2026-12-01": 0, "2026-12-02": 0, "2026-12-03": 0, "2026-12-04": 0, "2026-12-05": 0, "2026-12-06": 1, "2026-12-07": 2,
    });
    assert.deepEqual((await d.dashChartTable()).map((r) => r[0]).slice(-2), ["Sun, 6 Dec", "Mon, 7 Dec"]);
  });
  it("Pacific/Auckland (UTC+13): the same instants land on the right local days", async (t) => {
    const NZ = { timezoneId: "Pacific/Auckland", now: new Date("2026-12-06T20:00:00.000Z") }; // Mon 7 Dec 09:00 NZDT
    const d = await open(t, [done("a", "Early Monday", "2026-12-06T11:30:00.000Z"), done("b", "Sunday night", "2026-12-06T10:30:00.000Z")], NZ);
    const counts = Object.fromEntries((await d.dashChart()).map((c) => [c.date, c.count]));
    assert.equal(counts["2026-12-07"], 1); // 00:30 NZDT Monday
    assert.equal(counts["2026-12-06"], 1); // 23:30 NZDT Sunday
  });
});
