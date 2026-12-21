// Stage 4: My Day, Upcoming and Completed against the real app.
// Fixed clock: Monday 2026-12-07 15:20 IST. Week = Mon 7 .. Sun 13 Dec.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const axeSource = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const DONE = "2026-12-05T10:00:00.000Z";
const T = (id, title, over = {}) => mkTask({ id, title, ...over });
const DATA = [
  T("o1", "Overdue high", { priority: "High", dueDate: "2026-12-01" }),
  T("o2", "Overdue low", { priority: "Low", dueDate: "2026-12-06" }),
  T("d1", "Today medium", { priority: "Medium", dueDate: "2026-12-07" }),
  T("d2", "Today high", { priority: "High", dueDate: "2026-12-07" }),
  T("u1", "Tomorrow task", { dueDate: "2026-12-08" }),
  T("u2", "Midweek task", { dueDate: "2026-12-10" }),
  T("u3", "Sunday task", { dueDate: "2026-12-13" }),
  T("u4", "Next Monday task", { dueDate: "2026-12-14" }),
  T("u5", "Far future task", { dueDate: "2099-01-01" }),
  T("u6", "Someday task", { dueDate: null }),
  T("c1", "Done early", { dueDate: "2026-12-06", status: "completed", completedAt: DONE }),
  T("c2", "Done late", { dueDate: "2026-12-01", status: "completed", completedAt: "2026-12-04T10:00:00.000Z" }),
  T("c3", "Done no date", { dueDate: null, status: "completed", completedAt: "2026-12-06T10:00:00.000Z" }),
  T("c4", "Done no completion time", { dueDate: "2026-12-02", status: "completed", completedAt: null }),
];
const st = (tasks = DATA, extra = {}) => ({ "taskflow:v2": v2Raw(tasks), ...extra });
const open = (t, route, tasks, opts = {}) => app(t, { storage: st(tasks, opts.storage), ...opts, storage: st(tasks, opts.storage) }).then(async (d) => { await d.goto(`/index.php#/${route}`); return d; });

describe("My Day", () => {
  it("lists overdue then due today, in the selector order, with counts", async (t) => {
    const d = await open(t, "my-day");
    assert.deepEqual(await d.viewGroups("my-day"), [
      { key: "overdue", label: "Overdue", count: 2, titles: ["Overdue high", "Overdue low"] },
      { key: "dueToday", label: "Due today", count: 2, titles: ["Today high", "Today medium"] },
    ]);
    assert.equal(await d.viewSummary("my-day"), "2 overdue · 2 due today");
    assert.equal(await d.badge("myDay"), 4);
  });
  it("shows how overdue and flags today", async (t) => {
    const d = await open(t, "my-day");
    assert.match((await d.chips("my-day", "Overdue high")).join(" "), /Overdue by 6 days/);
    assert.match((await d.chips("my-day", "Overdue low")).join(" "), /Overdue by 1 day\b/);
    assert.match((await d.chips("my-day", "Today high")).join(" "), /Due today/);
  });
  it("completing a task moves it to Completed, updates badges and persists", async (t) => {
    const d = await open(t, "my-day");
    await d.viewCard("my-day", "Today high").locator('input[type="checkbox"]').click();
    await d.idle(); // saves go through a cross-tab lock (Stage 5)
    assert.deepEqual(await d.viewTitles("my-day"), ["Overdue high", "Overdue low", "Today medium"]);
    assert.equal(await d.badge("myDay"), 3);
    assert.equal(await d.badge("completed"), 5);
    await d.reload();
    assert.equal(await d.badge("myDay"), 3);
    await d.navigate("completed");
    assert.equal((await d.viewTitles("completed"))[0], "Today high", "most recently completed first");
    assert.match((await d.chips("completed", "Today high")).join(" "), /On time/);
    assert.equal((await d.v2()).tasks.find((x) => x.id === "d2").status, "completed");
  });
  it("edit from My Day opens the form on All Tasks, prefilled and focused; saving works", async (t) => {
    const d = await open(t, "my-day");
    await d.viewCard("my-day", "Today medium").locator('button[data-action="edit"]').click();
    await d.page.waitForFunction(() => document.activeElement?.id === "item");
    assert.equal(await d.hash(), "#/all");
    assert.equal((await d.formValues()).title, "Today medium");
    assert.equal(await d.isEditing(), true);
    await d.saveEdit({ title: "Today medium renamed" });
    await d.waitForToast(/edited/i, "success");
    await d.navigate("my-day");
    assert.ok((await d.viewTitles("my-day")).includes("Today medium renamed"));
  });
  it("delete from a view asks first; No keeps it, Yes removes it everywhere", async (t) => {
    const d = await open(t, "my-day");
    await d.viewCard("my-day", "Overdue low").locator('button[data-action="delete"]').click();
    await d.page.click("#confirm-no");
    assert.equal((await d.viewTitles("my-day")).length, 4);
    await d.viewCard("my-day", "Overdue low").locator('button[data-action="delete"]').click();
    await d.page.click("#confirm-yes");
    await d.idle(); // saves go through a cross-tab lock (Stage 5)
    assert.equal((await d.viewTitles("my-day")).length, 3);
    assert.equal(await d.badge("all"), 13);
    assert.equal((await d.v2()).tasks.some((x) => x.id === "o2"), false);
  });
});

