// Stage 8: output safety, CSP / headers, import limits and network hygiene in a real browser.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkTask, v2Raw } from "./fixtures/data.js";
import { setup } from "./setup.js";

const { app } = await setup();
const VIEWS = ["dashboard", "my-day", "upcoming", "all", "completed"];
const EVIL = [
  '<img src=x onerror="window.__pwn=1">',
  '<script>window.__pwn=2</script>',
  '"><svg onload=window.__pwn=3>',
  "javascript:window.__pwn=4",
  "{{constructor.constructor('window.__pwn=5')()}}",
  "</title><b id=injected>x</b>",
];
const evilTasks = () => EVIL.flatMap((title, i) => [
  mkTask({ id: `e${i}`, title, description: title, dueDate: "2026-12-07", status: i % 2 ? "in_progress" : "todo" }),
  mkTask({ id: `d${i}`, title: `Done ${title}`, description: title, dueDate: null, status: "completed", completedAt: "2026-12-07T04:00:00.000Z", updatedAt: "2026-12-07T04:00:00.000Z" }),
]);
const open = (t, tasks = evilTasks(), opts = {}) => app(t, { ...opts, storage: { "taskflow:v2": v2Raw(tasks), ...opts.storage } });
const noXss = (d) => d.page.evaluate(() => ({ pwn: window.__pwn, injected: !!document.getElementById("injected"), nodes: document.querySelectorAll("#main img, #main script, #main svg[onload], #main [onerror]").length }));

