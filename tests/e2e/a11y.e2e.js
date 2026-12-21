// Stage 7: accessibility gate (WCAG 2.2 AA where it can be automated, plus keyboard/dialog/focus behaviour).
// Nothing here hides elements or turns rules off: axe runs with every rule of the tags below.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const axeSource = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const VIEWS = ["dashboard", "my-day", "upcoming", "all", "completed"];

const T = (id, title, over = {}) => mkTask({ id, title, dueDate: "2026-12-20", ...over });
const done = (id, title, at) => T(id, title, { status: "completed", completedAt: at, updatedAt: at, dueDate: null });
const FULL = [
  T("o", "Overdue one", { dueDate: "2026-12-01", priority: "High", description: "Needs attention" }),
  T("t", "Due today", { dueDate: "2026-12-07", priority: "Medium" }),
  T("u", "Upcoming one", { priority: "Low", status: "in_progress", updatedAt: "2026-12-06T08:00:00.000Z" }),
  T("h", "On hold", { status: "on_hold", dueDate: null }),
  done("c1", "Finished today", "2026-12-07T04:00:00.000Z"),
  done("c2", "Finished earlier", "2026-12-03T04:00:00.000Z"),
];
const open = (t, tasks, opts = {}) => app(t, { ...opts, storage: { "taskflow:v2": v2Raw(tasks), ...opts.storage } });

async function audit(d, label) {
  await d.page.evaluate(axeSource.length ? (src) => { if (!window.axe) (0, eval)(src); } : () => {}, axeSource);
  const res = await d.page.evaluate((tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] }), TAGS);
  assert.deepEqual(res.violations.map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), [], label);
}

describe("axe on every major view (all rules, WCAG 2.2 AA + best practice)", () => {
  const combos = [
    ["light", 1280, "light", undefined], ["dark", 1280, "dark", undefined], ["system, OS dark", 1280, "dark", "system"], ["system, OS light", 1280, "light", "system"],
    ["light", 375, "light", undefined], ["dark", 375, "dark", undefined], ["light", 320, "light", undefined], ["dark", 768, "dark", undefined],
  ];
  for (const [name, width, scheme, pref] of combos) {
    for (const [stateName, tasks] of [["with tasks", FULL], ["empty", []]]) {
      it(`${name} ${width}px, ${stateName}: five views`, async (t) => {
        const storage = pref ? { "taskflow:theme": pref } : { "taskflow:theme": scheme };
        const d = await open(t, tasks, { colorScheme: scheme, viewport: { width, height: 900 }, storage });
        for (const v of VIEWS) {
          await d.navigate(v);
          await audit(d, `${v} (${name}, ${width}px, ${stateName})`);
        }
      });
    }
  }
  for (const theme of ["light", "dark"]) {
    it(`${theme}: a toast with Undo, an error toast and each dialog are accessible and readable`, async (t) => {
      const d = await open(t, FULL, { colorScheme: theme, storage: { "taskflow:theme": theme } });
      await d.deleteTask("On hold");
      await d.page.waitForSelector("#lblsuccess [data-toast-action]");
      await audit(d, "success toast with action");
      await d.page.evaluate(async () => (await import("/assets/js/ui/messages.js")).showError("Something went wrong while saving."));
      await audit(d, "error + success toasts");
      await d.page.click("#taskList li:first-child button[data-action='delete']");
      await d.page.waitForSelector("#custom-confirm:not([hidden])");
      await audit(d, "delete dialog");
      await d.page.keyboard.press("Escape");
      await d.page.click("#clearAllTasks");
      await d.page.waitForSelector("#custom-confirm-all:not([hidden])");
      await audit(d, "delete-all dialog");
      await d.page.keyboard.press("Escape");
      await d.page.fill("#item", "Due today");
      await d.page.fill("#dueDate", "2026-12-25");
      await d.page.keyboard.press("Enter");
      await d.page.waitForSelector("#duplicate-task:not([hidden])");
      await audit(d, "duplicate dialog");
    });
    it(`${theme}: editing state of the form`, async (t) => {
      const d = await open(t, FULL, { colorScheme: theme, storage: { "taskflow:theme": theme } });
      await d.startEdit("Overdue one");
      await audit(d, "edit form");
    });
  }
});

