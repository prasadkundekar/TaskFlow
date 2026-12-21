import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { THEME_COLORS } from "../../assets/js/ui/theme.js";
import { loadTokens, read } from "../support/css-tokens.js";
import { contrast } from "../support/wcag.js";

const T = loadTokens();
const AA_TEXT = 4.5; // WCAG 1.4.3 normal text
const AA_UI = 3; // WCAG 1.4.11 non-text (control outlines, focus ring, graphical objects)

// [foreground token, background token, minimum ratio, what it is]
const SURFACES = ["bg", "surface", "surface-sunken", "surface-raised"];
const PAIRS = [
  ...SURFACES.flatMap((s) => [
    ["text", s, AA_TEXT, "body text"],
    ["text-muted", s, AA_TEXT, "secondary text"],
    ["text-subtle", s, AA_TEXT, "hints / placeholders"],
    ["accent-text", s, AA_TEXT, "links / accent text"],
    ["border-strong", s, AA_UI, "control outline"],
    ["focus-ring", s, AA_UI, "focus indicator"],
    ["accent", s, AA_UI, "accent graphics / selected state"],
  ]),
  ["accent-hover", "bg", AA_TEXT, "link hover"],
  ["on-accent", "accent", AA_TEXT, "text on accent button"],
  ["on-accent", "accent-hover", AA_TEXT, "text on hovered accent button"],
  ["accent-text", "accent-soft", AA_TEXT, "accent chip"],
  ...["danger", "warning", "success"].flatMap((k) => [
    [`${k}-text`, `${k}-soft`, AA_TEXT, `${k} chip`],
    [`${k}-text`, "surface", AA_TEXT, `${k} text on surface`],
    [`${k}-text`, "bg", AA_TEXT, `${k} text on page`],
    [k, "surface", AA_UI, `${k} icon / graphic`],
    [k, "bg", AA_UI, `${k} icon / graphic on page`],
  ]),
  ...["high", "medium", "low"].flatMap((p) => [
    [`priority-${p}`, `priority-${p}-soft`, AA_TEXT, `priority ${p} chip`],
    [`priority-${p}`, "surface", AA_TEXT, `priority ${p} text on surface`],
    [`priority-${p}-solid`, "surface", AA_UI, `priority ${p} chart fill`],
    [`priority-${p}-solid`, "bg", AA_UI, `priority ${p} chart fill on page`],
  ]),
];

for (const theme of ["light", "dark", "darkViaMedia"]) {
  describe(`contrast: ${theme} theme`, () => {
    const map = T[theme];
    const color = (name) => {
      const v = map.get(`--color-${name}`);
      assert.match(v, /^#[0-9a-f]{6}$/, `--color-${name} must be an opaque #rrggbb value`);
      return v;
    };

    it(`meets WCAG AA for all ${PAIRS.length} text / UI pairings`, (t) => {
      const failures = [];
      let min = { ratio: Infinity, label: "" };
      for (const [fg, bg, need, what] of PAIRS) {
        const ratio = contrast(color(fg), color(bg));
        if (ratio < min.ratio) min = { ratio, label: `${fg} on ${bg}` };
        if (ratio < need) failures.push(`${what}: ${fg} (${color(fg)}) on ${bg} (${color(bg)}) = ${ratio.toFixed(2)}, needs ${need}`);
      }
      t.diagnostic(`${theme}: ${PAIRS.length} pairs checked, lowest ratio ${min.ratio.toFixed(2)} (${min.label})`);
      assert.deepEqual(failures, []);
    });
  });
}

describe("token integrity", () => {
  it("the no-JS dark fallback block is identical to the data-theme=dark block", () => {
    assert.deepEqual([...T.mediaOverrides].sort(), [...T.darkOverrides].sort());
    assert.deepEqual([...T.darkViaMedia].sort(), [...T.dark].sort());
  });

  it("every literal light colour/shadow token is overridden in dark (nothing falls through by accident)", () => {
    const literals = [...T.lightRaw].filter(([k, v]) => /^--(color|shadow)-/.test(k) && !v.startsWith("var("));
    const missing = literals.map(([k]) => k).filter((k) => !T.darkOverrides.has(k));
    assert.deepEqual(missing, []);
  });

  it("dark overrides only tokens that exist in light", () => {
    assert.deepEqual([...T.darkOverrides.keys()].filter((k) => !T.lightRaw.has(k)), []);
  });

  it("all colour tokens are opaque #rrggbb (so they can be verified), except overlay", () => {
    for (const [name, value] of T.light) {
      if (!name.startsWith("--color-") || name === "--color-overlay") continue;
      assert.match(value, /^#[0-9a-f]{6}$/, name);
    }
    for (const [name, value] of T.dark) {
      if (!name.startsWith("--color-") || name === "--color-overlay") continue;
      assert.match(value, /^#[0-9a-f]{6}$/, `dark ${name}`);
    }
  });

  it("light and dark actually differ for surfaces and text", () => {
    for (const k of ["bg", "surface", "text", "text-muted", "accent"]) assert.notEqual(T.light.get(`--color-${k}`), T.dark.get(`--color-${k}`), k);
  });

  it("dark is dark and light is light (page background luminance)", () => {
    assert.ok(contrast(T.light.get("--color-bg"), "#000000") > contrast(T.light.get("--color-bg"), "#ffffff"));
    assert.ok(contrast(T.dark.get("--color-bg"), "#ffffff") > contrast(T.dark.get("--color-bg"), "#000000"));
  });

  it("theme-color meta values match the page background tokens", () => {
    assert.equal(THEME_COLORS.light, T.light.get("--color-bg"));
    assert.equal(THEME_COLORS.dark, T.dark.get("--color-bg"));
    assert.match(read("styleguide.php"), new RegExp(`<meta name="theme-color" content="${THEME_COLORS.light}">`));
  });

  it("declares color-scheme so native controls and scrollbars follow the theme", () => {
    const css = read("assets/css/tokens.css");
    assert.match(css, /:root\s*\{\s*color-scheme:\s*light;/);
    assert.equal((css.match(/color-scheme:\s*dark;/g) || []).length, 2);
  });
});

describe("contrast calculator (reference values)", () => {
  it("matches published WCAG examples", () => {
    assert.equal(contrast("#000000", "#ffffff").toFixed(2), "21.00");
    assert.equal(contrast("#ffffff", "#ffffff").toFixed(2), "1.00");
    assert.equal(contrast("#767676", "#ffffff").toFixed(2), "4.54"); // the classic AA-passing grey
    assert.equal(contrast("#777777", "#ffffff").toFixed(2), "4.48"); // just below AA
    assert.equal(contrast("#ffffff", "#767676"), contrast("#767676", "#ffffff"), "order independent");
  });
});
