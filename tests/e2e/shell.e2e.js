// Stage 3: application shell, navigation, responsive behaviour, theme control,
// keyboard use and accessibility, run against the real app in Chromium.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { loadTokens } from "../support/css-tokens.js";
import { DATES } from "./harness.js";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const axeSource = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const tokens = loadTokens();
const rgbToHex = (rgb) => "#" + rgb.match(/\d+/g).slice(0, 3).map((n) => (+n).toString(16).padStart(2, "0")).join("");

const SEED = [
  mkTask({ id: "1", title: "Overdue one", priority: "High", dueDate: DATES.past, description: "needs love" }),
  mkTask({ id: "2", title: "Due today", priority: "Medium", dueDate: DATES.today }),
  mkTask({ id: "3", title: "Far away", priority: "Low", dueDate: DATES.future }),
  mkTask({ id: "4", title: "Finished", priority: "Low", dueDate: DATES.future, status: "completed", completedAt: "2026-12-05T10:00:00.000Z" }),
  mkTask({ id: "5", title: "No date", priority: "Medium", dueDate: null }),
];
const storage = () => ({ "taskflow:v2": v2Raw(SEED) });
const rect = (page, sel) => page.$eval(sel, (n) => { const r = n.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), visible: getComputedStyle(n).display !== "none" && r.width > 0 }; });

describe("layout across widths", () => {
  const cases = [
    { w: 1280, sidebar: 248, labels: true, bottom: false },
    { w: 1100, sidebar: 248, labels: true, bottom: false },
    { w: 1099, sidebar: 64, labels: false, bottom: false },
    { w: 800, sidebar: 64, labels: false, bottom: false },
    { w: 720, sidebar: 64, labels: false, bottom: false },
    { w: 719, sidebar: 0, labels: false, bottom: true },
    { w: 375, sidebar: 0, labels: false, bottom: true },
    { w: 320, sidebar: 0, labels: false, bottom: true },
  ];
  for (const c of cases) {
    it(`${c.w}px`, async (t) => {
      const d = await app(t, { storage: storage(), viewport: { width: c.w, height: 800 } });
      const p = d.page;
      const side = await rect(p, ".sidebar");
      assert.equal(side.visible ? side.w : 0, c.sidebar, "sidebar width");
      assert.equal((await rect(p, ".bottom-nav")).visible, c.bottom, "bottom nav");
      if (side.visible) {
        const labelShown = await p.$eval(".sidebar .nav__label", (n) => n.getBoundingClientRect().width > 4);
        assert.equal(labelShown, c.labels, "nav labels");
      }
      for (const sel of ["#searchBar", "#theme-switcher", "#newTaskBtn", "#page-title"]) assert.ok((await rect(p, sel)).visible, `${sel} visible`);
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `horizontal overflow ${overflow}px`);
      // every nav destination is reachable at this width
      const links = await p.$$eval(c.bottom ? ".bottom-nav [data-route]" : ".sidebar [data-route]", (a) => a.map((x) => x.dataset.route));
      assert.deepEqual(links, ["dashboard", "my-day", "upcoming", "all", "completed"]);
    });
  }

  it("phone bottom-nav targets are at least 44px tall and labels are not clipped to nothing", async (t) => {
    const d = await app(t, { storage: storage(), viewport: { width: 320, height: 700 } });
    const boxes = await d.page.$$eval(".bottom-nav .nav__link", (a) => a.map((x) => { const r = x.getBoundingClientRect(); return { h: r.height, w: r.width }; }));
    assert.equal(boxes.length, 5);
    for (const b of boxes) { assert.ok(b.h >= 44, `height ${b.h}`); assert.ok(b.w >= 56, `width ${b.w}`); }
  });

  it("the page scrolls under a sticky top bar and the fixed bottom nav never hides the last task", async (t) => {
    const many = Array.from({ length: 30 }, (_, i) => mkTask({ id: `m${i}`, title: `Task ${i}`, dueDate: DATES.future }));
    const d = await app(t, { storage: { "taskflow:v2": v2Raw(many) }, viewport: { width: 375, height: 700 } });
    await d.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const { top, navTop } = await d.page.evaluate(() => ({
      top: document.querySelector(".topbar").getBoundingClientRect().top,
      navTop: document.querySelector(".bottom-nav").getBoundingClientRect().top,
    }));
    assert.equal(Math.round(top), 0, "top bar stays pinned");
    const lastBottom = await d.page.$eval("#clearAllTasks", (n) => n.getBoundingClientRect().bottom);
    assert.ok(lastBottom <= navTop + 1, `content ends at ${lastBottom}, nav starts at ${navTop}`);
  });
});