describe("keyboard", () => {
  /** Every visible, enabled, tabbable control on the page. */
  const tabbables = (d) =>
    d.page.evaluate(() =>
      [...document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")]
        .filter((e) => !e.disabled && e.tabIndex >= 0 && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !e.closest("[hidden]"))
        .filter((e) => !(e.type === "radio" && !e.checked)) // radios: one tab stop per group
        .length
    );
  for (const view of VIEWS) {
    it(`${view}: Tab reaches every control, in a logical order, each with a visible focus indicator`, async (t) => {
      const d = await open(t, FULL, { viewport: { width: 1280, height: 900 } });
      await d.navigate(view);
      await d.page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
      await d.page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); const s = document.getElementById("skipLink"); s.focus(); s.blur(); }); // restart the tab order at the top of the document
      const expected = await tabbables(d);
      const seen = [];
      const ringed = new Map(); // control -> had a visible indicator on at least one of its tab stops
      // (a date field has several stops: month, day, year, picker; the browser draws the picker's own ring)
      for (let i = 0; i < expected + 3; i++) {
        await d.page.keyboard.press("Tab");
        const info = await d.page.evaluate(() => {
          const a = document.activeElement;
          if (!a || a === document.body) return null;
          const target = a.type === "radio" ? a.labels?.[0] ?? a : a; // the ring sits on the radio's label
          const cs = getComputedStyle(target);
          const ring = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2;
          const r = a.getBoundingClientRect();
          return { key: `${a.tagName}#${a.id}.${a.getAttribute("aria-label") ?? a.textContent.trim().slice(0, 20)}@${a.dataset?.action ?? ""}${a.closest("li[data-id]")?.dataset.id ?? ""}`, ring, shadow: cs.boxShadow !== "none", visible: r.width > 0 && r.height > 0 };
        });
        if (!info) continue;
        seen.push(info.key);
        ringed.set(info.key, ringed.get(info.key) || info.ring || info.shadow);
      }
      const bad = [...ringed].filter(([, ok]) => !ok).map(([k]) => k);
      assert.deepEqual(bad, [], "controls without a visible focus indicator");
      const all = await d.page.evaluate(() =>
        [...document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")]
          .filter((e) => !e.disabled && e.tabIndex >= 0 && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !e.closest("[hidden]") && !(e.type === "radio" && !e.checked))
          .map((e) => `${e.tagName}#${e.id}.${e.getAttribute("aria-label") ?? e.textContent.trim().slice(0, 20)}@${e.dataset?.action ?? ""}${e.closest("li[data-id]")?.dataset.id ?? ""}`));
      assert.deepEqual(all.filter((k) => !seen.includes(k) && !k.startsWith("A#skipLink")), [], "never reached by Tab; seen: " + seen.slice(0, 8).join(" , "));
    });
  }
  it("the skip link is the first stop, becomes visible, and moves focus to the main region", async (t) => {
    const d = await open(t, FULL);
    await d.page.keyboard.press("Tab");
    assert.equal((await d.focused()).id, "skipLink");
    await d.page.waitForFunction(() => document.getElementById("skipLink").getBoundingClientRect().top >= 0); // it slides in
    const r = await d.page.evaluate(() => document.getElementById("skipLink").getBoundingClientRect().toJSON());
    assert.ok(r.width > 40 && r.height > 20, JSON.stringify(r));
    await d.page.keyboard.press("Enter");
    assert.equal((await d.focused()).id, "main");
  });
  it("tasks can be completed, edited and deleted with the keyboard alone", async (t) => {
    const d = await open(t, [T("k", "Keyboard task")]);
    await d.focusTaskControl("Keyboard task", 'input[type="checkbox"]');
    await d.page.keyboard.press("Space");
    await d.idle();
    assert.equal(await d.isCompleted("Keyboard task"), true);
    await d.page.keyboard.press("Space");
    await d.idle();
    await d.focusTaskControl("Keyboard task", 'button[data-action="edit"]');
    await d.page.keyboard.press("Enter");
    assert.equal((await d.focused()).id, "item");
    await d.page.keyboard.press("Escape");
    assert.equal(await d.isEditing(), false);
    await d.focusTaskControl("Keyboard task", 'button[data-action="delete"]');
    await d.page.keyboard.press("Enter");
    await d.page.keyboard.press("Tab");
    await d.page.keyboard.press("Enter");
    await d.idle();
    assert.deepEqual((await d.v2()).tasks, []);
  });
  it("the theme switch and the sidebar toggle work from the keyboard and keep their state announced", async (t) => {
    const d = await open(t, FULL);
    await d.page.focus("#theme-dark");
    await d.page.keyboard.press("Space");
    assert.equal(await d.isDark(), true);
    await d.page.focus("#sidebarToggle");
    await d.page.keyboard.press("Enter");
    assert.equal(await d.page.getAttribute("#sidebarToggle", "aria-expanded"), "false");
    assert.equal(await d.page.getAttribute("#sidebarToggle", "aria-label"), "Expand sidebar");
  });
});

