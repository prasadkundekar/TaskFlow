// theme-init.js is a classic script that must behave exactly like the module
// (readPreference + resolveTheme). Runs the real file in a sandbox over every
// combination of saved value x legacy key x OS setting x storage state.
import assert from "node:assert/strict";
import vm from "node:vm";
import { describe, it } from "node:test";
import { readPreference, resolveTheme } from "../../assets/js/ui/theme.js";
import { read } from "../support/css-tokens.js";
import { FakeStorage } from "./helpers.js";

const SRC = read("assets/js/theme-init.js");

function runInit({ items = {}, osDark = false, storage = "ok", media = "ok" }) {
  const attrs = {};
  const store = new FakeStorage(items);
  const localStorage = storage === "throws"
    ? { getItem() { throw new Error("blocked"); } }
    : { getItem: (k) => store.getItem(k) };
  const window = { localStorage };
  if (media === "ok") window.matchMedia = (q) => ({ matches: q === "(prefers-color-scheme: dark)" && osDark });
  if (media === "throws") window.matchMedia = () => { throw new Error("nope"); };
  const document = { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } };
  vm.runInContext(SRC, vm.createContext({ window, document }));
  return attrs;
}

describe("theme-init.js equals the theme module", () => {
  const stored = [undefined, "light", "dark", "system", "junk", "DARK", ""];
  const legacy = [undefined, "enabled", "null", "disabled"];
  let combos = 0;

  for (const s of stored) {
    for (const l of legacy) {
      for (const os of [true, false]) {
        it(`saved=${JSON.stringify(s)} legacy=${JSON.stringify(l)} os=${os ? "dark" : "light"}`, () => {
          const items = {};
          if (s !== undefined) items["taskflow:theme"] = s;
          if (l !== undefined) items["dark-mode"] = l;
          const attrs = runInit({ items, osDark: os });
          const pref = readPreference(new FakeStorage(items));
          assert.deepEqual(attrs, { "data-theme": resolveTheme(pref, os), "data-theme-pref": pref });
          combos++;
        });
      }
    }
  }

  it("blocked storage follows the OS", () => {
    assert.deepEqual(runInit({ storage: "throws", osDark: true }), { "data-theme": "dark", "data-theme-pref": "system" });
    assert.deepEqual(runInit({ storage: "throws", osDark: false }), { "data-theme": "light", "data-theme-pref": "system" });
  });

  it("missing or throwing matchMedia falls back to light for system", () => {
    assert.equal(runInit({ media: "missing" })["data-theme"], "light");
    assert.equal(runInit({ media: "throws" })["data-theme"], "light");
    assert.equal(runInit({ items: { "taskflow:theme": "dark" }, media: "missing" })["data-theme"], "dark");
  });

  it("never throws, even without window/document", () => {
    assert.doesNotThrow(() => vm.runInContext(SRC, vm.createContext({})));
  });
});

describe("theme-init.js is loaded the way that prevents a flash", () => {
  const isClassic = (src) => !/\b(import|export)\b/.test(src.replace(/\/\*[\s\S]*?\*\//g, ""));

  it("is a classic script with no module syntax", () => assert.ok(isClassic(SRC)));

  for (const page of ["index.php", "styleguide.php"]) {
    it(`${page}: blocking script in <head>, before every stylesheet and module`, () => {
      const html = read(page);
      const tag = /<script\b[^>]*src="assets\/js\/theme-init\.js"[^>]*><\/script>/.exec(html);
      assert.ok(tag, "theme-init.js tag present");
      assert.doesNotMatch(tag[0], /\b(async|defer|type=)/, "must be synchronous and classic");
      const headEnd = html.indexOf("</head>");
      assert.ok(tag.index < headEnd, "inside <head>");
      const firstStyle = html.search(/<link\b[^>]*rel="stylesheet"|<style\b/);
      if (firstStyle !== -1) assert.ok(tag.index < firstStyle, "before the first stylesheet");
      const firstModule = html.search(/<script\b[^>]*type="module"/);
      if (firstModule !== -1) assert.ok(tag.index < firstModule, "before any module script");
    });
  }
});
