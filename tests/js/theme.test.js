import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DARK_QUERY, PREFERENCES, THEME_COLORS, THEME_KEY, createThemeController, normalizePreference,
  readPreference, resolveTheme, writePreference,
} from "../../assets/js/ui/theme.js";
import { FakeStorage } from "./helpers.js";

// ---- fakes ------------------------------------------------------------------
function fakeMedia(initial = false, { legacy = false } = {}) {
  let matches = initial;
  const listeners = new Set();
  const queries = [];
  const mq = legacy
    ? { get matches() { return matches; }, addListener: (f) => listeners.add(f), removeListener: (f) => listeners.delete(f) }
    : { get matches() { return matches; }, addEventListener: (t, f) => t === "change" && listeners.add(f), removeEventListener: (t, f) => listeners.delete(f) };
  return {
    matchMedia: (q) => (queries.push(q), mq),
    queries, listeners,
    set(v) { matches = v; [...listeners].forEach((f) => f({ matches: v })); },
  };
}
const fakeRoot = () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
const fakeDoc = () => {
  const meta = { content: null, setAttribute(k, v) { if (k === "content") this.content = v; } };
  return { meta, querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? meta : null) };
};
/** Storage that records writes and can fail. */
function spyStorage(initial = {}, { failSet = false, failGet = false } = {}) {
  const s = new FakeStorage(initial);
  const writes = [];
  return {
    writes,
    getItem: (k) => { if (failGet) throw new Error("blocked"); return s.getItem(k); },
    setItem: (k, v) => { if (failSet) throw new DOMException("quota", "QuotaExceededError"); writes.push([k, v]); s.setItem(k, v); },
  };
}

describe("preference helpers", () => {
  it("constants", () => {
    assert.equal(THEME_KEY, "taskflow:theme");
    assert.deepEqual([...PREFERENCES], ["light", "dark", "system"]);
    assert.equal(DARK_QUERY, "(prefers-color-scheme: dark)");
  });

  it("normalizePreference accepts exactly the three values", () => {
    for (const v of PREFERENCES) assert.equal(normalizePreference(v), v);
    for (const bad of ["DARK", "Light", "", null, undefined, 1, {}, "auto", "null"]) assert.equal(normalizePreference(bad), null, String(bad));
  });

  it("resolveTheme", () => {
    assert.equal(resolveTheme("light", true), "light");
    assert.equal(resolveTheme("dark", false), "dark");
    assert.equal(resolveTheme("system", true), "dark");
    assert.equal(resolveTheme("system", false), "light");
    assert.equal(resolveTheme("junk", true), "dark", "unknown behaves like system");
    assert.equal(resolveTheme(undefined, false), "light");
  });
});

describe("readPreference (existing taskflow:theme key stays compatible)", () => {
  const read = (items) => readPreference(new FakeStorage(items));

  it("Phase 1 values light/dark are honoured", () => {
    assert.equal(read({ [THEME_KEY]: "dark" }), "dark");
    assert.equal(read({ [THEME_KEY]: "light" }), "light");
  });
  it("explicit system", () => assert.equal(read({ [THEME_KEY]: "system" }), "system"));
  it("nothing saved means system", () => assert.equal(read({}), "system"));
  it("junk values mean system", () => {
    for (const junk of ["DARK", "null", "", "auto", "1"]) assert.equal(read({ [THEME_KEY]: junk }), "system", junk);
  });
  it("legacy dark-mode=enabled is honoured as dark", () => assert.equal(read({ "dark-mode": "enabled" }), "dark"));
  it("other legacy values are ignored", () => {
    for (const v of ["null", "disabled", "", "true"]) assert.equal(read({ "dark-mode": v }), "system", v);
  });
  it("an explicit taskflow:theme always beats the legacy key (including explicit system)", () => {
    assert.equal(read({ [THEME_KEY]: "light", "dark-mode": "enabled" }), "light");
    assert.equal(read({ [THEME_KEY]: "system", "dark-mode": "enabled" }), "system");
  });
  it("blocked or missing storage falls back to system and never throws", () => {
    assert.equal(readPreference(spyStorage({}, { failGet: true })), "system");
    assert.equal(readPreference(null), "system");
    assert.equal(readPreference(undefined), "system");
  });
  it("reading never writes", () => {
    const s = spyStorage({ "dark-mode": "enabled" });
    readPreference(s);
    assert.deepEqual(s.writes, []);
  });
});

describe("writePreference", () => {
  it("stores the value under taskflow:theme", () => {
    const s = spyStorage();
    for (const p of PREFERENCES) assert.deepEqual(writePreference(s, p), { ok: true });
    assert.deepEqual(s.writes, [[THEME_KEY, "light"], [THEME_KEY, "dark"], [THEME_KEY, "system"]]);
  });
  it("rejects invalid values", () => {
    for (const bad of ["auto", null, undefined, "DARK"]) assert.throws(() => writePreference(spyStorage(), bad), RangeError, String(bad));
  });
  it("reports failure instead of throwing", () => {
    const r = writePreference(spyStorage({}, { failSet: true }), "dark");
    assert.equal(r.ok, false);
    assert.ok(r.error);
  });
});

