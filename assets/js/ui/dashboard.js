// Renders the Dashboard from the pure dashboard model. DOM only: no storage, no state.
// All task text goes through textContent. Charts are inline SVG / CSS bars drawn
// with design tokens, so light and dark themes work without any chart code.

import { buildDashboardModel, niceTicks } from "../core/dashboard-model.js";
import { icon } from "./icon.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function el(doc, tag, className, text) {
  const n = doc.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}
function svg(doc, tag, attrs = {}, text) {
  const n = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
}

/** "2026-12-08" as a local date, built from parts so no timezone can shift it. */
function localDate(date) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
}
const longDate = (date, locale) => localDate(date).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDate = (date, locale) => localDate(date).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
const dateTime = (iso, locale) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function panel(doc, id, title, iconName, ...children) {
  const section = el(doc, "section", "card dash-panel");
  section.dataset.panel = id;
  section.setAttribute("aria-labelledby", `dash-h-${id}`);
  const h = el(doc, "h2", "dash-panel__title");
  h.id = `dash-h-${id}`;
  h.append(icon(iconName, { doc }), el(doc, "span", "", title));
  section.append(h, ...children);
  return section;
}

// ---- welcome ----------------------------------------------------------------

function welcome(doc, m, locale) {
  const box = el(doc, "section", "dash-welcome");
  box.dataset.panel = "welcome";
  box.setAttribute("aria-labelledby", "dash-h-welcome");
  const h = el(doc, "h2", "dash-welcome__title", "Welcome back");
  h.id = "dash-h-welcome";
  const date = el(doc, "p", "dash-welcome__date");
  const time = el(doc, "time", "", longDate(m.today, locale));
  time.dateTime = m.today;
  date.append(time);
  let line;
  if (!m.hasTasks) line = "You have no tasks yet. Add one to start building your overview.";
  else if (!m.summary.pending) line = "You are all caught up. Every task is complete.";
  else {
    const bits = [];
    if (m.summary.overdue) bits.push(`${m.summary.overdue} overdue`);
    if (m.summary.dueToday) bits.push(`${m.summary.dueToday} due today`);
    line = bits.length ? bits.join(" · ") : `${plural(m.summary.pending, "open task")}, nothing due today`;
  }
  const status = el(doc, "p", "dash-welcome__line", line);
  status.dataset.role = "headline";
  box.append(h, date, status);
  return box;
}

// ---- summary cards ----------------------------------------------------------

function summaryCards(doc, m) {
  const s = m.summary;
  const pct = s.completionRate === null ? null : Math.round(s.completionRate * 100);
  const cards = [
    ["total", "Total tasks", s.total, s.total ? "across every view" : "none yet", "list-checks", ""],
    ["completed", "Completed", s.completed, pct === null ? "nothing to measure yet" : `${pct}% of all tasks`, "check-circle", "stat--success"],
    ["pending", "Pending", s.pending, s.pending ? `${s.dueToday} due today` : "nothing open", "clock", ""],
    ["overdue", "Overdue", s.overdue, s.overdue ? "open and past due" : "nothing late", "alert-triangle", s.overdue ? "stat--danger" : ""],
  ];
  const grid = el(doc, "div", "dash-stats");
  grid.setAttribute("role", "list");
  for (const [key, label, value, note, iconName, tone] of cards) {
    const card = el(doc, "div", `card stat ${tone}`.trim());
    card.setAttribute("role", "listitem");
    card.dataset.stat = key;
    const head = el(doc, "div", "stat__label");
    head.append(icon(iconName, { size: "sm", doc }), el(doc, "span", "", label));
    card.append(head, el(doc, "div", "stat__value", String(value)), el(doc, "div", "stat__note", note));
    grid.append(card);
  }
  return grid;
}

// ---- weekly completions chart -----------------------------------------------

const W = 340, H = 200, LEFT = 28, RIGHT = 332, TOP = 16, BASE = 156;

