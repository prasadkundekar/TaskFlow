/* TaskFlow no-flash theme initialisation.
 *
 * A tiny CLASSIC script (not a module, not async/defer) loaded in <head>
 * BEFORE the stylesheets, so it runs before the browser's first paint and the
 * page never flashes the wrong theme. It only sets two attributes on <html>:
 *   data-theme       "light" | "dark"            the theme to render
 *   data-theme-pref  "light" | "dark" | "system" what the user chose
 *
 * It must stay behaviourally identical to readPreference()/resolveTheme() in
 * assets/js/ui/theme.js; tests/js/theme-init.test.js checks every combination.
 * Storage key: "taskflow:theme" (legacy "dark-mode" = "enabled" still honoured).
 * Never throws: blocked storage or a missing matchMedia falls back to the OS.
 */
(function () {
  try {
    var pref = "system";
    try {
      var stored = window.localStorage.getItem("taskflow:theme");
      if (stored === "light" || stored === "dark" || stored === "system") pref = stored;
      else if (window.localStorage.getItem("dark-mode") === "enabled") pref = "dark";
    } catch (e) {
      /* storage blocked: follow the OS */
    }
    var osDark = false;
    try {
      osDark = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    } catch (e) {
      /* no matchMedia */
    }
    var dark = pref === "dark" || (pref === "system" && osDark);
    var root = document.documentElement;
    root.setAttribute("data-theme", dark ? "dark" : "light");
    root.setAttribute("data-theme-pref", pref);
  } catch (e) {
    /* leave the CSS prefers-color-scheme fallback in charge */
  }
})();