describe("Upcoming", () => {
  it("groups Tomorrow / This week / Later / No date with correct boundaries", async (t) => {
    const d = await open(t, "upcoming");
    assert.deepEqual(await d.viewGroups("upcoming"), [
      { key: "tomorrow", label: "Tomorrow", count: 1, titles: ["Tomorrow task"] },
      { key: "thisWeek", label: "This week", count: 2, titles: ["Midweek task", "Sunday task"] },
      { key: "later", label: "Later", count: 2, titles: ["Next Monday task", "Far future task"] },
      { key: "noDate", label: "No date", count: 1, titles: ["Someday task"] },
    ]);
    assert.equal(await d.viewSummary("upcoming"), "6 open tasks ahead");
    assert.equal(await d.badge("upcoming"), 6);
  });
  it("on a Sunday there is no 'This week' group: after tomorrow means Later", async (t) => {
    const tasks = [T("a", "Mon", { dueDate: "2026-12-14" }), T("b", "Wed", { dueDate: "2026-12-16" })];
    const d = await open(t, "upcoming", tasks, { now: new Date("2026-12-13T05:00:00Z") });
    assert.deepEqual((await d.viewGroups("upcoming")).map((g) => [g.key, g.titles]), [["tomorrow", ["Mon"]], ["later", ["Wed"]]]);
  });
  it("completed and overdue tasks never appear", async (t) => {
    const d = await open(t, "upcoming");
    const titles = await d.viewTitles("upcoming");
    for (const x of ["Overdue high", "Today high", "Done early"]) assert.ok(!titles.includes(x), x);
  });
  it("completing an upcoming task removes it and shrinks its group; the group vanishes at zero", async (t) => {
    const d = await open(t, "upcoming");
    await d.viewCard("upcoming", "Tomorrow task").locator('input[type="checkbox"]').click();
    await d.idle(); // saves go through a cross-tab lock (Stage 5)
    assert.deepEqual((await d.viewGroups("upcoming")).map((g) => g.key), ["thisWeek", "later", "noDate"]);
    assert.equal(await d.badge("upcoming"), 5);
  });
  it("a task whose due date arrives moves to My Day when the day changes", async (t) => {
    const d = await open(t, "upcoming", [T("x", "Tomorrow only", { dueDate: "2026-12-08" })], { now: new Date("2026-12-07T09:50:00Z") });
    assert.equal(await d.badge("upcoming"), 1);
    const d2 = await open(t, "my-day", [T("x", "Tomorrow only", { dueDate: "2026-12-08" })], { now: new Date("2026-12-08T09:50:00Z") });
    assert.deepEqual(await d2.viewTitles("my-day"), ["Tomorrow only"]);
    assert.equal(await d2.badge("upcoming"), 0);
  });
});

