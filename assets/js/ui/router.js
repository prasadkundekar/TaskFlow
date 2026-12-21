// Hash router. Routes are fixed; the hash is the only state it owns.
// parseHash() is pure so it can be unit-tested without a browser.

export const ROUTES = Object.freeze([
  { id: "dashboard", hash: "#/dashboard", title: "Dashboard", icon: "layout-dashboard" },
  { id: "my-day", hash: "#/my-day", title: "My Day", icon: "clock" },
  { id: "upcoming", hash: "#/upcoming", title: "Upcoming", icon: "calendar" },
  { id: "all", hash: "#/all", title: "All Tasks", icon: "list-checks" },
  { id: "completed", hash: "#/completed", title: "Completed", icon: "check-circle" },
]);

/** The landing view. (The Dashboard is one click away; All Tasks stays the landing page.) */
export const DEFAULT_ROUTE = "all";

export const routeById = (id) => ROUTES.find((r) => r.id === id) ?? null;

/**
 * @returns {{kind:"route", id:string} | {kind:"default"} | {kind:"unknown"} | {kind:"anchor"}}
 *   default  empty hash ("", "#", "#/")            -> use the default route
 *   unknown  "#/something-else"                    -> redirect to the default route
 *   anchor   "#main" etc. (not a route at all)     -> leave alone (skip links, in-page anchors)
 */
export function parseHash(hash) {
  const h = String(hash ?? "");
  if (h === "" || h === "#" || h === "#/") return { kind: "default" };
  if (!h.startsWith("#/")) return { kind: "anchor" };
  const id = h.slice(2).split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();
  return routeById(id) ? { kind: "route", id } : { kind: "unknown" };
}

/**
 * @param {{win?: Window, onRoute: (route: object, info: {initial: boolean, redirected: boolean}) => void}} opts
 */
export function createRouter({ win = window, onRoute }) {
  let current = null;
  let started = false;

  function resolve(initial) {
    const parsed = parseHash(win.location.hash);
    if (parsed.kind === "anchor") return;
    let route;
    let redirected = false;
    if (parsed.kind === "route") route = routeById(parsed.id);
    else {
      route = routeById(DEFAULT_ROUTE);
      redirected = true;
      // replaceState: a bad/empty hash must not leave a dead entry in history
      win.history.replaceState(null, "", route.hash);
    }
    current = route;
    onRoute(route, { initial, redirected });
  }
  const onHashChange = () => resolve(false);

  return {
    start() {
      if (started) return;
      started = true;
      win.addEventListener("hashchange", onHashChange);
      resolve(true);
    },
    navigate(id) {
      const route = routeById(id);
      if (!route) throw new RangeError(`Unknown route "${id}"`);
      if (win.location.hash === route.hash) return;
      win.location.hash = route.hash;
    },
    get current() {
      return current;
    },
    destroy() {
      win.removeEventListener("hashchange", onHashChange);
      started = false;
    },
  };
}
