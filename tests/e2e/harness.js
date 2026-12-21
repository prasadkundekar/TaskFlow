// Browser test harness: PHP dev server + Chromium + isolated sessions.
// Every test gets a fresh browser context (fresh localStorage), a fixed clock
// and the Asia/Calcutta timezone (the zone that exposed the Phase 1 date bug).
// Third-party hosts are blocked so tests never depend on CDNs.

import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** 2026-12-07 15:20 in Asia/Calcutta. Local "today" is therefore 2026-12-07. */
export const FIXED_NOW = new Date("2026-12-07T09:50:00Z");
export const DATES = { past: "2026-12-01", yesterday: "2026-12-06", today: "2026-12-07", tomorrow: "2026-12-08", future: "2099-01-01" };

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

async function waitForServer(url, php) {
  for (let i = 0; i < 100; i++) {
    if (php.exitCode !== null) throw new Error("php -S exited early");
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("PHP server did not start");
}

export async function createHarness() {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const php = spawn("php", ["-S", `127.0.0.1:${port}`, "-t", ROOT], { stdio: "ignore" });
  await waitForServer(`${baseUrl}/index.php`, php);
  const browser = await chromium.launch();

  return {
    baseUrl,
    /**
     * @param {{storage?: Record<string,string>, now?: Date, colorScheme?: 'dark'|'light', reducedMotion?: 'reduce'|'no-preference',
     *          trackWrites?: boolean, failWritesFor?: string, timezoneId?: string, touch?: boolean, viewport?: {width:number,height:number}}} opts
     */
    async session(opts = {}) {
      const context = await browser.newContext({
        timezoneId: opts.timezoneId ?? "Asia/Calcutta",
        locale: "en-IN",
        acceptDownloads: true,
        colorScheme: opts.colorScheme ?? "light",
        reducedMotion: opts.reducedMotion ?? "no-preference",
        viewport: opts.viewport ?? { width: 1280, height: 900 },
        // touch: a phone-like pointer (CSS `pointer: coarse`), so 44px touch targets apply.
        hasTouch: opts.touch ?? false,
        isMobile: opts.touch ?? false,
      });
      await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
      await context.clock.setFixedTime(opts.now ?? FIXED_NOW);

      // Seed localStorage from a neutral same-origin URL so seeding never
      // appears in the write log and never touches app code.
      const seedPage = await context.newPage();
      await seedPage.goto(`${baseUrl}/LICENSE`);
      await seedPage.evaluate((entries) => {
        localStorage.clear();
        for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
      }, opts.storage ?? {});
      await seedPage.close();

      // Installed after seeding: applies to every later navigation.
      await context.addInitScript(
        ({ track, failFor }) => {
          window.__writes = [];
          const set = Storage.prototype.setItem;
          const remove = Storage.prototype.removeItem;
          const clear = Storage.prototype.clear;
          Storage.prototype.setItem = function (k, v) {
            if (failFor && new RegExp(failFor).test(k)) throw new DOMException("quota", "QuotaExceededError");
            if (track) window.__writes.push({ op: "set", key: k });
            return set.call(this, k, v);
          };
          Storage.prototype.removeItem = function (k) {
            if (track) window.__writes.push({ op: "remove", key: k });
            return remove.call(this, k);
          };
          Storage.prototype.clear = function () {
            if (track) window.__writes.push({ op: "clear" });
            return clear.call(this);
          };
        },
        { track: opts.trackWrites ?? false, failFor: opts.failWritesFor ?? null }
      );

      const pageErrors = [];
      // Everything the browser itself complains about: console errors/warnings, failed or 4xx/5xx requests.
      const problems = [];
      context.on("page", (p) => {
        // The app's CSP (correctly) blocks inline <script>, which is how test tooling like axe-core is
        // normally injected. Run injected source through the debugger protocol instead (Runtime.evaluate is
        // not subject to page CSP), so the policy stays fully enforced for the page under test.
        const addScriptTag = p.addScriptTag.bind(p);
        p.addScriptTag = (o) => (o && typeof o.content === "string" ? p.evaluate(o.content).then(() => undefined) : addScriptTag(o));
        p.on("pageerror", (e) => pageErrors.push(e.message));
        p.on("console", (m) => ["error", "warning"].includes(m.type()) && problems.push(`console ${m.type()}: ${m.text()}`));
        p.on("requestfailed", (r) => problems.push(`request failed: ${r.url()} ${r.failure()?.errorText}`));
        p.on("response", (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()}: ${r.url()}`));
      });
      return { context, baseUrl, pageErrors, problems, close: () => context.close() };
    },
    async close() {
      await browser.close();
      php.kill();
    },
  };
}
