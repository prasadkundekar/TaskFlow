import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_ROUTE, ROUTES, createRouter, parseHash, routeById } from "../../assets/js/ui/router.js";

function fakeWin(hash = "") {
  const listeners = new Set();
  const win = {
    location: { hash },
    history: { replaced: [], replaceState(_a, _b, url) { win.history.replaced.push(url); win.location.hash = url; } },
    addEventListener: (t, f) => t === "hashchange" && listeners.add(f),
    removeEventListener: (_t, f) => listeners.delete(f),
    listeners,
    go(h) { win.location.hash = h; [...listeners].forEach((f) => f()); },
  };
  return win;
}

describe("parseHash", () => {
  it("recognises every route", () => {
    for (const r of ROUTES) assert.deepEqual(parseHash(r.hash), { kind: "route", id: r.id });
  });
  it("tolerates trailing slash, case and query", () => {
    assert.deepEqual(parseHash("#/ALL/"), { kind: "route", id: "all" });
    assert.deepEqual(parseHash("#/my-day?x=1"), { kind: "route", id: "my-day" });
  });
  it("empty hashes mean default", () => {
    for (const h of ["", "#", "#/", undefined, null]) assert.deepEqual(parseHash(h), { kind: "default" });
  });
  it("unknown routes are flagged; plain anchors are left alone", () => {
    assert.deepEqual(parseHash("#/nope"), { kind: "unknown" });
    assert.deepEqual(parseHash("#/all/extra"), { kind: "unknown" });
    assert.deepEqual(parseHash("#main"), { kind: "anchor" });
  });
  it("the default route exists", () => assert.ok(routeById(DEFAULT_ROUTE)));
});

describe("createRouter", () => {
  const make = (hash) => {
    const win = fakeWin(hash);
    const seen = [];
    const router = createRouter({ win, onRoute: (r, info) => seen.push([r.id, info]) });
    return { win, seen, router };
  };

  it("starts on the hash's route", () => {
    const { router, seen } = make("#/upcoming");
    router.start();
    assert.deepEqual(seen, [["upcoming", { initial: true, redirected: false }]]);
    assert.equal(router.current.id, "upcoming");
  });
  it("empty and bad hashes redirect to the default via replaceState (no history entry)", () => {
    for (const h of ["", "#/bogus"]) {
      const { router, seen, win } = make(h);
      router.start();
      assert.deepEqual(seen, [["all", { initial: true, redirected: true }]]);
      assert.deepEqual(win.history.replaced, ["#/all"]);
    }
  });
  it("follows hashchange and ignores plain anchors", () => {
    const { router, seen, win } = make("#/all");
    router.start();
    win.go("#/completed");
    win.go("#main");
    assert.deepEqual(seen.map((s) => s[0]), ["all", "completed"]);
    assert.equal(seen[1][1].initial, false);
  });
  it("navigate sets the hash; same route is a no-op; unknown throws", () => {
    const { router, win, seen } = make("#/all");
    router.start();
    router.navigate("all");
    assert.equal(seen.length, 1);
    router.navigate("dashboard");
    assert.equal(win.location.hash, "#/dashboard");
    assert.throws(() => router.navigate("x"), RangeError);
  });
  it("start is idempotent and destroy detaches", () => {
    const { router, win } = make("#/all");
    router.start();
    router.start();
    assert.equal(win.listeners.size, 1);
    router.destroy();
    assert.equal(win.listeners.size, 0);
  });
});
