// Purely cosmetic UI preferences (currently: sidebar collapsed on desktop).
// Stored under its own key so the task data schema (`taskflow:v2`) and the
// theme key are never touched. Reading never writes; failures are swallowed.

export const UI_KEY = "taskflow:ui";
export const SIDEBAR_STATES = Object.freeze(["expanded", "collapsed"]);

export function readUiPrefs(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(UI_KEY) ?? "null");
    const sidebar = SIDEBAR_STATES.includes(parsed?.sidebar) ? parsed.sidebar : "expanded";
    return { sidebar };
  } catch {
    return { sidebar: "expanded" };
  }
}

/** @returns {boolean} whether the value was stored */
export function writeUiPrefs(storage, prefs) {
  try {
    if (!storage) return false;
    const sidebar = SIDEBAR_STATES.includes(prefs?.sidebar) ? prefs.sidebar : "expanded";
    storage.setItem(UI_KEY, JSON.stringify({ sidebar }));
    return true;
  } catch {
    return false;
  }
}
