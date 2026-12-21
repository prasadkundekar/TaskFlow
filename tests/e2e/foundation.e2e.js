// Stage 2 design foundation, tested in a real browser against /styleguide.php
// (and index.php for the legacy-class bridge). Does not touch Phase 1 behaviour.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { loadTokens } from "../support/css-tokens.js";
import { contrast } from "../support/wcag.js";
import { setup } from "./setup.js";

const { harness } = await setup();
const axeSource = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const tokens = loadTokens();

async function open(t, opts = {}, path = "/styleguide.php") {
  const session = await harness.session(opts);
  const requests = [];
  session.context.on("request", (r) => requests.push(r.url()));
  t.after(async () => {
    const errors = [...session.pageErrors];
    await session.close();
    assert.deepEqual(errors, [], "uncaught page errors");
  });
  const page = await session.context.newPage();
  await page.goto(session.baseUrl + path);
  return { page, session, requests };
}
const attr = (page, a) => page.evaluate((n) => document.documentElement.getAttribute(n), a);
const cssVar = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const rgbToHex = (rgb) => "#" + rgb.match(/\d+/g).slice(0, 3).map((n) => (+n).toString(16).padStart(2, "0")).join("");
const bodyBg = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const scheme = (page) => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
const KEY = "taskflow:theme";
/** matchMedia change events are async: poll until the attribute settles. */
async function settled(page, want) {
  await page.waitForFunction((w) => document.documentElement.getAttribute("data-theme") === w, want, { timeout: 3000 });
}

describe("styleguide page", () => {
  it("is same-origin only (no CDN, font or icon requests)", async (t) => {
    const { page, requests } = await open(t);
    await page.waitForLoadState("networkidle");
    const foreign = requests.filter((u) => !u.startsWith("http://127.0.0.1"));
    assert.deepEqual(foreign, []);
  });
});

describe("theme resolution", () => {
  const cases = [
    { os: "light", saved: undefined, want: "light", pref: "system" },
    { os: "dark", saved: undefined, want: "dark", pref: "system" },
    { os: "dark", saved: "light", want: "light", pref: "light" },
    { os: "light", saved: "dark", want: "dark", pref: "dark" },
    { os: "dark", saved: "system", want: "dark", pref: "system" },
    { os: "light", saved: "system", want: "light", pref: "system" },
    { os: "light", saved: "junk", want: "light", pref: "system" },
    { os: "dark", saved: "junk", want: "dark", pref: "system" },
  ];
  for (const c of cases) {
    it(`OS ${c.os}, saved ${JSON.stringify(c.saved)} -> ${c.want}`, async (t) => {
      const storage = c.saved === undefined ? {} : { [KEY]: c.saved };
      const { page } = await open(t, { colorScheme: c.os, storage });
      assert.equal(await attr(page, "data-theme"), c.want);
      assert.equal(await attr(page, "data-theme-pref"), c.pref);
      assert.equal(await scheme(page), c.want);
      const expectBg = (c.want === "dark" ? tokens.dark : tokens.light).get("--color-bg");
      assert.equal(rgbToHex(await bodyBg(page)), expectBg);
    });
  }

  it("legacy dark-mode=enabled is honoured and loading writes nothing", async (t) => {
    const { page } = await open(t, { colorScheme: "light", storage: { "dark-mode": "enabled" }, trackWrites: true });
    assert.equal(await attr(page, "data-theme"), "dark");
    assert.deepEqual(await page.evaluate(() => window.__writes), []);
  });

  it("an explicit System choice overrides the legacy key", async (t) => {
    const { page } = await open(t, { colorScheme: "light", storage: { "dark-mode": "enabled", [KEY]: "system" } });
    assert.equal(await attr(page, "data-theme"), "light");
  });

  it("blocked storage still resolves from the OS", async (t) => {
    const { page } = await open(t, { colorScheme: "dark" , failWritesFor: ".*" });
    assert.equal(await attr(page, "data-theme"), "dark");
    await page.locator('label[for="theme-light"]').click();
    assert.equal(await attr(page, "data-theme"), "light", "applies for this session even if it cannot be saved");
  });
});