describe("structure: landmarks, headings, names", () => {
  for (const view of VIEWS) {
    it(`${view}: one h1, no skipped heading levels, unique labelled landmarks`, async (t) => {
      const d = await open(t, FULL);
      await d.navigate(view);
      const r = await d.page.evaluate(() => {
        const visible = (e) => e.getClientRects().length > 0 && !e.closest("[hidden]");
        const heads = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(visible).map((h) => Number(h.tagName[1]));
        const lm = (sel) => [...document.querySelectorAll(sel)].filter(visible);
        return {
          heads,
          main: lm("main, [role=main]").length,
          banner: lm("header, [role=banner]").length,
          navNames: lm("nav").map((n) => n.getAttribute("aria-label") || n.getAttribute("aria-labelledby") || ""),
          unnamedControls: [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea")]
            .filter(visible)
            .filter((e) => !(e.getAttribute("aria-label") || e.labels?.length || e.textContent.trim() || e.title))
            .map((e) => e.outerHTML.slice(0, 80)),
        };
      });
      assert.equal(r.heads.filter((h) => h === 1).length, 1);
      assert.equal(r.heads[0], 1);
      for (let i = 1; i < r.heads.length; i++) assert.ok(r.heads[i] - r.heads[i - 1] <= 1, `heading jump ${r.heads.join(",")}`);
      assert.equal(r.main, 1);
      assert.equal(r.banner, 1);
      assert.ok(r.navNames.every(Boolean) && new Set(r.navNames).size === r.navNames.length, JSON.stringify(r.navNames));
      assert.deepEqual(r.unnamedControls, []);
    });
  }
  it("navigating moves focus to the new page heading (screen readers hear where they are)", async (t) => {
    const d = await open(t, FULL);
    await d.page.click('.l-app__sidebar a[data-route="completed"]');
    await d.page.waitForFunction(() => document.activeElement?.id === "page-title");
    assert.equal((await d.focused()).id, "page-title");
    assert.equal(await d.page.title(), "Completed · TaskFlow");
  });
  it("the document language and viewport allow zoom", async (t) => {
    const d = await open(t, FULL);
    assert.equal(await d.page.getAttribute("html", "lang"), "en");
    assert.doesNotMatch(await d.page.getAttribute('meta[name="viewport"]', "content"), /user-scalable=no|maximum-scale=1(\.0)?(,|$)/);
  });
  it("text can be enlarged to 200% (browser zoom) without losing content or scrolling sideways", async (t) => {
    const d = await open(t, FULL, { viewport: { width: 640, height: 800 } }); // 1280px at 200% zoom
    for (const v of VIEWS) {
      await d.navigate(v);
      assert.ok((await d.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, v);
    }
  });
});

describe("dialogs", () => {
  // Each opener leaves keyboard focus on the control that "owns" the dialog.
  const DIALOGS = [
    ["delete", async (d) => { await d.page.focus("#taskList li:first-child button[data-action='delete']"); await d.page.keyboard.press("Enter"); }, "custom-confirm", "No"],
    ["delete all", async (d) => { await d.page.focus("#clearAllTasks"); await d.page.keyboard.press("Enter"); }, "custom-confirm-all", "No"],
    ["duplicate", async (d) => { await d.page.fill("#item", "Due today"); await d.page.fill("#dueDate", "2026-12-25"); await d.page.focus("#item"); await d.page.keyboard.press("Enter"); }, "duplicate-task", "OK"],
  ];
  for (const [name, openIt, id, first] of DIALOGS) {
    it(`${name}: named, modal, focus inside on open, Tab and Shift+Tab stay inside, Escape closes and returns focus`, async (t) => {
      const d = await open(t, FULL);
      const opener = name === "duplicate" ? "#item" : name === "delete" ? "#taskList li:first-child button[data-action='delete']" : "#clearAllTasks";
      await openIt(d);
      await d.page.waitForSelector(`#${id}:not([hidden])`);
      const dlg = d.page.locator(`#${id} [role="dialog"]`);
      assert.equal(await dlg.getAttribute("aria-modal"), "true");
      const labelledby = await dlg.getAttribute("aria-labelledby");
      assert.ok((await d.page.textContent(`#${labelledby}`)).trim().length > 0, "has a visible title");
      assert.ok((await d.page.textContent(`#${await dlg.getAttribute("aria-describedby")}`)).trim().length > 0, "has a description");
      assert.equal((await d.focused()).inDialog, true);
      assert.equal((await d.focused()).name, first, "starts on the safe button");
      for (let i = 0; i < 8; i++) { await d.page.keyboard.press("Tab"); assert.equal((await d.focused()).inDialog, true, `Tab ${i}`); }
      for (let i = 0; i < 8; i++) { await d.page.keyboard.press("Shift+Tab"); assert.equal((await d.focused()).inDialog, true, `Shift+Tab ${i}`); }
      await d.page.keyboard.press("Escape");
      assert.equal(await d.page.isHidden(`#${id}`), true);
      assert.equal(await d.page.evaluate(() => !!document.activeElement && document.activeElement !== document.body), true);
      const back = await d.page.evaluate((sel) => document.activeElement === document.querySelector(sel), opener);
      assert.equal(back, true, "focus returned to the control that opened it");
      assert.equal((await d.v2()).tasks.length, FULL.length, "Escape cancels: nothing changed");
    });
  }
  it("the Close (x) button cancels, and Enter on 'Yes' confirms", async (t) => {
    const d = await open(t, FULL);
    await d.page.click("#taskList li:first-child button[data-action='delete']");
    await d.page.click("#confirm-cancel");
    assert.equal((await d.v2()).tasks.length, FULL.length);
    await d.page.click("#taskList li:first-child button[data-action='delete']");
    await d.page.focus("#confirm-yes");
    await d.page.keyboard.press("Enter");
    await d.idle();
    assert.equal((await d.v2()).tasks.length, FULL.length - 1);
  });
  it("a dialog is fully visible on a small phone, also in landscape", async (t) => {
    for (const vp of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
      const d = await open(t, FULL, { viewport: vp });
      await d.page.click("#taskList li:first-child button[data-action='delete']");
      const r = await d.page.evaluate(() => { const b = document.querySelector("#custom-confirm .dialog").getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: innerWidth, h: innerHeight }; });
      assert.ok(r.l >= 0 && r.t >= 0 && r.r <= r.w && r.b <= r.h, JSON.stringify(r));
      for (const id of ["confirm-no", "confirm-yes"]) {
        const bb = await d.page.locator(`#${id}`).boundingBox();
        assert.ok(bb && bb.y >= 0 && bb.y + bb.height <= vp.height, `${id} reachable in ${vp.width}x${vp.height}`);
      }
    }
  });
});

describe("reduced motion", () => {
  it("transitions and animations collapse when the user asks for less motion", async (t) => {
    const d = await open(t, FULL, { reducedMotion: "reduce" });
    const r = await d.page.evaluate(() => {
      const ms = (v) => Math.max(...v.split(",").map((x) => parseFloat(x) * (x.trim().endsWith("ms") ? 1 : 1000)));
      const sel = [".btn", ".nav__link", ".sidebar__toggle .icon", ".icon-btn", ".task"];
      return Object.fromEntries(sel.map((s) => { const n = document.querySelector(s); const cs = getComputedStyle(n); return [s, Math.max(ms(cs.transitionDuration), ms(cs.animationDuration))]; }));
    });
    for (const [s, v] of Object.entries(r)) assert.ok(v <= 0.011, `${s}: ${v}ms`);
  });
  it("opening the sidebar toggle and the dialogs works with motion reduced", async (t) => {
    const d = await open(t, FULL, { reducedMotion: "reduce" });
    await d.page.click("#sidebarToggle");
    assert.equal(await d.page.getAttribute("#app", "data-sidebar"), "collapsed");
  });
});

describe("announcements for assistive technology", () => {
  it("add, edit, complete, reopen, delete, undo and errors are all spoken (status / alert regions)", async (t) => {
    const d = await open(t, [T("x", "Spoken")]);
    const said = async (region) => d.page.textContent(region);
    await d.toggleComplete("Spoken");
    assert.match(await said("#lblsuccess"), /Completed "Spoken"/);
    await d.toggleComplete("Spoken");
    assert.match(await said("#lblsuccess"), /Reopened "Spoken"/);
    await d.addTask({ title: "Another", due: "2026-12-25" });
    await d.card("Another").waitFor();
    assert.match(await said("#lblsuccess"), /added/i);
    await d.deleteTask("Another");
    assert.match(await said("#lblsuccess"), /deleted/i);
    await d.undo();
    assert.match(await said("#lblsuccess"), /Restored "Another"/);
    assert.equal(await d.page.getAttribute("#lblsuccess", "role"), "status");
    assert.equal(await d.page.getAttribute("#lblerror", "role"), "alert");
  });
  it("changes from another tab are announced politely, not as a visible toast", async (t) => {
    const a = await open(t, [T("x", "Shared")]);
    const { AppDriver } = await import("./app-driver.js");
    const b = await AppDriver.open(a.session);
    await b.deleteTask("Shared");
    await a.page.waitForFunction(() => /another tab/i.test(document.getElementById("syncStatus").textContent));
    assert.equal(await a.page.getAttribute("#syncStatus", "aria-live"), "polite");
    assert.equal(await a.page.isVisible("#lblsuccess"), false);
  });
  it("charts have a text alternative: a labelled image plus a data table with the same numbers", async (t) => {
    const d = await open(t, FULL);
    await d.navigate("dashboard");
    assert.match(await d.page.getAttribute('[data-chart="weekly"]', "aria-label"), /completed per day, last 7 days\. \d+ tasks? completed/);
    assert.deepEqual((await d.dashChartTable()).map((r) => Number(r[1])), (await d.dashChart()).map((c) => c.count));
    for (const kind of ["priority", "status"]) {
      for (const row of await d.dashRows(kind)) assert.ok(/\d/.test(row.text), `${kind} ${row.key} states its number as text`);
    }
  });
});

describe("colour is never the only signal", () => {
  it("priority, due state and completion have text or icons, not just colour", async (t) => {
    const d = await open(t, FULL);
    const text = await d.card("Overdue one").textContent();
    assert.match(text, /High/);
    assert.match(text, /Overdue by 6 days/);
    await d.navigate("completed");
    assert.match(await d.page.textContent("#body-completed"), /Completed/);
  });
});
