// Stage 7: responsive behaviour at 320, 375, 430, 768, 1024, 1280 and 1440 px across all five views.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const WIDTHS = [320, 375, 430, 768, 1024, 1280, 1440];
const VIEWS = ["dashboard", "my-day", "upcoming", "all", "completed"];
const T = (id, title, over = {}) => mkTask({ id, title, dueDate: "2026-12-20", ...over });
const done = (id, title, at) => T(id, title, { status: "completed", completedAt: at, updatedAt: at, dueDate: null });
const LONG = "A very long task title that keeps going and going so that it has to wrap onto several lines on a narrow phone screen";
const FULL = [
  T("o", LONG, { dueDate: "2026-12-01", priority: "High", description: "Needs attention. ".repeat(12) }),
  T("t", "Due today", { dueDate: "2026-12-07", priority: "Medium" }),
  T("u", "Upcoming one", { priority: "Low", status: "in_progress" }),
  T("h", "Supercalifragilisticexpialidocious_unbreakable_word_without_any_spaces_at_all", { status: "on_hold", dueDate: null }),
  done("c1", "Finished today", "2026-12-07T04:00:00.000Z"),
  done("c2", "Finished earlier", "2026-12-03T04:00:00.000Z"),
];
const open = (t, w, opts = {}) =>
  app(t, { viewport: { width: w, height: 800 }, storage: { "taskflow:v2": v2Raw(opts.tasks ?? FULL) }, ...opts });

const overflow = (d) =>
  d.page.evaluate(() => {
    const de = document.documentElement;
    const vw = de.clientWidth;
    const wide = [...document.querySelectorAll("body *")]
      .filter((e) => e.getClientRects().length && !e.closest("[hidden]") && !e.closest(".visually-hidden, .sr-only"))
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1); })
      .filter((e) => { for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden") return p === document.body ? true : false; } return true; })
      .slice(0, 4).map((e) => `${e.tagName}.${String(e.className).slice(0, 30)}`);
    return { scroll: de.scrollWidth, vw, wide };
  });

describe("no horizontal overflow", () => {
  for (const w of WIDTHS) for (const view of VIEWS) {
    it(`${view} at ${w}px`, async (t) => {
      const d = await open(t, w);
      await d.navigate(view);
      const o = await overflow(d);
      assert.ok(o.scroll <= o.vw, `page scrolls sideways: scrollWidth ${o.scroll} > ${o.vw}`);
      assert.deepEqual(o.wide, [], "elements poking out of the viewport");
    });
  }
  for (const w of [320, 375]) it(`empty states at ${w}px`, async (t) => {
    const d = await open(t, w, { tasks: [] });
    for (const view of VIEWS) { await d.navigate(view); const o = await overflow(d); assert.ok(o.scroll <= o.vw, `${view}: ${o.scroll} > ${o.vw}`); }
  });
});

describe("navigation by width", () => {
  const vis = (d, sel) => d.page.locator(sel).first().isVisible();
  for (const w of WIDTHS) it(`exactly one primary navigation is visible at ${w}px, with named links`, async (t) => {
    const d = await open(t, w);
    const side = await vis(d, 'nav[aria-label="Primary"]');
    const bottom = await vis(d, 'nav[aria-label="Primary mobile"]');
    assert.equal(side, w >= 720, "sidebar/rail from 720px");
    assert.equal(bottom, w < 720, "bottom bar below 720px");
    const nav = d.page.locator(w < 720 ? 'nav[aria-label="Primary mobile"] a' : 'nav[aria-label="Primary"] a');
    assert.equal(await nav.count(), 5);
    for (let i = 0; i < 5; i++) {
      const name = await nav.nth(i).evaluate((a) => a.getAttribute("aria-label") || a.innerText.trim() || a.textContent.trim());
      assert.ok(name.length > 1, `link ${i} has an accessible name`);
    }
  });
  for (const w of [320, 375]) it(`the bottom bar does not hide the last content at ${w}px`, async (t) => {
    const d = await open(t, w);
    await d.navigate("all");
    const r = await d.page.evaluate(async () => {
      const last = [...document.querySelectorAll("#main *")].filter((e) => e.getClientRects().length).pop();
      last.scrollIntoView({ block: "end", behavior: "instant" });
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 400));
      const nav = document.querySelector('nav[aria-label="Primary mobile"]').getBoundingClientRect();
      const lowest = Math.max(...[...document.querySelectorAll("#main *")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().bottom));
      const low = [...document.querySelectorAll("#main *")].filter((e) => e.getClientRects().length).sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0]; return { navTop: nav.top, lowest, who: low.tagName + "." + low.className + " in " + (low.closest("[id]")?.id) };
    });
    assert.ok(r.lowest <= r.navTop + 1, `content reaches ${r.lowest} (${r.who}), nav starts at ${r.navTop}`);
  });
  for (const w of [320, 375, 430]) it(`the top bar fits at ${w}px: title visible, controls inside the viewport`, async (t) => {
    const d = await open(t, w);
    const r = await d.page.evaluate(() => {
      const bar = document.querySelector("header");
      const kids = [...bar.querySelectorAll("button, input, h1, label")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect());
      return { right: Math.max(...kids.map((k) => k.right)), vw: document.documentElement.clientWidth, h1: document.querySelector("#page-title").getBoundingClientRect().width };
    });
    assert.ok(r.right <= r.vw + 1, `header content ends at ${r.right}`);
    assert.ok(r.h1 > 40, "page title is not squeezed away");
  });
});