describe("Completed", () => {
  it("lists most recent first with completion info and a summary", async (t) => {
    const d = await open(t, "completed");
    assert.deepEqual(await d.viewTitles("completed"), ["Done no date", "Done early", "Done late", "Done no completion time"]);
    assert.equal(await d.viewSummary("completed"), "4 completed · 2 of 3 finished on time");
    assert.equal(await d.badge("completed"), 4);
  });
  it("shows when it was completed and how it compared with the due date", async (t) => {
    const d = await open(t, "completed");
    const early = (await d.chips("completed", "Done early")).join(" | ");
    assert.match(early, /Completed .*2026/);
    assert.match(early, /1 day early/);
    assert.match((await d.chips("completed", "Done late")).join(" | "), /3 days late/);
    const noDate = (await d.chips("completed", "Done no date")).join(" | ");
    assert.match(noDate, /Completed/);
    assert.doesNotMatch(noDate, /early|late|On time/);
    // Phase 1 storage rules backfill a missing completedAt from updatedAt (30 Nov here), so the
    // chip is always present for stored tasks; the view model's "unknown" case is unit-tested.
    const backfilled = (await d.chips("completed", "Done no completion time")).join(" | ");
    assert.match(backfilled, /Completed 30 Nov 2026/);
    assert.match(backfilled, /2 days early/);
  });
  it("uses the local date: a task finished 23:30 UTC counts as the next day in IST", async (t) => {
    const tasks = [T("z", "Late night", { dueDate: "2026-12-05", status: "completed", completedAt: "2026-12-05T23:30:00.000Z" })];
    const d = await open(t, "completed", tasks);
    assert.equal(await d.viewCard("completed", "Late night").locator('[data-field="completed"]').getAttribute("data-completed-on"), "2026-12-06");
    assert.match((await d.chips("completed", "Late night")).join(" "), /1 day late/);
  });
  it("completed tasks have no edit button; unticking reopens the task into its view", async (t) => {
    const d = await open(t, "completed");
    assert.equal(await d.viewCard("completed", "Done early").locator('button[data-action="edit"]').isVisible(), false);
    await d.viewCard("completed", "Done early").locator('input[type="checkbox"]').click();
    await d.idle(); // saves go through a cross-tab lock (Stage 5)
    assert.equal((await d.viewTitles("completed")).includes("Done early"), false);
    assert.equal((await d.v2()).tasks.find((x) => x.id === "c1").status, "todo");
    assert.equal(await d.badge("completed"), 3);
    await d.reload();
    assert.equal(await d.badge("completed"), 3);
  });
  it("deleting a completed task works from this view", async (t) => {
    const d = await open(t, "completed");
    await d.viewCard("completed", "Done late").locator('button[data-action="delete"]').click();
    await d.page.click("#confirm-yes");
    await d.idle(); // saves go through a cross-tab lock (Stage 5)
    assert.equal(await d.badge("completed"), 3);
  });
});

describe("empty states", () => {
  const views = ["my-day", "upcoming", "completed"];
  it("no tasks at all: each view invites adding one, and the button focuses the form", async (t) => {
    for (const v of views) {
      const d = await open(t, v, []);
      assert.equal(await d.viewEmpty(v), "no-tasks", v);
      assert.equal(await d.viewSummary(v), "");
      await d.page.click(`#body-${v} [data-new-task]`);
      await d.page.waitForFunction(() => document.activeElement?.id === "item");
      assert.equal(await d.hash(), "#/all");
    }
  });
  it("tasks exist but none belong: a view-specific message with useful links", async (t) => {
    const onlyFar = [T("f", "Far", { dueDate: "2099-01-01" })];
    const d = await open(t, "my-day", onlyFar);
    assert.equal(await d.viewEmpty("my-day"), "view-empty");
    assert.match(await d.page.textContent("#body-my-day"), /Nothing due today/);
    await d.navigate("completed");
    assert.equal(await d.viewEmpty("completed"), "view-empty");
    assert.match(await d.page.textContent("#body-completed"), /Nothing completed yet/);
    const onlyDone = [T("g", "Gone", { status: "completed", completedAt: DONE })];
    const d2 = await open(t, "upcoming", onlyDone);
    assert.equal(await d2.viewEmpty("upcoming"), "view-empty");
    assert.match(await d2.page.textContent("#body-upcoming"), /Nothing coming up/);
    await d2.page.click("#body-upcoming >> text=Go to My Day");
    assert.equal(await d2.hash(), "#/my-day");
  });
  it("search with no hits says so, and clearing the search brings the list back", async (t) => {
    for (const v of views) {
      const d = await open(t, v);
      await d.search("zzzz-nothing");
      assert.equal(await d.viewEmpty(v), "no-match", v);
      assert.equal(await d.hash(), `#/${v}`, "search keeps you on the view");
      await d.search("");
      assert.equal(await d.viewEmpty(v), null);
    }
  });
  it("emptying a view live (completing the last task) switches to its empty state", async (t) => {
    const d = await open(t, "my-day", [T("x", "Only one", { dueDate: "2026-12-07" })]);
    await d.viewCard("my-day", "Only one").locator('input[type="checkbox"]').click();
    await d.idle(); // saves go through a cross-tab lock (Stage 5)
    assert.equal(await d.viewEmpty("my-day"), "view-empty");
    assert.equal(await d.badge("myDay"), 0);
  });
});

