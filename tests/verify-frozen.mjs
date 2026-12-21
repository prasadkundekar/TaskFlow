// Guard for Phase 2: the Phase 1 data layer and its 44 unit tests must stay
// byte-identical. Compares against the baseline captured at the end of Phase 1.
// Run: npm run verify:frozen   (writes nothing; exits 1 on any difference)

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseline = JSON.parse(readFileSync(path.join(root, "tests/frozen-baseline.json"), "utf8"));

const sha = (rel) => createHash("sha256").update(readFileSync(path.join(root, rel))).digest("hex");
const list = (dir, ext) => readdirSync(path.join(root, dir)).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`);

const current = {};
for (const f of [...list("assets/js/core", ".js"), ...list("tests/js", ".js")]) current[f] = sha(f);

const problems = [];
for (const [f, h] of Object.entries(baseline.files)) {
  if (!(f in current)) problems.push(`MISSING   ${f}`);
  else if (current[f] !== h) problems.push(`CHANGED   ${f}`);
}
// New files in core/ and new unit tests are allowed; they are not frozen.
if (problems.length) {
  console.error(`Frozen Phase 1 files violated:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(`OK: ${Object.keys(baseline.files).length} frozen files unchanged.`);