describe("forms and cards", () => {
  for (const w of WIDTHS) it(`the add form fits at ${w}px; priority and due date share a row when there is room`, async (t) => {
    const d = await open(t, w);
    await d.navigate("all");
    const r = await d.page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const ids = ["#item", "#description", "#priority", "#dueDate"];
      const vw = document.documentElement.clientWidth;
      const form = document.querySelector("#item").closest("form");
      const cs = getComputedStyle(form);
      const limit = form.getBoundingClientRect().right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
      return { inside: ids.every((i) => { const b = box(i); return b.left >= -1 && b.right <= vw + 1 && b.right <= limit + 1 && b.width >= 100; }), sameRow: Math.abs(box("#priority").top - box("#dueDate").top) < 4, widths: ids.map((i) => Math.round(box(i).width)) };
    });
    assert.ok(r.inside, `a field is clipped or too narrow: ${r.widths}`);
    if (w >= 375) assert.ok(r.sameRow, "priority and due date should sit side by side");
  });
  for (const w of [320, 375, 768]) it(`task cards wrap long titles inside the card at ${w}px`, async (t) => {
    const d = await open(t, w);
    await d.navigate("all");
    const bad = await d.page.evaluate(() => [...document.querySelectorAll("#taskList li")].filter((li) => li.scrollWidth > li.clientWidth + 1).map((li) => li.textContent.slice(0, 30)));
    assert.deepEqual(bad, [], "cards whose content overflows them");
  });
  for (const w of [320, 375, 430]) it(`the Edit form fits at ${w}px`, async (t) => {
    const d = await open(t, w);
    await d.navigate("all");
    await d.startEdit("Due today");
    const o = await overflow(d);
    assert.ok(o.scroll <= o.vw);
  });
});

describe("dashboard adapts", () => {
  for (const [w, cols] of [[320, 2], [375, 2], [430, 2], [768, 4], [1024, 4], [1440, 4]]) it(`summary cards use ${cols} columns at ${w}px`, async (t) => {
    const d = await open(t, w);
    await d.navigate("dashboard");
    const n = await d.page.evaluate(() => {
      const cards = [...document.querySelectorAll('#body-dashboard [data-stat]')].filter((e) => e.getClientRects().length);
      return new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size;
    });
    assert.equal(n, cols);
  });
  for (const w of WIDTHS) it(`the weekly chart fits its card at ${w}px and keeps a readable height`, async (t) => {
    const d = await open(t, w);
    await d.navigate("dashboard");
    const r = await d.page.evaluate(() => { const c = document.querySelector('[data-chart="weekly"]').getBoundingClientRect(); const p = document.querySelector('[data-chart="weekly"]').parentElement.getBoundingClientRect(); return { w: c.width, h: c.height, pw: p.width }; });
    assert.ok(r.w <= r.pw + 1 && r.h >= 120, JSON.stringify(r));
  });
});

describe("dialogs fit the viewport", () => {
  for (const [w, h] of [[320, 568], [375, 667], [430, 932], [768, 1024]]) it(`delete confirmation at ${w}×${h}`, async (t) => {
    const d = await open(t, w, { viewport: { width: w, height: h } });
    await d.navigate("all");
    await d.page.locator('#taskList li [data-action="delete"]').first().click();
    const dlg = d.page.locator("dialog[open], [role=dialog]:visible, [role=alertdialog]:visible").first();
    await dlg.waitFor();
    const b = await dlg.boundingBox();
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= w && b.y + b.height <= h, JSON.stringify(b));
    const btns = await dlg.locator("button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }));
    assert.ok(btns.length >= 2 && btns.every(Boolean), "every dialog button is reachable on screen");
  });
});

describe("touch targets", () => {
  for (const w of [320, 375, 430, 768]) for (const view of VIEWS) it(`${view} at ${w}px: every control has a ≥44×44 hit area`, async (t) => {
    const d = await open(t, w, { touch: true });
    await d.navigate(view);
    const small = await d.page.evaluate(() =>
      [...document.querySelectorAll("a[href], button, select, input:not([type=hidden]), textarea, summary")]
        .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !e.closest("[hidden]"))
        .filter((e) => !e.classList.contains("skip-link") && e.id !== "skipLink")
        .filter((e) => !(e.tagName === "A" && e.closest("p, li:not(.nav li)") && e.closest(".toast") === null && e.parentElement?.tagName === "P"))
        .map((e) => {
          const hit = e.type === "checkbox" || e.type === "radio" ? e.labels?.[0] ?? e : e;
          const r = hit.getBoundingClientRect();
          return { who: `${e.tagName}#${e.id}${e.dataset.action ? "@" + e.dataset.action : ""}.${(e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 18)}`, w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((x) => x.w < 44 || x.h < 44));
    assert.deepEqual(small, [], "controls under 44px");
  });
});