describe("search, navigation and counts stay consistent", () => {
  it("search filters the current view, the summary says how many, badges stay the real totals", async (t) => {
    const d = await open(t, "my-day");
    await d.search("today");
    assert.deepEqual(await d.viewTitles("my-day"), ["Today high", "Today medium"]);
    assert.equal(await d.viewSummary("my-day"), "Showing 2 of 4 tasks");
    assert.equal(await d.badge("myDay"), 4, "badge is the view total, not the filtered count");
    assert.equal(await d.hash(), "#/my-day");
  });
  it("the search term follows you between views and applies to each", async (t) => {
    const d = await open(t, "all");
    await d.search("task");
    await d.navigate("upcoming");
    assert.equal(await d.page.inputValue("#searchBar"), "task");
    const titles = await d.viewTitles("upcoming");
    assert.ok(titles.length > 0 && titles.every((x) => /task/i.test(x)));
    assert.equal(await d.viewSummary("upcoming"), `Showing ${titles.length} of 6 tasks`);
    await d.navigate("completed");
    assert.equal(await d.viewEmpty("completed"), "no-match");
  });
  it("the three view badges plus nothing else add up: every task is in exactly one view", async (t) => {
    const d = await open(t, "all");
    const sum = (await d.badge("myDay")) + (await d.badge("upcoming")) + (await d.badge("completed"));
    assert.equal(sum, await d.badge("all"));
  });
  it("each badge equals the number of tasks listed in its view (no search)", async (t) => {
    const d = await open(t, "all");
    for (const [route, key, view] of [["my-day", "myDay", "my-day"], ["upcoming", "upcoming", "upcoming"], ["completed", "completed", "completed"]]) {
      await d.navigate(route);
      assert.equal((await d.viewTitles(view)).length, await d.badge(key), route);
    }
  });
  it("adding a task refreshes every view and badge at once", async (t) => {
    const d = await open(t, "all", []);
    await d.addTask({ title: "Fresh", due: "2026-12-07" });
    await d.waitForToast(/added/i, "success");
    assert.equal(await d.badge("myDay"), 1);
    await d.navigate("my-day");
    assert.deepEqual(await d.viewTitles("my-day"), ["Fresh"]);
    await d.reload();
    assert.deepEqual(await d.viewTitles("my-day"), ["Fresh"]);
  });
  it("importing refreshes every view and badge (export from one session, import into an empty one)", async (t) => {
    const src = await open(t, "all");
    const { text } = await src.exportJson();
    const d = await open(t, "upcoming", []);
    assert.equal(await d.viewEmpty("upcoming"), "no-tasks");
    await d.importFile("backup.json", text);
    await d.waitForToast(/Imported 14/i);
    assert.equal((await d.viewTitles("upcoming")).length, 6);
    assert.equal(await d.badge("myDay"), 4);
    assert.equal(await d.badge("completed"), 4);
    await d.navigate("completed");
    assert.equal((await d.viewTitles("completed")).length, 4);
  });
  it("browsing, searching and switching views performs zero storage writes and keeps the bytes", async (t) => {
    const raw = v2Raw(DATA);
    const d = await app(t, { storage: { "taskflow:v2": raw }, trackWrites: true });
    for (const r of ["my-day", "upcoming", "completed", "dashboard", "all"]) await d.navigate(r);
    await d.search("task");
    await d.navigate("my-day");
    await d.search("");
    await d.reload();
    assert.deepEqual(await d.writes(), []);
    assert.equal(await d.getItem("taskflow:v2"), raw);
  });
});

describe("layout, themes and accessibility of the views", () => {
  const widths = [[1280, 900], [820, 1000], [375, 800], [320, 700]];
  for (const view of ["my-day", "upcoming", "completed"]) {
    for (const [w, h] of widths) {
      it(`${view} at ${w}px: no horizontal overflow, bottom nav clear of content`, async (t) => {
        const d = await open(t, view, DATA, { viewport: { width: w, height: h } });
        const m = await d.page.evaluate(() => ({ o: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
        assert.ok(m.o <= 0, `overflow ${m.o}`);
        if (w < 720) {
          await d.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          const { last, nav } = await d.page.evaluate(() => {
            const items = [...document.querySelectorAll(`#body-${location.hash.slice(2)} li`)];
            return { last: items.at(-1).getBoundingClientRect().bottom, nav: document.querySelector(".bottom-nav").getBoundingClientRect().top };
          });
          assert.ok(last <= nav + 1, `last item bottom ${last} under nav ${nav}`);
        }
      });
    }
    for (const [name, theme, os] of [["light", "light", "light"], ["dark", "dark", "light"], ["system(dark OS)", undefined, "dark"]]) {
      it(`${view} in ${name}: correct theme and zero axe violations (populated and empty)`, async (t) => {
        const extra = theme ? { "taskflow:theme": theme } : {};
        for (const tasks of [DATA, []]) {
          const d = await open(t, view, tasks, { storage: extra, colorScheme: os });
          const want = theme ?? os;
          assert.equal(await d.page.evaluate(() => document.documentElement.dataset.theme), want);
          await d.page.addScriptTag({ content: axeSource });
          const res = await d.page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
          assert.deepEqual(res.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), [], `${tasks.length ? "populated" : "empty"}`);
        }
      });
    }
  }
});
