// Application shell behaviour: which view is visible, the active nav link,
// page title, badge counts and the sidebar collapse toggle. No task logic.

import { UI_KEY, readUiPrefs, writeUiPrefs } from "./ui-prefs.js";

export { UI_KEY };

/**
 * @param {{storage?: Storage|null, doc?: Document}} opts
 */
export function createShell({ storage = null, doc = document } = {}) {
  const $ = (id) => doc.getElementById(id);
  const app = $("app");
  const toggle = $("sidebarToggle");
  const title = $("page-title");

  function applySidebar(state) {
    app.dataset.sidebar = state;
    if (toggle) {
      const collapsed = state === "collapsed";
      toggle.setAttribute("aria-expanded", String(!collapsed));
      toggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    }
  }
  applySidebar(readUiPrefs(storage).sidebar);
  toggle?.addEventListener("click", () => {
    const next = app.dataset.sidebar === "collapsed" ? "expanded" : "collapsed";
    applySidebar(next);
    writeUiPrefs(storage, { sidebar: next });
  });

  return {
    /** Show `route`'s view, mark its nav links, update titles. `focus` moves focus to the heading. */
    setRoute(route, { focus = false } = {}) {
      for (const section of doc.querySelectorAll("[data-view]")) section.hidden = section.dataset.view !== route.id;
      for (const link of doc.querySelectorAll("[data-route]")) {
        if (link.dataset.route === route.id) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
      title.textContent = route.title;
      doc.title = `${route.title} · TaskFlow`;
      if (focus) title.focus({ preventScroll: true });
    },

    /** counts: {myDay, upcoming, all, completed}. Zero hides the badge. */
    setCounts(counts) {
      for (const badge of doc.querySelectorAll("[data-count]")) {
        const n = counts[badge.dataset.count];
        badge.textContent = String(n ?? "");
        badge.hidden = !n;
      }
    },
  };
}