describe("createThemeController", () => {
  const make = ({ stored = {}, os = false, storage, legacyMq = false } = {}) => {
    const root = fakeRoot(), doc = fakeDoc(), media = fakeMedia(os, { legacy: legacyMq });
    const events = [];
    const st = storage ?? spyStorage(stored);
    const ctl = createThemeController({ storage: st, root, doc, matchMedia: media.matchMedia, onChange: (e) => events.push(e) });
    return { ctl, root, doc, media, events, st };
  };

  it("applies immediately: data attributes, theme-color meta, one initial onChange, zero writes", () => {
    const { ctl, root, doc, events, st } = make({ os: true });
    assert.deepEqual(root.attrs, { "data-theme": "dark", "data-theme-pref": "system" });
    assert.equal(doc.meta.content, THEME_COLORS.dark);
    assert.deepEqual(events, [{ preference: "system", resolved: "dark" }]);
    assert.deepEqual(st.writes, []);
    assert.equal(ctl.preference, "system");
    assert.equal(ctl.resolved, "dark");
  });

  it("asks the OS for prefers-color-scheme: dark", () => {
    assert.deepEqual(make().media.queries, [DARK_QUERY]);
  });

  it("saved preference wins over the OS", () => {
    assert.equal(make({ stored: { [THEME_KEY]: "light" }, os: true }).ctl.resolved, "light");
    assert.equal(make({ stored: { [THEME_KEY]: "dark" }, os: false }).ctl.resolved, "dark");
  });

  it("legacy dark-mode=enabled loads as dark without writing", () => {
    const { ctl, st } = make({ stored: { "dark-mode": "enabled" } });
    assert.equal(ctl.resolved, "dark");
    assert.deepEqual(st.writes, []);
  });

  it("System follows OS changes live", () => {
    const { media, root, events, ctl } = make({ os: false });
    media.set(true);
    assert.equal(root.attrs["data-theme"], "dark");
    media.set(false);
    assert.equal(root.attrs["data-theme"], "light");
    assert.equal(ctl.resolved, "light");
    assert.equal(events.length, 3);
  });

  it("an OS event that does not change the result does not re-apply", () => {
    const { media, events } = make({ os: true });
    media.set(true);
    assert.equal(events.length, 1);
  });

  it("an explicit choice ignores OS changes", () => {
    const { media, root, events } = make({ stored: { [THEME_KEY]: "light" }, os: false });
    media.set(true);
    assert.equal(root.attrs["data-theme"], "light");
    assert.equal(events.length, 1);
  });

  it("setPreference applies, persists to taskflow:theme and notifies", () => {
    const { ctl, root, doc, events, st } = make({ os: false });
    assert.deepEqual(ctl.setPreference("dark"), { preference: "dark", resolved: "dark", persisted: true });
    assert.deepEqual(st.writes, [[THEME_KEY, "dark"]]);
    assert.deepEqual(root.attrs, { "data-theme": "dark", "data-theme-pref": "dark" });
    assert.equal(doc.meta.content, THEME_COLORS.dark);
    assert.deepEqual(events.at(-1), { preference: "dark", resolved: "dark" });
  });

  it("choosing System resolves from the current OS setting and stores 'system'", () => {
    const { ctl, st } = make({ stored: { [THEME_KEY]: "dark" }, os: false });
    const r = ctl.setPreference("system");
    assert.equal(r.resolved, "light");
    assert.deepEqual(st.writes, [[THEME_KEY, "system"]]);
  });

  it("after choosing System, later OS changes are followed again", () => {
    const { ctl, media } = make({ stored: { [THEME_KEY]: "light" }, os: false });
    ctl.setPreference("system");
    media.set(true);
    assert.equal(ctl.resolved, "dark");
  });

  it("a failed save still applies the theme for this session and says so", () => {
    const { ctl, root } = make({ storage: spyStorage({}, { failSet: true }) });
    const r = ctl.setPreference("dark");
    assert.equal(r.persisted, false);
    assert.equal(root.attrs["data-theme"], "dark");
  });

  it("works without storage", () => {
    const root = fakeRoot();
    const ctl = createThemeController({ storage: null, root, doc: fakeDoc(), matchMedia: fakeMedia(true).matchMedia });
    assert.equal(ctl.resolved, "dark");
    assert.equal(ctl.setPreference("light").persisted, false);
    assert.equal(root.attrs["data-theme"], "light");
  });

  it("rejects invalid preferences without changing anything", () => {
    const { ctl, root, st } = make();
    assert.throws(() => ctl.setPreference("auto"), RangeError);
    assert.equal(ctl.preference, "system");
    assert.equal(root.attrs["data-theme-pref"], "system");
    assert.deepEqual(st.writes, []);
  });

  it("no matchMedia: system resolves to light and nothing crashes", () => {
    const root = fakeRoot();
    const ctl = createThemeController({ storage: spyStorage(), root, doc: fakeDoc(), matchMedia: undefined });
    assert.equal(ctl.resolved, "light");
    assert.doesNotThrow(() => ctl.destroy());
  });

  it("supports older browsers (addListener/removeListener)", () => {
    const { media, root, ctl } = make({ legacyMq: true });
    assert.equal(media.listeners.size, 1);
    media.set(true);
    assert.equal(root.attrs["data-theme"], "dark");
    ctl.destroy();
    assert.equal(media.listeners.size, 0);
  });

  it("destroy stops following the OS", () => {
    const { media, ctl, events } = make();
    ctl.destroy();
    assert.equal(media.listeners.size, 0);
    media.set(true);
    assert.equal(events.length, 1);
  });

  it("missing <meta name=theme-color> is fine", () => {
    const root = fakeRoot();
    assert.doesNotThrow(() => createThemeController({ storage: spyStorage(), root, doc: { querySelector: () => null }, matchMedia: fakeMedia().matchMedia }));
  });
});
