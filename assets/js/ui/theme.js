// Theme: Light, Dark or System.
//
// Preference (what the user chose)  ->  resolved theme (what is rendered)
//   "light"   -> light
//   "dark"    -> dark
//   "system"  -> follows the OS (prefers-color-scheme), live: if the OS
//                switches while the app is open, the page follows.
//
// Storage: the existing key "taskflow:theme".
//   "light" | "dark"  as written by Phase 1 (unchanged)
//   "system"          written when the user explicitly picks System
//   absent / junk     = System, except that the very old "dark-mode" = "enabled"
//                       key is still honoured as "dark" (Phase 1 behaviour)
// Reading never writes. Nothing is stored until the user chooses a theme.
//
// The applied result is two attributes on <html> (the same ones theme-init.js
// sets before first paint):  data-theme="light|dark"  data-theme-pref="...".
// theme-init.js duplicates the read logic; theme-init.test.js proves they agree.

import { KEYS } from "../core/storage.js";

export const THEME_KEY = KEYS.theme; // "taskflow:theme"
export const PREFERENCES = Object.freeze(["light", "dark", "system"]);
export const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Must equal --color-bg in tokens.css (a test enforces it). Used for <meta name="theme-color">. */
export const THEME_COLORS = Object.freeze({ light: "#fbfbfa", dark: "#0f1012" });

/** @returns {"light"|"dark"|"system"|null} */
export function normalizePreference(value) {
  return PREFERENCES.includes(value) ? value : null;
}

function safeGet(storage, key) {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

/** The user's saved preference. Pure read: never writes. */
export function readPreference(storage) {
  const saved = normalizePreference(safeGet(storage, THEME_KEY));
  if (saved) return saved;
  return safeGet(storage, KEYS.oldTheme) === "enabled" ? "dark" : "system";
}

/** @returns {{ok: boolean, error?: unknown}} */
export function writePreference(storage, preference) {
  if (!normalizePreference(preference)) throw new RangeError(`Invalid theme preference ${JSON.stringify(preference)}`);
  try {
    storage.setItem(THEME_KEY, preference);
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** @returns {"light"|"dark"} */
export function resolveTheme(preference, systemPrefersDark) {
  if (preference === "dark") return "dark";
  if (preference === "light") return "light";
  return systemPrefersDark ? "dark" : "light";
}

/**
 * Create the controller. Applies the theme immediately and calls `onChange`
 * once with the initial state, then again whenever the preference or (for
 * System) the OS setting changes.
 *
 * @param {object} deps  all injectable for tests
 * @param {Storage|null} deps.storage
 * @param {HTMLElement} [deps.root]       element that receives the data attributes
 * @param {(q:string)=>MediaQueryList} [deps.matchMedia]
 * @param {Document} [deps.doc]           used only to update <meta name="theme-color">
 * @param {(state:{preference:string, resolved:string})=>void} [deps.onChange]
 */
export function createThemeController({
  storage,
  root = globalThis.document?.documentElement,
  matchMedia = globalThis.matchMedia?.bind(globalThis),
  doc = globalThis.document,
  onChange = () => {},
} = {}) {
  const mq = typeof matchMedia === "function" ? matchMedia(DARK_QUERY) : null;
  let preference = readPreference(storage);
  let resolved = resolveTheme(preference, Boolean(mq?.matches));

  function apply() {
    root.setAttribute("data-theme", resolved);
    root.setAttribute("data-theme-pref", preference);
    const meta = doc?.querySelector?.('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLORS[resolved]);
    onChange({ preference, resolved });
  }

  function onSystemChange() {
    if (preference !== "system") return; // an explicit choice ignores the OS
    const next = resolveTheme("system", Boolean(mq?.matches));
    if (next === resolved) return;
    resolved = next;
    apply();
  }

  if (mq) {
    if (typeof mq.addEventListener === "function") mq.addEventListener("change", onSystemChange);
    else if (typeof mq.addListener === "function") mq.addListener(onSystemChange); // older Safari
  }
  apply();

  return {
    get preference() {
      return preference;
    },
    get resolved() {
      return resolved;
    },
    /**
     * Choose a theme. It is applied for this session even if it cannot be saved
     * (storage full/blocked); `persisted` tells the caller whether it was.
     * @returns {{preference: string, resolved: string, persisted: boolean}}
     */
    setPreference(next) {
      if (!normalizePreference(next)) throw new RangeError(`Invalid theme preference ${JSON.stringify(next)}`);
      const result = storage ? writePreference(storage, next) : { ok: false };
      preference = next;
      resolved = resolveTheme(preference, Boolean(mq?.matches));
      apply();
      return { preference, resolved, persisted: result.ok };
    },
    destroy() {
      if (!mq) return;
      if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", onSystemChange);
      else if (typeof mq.removeListener === "function") mq.removeListener(onSystemChange);
    },
  };
}