describe("no flash / no JS", () => {
  it("theme-init alone (all other JS blocked) already sets the theme", async (t) => {
    const session = await harness.session({ colorScheme: "light", storage: { [KEY]: "dark" } });
    t.after(() => session.close());
    await session.context.route("**/*.js", (r) => (r.request().url().endsWith("/theme-init.js") ? r.continue() : r.abort()));
    const page = await session.context.newPage();
    await page.goto(session.baseUrl + "/styleguide.php");
    assert.equal(await attr(page, "data-theme"), "dark");
    assert.equal(rgbToHex(await bodyBg(page)), tokens.dark.get("--color-bg"));
  });

  it("with no JS at all, CSS follows the OS (dark)", async (t) => {
    const session = await harness.session({ colorScheme: "dark" });
    t.after(() => session.close());
    await session.context.route("**/*.js", (r) => r.abort());
    const page = await session.context.newPage();
    await page.goto(session.baseUrl + "/styleguide.php");
    assert.equal(await attr(page, "data-theme"), null);
    assert.equal(rgbToHex(await bodyBg(page)), tokens.darkViaMedia.get("--color-bg"));
    assert.equal(await scheme(page), "dark");
  });

  it("with no JS at all, CSS follows the OS (light)", async (t) => {
    const session = await harness.session({ colorScheme: "light" });
    t.after(() => session.close());
    await session.context.route("**/*.js", (r) => r.abort());
    const page = await session.context.newPage();
    await page.goto(session.baseUrl + "/styleguide.php");
    assert.equal(rgbToHex(await bodyBg(page)), tokens.light.get("--color-bg"));
  });
});

