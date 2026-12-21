// Builds one task row. DOM only; no state, no storage. All text goes through
// textContent so task titles can never inject markup.

import { isCompleted } from "../core/tasks.js";
import { diffDays } from "../core/ranges.js";
import { DUE_STATE, classifyTask } from "../core/selectors.js";
import { completionInfo } from "../core/view-models.js";
import { icon } from "./icon.js";

/** "2026-12-08" -> "8 Dec 2026" in the viewer's locale. Parsed from parts: no UTC shift. */
export function formatDueDate(date, locale) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ""));
  if (!m) return String(date ?? "");
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function chip(doc, cls, iconName, text) {
  const c = el(doc, "span", `chip ${cls}`);
  c.append(icon(iconName, { size: "sm", doc }), el(doc, "span", "", text));
  return c;
}

function iconButton(doc, action, iconName, label, extra = "") {
  const b = el(doc, "button", `icon-btn ${extra}`.trim());
  b.type = "button";
  b.dataset.action = action;
  b.setAttribute("aria-label", label);
  b.append(icon(iconName, { doc }));
  return b;
}

/**
 * @param {object} task
 * @param {{ctx: object, doc?: Document, locale?: string}} opts   ctx from selectors.makeContext
 */
export function renderTask(task, { ctx, doc = document, locale } = {}) {
  const done = isCompleted(task);
  const state = classifyTask(task, ctx);
  const li = el(doc, "li", `task task--${String(task.priority).toLowerCase()}${done ? " task--done" : ""}`);
  li.dataset.id = task.id;

  const box = doc.createElement("input");
  box.type = "checkbox";
  box.className = "task__check";
  box.checked = done;
  box.dataset.action = "toggle";
  box.setAttribute("aria-label", `Mark "${task.title}" as completed`);

  const body = el(doc, "div", "task__body");
  body.append(el(doc, "p", "task__title task-title", task.title));
  if (task.description) {
    const d = el(doc, "p", "task__desc", task.description);
    d.dataset.field = "description";
    body.append(d);
  }

  const meta = el(doc, "div", "task__meta");
  meta.append(chip(doc, `chip--${String(task.priority).toLowerCase()}`, "flag", task.priority));
  if (task.dueDate) {
    const due = chip(doc, "chip--neutral", "calendar", `Due ${formatDueDate(task.dueDate, locale)}`);
    due.dataset.field = "due";
    due.dataset.due = task.dueDate;
    due.dataset.state = state;
    meta.append(due);
    if (state === DUE_STATE.OVERDUE) {
      const n = diffDays(ctx.today, task.dueDate);
      meta.append(chip(doc, "chip--danger", "alert-circle", `Overdue by ${n} day${n === 1 ? "" : "s"}`));
    }
    else if (state === DUE_STATE.DUE_TODAY) meta.append(chip(doc, "chip--warning", "clock", "Due today"));
  } else {
    const due = chip(doc, "chip--neutral", "calendar", "No due date");
    due.dataset.field = "due";
    due.dataset.due = "";
    meta.append(due);
  }
  if (done) {
    const info = completionInfo(task, ctx);
    if (info.completedOn) {
      const when = new Date(task.completedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
      const c = chip(doc, "chip--low", "check-circle", `Completed ${when}`);
      c.dataset.field = "completed";
      c.dataset.completedOn = info.completedOn;
      meta.append(c);
      const timing = {
        onTime: ["chip--low", "check", info.days > 0 ? `${info.days} day${info.days === 1 ? "" : "s"} early` : "On time"],
        late: ["chip--warning", "clock", `${info.days} day${info.days === 1 ? "" : "s"} late`],
      }[info.timing];
      if (timing) {
        const t = chip(doc, timing[0], timing[1], timing[2]);
        t.dataset.field = "timing";
        t.dataset.timing = info.timing;
        meta.append(t);
      }
    }
  }
  const createdAt = new Date(task.createdAt);
  const created = el(doc, "span", "task__created", `Created ${createdAt.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}`);
  created.title = `Created ${createdAt.toLocaleString(locale)}`; // the exact time stays one hover away
  created.dataset.field = "created";
  meta.append(created);
  body.append(meta);

  const actions = el(doc, "div", "task__actions");
  const edit = iconButton(doc, "edit", "pencil", `Edit task "${task.title}"`);
  edit.hidden = done;
  actions.append(edit, iconButton(doc, "delete", "trash", `Delete task "${task.title}"`, "icon-btn--danger"));

  // The label only enlarges the tap area (44px on touch screens); the checkbox keeps its own name.
  const hit = el(doc, "label", "task__check-hit");
  hit.append(box);
  li.append(hit, body, actions);
  return li;
}