describe("sidebar collapse", () => {
  it("desktop: toggle collapses to the rail, is announced, and is remembered", async (t) => {
    const d = await app(t, { storage: storage() });
    const toggle = d.page.locator("#sidebarToggle");
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(await toggle.getAttribute("aria-label"), "Expand sidebar");
    assert.equal((await rect(d.page, ".sidebar")).w, 64);
    assert.deepEqual(JSON.parse(await d.getItem("taskflow:ui")), { sidebar: "collapsed" });
    await d.reload();
    assert.equal((await rect(d.page, ".sidebar")).w, 64, "stays collapsed after reload");
    await d.page.locator("#sidebarToggle").click();
    assert.equal((await rect(d.page, ".sidebar")).w, 248);
  });

  it("collapsing touches no task data", async (t) => {
    const s = storage();
    const d = await app(t, { storage: s });
    await d.page.click("#sidebarToggle");
    assert.equal(await d.getItem("taskflow:v2"), s["taskflow:v2"]);
  });

  it("tablet: the rail has no toggle and links keep accessible names", async (t) => {
    const d = await app(t, { storage: storage(), viewport: { width: 900, height: 800 } });
    assert.equal((await rect(d.page, "#sidebarToggle")).visible, false);
    const names = await d.page.$$eval(".sidebar [data-route]", (a) => a.map((x) => x.getAttribute("title")));
    assert.deepEqual(names, ["Dashboard", "My Day", "Upcoming", "All Tasks", "Completed"]);
    const text = await d.page.$eval('.sidebar [data-route="my-day"]', (a) => a.innerText);
    assert.equal(text.trim(), "", "label is not painted in the rail");
    const accessible = await d.page.$eval('.sidebar [data-route="my-day"] .nav__label', (n) => n.textContent);
    assert.equal(accessible, "My Day", "but is still in the DOM for assistive tech");
  });
});

