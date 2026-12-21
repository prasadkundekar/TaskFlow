// Test helper: proves code under test never reads the system clock.
// While a guarded function runs, `new Date()` (no args), `Date.now()` and
// `Date()` throw. `new Date(value)`, `Date.parse`, `Date.UTC` still work.
// The guard is active only for the synchronous duration of the call, so the
// test runner's own timing is unaffected.

const RealDate = globalThis.Date;

class ClockTrap extends RealDate {
  constructor(...args) {
    if (args.length === 0) throw new Error("system clock read: new Date()");
    super(...args);
  }
  static now() {
    throw new Error("system clock read: Date.now()");
  }
}

export function noClock(fn) {
  globalThis.Date = ClockTrap;
  try {
    return fn();
  } finally {
    globalThis.Date = RealDate;
  }
}

/** Wrap every exported function of a module so it runs under the clock trap. */
export function guarded(mod) {
  return Object.fromEntries(
    Object.entries(mod).map(([k, v]) => [k, typeof v === "function" ? (...args) => noClock(() => v(...args)) : v])
  );
}

/** Recursively freeze so any accidental mutation throws (ES modules are strict). */
export function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
