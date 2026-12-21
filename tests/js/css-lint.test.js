import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BREAKPOINTS } from "../../assets/js/ui/breakpoints.js";
import { loadTokens, read, stripComments } from "../support/css-tokens.js";

const FOUNDATION = ["assets/css/base.css", "assets/css/layout.css", "assets/css/styleguide.css", "assets/css/components.css", "assets/css/shell.css", "assets/css/dashboard.css"];
const ALL = ["assets/css/tokens.css", ...FOUNDATION];
const css = (f) => stripComments(read(f));

describe("foundation CSS hygiene", () => {
  it("raw colours live only in tokens.css", () => {
    for (const f of FOUNDATION) {
      const src = css(f);
      assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, `${f}: hex colour`);
      assert.doesNotMatch(src, /\b(rgba?|hsla?|oklch|color-mix)\(/, `${f}: colour function`);
    }
  });

  it("every var(--x) used is defined in tokens.css or locally, or has a fallback", () => {
    const tokens = css("assets/css/tokens.css");
    const defined = new Set([...ALL.map(css).join("\n").matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    assert.ok(defined.size > 50);
    for (const f of ALL) {
      for (const m of css(f).matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
        if (!m[2]) assert.ok(defined.has(m[1]), `${f}: ${m[1]} undefined`);
      }
    }
    assert.ok(tokens.length > 0);
  });

  it("breakpoints in CSS are exactly the shared ones", () => {
    const allowed = new Set([BREAKPOINTS.tablet, BREAKPOINTS.desktop, BREAKPOINTS.tablet - 0.02, BREAKPOINTS.desktop - 0.02].map((n) => +n.toFixed(2)));
    let seen = 0;
    for (const f of ALL) {
      for (const m of css(f).matchAll(/\((?:min|max)-width:\s*([\d.]+)px\)/g)) {
        seen++;
        assert.ok(allowed.has(+(+m[1]).toFixed(2)), `${f}: unexpected breakpoint ${m[1]}px`);
      }
    }
    assert.ok(seen > 0);
  });

  it("no external URLs, fonts, imports or url() in new front-end files", () => {
    for (const f of ALL) {
      const src = css(f);
      assert.doesNotMatch(src, /@import|@font-face|url\(|https?:\/\//i, f);
    }
    for (const f of ["assets/js/theme-init.js", "assets/js/ui/theme.js", "assets/js/ui/icon.js", "assets/js/ui/breakpoints.js", "assets/js/styleguide.js", "styleguide.php", "index.php", "assets/js/app.js", "assets/js/ui/router.js", "assets/js/ui/shell.js", "assets/js/ui/task-item.js", "assets/js/ui/modal.js", "assets/js/ui/ui-prefs.js"]) {
      const src = read(f);
      assert.doesNotMatch(src, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/i, `${f}: external URL`);
    }
  });

  it("respects prefers-reduced-motion and shows focus", () => {
    const base = css("assets/css/base.css");
    assert.match(base, /@media \(prefers-reduced-motion:\s*reduce\)/);
    assert.match(base, /@media \(prefers-reduced-motion:\s*no-preference\)/);
    assert.match(base, /:focus-visible/);
  });

  it("spacing scale sits on a 4px grid and text sizes are at least 12px", () => {
    const { light } = loadTokens();
    let checked = 0;
    for (const [k, v] of light.entries()) {
      const px = /^([\d.]+)rem$/.exec(v);
      if (/^--space-\d/.test(k) && px) assert.equal((parseFloat(px[1]) * 16) % 4, 0, `${k}=${v}`);
      if (/^--text-/.test(k) && px) assert.ok(parseFloat(px[1]) * 16 >= 12, `${k}=${v}`);
      if (px && /^--(space|text)-/.test(k)) checked++;
    }
    assert.ok(checked >= 15, `only ${checked} tokens checked`);
  });
});