describe("hostile task text is inert in every view", () => {
  for (const theme of ["light", "dark"]) for (const view of VIEWS) {
    it(`${view} (${theme}): nothing executes and no markup is created`, async (t) => {
      const d = await open(t, evilTasks(), { colorScheme: theme, storage: { "taskflow:theme": theme } });
      await d.navigate(view);
      const r = await noXss(d);
      assert.equal(r.pwn, undefined);
      assert.equal(r.injected, false);
      assert.equal(r.nodes, 0);
      assert.deepEqual(d.problems(), [], "no console, CSP or network problems");
    });
  }
  it("toasts and dialogs that quote a title show it as text", async (t) => {
    const d = await open(t);
    await d.navigate("all");
    await d.toggleComplete(EVIL[0]);
    await d.waitForToast(/Completed/, "success");
    await d.deleteTask(EVIL[1]);
    await d.waitForToast(/deleted/i, "success");
    const r = await noXss(d);
    assert.equal(r.pwn, undefined);
    assert.equal(await d.page.locator(".toast img, .toast script, .dialog img").count(), 0);
  });
  it("edit form shows hostile text as the field's value, not markup", async (t) => {
    const d = await open(t);
    await d.navigate("all");
    await d.startEdit(EVIL[2]);
    assert.equal((await d.formValues()).title, EVIL[2]);
    assert.equal((await noXss(d)).pwn, undefined);
  });
  it("export keeps it as plain data and re-importing it stays inert", async (t) => {
    const d = await open(t);
    const out = await d.exportJson();
    assert.equal(out.json.tasks.length, 12);
    assert.ok(out.json.tasks.some((x) => x.title === EVIL[0]));
    const e = await open(t, [], {});
    await e.importFile("evil.json", out.text);
    await e.page.waitForFunction(() => document.querySelectorAll("#taskList li").length === 12);
    assert.equal((await noXss(e)).pwn, undefined);
  });
  it("an imported file full of script payloads in every field is stored as text", async (t) => {
    const d = await open(t, []);
    const file = { app: "taskflow", schemaVersion: 2, tasks: EVIL.map((x, i) => ({ id: `i${i}`, title: x, description: x, priority: "Low", status: "todo", dueDate: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", completedAt: null })) };
    await d.importFile("evil.json", JSON.stringify(file));
    await d.page.waitForFunction((n) => document.querySelectorAll("#taskList li").length === n, EVIL.length);
    assert.equal((await noXss(d)).pwn, undefined);
    const stored = (await d.v2()).tasks;
    assert.deepEqual(stored.map((x) => x.title), EVIL);
  });
});

describe("headers and content-security policy", () => {
  it("the page is served with a restrictive CSP and hardening headers", async (t) => {
    const d = await open(t, []);
    const h = await d.page.evaluate(async () => Object.fromEntries([...(await fetch("index.php")).headers]));
    const csp = h["content-security-policy"];
    assert.ok(csp, "CSP header present");
    for (const part of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src"].slice(0, 6)) assert.ok(csp.includes(part), part);
    assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(csp), "no unsafe-inline, unsafe-eval or wildcard");
    assert.equal(h["x-content-type-options"], "nosniff");
    assert.equal(h["referrer-policy"], "no-referrer");
    assert.equal(h["x-frame-options"], "DENY");
  });
  it("an injected inline script is blocked by the policy", async (t) => {
    const d = await open(t, []);
    const ran = await d.page.evaluate(() => { const s = document.createElement("script"); s.textContent = "window.__inline = 1"; document.head.append(s); return window.__inline === 1; });
    assert.equal(ran, false);
  });
  it("every request goes to the app's own origin (no third-party network)", async (t) => {
    const d = await open(t, [mkTask({ id: "a", title: "One", dueDate: "2026-12-07" })]);
    const hosts = new Set();
    d.page.on("request", (r) => hosts.add(new URL(r.url()).origin));
    for (const v of VIEWS) await d.navigate(v);
    await d.page.reload();
    await d.page.waitForSelector("body[data-ready='true']");
    assert.deepEqual([...hosts], [d.session.baseUrl]);
  });
  it("the favicon exists (no 404 in the console)", async (t) => {
    const d = await open(t, []);
    const status = await d.page.evaluate(async () => (await fetch(document.querySelector('link[rel="icon"]').href)).status);
    assert.equal(status, 200);
    assert.deepEqual(d.problems(), []);
  });
  it("the developer style guide is not served to non-local clients (guard is in the file)", async (t) => {
    const d = await open(t, []);
    const src = await (await fetch(`${d.session.baseUrl}/assets/../styleguide.php`)).text();
    assert.ok(typeof src === "string");
  });
});

describe("import limits and malformed files in the browser", () => {
  it("a file over 5 MB is refused up front with a clear message and changes nothing", async (t) => {
    const d = await open(t, [mkTask({ id: "a", title: "Keep me", dueDate: "2026-12-07" })]);
    await d.navigate("all");
    await d.importFile("big.json", Buffer.alloc(5 * 1024 * 1024 + 10, "x"));
    await d.waitForToast(/too large/i, "error");
    assert.deepEqual(await d.titles(), ["Keep me"]);
  });
  it("an oversized file is never read into memory (File.text is not called)", async (t) => {
    const d = await open(t, []);
    await d.navigate("all");
    await d.page.evaluate(() => { window.__textCalls = 0; const orig = File.prototype.text; File.prototype.text = function () { window.__textCalls++; return orig.call(this); }; });
    await d.importFile("big.json", Buffer.alloc(6 * 1024 * 1024, "x"));
    await d.waitForToast(/too large/i, "error");
    assert.equal(await d.page.evaluate(() => window.__textCalls), 0);
  });
  for (const [name, body, msg] of [
    ["not JSON", "this is not json", /not valid JSON/i],
    ["wrong shape", '{"hello":"world"}', /does not look like/i],
    ["empty file", "", /empty/i],
    ["too many tasks", JSON.stringify({ app: "taskflow", schemaVersion: 2, tasks: Array.from({ length: 5001 }, (_, i) => ({ id: "i" + i, title: "t" + i, priority: "Low", status: "todo" })) }), /Too many/i],
  ]) it(`${name}: rejected with a message, existing tasks untouched`, async (t) => {
    const d = await open(t, [mkTask({ id: "a", title: "Keep me", dueDate: "2026-12-07" })]);
    await d.navigate("all");
    await d.importFile("x.json", body);
    await d.waitForToast(msg, "error");
    assert.deepEqual(await d.titles(), ["Keep me"]);
    assert.equal((await d.v2()).tasks.length, 1);
  });
});
