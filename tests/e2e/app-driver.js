// Page object: the ONLY place that knows how the UI is built.
// Tests talk to this interface; when the UI is redesigned (Phase 2, Stage 3+)
// only this file changes, so the behavioural assertions stay identical.
// Current implementation: Stage 3 shell (sidebar + top bar, All Tasks view).

import fs from "node:fs/promises";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class AppDriver {
  constructor(session, page) {
    this.session = session;
    this.page = page;
  }

  static async open(session, { path = "/index.php" } = {}) {
    const page = await session.context.newPage();
    const d = new AppDriver(session, page);
    // Lets a test make this tab deliberately blind to other tabs (see freezeSync).
    await page.addInitScript(() => {
      const SYNC = new Set(["storage", "focus", "visibilitychange", "pageshow"]);
      for (const target of [window, document]) {
        const add = target.addEventListener.bind(target);
        target.addEventListener = (type, fn, opts) =>
          SYNC.has(type) && typeof fn === "function"
            ? add(type, function (e) { if (!window.__tfFrozen) return fn.call(this, e); }, opts)
            : add(type, fn, opts);
      }
    });
    await d.goto(path);
    return d;
  }

  async goto(path = "/index.php") {
    await this.page.goto(this.session.baseUrl + path);
    await this.ready();
  }
  async ready() {
    await this.page.waitForSelector("body[data-ready='true']", { timeout: 8000 });
  }
  async reload() {
    await this.page.reload();
    await this.ready();
  }

  // ---- reading the UI -------------------------------------------------------
  card(title) {
    return this.page.locator("#taskList li", {
      has: this.page.locator(".task-title", { hasText: new RegExp(`^${esc(title)}$`) }),
    });
  }
  titles() {
    return this.page.$$eval("#taskList li .task-title", (n) => n.map((x) => x.textContent));
  }
  /** Flattened text in the Phase 1 wording, so behavioural assertions stay unchanged. */
  async cardText(title) {
    return this.card(title).evaluate((li) => {
      const f = (n) => li.querySelector(`[data-field="${n}"]`);
      const due = f("due");
      const parts = [li.querySelector(".task-title").textContent];
      if (f("description")) parts.push(`Description: ${f("description").textContent}`);
      parts.push(f("created")?.textContent ?? "");
      parts.push(`Due Date: ${due?.dataset.due || "none"}${due?.dataset.state === "overdue" ? " (overdue)" : ""}`);
      parts.push(li.querySelector(".chip")?.textContent ?? "");
      return parts.join(" ").replace(/\s+/g, " ").trim();
    });
  }
  isCompleted(title) {
    return this.card(title).locator('input[type="checkbox"]').isChecked();
  }
  async toast() {
    return this.page.evaluate(() => {
      const t = (id) => {
        const e = document.getElementById(id);
        return e && e.style.display !== "none" ? e.textContent : "";
      };
      return { success: t("lblsuccess"), error: t("lblerror") };
    });
  }
  /** Wait until a toast matching `re` is visible; returns its text. */
  async waitForToast(re, kind = "any") {
    const handle = await this.page.waitForFunction(
      ({ src, kind }) => {
        const re = new RegExp(src, "i");
        for (const [k, id] of [["success", "lblsuccess"], ["error", "lblerror"]]) {
          if (kind !== "any" && kind !== k) continue;
          const e = document.getElementById(id);
          if (e && e.style.display !== "none" && re.test(e.textContent)) return e.textContent;
        }
        return false;
      },
      { src: re.source, kind },
      { timeout: 6000 }
    );
    return handle.jsonValue();
  }
  duplicateDialogVisible() {
    return this.page.isVisible("#duplicate-task");
  }
  dismissDuplicateDialog() {
    return this.page.click("#duplicate-ok");
  }
  tasksPanelVisible() {
    return this.page.isVisible("#taskActions");
  }

  // ---- form -----------------------------------------------------------------
  async fillForm({ title, description, priority, due }) {
    if (title !== undefined) await this.page.fill("#item", title);
    if (description !== undefined) await this.page.fill("#description", description);
    if (priority) await this.page.selectOption("#priority", priority);
    if (due !== undefined) await this.page.fill("#dueDate", due);
  }
  async addTask(fields) {
    await this.fillForm({ description: "", ...fields });
    await this.page.click("#submitBtn");
    await this.idle();
  }
  async startEdit(title) {
    await this.card(title).locator('button[data-action="edit"]').click();
  }
  async formValues() {
    const p = this.page;
    return {
      title: await p.inputValue("#item"),
      description: await p.inputValue("#description"),
      priority: await p.inputValue("#priority"),
      due: await p.inputValue("#dueDate"),
    };
  }
  async saveEdit(fields) {
    await this.fillForm(fields);
    await this.page.click("#editTask");
    await this.idle();
  }
  isEditing() {
    return this.page.isVisible("#editTask");
  }
  cancelEditWithEscape() {
    return this.page.press("#item", "Escape");
  }

  // ---- task actions ---------------------------------------------------------
  async toggleComplete(title) {
    await this.card(title).locator('input[type="checkbox"]').click();
    await this.idle();
  }
  async deleteTask(title, { confirm = true } = {}) {
    await this.card(title).locator('button[data-action="delete"]').click();
    await this.page.click(confirm ? "#confirm-yes" : "#confirm-no");
    await this.idle();
  }
  async clearAll({ confirm = true } = {}) {
    await this.page.click("#clearAllTasks");
    await this.page.click(confirm ? "#confirm-yes-all" : "#confirm-no-all");
    await this.idle();
  }
  /** mode: dueAsc | dueDesc | priorityDesc | priorityAsc */
  async sortBy(mode) {
    await this.page.selectOption("#sortSelect", mode);
    await this.idle();
  }
  /** Focus the sort control without choosing anything. */
  openSortControl() {
    return this.page.focus("#sortSelect");
  }
  search(term) {
    return this.page.fill("#searchBar", term);
  }

  // ---- theme ----------------------------------------------------------------
  /** Flip between explicit light and dark (the old switch had only two states). */
  async toggleTheme() {
    await this.page.click(`label[for="theme-${(await this.isDark()) ? "light" : "dark"}"]`);
  }
  async setTheme(value) {
    await this.page.click(`label[for="theme-${value}"]`);
  }
  isDark() {
    return this.page.evaluate(() => document.documentElement.dataset.theme === "dark");
  }

  // ---- task views (My Day / Upcoming / Completed) ---------------------------
  viewCard(view, title) {
    return this.page.locator(`#body-${view} li`, { has: this.page.locator(".task-title", { hasText: new RegExp(`^${esc(title)}$`) }) });
  }
  viewTitles(view) {
    return this.page.$$eval(`#body-${view} li .task-title`, (n) => n.map((x) => x.textContent));
  }
  /** [{key, label, count, titles}] for every group heading in a view. */
  viewGroups(view) {
    return this.page.$$eval(`#body-${view} .group`, (gs) =>
      gs.map((g) => ({
        key: g.dataset.group,
        label: g.querySelector(".group__head span").textContent,
        count: Number(g.querySelector(".group__count").textContent),
        titles: [...g.querySelectorAll(".task-title")].map((x) => x.textContent),
      }))
    );
  }
  viewSummary(view) {
    return this.page.textContent(`#summary-${view}`).then((t) => t.trim());
  }
  /** Empty-state kind shown in a view (no-tasks | view-empty | no-match) or null. */
  viewEmpty(view) {
    return this.page.$eval(`#body-${view}`, (b) => b.querySelector("[data-empty]")?.dataset.empty ?? null);
  }
  /** Sidebar badge as a number (0 when hidden). */
  async badge(name) {
    return this.page.$eval(`.sidebar [data-count="${name}"]`, (b) => (b.hidden ? 0 : Number(b.textContent)));
  }
  chips(view, title) {
    return this.viewCard(view, title).locator(".chip").allTextContents();
  }

  // ---- multi-tab helpers ------------------------------------------------------
  /** Make THIS tab stale on purpose: swallow `storage`, focus and visibility events so it keeps its old copy. */
  freezeSync() {
    return this.page.evaluate(() => (window.__tfFrozen = true));
  }
  resumeSync() {
    return this.page.evaluate(() => (window.__tfFrozen = false));
  }
  /** Poll until the All Tasks list shows exactly these titles (in any order unless `ordered`). */
  async expectTitles(expected, { ordered = false, timeout = 3000 } = {}) {
    const want = ordered ? expected : [...expected].sort();
    await this.page.waitForFunction(
      ([w, ord]) => {
        const got = [...document.querySelectorAll("#taskList li .task-title")].map((n) => n.textContent);
        return JSON.stringify(ord ? got : got.sort()) === JSON.stringify(w);
      },
      [want, ordered],
      { timeout }
    ).catch(async () => {
      throw new Error(`titles never became ${JSON.stringify(want)}; got ${JSON.stringify(await this.titles())}`);
    });
  }
  async storedTitles() {
    return ((await this.v2())?.tasks ?? []).map((x) => x.title).sort();
  }

  // ---- undo, focus, toasts ----------------------------------------------------
  undoButton() {
    return this.page.locator("#lblsuccess [data-toast-action]");
  }
  async undo() {
    await this.undoButton().click();
    await this.idle();
  }
  /** What has keyboard focus, in terms a test can read: {tag, action, id, name, inDialog}. */
  focused() {
    return this.page.evaluate(() => {
      const a = document.activeElement;
      return {
        tag: a.tagName.toLowerCase(),
        action: a.dataset?.action ?? null,
        id: a.id || null,
        name: a.getAttribute("aria-label") || a.textContent.trim().slice(0, 40),
        taskId: a.closest("li[data-id]")?.dataset.id ?? null,
        inDialog: !!a.closest(".dialog"),
      };
    });
  }
  /** Keyboard-only: focus the control `selector` inside the task titled `title`. */
  async focusTaskControl(title, selector) {
    await this.card(title).locator(selector).focus();
  }
  /** Problems the browser reported (console errors/warnings, failed or 4xx/5xx requests). */
  problems() {
    return [...this.session.problems];
  }

  // ---- dashboard --------------------------------------------------------------
  /** {total, completed, pending, overdue} as numbers shown on the summary cards. */
  dashStats() {
    return this.page.evaluate(() =>
      Object.fromEntries([...document.querySelectorAll("#body-dashboard [data-stat]")].map((c) => [c.dataset.stat, Number(c.querySelector(".stat__value").textContent)]))
    );
  }
  dashStatNote(key) {
    return this.page.textContent(`#body-dashboard [data-stat="${key}"] .stat__note`);
  }
  /** The 7 chart columns: [{date, count, label}]. */
  dashChart() {
    return this.page.evaluate(() =>
      [...document.querySelectorAll('#body-dashboard [data-chart="weekly"] [data-date]')].map((g) => ({
        date: g.dataset.date,
        count: Number(g.dataset.value),
        label: g.querySelector(".chart__label").textContent,
        barHeight: g.querySelector(".chart__bar") ? Number(g.querySelector(".chart__bar").getAttribute("height")) : 0,
      }))
    );
  }
  /** The chart's text-table twin, as [[day, count]]. */
  dashChartTable() {
    return this.page.evaluate(() => [...document.querySelectorAll('#body-dashboard [data-chart-table="weekly"] tbody tr')].map((r) => [...r.cells].map((c) => c.textContent)));
  }
  /** kind: "priority" | "status". Rows as [{key, count, text, label}]. */
  dashRows(kind) {
    return this.page.evaluate((k) =>
      [...document.querySelectorAll(`#body-dashboard [data-bars="${k}"] [data-row]`)].map((r) => ({
        key: r.dataset.row, count: Number(r.dataset.value), label: r.querySelector(".bars__label").textContent, text: r.querySelector(".bars__count").textContent,
      })), kind);
  }
  /** kind: "completed" | "updated". [{id, title, meta}] */
  dashActivity(kind) {
    return this.page.evaluate((k) =>
      [...document.querySelectorAll(`#body-dashboard [data-activity="${k}"] li`)].map((li) => ({
        id: li.dataset.id, title: li.querySelector(".activity__title").textContent, meta: li.querySelector(".activity__meta").textContent,
      })), kind);
  }
  /** Text of an element with data-role (headline, trend) or the welcome heading. */
  dashText(role) {
    return this.page.textContent(`#body-dashboard [data-role="${role}"]`);
  }
  dashEmptyNotes() {
    return this.page.evaluate(() => [...document.querySelectorAll("#body-dashboard [data-empty]")].map((n) => n.dataset.empty));
  }
  dashQuickAction(label) {
    return this.page.locator('#body-dashboard nav[aria-label="Quick actions"]').getByText(label, { exact: true });
  }

  // ---- navigation -----------------------------------------------------------
  hash() {
    return this.page.evaluate(() => location.hash);
  }
  async navigate(route) {
    await this.page.click(`[data-route="${route}"]:visible`);
    await this.page.waitForFunction((r) => location.hash === `#/${r}` && document.querySelector("[aria-current='page']")?.dataset.route === r, route);
  }

  // ---- import / export ------------------------------------------------------
  async exportJson() {
    const [dl] = await Promise.all([this.page.waitForEvent("download"), this.page.click("#exportBtn")]);
    const text = await fs.readFile(await dl.path(), "utf8");
    return { filename: dl.suggestedFilename(), text, json: JSON.parse(text) };
  }
  importFile(name, content) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content);
    return this.page.setInputFiles("#importFile", { name, mimeType: "application/json", buffer });
  }

  // ---- storage (UI-independent) ---------------------------------------------
  getItem(key) {
    return this.page.evaluate((k) => localStorage.getItem(k), key);
  }
  async v2() {
    const raw = await this.getItem("taskflow:v2");
    return raw === null ? null : JSON.parse(raw);
  }
  keys() {
    return this.page.evaluate(() => Object.keys(localStorage).sort());
  }
  writes() {
    return this.page.evaluate(() => window.__writes);
  }
  /** Wait until the app has finished saving the change that was just made (saves go through a cross-tab lock). */
  idle() {
    return this.page.waitForFunction(() => document.body.dataset.busy !== "true", null, { timeout: 5000 });
  }
  /** Seconds-level settle for assertions that something did NOT happen. */
  settle(ms = 300) {
    return this.page.waitForTimeout(ms);
  }
}
