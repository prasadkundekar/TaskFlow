// Static checks that the shell markup, router and scripts agree.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ROUTES } from "../../assets/js/ui/router.js";
import { formatDueDate } from "../../assets/js/ui/task-item.js";
import { ICON_NAMES } from "../../assets/js/ui/icon.js";
import { read } from "../support/css-tokens.js";

const PHP = read("index.php");
const ids = new Set([...PHP.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
// ids the PHP builds from templates: $dialog('box', 'titleId', 'Title', 'msgId', 'cancelId', '<button ... id="x">')
for (const m of PHP.matchAll(/<\?= \$dialog\('([^']+)', '([^']+)', '[^']*', '([^']+)', '([^']+)',\s*'([^\n]*)'\) \?>/g)) {
  [m[1], m[2], m[3], m[4]].forEach((id) => ids.add(id));
  for (const b of m[5].matchAll(/\bid="([^"]+)"/g)) ids.add(b[1]);
}
for (const v of ["light", "dark", "system"]) ids.add(`theme-${v}`);

describe("index.php shell", () => {
  it("PHP routes equal router.js ROUTES (id, title, icon)", () => {
    const rows = [...PHP.matchAll(/\['id' => '([^']+)', 'title' => '([^']+)', 'icon' => '([^']+)'/g)].map((m) => ({ id: m[1], title: m[2], icon: m[3] }));
    assert.deepEqual(rows, ROUTES.map(({ id, title, icon }) => ({ id, title, icon })));
    for (const r of rows) assert.ok(ICON_NAMES.includes(r.icon), r.icon);
  });

  it("every element id app.js, modal.js and shell.js look up exists in the markup", () => {
    const wanted = new Set();
    for (const f of ["assets/js/app.js", "assets/js/ui/modal.js", "assets/js/ui/shell.js"]) {
      for (const m of read(f).matchAll(/(?:\$|getElementById)\(\s*"([^"$]+)"\s*\)/g)) wanted.add(m[1]);
    }
    for (const m of read("assets/js/ui/modal.js").matchAll(/(?:box|msg|yes|no|cancel): "([\w-]+)"/g)) wanted.add(m[1]);
    assert.ok(wanted.size > 25);
    const missing = [...wanted].filter((id) => !ids.has(id));
    assert.deepEqual(missing, []);
  });

  it("no third-party or legacy dependencies remain", () => {
    assert.doesNotMatch(PHP, /https?:\/\/(?!www\.w3\.org)/i, "external URL");
    assert.doesNotMatch(PHP, /bootstrap|font-awesome|animate\.css|ionicons|typed\.js|flatpickr|<marquee|style\.css|scroll\.js/i);
  });

  it("has landmarks, a skip link, one h1 and labelled navs", () => {
    assert.match(PHP, /<main id="main"/);
    assert.match(PHP, /class="skip-link" href="#main"/);
    assert.equal((PHP.match(/<h1\b/g) ?? []).length, 1);
    assert.match(PHP, /aria-label="Primary"/);
    assert.match(PHP, /aria-label="Primary mobile"/);
  });

  it("dialogs are modal, labelled, and start hidden", () => {
    for (const id of ["custom-confirm", "duplicate-task", "custom-confirm-all"]) assert.ok(ids.has(id), id);
    assert.match(PHP, /role="dialog" aria-modal="true" aria-labelledby/);
    assert.match(PHP, /class="dialog-backdrop" hidden/);
  });
});

describe("formatDueDate", () => {
  it("formats from date parts (no UTC shift) and passes junk through", () => {
    assert.equal(formatDueDate("2026-12-08", "en-US"), "Dec 8, 2026");
    assert.equal(formatDueDate("2027-01-01", "en-US"), "Jan 1, 2027");
    assert.equal(formatDueDate("garbage", "en-US"), "garbage");
    assert.equal(formatDueDate(null, "en-US"), "");
  });
});
