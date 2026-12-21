// Renders the My Day, Upcoming and Completed pages from the pure view models.
// DOM only: no storage, no state. Task text goes through textContent.

import { buildCompleted, buildMyDay, buildUpcoming } from "../core/view-models.js";
import { icon } from "./icon.js";
import { renderTask } from "./task-item.js";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function el(doc, tag, className, text) {
  const n = doc.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** Empty-state copy per view and reason. `actions` are links ({href}) or the "new task" button. */
const EMPTY = {
  "my-day": {
    "no-tasks": { icon: "inbox", title: "No tasks yet", text: "Add a task and it will appear here when it is due.", actions: ["new"] },
    "view-empty": { icon: "check-circle", title: "Nothing due today", text: "No overdue tasks and nothing due today. Enjoy the clear day.", actions: [{ href: "#/upcoming", label: "See what's upcoming" }, { href: "#/all", label: "All tasks" }] },
    "no-match": { icon: "search", title: "No matching tasks", text: "None of today's tasks match your search.", actions: [] },
  },
  upcoming: {
    "no-tasks": { icon: "inbox", title: "No tasks yet", text: "Add a task with a future due date to plan ahead.", actions: ["new"] },
    "view-empty": { icon: "calendar", title: "Nothing coming up", text: "No open tasks with a later or missing due date.", actions: [{ href: "#/my-day", label: "Go to My Day" }, { href: "#/all", label: "All tasks" }] },
    "no-match": { icon: "search", title: "No matching tasks", text: "None of your upcoming tasks match your search.", actions: [] },
  },
  completed: {
    "no-tasks": { icon: "inbox", title: "No tasks yet", text: "Finished tasks will be listed here.", actions: ["new"] },
    "view-empty": { icon: "check-circle", title: "Nothing completed yet", text: "Tick a task off and it will show up here with its completion time.", actions: [{ href: "#/all", label: "Go to All Tasks" }] },
    "no-match": { icon: "search", title: "No matching tasks", text: "None of your completed tasks match your search.", actions: [] },
  },
};

function emptyState(doc, view, reason) {
  const c = EMPTY[view][reason];
  const box = el(doc, "div", "empty");
  box.dataset.empty = reason;
  box.append(icon(c.icon, { size: "lg", doc }), el(doc, "strong", "", c.title), el(doc, "span", "", c.text));
  if (c.actions.length) {
    const row = el(doc, "div", "empty__actions");
    for (const a of c.actions) {
      if (a === "new") {
        const b = el(doc, "button", "btn btn--primary", "Add a task");
        b.type = "button";
        b.dataset.newTask = "";
        row.append(b);
      } else {
        const link = el(doc, "a", "btn", a.label);
        link.href = a.href;
        row.append(link);
      }
    }
    box.append(row);
  }
  return box;
}

function group(doc, view, g, ctx, locale) {
  const section = el(doc, "section", "group");
  section.dataset.group = g.key;
  const id = `h-${view}-${g.key}`;
  section.setAttribute("aria-labelledby", id);
  const head = el(doc, "h2", "group__head");
  head.id = id;
  head.append(el(doc, "span", "", g.label), el(doc, "span", "group__count", String(g.tasks.length)));
  const ul = el(doc, "ul", "task-list");
  ul.setAttribute("role", "list");
  ul.append(...g.tasks.map((t) => renderTask(t, { ctx, doc, locale })));
  section.append(head, ul);
  return section;
}

function paint(doc, view, summaryText, nodes) {
  doc.getElementById(`summary-${view}`).textContent = summaryText;
  doc.getElementById(`body-${view}`).replaceChildren(...nodes);
}

/**
 * Re-render the three task views.
 * `only` limits the work to one view ("my-day" | "upcoming" | "completed"): hidden views are not rendered.
 * @param {{tasks: object[], ctx: object, search: string, only?: string, doc?: Document, locale?: string}} p
 */
export function renderViews({ tasks, ctx, search, only, doc = document, locale }) {
  const searching = String(search ?? "").trim() !== "";
  const filtered = (shown, base) => (searching ? `Showing ${shown} of ${plural(base, "task")}` : "");

  const wants = (id) => !only || only === id;

  if (wants("my-day")) {
    const day = buildMyDay(tasks, ctx, { search });
    paint(
      doc, "my-day",
      day.base ? (searching ? filtered(day.shown, day.base) : `${day.overdue} overdue · ${day.dueToday} due today`) : "",
      day.empty === "none" ? day.groups.map((g) => group(doc, "my-day", g, ctx, locale)) : [emptyState(doc, "my-day", day.empty)]
    );

  }

  if (wants("upcoming")) {
    const up = buildUpcoming(tasks, ctx, { search });
    paint(
      doc, "upcoming",
      up.base ? (searching ? filtered(up.shown, up.base) : `${plural(up.base, "open task")} ahead`) : "",
      up.empty === "none" ? up.groups.map((g) => group(doc, "upcoming", g, ctx, locale)) : [emptyState(doc, "upcoming", up.empty)]
    );

  }

  if (wants("completed")) {
    const done = buildCompleted(tasks, ctx, { search });
    let doneSummary = "";
    if (done.base) {
      doneSummary = searching ? filtered(done.shown, done.base) : `${done.base} completed`;
      if (!searching && done.withDue) doneSummary += ` · ${done.onTime} of ${done.withDue} finished on time`;
  }
  const doneNodes = done.empty === "none" ? [group(doc, "completed", { key: "done", label: "Completed", tasks: done.items.map((i) => i.task) }, ctx, locale)] : [emptyState(doc, "completed", done.empty)];
  paint(doc, "completed", doneSummary, doneNodes);
  }
}