function weeklyChart(doc, m, locale) {
  const { days, max, total, unplaced } = m.weekly;
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const y = (v) => BASE - (v / top) * (BASE - TOP);
  const slot = (RIGHT - LEFT) / days.length;
  const barW = Math.min(28, slot * 0.6);

  const summary = `${plural(total, "task")} completed in the last 7 days.`;
  const chart = svg(doc, "svg", { class: total ? "chart" : "chart chart--empty", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Tasks completed per day, last 7 days. ${summary}`, focusable: "false" });
  chart.dataset.chart = "weekly";

  for (const t of ticks) {
    chart.append(svg(doc, "line", { class: "chart__grid", x1: LEFT, x2: RIGHT, y1: y(t), y2: y(t) }));
    chart.append(svg(doc, "text", { class: "chart__tick", x: LEFT - 6, y: y(t) + 4, "text-anchor": "end" }, String(t)));
  }
  days.forEach((d, i) => {
    const cx = LEFT + slot * i + slot / 2;
    const isToday = d.date === m.today;
    const g = svg(doc, "g", { class: `chart__col${isToday ? " chart__col--today" : ""}` });
    g.dataset.date = d.date;
    g.dataset.value = String(d.count);
    const h = (d.count / top) * (BASE - TOP);
    if (d.count) g.append(svg(doc, "rect", { class: "chart__bar", x: cx - barW / 2, y: BASE - h, width: barW, height: h, rx: 3 }));
    else g.append(svg(doc, "line", { class: "chart__zero", x1: cx - barW / 2, x2: cx + barW / 2, y1: BASE - 1, y2: BASE - 1 }));
    g.append(svg(doc, "text", { class: "chart__value", x: cx, y: (d.count ? BASE - h : BASE) - 5, "text-anchor": "middle" }, String(d.count)));
    const parts = localDate(d.date);
    g.append(svg(doc, "text", { class: "chart__label", x: cx, y: BASE + 18, "text-anchor": "middle" }, isToday ? "Today" : parts.toLocaleDateString(locale, { weekday: "short" })));
    g.append(svg(doc, "text", { class: "chart__sub", x: cx, y: BASE + 33, "text-anchor": "middle" }, String(parts.getDate())));
    chart.append(g);
  });
  chart.append(svg(doc, "line", { class: "chart__axis", x1: LEFT, x2: RIGHT, y1: BASE, y2: BASE }));

  // The same numbers as text, for screen readers.
  const table = el(doc, "table", "visually-hidden");
  table.dataset.chartTable = "weekly";
  table.append(el(doc, "caption", "", "Tasks completed per day, last 7 days"));
  const head = el(doc, "tr");
  head.append(el(doc, "th", "", "Day"), el(doc, "th", "", "Completed"));
  const thead = el(doc, "thead");
  thead.append(head);
  const tbody = el(doc, "tbody");
  for (const d of days) {
    const r = el(doc, "tr");
    r.append(el(doc, "td", "", shortDate(d.date, locale)), el(doc, "td", "", String(d.count)));
    tbody.append(r);
  }
  table.append(thead, tbody);
  [...table.querySelectorAll("th")].forEach((th) => th.setAttribute("scope", "col"));
  return { chart, table };
}

function trendText(t) {
  if (!t.last7 && !t.previous7) return "No tasks completed in the last 14 days.";
  const base = `${plural(t.last7, "task")} completed in the last 7 days`;
  if (!t.previous7) return `${base}. None in the 7 days before.`;
  if (t.change === 0) return `${base}, the same as the 7 days before (${t.previous7}).`;
  const pct = Math.abs(Math.round(t.changePct * 100));
  return `${base}, ${t.change > 0 ? "up" : "down"} ${Math.abs(t.change)} (${pct}%) from the ${t.previous7} in the 7 days before.`;
}

function productivity(doc, m, locale) {
  const { chart, table } = weeklyChart(doc, m, locale);
  const trend = el(doc, "p", "dash-trend", trendText(m.trend));
  trend.dataset.role = "trend";
  trend.dataset.direction = m.trend.change > 0 ? "up" : m.trend.change < 0 ? "down" : "flat";
  const nodes = [trend, chart, table];
  if (!m.weekly.total) {
    const empty = el(doc, "p", "dash-note", "Nothing completed in the last 7 days yet. Tick a task off and it will show here.");
    empty.dataset.empty = "weekly";
    nodes.push(empty);
  }
  if (m.weekly.unplaced) {
    nodes.push(el(doc, "p", "dash-note", `${plural(m.weekly.unplaced, "completed task")} ${m.weekly.unplaced === 1 ? "has" : "have"} no completion time (for example, imported from an older version), so ${m.weekly.unplaced === 1 ? "it is" : "they are"} not in this chart.`));
  }
  return panel(doc, "productivity", "Productivity, last 7 days", "trending-up", ...nodes);
}

// ---- breakdowns -------------------------------------------------------------

function bars(doc, kind, rows, total, segmentsOf, textOf) {
  const list = el(doc, "ul", "bars");
  list.setAttribute("role", "list");
  list.dataset.bars = kind;
  for (const row of rows) {
    const li = el(doc, "li", "bars__row");
    li.dataset.row = row.key;
    li.dataset.value = String(row.total ?? row.count);
    const label = el(doc, "span", "bars__label", row.label ?? row.key);
    const track = el(doc, "span", "bars__track");
    track.setAttribute("aria-hidden", "true");
    for (const [cls, n] of segmentsOf(row)) {
      if (!n) continue;
      const seg = el(doc, "span", `bars__seg ${cls}`);
      seg.style.width = `${(n / total) * 100}%`;
      track.append(seg);
    }
    li.append(label, track, el(doc, "span", "bars__count", textOf(row)));
    list.append(li);
  }
  return list;
}

function breakdowns(doc, m) {
  const total = m.summary.total;
  const none = (what) => {
    const p = el(doc, "p", "dash-note", `No tasks to break down by ${what} yet.`);
    p.dataset.empty = what;
    return p;
  };
  const priority = total
    ? bars(doc, "priority", m.priority.map((r) => ({ ...r, label: r.key === "other" ? "Other" : r.key })), total,
        (r) => [[`bars__seg--${r.key.toLowerCase()}`, r.open], [`bars__seg--done`, r.done]],
        (r) => `${r.total} (${r.open} open, ${r.done} done)`)
    : none("priority");
  const status = total
    ? bars(doc, "status", m.status, total, (r) => [[`bars__seg--s-${r.key.replace("_", "-")}`, r.count]], (r) => String(r.count))
    : none("status");
  const legend = el(doc, "p", "dash-note", "Grey part of each priority bar = completed tasks.");
  return [
    panel(doc, "priority", "Tasks by priority", "flag", priority, ...(total ? [legend] : [])),
    panel(doc, "status", "Tasks by status", "bar-chart", status),
  ];
}

// ---- recent activity --------------------------------------------------------

function activityList(doc, kind, items, emptyText, metaOf) {
  if (!items.length) {
    const p = el(doc, "p", "dash-note", emptyText);
    p.dataset.empty = kind;
    return p;
  }
  const ul = el(doc, "ul", "activity");
  ul.setAttribute("role", "list");
  ul.dataset.activity = kind;
  for (const item of items) {
    const li = el(doc, "li", "activity__item");
    li.dataset.id = item.task.id;
    li.append(el(doc, "span", "activity__title", item.task.title), el(doc, "span", "activity__meta", metaOf(item)));
    ul.append(li);
  }
  return ul;
}

function timing(info) {
  if (info.timing === "late") return ` · ${plural(info.days, "day")} late`;
  if (info.timing === "onTime") return info.days ? ` · ${plural(info.days, "day")} early` : " · on the due date";
  return "";
}

function recent(doc, m, locale) {
  const done = activityList(doc, "completed", m.recent.completed, "Nothing completed yet.", (i) => `Completed ${dateTime(i.at, locale)}${timing(i.info)}`);
  const updated = activityList(doc, "updated", m.recent.updated, "No edits yet. Tasks you change after creating them will appear here.", (i) => `Updated ${dateTime(i.at, locale)}`);
  const col = (title, list) => {
    const c = el(doc, "div", "dash-col");
    c.append(el(doc, "h3", "dash-sub", title), list);
    return c;
  };
  const split = el(doc, "div", "dash-split");
  split.append(col("Recently completed", done), col("Recently updated", updated));
  return panel(doc, "recent", "Recent activity", "clock", split);
}

// ---- quick actions ----------------------------------------------------------

function quickActions(doc) {
  const section = el(doc, "section", "dash-actions-bar");
  section.dataset.panel = "actions";
  section.setAttribute("aria-labelledby", "dash-h-actions");
  // The buttons say it all: the heading exists for assistive technology only.
  const h = el(doc, "h2", "visually-hidden", "Quick actions");
  h.id = "dash-h-actions";
  const nav = el(doc, "nav", "dash-actions");
  nav.setAttribute("aria-label", "Quick actions");
  const add = el(doc, "button", "btn btn--primary", "Add a task");
  add.type = "button";
  add.dataset.newTask = "";
  add.prepend(icon("plus", { doc }));
  nav.append(add);
  for (const [href, label, name] of [["#/my-day", "My Day", "clock"], ["#/upcoming", "Upcoming", "calendar"], ["#/all", "All Tasks", "list-checks"], ["#/completed", "Completed", "check-circle"]]) {
    const a = el(doc, "a", "btn", label);
    a.href = href;
    a.prepend(icon(name, { doc }));
    nav.append(a);
  }
  section.append(h, nav);
  return section;
}

/**
 * Re-render the Dashboard.
 * @param {{tasks: object[], ctx: object, doc?: Document, locale?: string}} p
 */
export function renderDashboard({ tasks, ctx, doc = document, locale }) {
  const m = buildDashboardModel(tasks, ctx);
  const [priority, status] = breakdowns(doc, m);
  const grid = (...nodes) => {
    const g = el(doc, "div", "dash-grid");
    g.append(...nodes);
    return g;
  };
  doc.getElementById("body-dashboard").replaceChildren(
    welcome(doc, m, locale),
    summaryCards(doc, m),
    quickActions(doc),
    productivity(doc, m, locale),
    grid(priority, status),
    recent(doc, m, locale)
  );
  return m;
}