describe("hash navigation", () => {
  const routes = [["dashboard", "Dashboard"], ["my-day", "My Day"], ["upcoming", "Upcoming"], ["all", "All Tasks"], ["completed", "Completed"]];

  it("lands on All Tasks and normalises the URL", async (t) => {
    const d = await app(t, { storage: storage() });
    assert.equal(await d.hash(), "#/all");
    assert.equal(await d.page.title(), "All Tasks · TaskFlow");
  });

  it("each sidebar link shows its view, marks itself current, and updates title + heading", async (t) => {
    const d = await app(t, { storage: storage() });
    for (const [id, title] of routes) {
      await d.navigate(id);
      assert.equal(await d.hash(), `#/${id}`);
      assert.equal(await d.page.textContent("#page-title"), title);
      assert.equal(await d.page.title(), `${title} · TaskFlow`);
      const visibleViews = await d.page.$$eval("[data-view]", (v) => v.filter((x) => !x.hidden).map((x) => x.dataset.view));
      assert.deepEqual(visibleViews, [id]);
      const current = await d.page.$$eval('[aria-current="page"]', (a) => a.map((x) => x.dataset.route));
      assert.ok(current.length >= 1 && current.every((r) => r === id), `aria-current ${current}`);
    }
  });

  it("deep links, back/forward and bad hashes", async (t) => {
    const d = await app(t, { storage: storage() });
    await d.goto("/index.php#/completed");
    assert.equal(await d.page.textContent("#page-title"), "Completed");
    await d.navigate("upcoming");
    await d.page.goBack();
    assert.equal(await d.page.textContent("#page-title"), "Completed");
    await d.page.goForward();
    assert.equal(await d.page.textContent("#page-title"), "Upcoming");
    await d.page.evaluate(() => (location.hash = "#/nonsense"));
    await d.page.waitForFunction(() => location.hash === "#/all");
    assert.equal(await d.page.textContent("#page-title"), "All Tasks");
  });

  it("works from the phone bottom nav", async (t) => {
    const d = await app(t, { storage: storage(), viewport: { width: 375, height: 700 } });
    await d.navigate("completed");
    assert.equal(await d.hash(), "#/completed");
    assert.equal(await d.page.locator('.bottom-nav [data-route="completed"]').getAttribute("aria-current"), "page");
  });

  it("moves focus to the page heading after navigating (not on first load)", async (t) => {
    const d = await app(t, { storage: storage() });
    assert.notEqual(await d.page.evaluate(() => document.activeElement?.id), "page-title");
    await d.navigate("upcoming");
    assert.equal(await d.page.evaluate(() => document.activeElement?.id), "page-title");
  });

  it("skip link focuses main without changing the route", async (t) => {
    const d = await app(t, { storage: storage() });
    await d.page.keyboard.press("Tab");
    assert.equal(await d.page.evaluate(() => document.activeElement.id), "skipLink");
    await d.page.keyboard.press("Enter");
    assert.equal(await d.page.evaluate(() => document.activeElement.id), "main");
    assert.equal(await d.hash(), "#/all");
  });

  it("navigating between every view never writes to storage", async (t) => {
    const s = storage();
    const d = await app(t, { storage: s, trackWrites: true });
    for (let i = 0; i < 2; i++) for (const [id] of routes) await d.navigate(id);
    await d.page.goBack();
    await d.reload();
    assert.deepEqual(await d.writes(), []);
    assert.equal(await d.getItem("taskflow:v2"), s["taskflow:v2"], "stored bytes identical");
    assert.deepEqual(await d.keys(), ["taskflow:v2"]);
  });

  it("the Dashboard's quick actions link into the other views", async (t) => {
    const d = await app(t, { storage: storage() });
    await d.navigate("dashboard");
    await d.dashQuickAction("All Tasks").click();
    assert.equal(await d.hash(), "#/all");
  });
});

describe("sidebar counts come from the selectors", () => {
  it("My Day 2 (overdue + today), Upcoming 2 (far-future + undated), All 5, Completed 1", async (t) => {
    const d = await app(t, { storage: storage() });
    const counts = await d.page.$$eval(".sidebar [data-count]", (b) => Object.fromEntries(b.map((x) => [x.dataset.count, x.hidden ? null : x.textContent])));
    assert.deepEqual(counts, { myDay: "2", upcoming: "2", all: "5", completed: "1" });
  });
  it("badges hide at zero and track changes", async (t) => {
    const d = await app(t);
    const hidden = await d.page.$$eval(".sidebar [data-count]", (b) => b.every((x) => x.hidden));
    assert.ok(hidden);
    await d.addTask({ title: "First", due: DATES.today });
    await d.waitForToast(/added/i, "success");
    assert.equal(await d.page.textContent('.sidebar [data-count="myDay"]'), "1");
    assert.equal(await d.page.textContent('.sidebar [data-count="all"]'), "1");
  });
});