describe("theme switcher", () => {
  it("persists light/dark/system under taskflow:theme and survives reload", async (t) => {
    const { page } = await open(t, { colorScheme: "light" });
    for (const [value, want] of [["dark", "dark"], ["light", "light"], ["system", "light"]]) {
      await page.locator(`label[for="theme-${value}"]`).click();
      assert.equal(await page.evaluate((k) => localStorage.getItem(k), KEY), value);
      assert.equal(await attr(page, "data-theme"), want);
      assert.equal(await page.locator(`#theme-${value}`).isChecked(), true);
      assert.match(await page.locator("#status-pref").textContent(), new RegExp(value));
      await page.reload();
      assert.equal(await page.locator(`#theme-${value}`).isChecked(), true, `${value} stays selected after reload`);
    }
  });

  it("is keyboard operable", async (t) => {
    const { page } = await open(t, { colorScheme: "light" });
    await page.locator("#theme-light").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#theme-dark").isChecked(), true);
    assert.equal(await attr(page, "data-theme"), "dark");
  });

  it("System follows live OS changes; an explicit choice ignores them", async (t) => {
    const { page } = await open(t, { colorScheme: "light" });
    await page.emulateMedia({ colorScheme: "dark" });
    await settled(page, "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settled(page, "light");
    await page.locator('label[for="theme-light"]').click();
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(300);
    assert.equal(await attr(page, "data-theme"), "light");
  });

  it("keeps <meta name=theme-color> in step", async (t) => {
    const { page } = await open(t, { colorScheme: "light" });
    const meta = () => page.evaluate(() => document.querySelector('meta[name="theme-color"]').content);
    assert.equal(await meta(), tokens.light.get("--color-bg"));
    await page.locator('label[for="theme-dark"]').click();
    assert.equal(await meta(), tokens.dark.get("--color-bg"));
  });
});

describe("index.php shell theme control", () => {
  it("data-theme and the radio agree, and System follows the OS live", async (t) => {
    const { page } = await open(t, { colorScheme: "light" }, "/index.php");
    const state = () => page.evaluate(() => ({ t: document.documentElement.dataset.theme, sys: document.getElementById("theme-system").checked }));
    assert.deepEqual(await state(), { t: "light", sys: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await settled(page, "dark");
    assert.deepEqual(await state(), { t: "dark", sys: true });
  });
});

describe("reduced motion", () => {
  const dur = (page) => page.evaluate(() => getComputedStyle(document.getElementById("sg-motion-box")).transitionDuration);
  it("transitions are effectively disabled when requested", async (t) => {
    const { page } = await open(t, { reducedMotion: "reduce" });
    assert.ok(parseFloat(await dur(page)) <= 0.001, await dur(page));
  });
  it("transitions run normally otherwise", async (t) => {
    const { page } = await open(t, { reducedMotion: "no-preference" });
    assert.ok(parseFloat(await dur(page)) >= 0.1, await dur(page));
  });
});

describe("icons", () => {
  it("every sprite icon renders, sized, and takes the text colour", async (t) => {
    const { page } = await open(t);
    const res = await page.$$eval("#icon-grid svg", (svgs) => svgs.map((s) => {
      const b = s.getBoundingClientRect(); const use = s.querySelector("use");
      return { id: use.getAttribute("href"), w: b.width, h: b.height, stroke: getComputedStyle(s).stroke, color: getComputedStyle(s).color };
    }));
    assert.ok(res.length >= 30);
    for (const r of res) {
      assert.ok(r.w > 8 && r.h > 8, `${r.id} has size`);
      assert.equal(r.stroke, r.color, `${r.id} stroke follows color`);
    }
  });
});

describe("responsive layout", () => {
  const widths = [
    { w: 320, stats: 2, panels: 1, sidebar: 0, bottom: true, gutter: 16 },
    { w: 375, stats: 2, panels: 1, sidebar: 0, bottom: true, gutter: 16 },
    { w: 719, stats: 2, panels: 1, sidebar: 0, bottom: true, gutter: 16 },
    { w: 720, stats: 3, panels: 1, sidebar: 64, bottom: false, gutter: 24 },
    { w: 800, stats: 3, panels: 1, sidebar: 64, bottom: false, gutter: 24 },
    { w: 1099, stats: 3, panels: 1, sidebar: 64, bottom: false, gutter: 24 },
    { w: 1100, stats: 6, panels: 2, sidebar: 248, bottom: false, gutter: 32 },
    { w: 1280, stats: 6, panels: 2, sidebar: 248, bottom: false, gutter: 32 },
  ];
  for (const c of widths) {
    it(`${c.w}px`, async (t) => {
      const { page } = await open(t, { viewport: { width: c.w, height: 800 } });
      const m = await page.evaluate(() => {
        const cols = (id) => getComputedStyle(document.getElementById(id)).gridTemplateColumns.split(" ").length;
        const side = document.querySelector(".l-app__sidebar");
        const bottom = document.querySelector(".l-app__bottom-nav");
        return {
          stats: cols("stat-grid"), panels: cols("panel-grid"),
          sidebar: getComputedStyle(side).display === "none" ? 0 : Math.round(side.getBoundingClientRect().width),
          bottom: getComputedStyle(bottom).display !== "none",
          gutter: parseFloat(getComputedStyle(document.querySelector("main")).paddingLeft),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      assert.equal(m.stats, c.stats, "stat columns");
      assert.equal(m.panels, c.panels, "panel columns");
      assert.equal(m.sidebar, c.sidebar, "sidebar width");
      assert.equal(m.bottom, c.bottom, "bottom nav shown");
      assert.equal(m.gutter, c.gutter, "gutter");
      assert.ok(m.overflow <= 0, `horizontal overflow ${m.overflow}px`);
    });
  }

  it("layout status label matches breakpoints.js", async (t) => {
    for (const [w, label] of [[500, "phone"], [900, "tablet"], [1400, "desktop"]]) {
      const { page } = await open(t, { viewport: { width: w, height: 800 } });
      assert.match(await page.locator("#status-layout").textContent(), new RegExp(label));
    }
  });
});

describe("rendered contrast and axe", () => {
  for (const theme of ["light", "dark"]) {
    it(`${theme}: body text meets AA in the real browser`, async (t) => {
      const { page } = await open(t, { colorScheme: theme });
      const { fg, bg } = await page.evaluate(() => ({ fg: getComputedStyle(document.body).color, bg: getComputedStyle(document.body).backgroundColor }));
      assert.ok(contrast(rgbToHex(fg), rgbToHex(bg)) >= 7, "primary text is AAA on bg");
      const muted = await page.evaluate(() => getComputedStyle(document.querySelector("#theme-status")).color);
      assert.ok(contrast(rgbToHex(muted), rgbToHex(bg)) >= 4.5, "muted text AA");
    });

    it(`${theme}: axe-core reports zero violations`, async (t) => {
      const { page } = await open(t, { colorScheme: theme });
      await page.addScriptTag({ content: axeSource });
      const res = await page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
      const summary = res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`);
      assert.deepEqual(summary, []);
    });
  }
});
