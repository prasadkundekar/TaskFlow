import assert from "node:assert/strict";
import { after } from "node:test";
import { AppDriver } from "./app-driver.js";
import { createHarness } from "./harness.js";

/** Call once per test file: starts server+browser, returns an `app()` factory. */
export async function setup() {
  const harness = await createHarness();
  after(() => harness.close());

  /** Open the app in a fresh isolated session. Fails the test on uncaught page errors. */
  async function app(t, opts = {}) {
    const session = await harness.session(opts);
    t.after(async () => {
      const errors = [...session.pageErrors];
      await session.close();
      assert.deepEqual(errors, [], "uncaught page errors");
    });
    return AppDriver.open(session);
  }
  return { harness, app };
}