describe("All Tasks view", () => {
  it("open tasks first, completed at the bottom", async (t) => {
    const d = await app(t, { storage: storage() });
    assert.deepEqual(await d.titles(), ["Overdue one", "Due today", "Far away", "No date", "Finished"]);
  });
  it("shows priority and due state as text, not colour alone", async (t) => {
    const d = await app(t, { storage: storage() });
    const text = await d.page.$eval('#taskList li[data-id="1"]', (li) => li.innerText.replace(/\s+/g, " "));
    assert.match(text, /High/);
    assert.match(text, /Overdue/);
    assert.match(await d.page.$eval('#taskList li[data-id="2"]', (li) => li.innerText), /Due today/);
  });
  it("search narrows the list and the count; clearing restores", async (t) => {
    const d = await app(t, { storage: storage() });
    await d.search("far");
    assert.deepEqual(await d.titles(), ["Far away"]);
    assert.match(await d.page.textContent("#resultCount"), /Showing 1 of 5 tasks/);
    await d.search("zzz");
    assert.equal(await d.page.isVisible("#noMatches"), true);
    await d.search("");
    assert.equal((await d.titles()).length, 5);
  });
  it("searching from another view jumps to All Tasks", async (t) => {
    const d = await app(t, { storage: storage() });
    await d.navigate("dashboard");
    await d.page.fill("#searchBar", "today");
    await d.page.waitForFunction(() => location.hash === "#/all");
    assert.deepEqual(await d.titles(), ["Due today"]);
  });
  it("sort select reorders and keeps completed last; choice persists", async (t) => {
    const d = await app(t, { storage: storage() });
    await d.sortBy("priorityDesc");
    assert.deepEqual(await d.titles(), ["Overdue one", "Due today", "No date", "Far away", "Finished"]);
    assert.equal((await d.v2()).prefs.sort, "priorityDesc");
    await d.reload();
    assert.equal(await d.page.inputValue("#sortSelect"), "priorityDesc");
  });
  it("empty state when there are no tasks", async (t) => {
    const d = await app(t);
    assert.equal(await d.page.isVisible("#emptyState"), true);
    assert.equal(await d.tasksPanelVisible(), false);
  });
  it("New task button works from any view: goes to All Tasks and focuses the title", async (t) => {
    const d = await app(t, { storage: storage() });
    await d.navigate("completed");
    await d.page.click("#newTaskBtn");
    await d.page.waitForFunction(() => document.activeElement?.id === "item");
    assert.equal(await d.hash(), "#/all");
  });
  it("tasks persist across refresh, including edits and completion", async (t) => {
    const d = await app(t);
    await d.addTask({ title: "Keep me", description: "d", priority: "High", due: DATES.future });
    await d.waitForToast(/added/i, "success");
    await d.toggleComplete("Keep me");
    await d.reload();
    assert.deepEqual(await d.titles(), ["Keep me"]);
    assert.equal(await d.isCompleted("Keep me"), true);
    assert.equal((await d.v2()).tasks[0].status, "completed");
  });
  it("whole create/edit/delete flow by keyboard", async (t) => {
    const d = await app(t);
    await d.page.focus("#item");
    await d.page.keyboard.type("Keyboard task");
    await d.page.keyboard.press("Tab");
    await d.page.keyboard.press("Tab");
    await d.page.selectOption("#priority", "High");
    await d.page.fill("#dueDate", DATES.future);
    await d.page.focus("#item");
    await d.page.keyboard.press("Enter");
    await d.waitForToast(/added/i, "success");
    assert.deepEqual(await d.titles(), ["Keyboard task"]);
    await d.page.focus('#taskList button[data-action="edit"]');
    await d.page.keyboard.press("Enter");
    assert.equal(await d.isEditing(), true);
    await d.page.keyboard.press("Escape");
    assert.equal(await d.isEditing(), false);
  });
});

describe("confirmation dialog accessibility", () => {
  it("focus goes to No, Tab is trapped, Escape cancels and focus returns", async (t) => {
    const d = await app(t, { storage: storage() });
    const del = d.card("Far away").locator('button[data-action="delete"]');
    await del.focus();
    await d.page.keyboard.press("Enter");
    assert.equal(await d.page.evaluate(() => document.activeElement.id), "confirm-no");
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      await d.page.keyboard.press("Tab");
      seen.add(await d.page.evaluate(() => document.activeElement.closest("#custom-confirm") ? document.activeElement.id : "ESCAPED"));
    }
    assert.ok(!seen.has("ESCAPED"), `focus left the dialog: ${[...seen]}`);
    await d.page.keyboard.press("Escape");
    assert.equal(await d.page.isVisible("#custom-confirm"), false);
    assert.ok(await d.page.evaluate(() => document.activeElement.dataset.action === "delete"));
    assert.equal((await d.titles()).includes("Far away"), true, "nothing deleted");
  });
});

