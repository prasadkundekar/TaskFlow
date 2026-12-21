// Informational baseline: runs axe-core against the CURRENT UI and reports the
// violations. It does not gate (Phase 1 UI was never designed for a11y); Stage 7
// turns this into a gate that must report zero violations on the redesign.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const axeSource = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

describe("axe-core baseline (informational)", () => {
  for (const theme of ["light", "dark"]) {
    it(`scans the current UI in ${theme} mode`, async (t) => {
      const storage = { "taskflow:theme": theme, "taskflow:v2": v2Raw([mkTask({ id: "1", title: "Sample task", description: "details", priority: "High" })]) };
      const d = await app(t, { storage });
      await d.page.addScriptTag({ content: axeSource });
      const res = await d.page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
      assert.ok(Array.isArray(res.violations), "axe ran");
      const summary = res.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length})`).join("; ") || "none";
      t.diagnostic(`axe ${theme}: ${res.violations.length} violation type(s): ${summary}`);
    });
  }
});