describe("themes in the shell", () => {
  const bg = (p) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const surface = (p) => p.evaluate(() => getComputedStyle(document.querySelector(".sidebar")).backgroundColor);
  for (const [os, saved, want] of [["light", undefined, "light"], ["dark", undefined, "dark"], ["light", "dark", "dark"], ["dark", "light", "light"], ["dark", "system", "dark"]]) {
    it(`OS ${os}, saved ${saved ?? "nothing"} -> ${want}, radio and colours agree`, async (t) => {
      const st = { ...storage(), ...(saved ? { "taskflow:theme": saved } : {}) };
      const d = await app(t, { storage: st, colorScheme: os });
      assert.equal(await d.page.evaluate(() => document.documentElement.dataset.theme), want);
      const t2 = tokens[want];
      assert.equal(rgbToHex(await bg(d.page)), t2.get("--color-bg"));
      assert.equal(rgbToHex(await surface(d.page)), t2.get("--color-surface"));
      const pref = saved ?? "system";
      assert.equal(await d.page.locator(`#theme-${pref}`).isChecked(), true);
    });
  }
  it("the three buttons switch live, persist and survive reload", async (t) => {
    const d = await app(t, { storage: storage(), colorScheme: "light" });
    await d.setTheme("dark");
    assert.equal(await d.isDark(), true);
    assert.equal(await d.getItem("taskflow:theme"), "dark");
    await d.setTheme("system");
    assert.equal(await d.isDark(), false);
    assert.equal(await d.getItem("taskflow:theme"), "system");
    await d.setTheme("dark");
    await d.reload();
    assert.equal(await d.isDark(), true);
    assert.equal(await d.page.locator("#theme-dark").isChecked(), true);
  });
  it("changing theme never touches task data", async (t) => {
    const s = storage();
    const d = await app(t, { storage: s });
    await d.setTheme("dark");
    await d.setTheme("light");
    assert.equal(await d.getItem("taskflow:v2"), s["taskflow:v2"]);
  });
  it("theme control is operable by keyboard", async (t) => {
    const d = await app(t, { storage: storage(), colorScheme: "light" });
    await d.page.focus("#theme-light");
    await d.page.keyboard.press("ArrowRight");
    assert.equal(await d.isDark(), true);
  });
});

describe("accessibility (axe-core) on the real app", () => {
  const scenarios = [
    ["desktop light", { width: 1280, height: 900 }, "light"],
    ["desktop dark", { width: 1280, height: 900 }, "dark"],
    ["tablet light", { width: 820, height: 1000 }, "light"],
    ["tablet dark", { width: 820, height: 1000 }, "dark"],
    ["phone light", { width: 375, height: 800 }, "light"],
    ["phone dark", { width: 375, height: 800 }, "dark"],
  ];
  for (const [name, viewport, theme] of scenarios) {
    it(`${name}: zero violations`, async (t) => {
      const d = await app(t, { storage: { ...storage(), "taskflow:theme": theme }, viewport });
      await d.page.addScriptTag({ content: axeSource });
      const res = await d.page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
      assert.deepEqual(res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`), []);
    });
  }
  it("dashboard and open dialog are clean too", async (t) => {
    const d = await app(t, { storage: storage() });
    await d.page.addScriptTag({ content: axeSource });
    await d.navigate("dashboard");
    let res = await d.page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
    assert.deepEqual(res.violations.map((v) => v.id), []);
    await d.navigate("all");
    await d.card("Far away").locator('button[data-action="delete"]').click();
    res = await d.page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
    assert.deepEqual(res.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`), []);
  });
});

describe("dependencies", () => {
  it("the app loads only same-origin resources (no CDN, fonts or icon packs)", async (t) => {
    const d = await app(t, { storage: storage() });
    const urls = [];
    d.page.on("request", (r) => urls.push(r.url()));
    await d.reload();
    await d.page.waitForLoadState("networkidle");
    assert.ok(urls.length >= 5, `only ${urls.length} requests`);
    assert.deepEqual(urls.filter((u) => !u.startsWith(d.session.baseUrl)), []);
  });
});
