// Toast messages. Uses textContent only (the old code used innerHTML, which
// allowed markup injection through task titles echoed into messages).
//
// Accessibility (WCAG 2.2.1 timing, 4.1.3 status messages):
//  - #lblsuccess is a polite live region, #lblerror an assertive one.
//  - A toast stays long enough to read, and stays while it is hovered or holds focus,
//    so a keyboard or pointer user who reaches for "Undo" does not lose it.
//  - Every toast has an icon-only Dismiss button (labelled for screen readers).

const timers = new Map();
const ICONS = { lblsuccess: "check-circle", lblerror: "alert-circle" };

function svgIcon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `assets/icons/sprite.svg#i-${name}`);
  svg.append(use);
  return svg;
}

function hide(el) {
  clearTimeout(timers.get(el.id));
  el.style.display = "none";
  el.replaceChildren();
}

/**
 * @param {string} elementId
 * @param {string} text
 * @param {number} ms          visible time once the pointer/focus leave it
 * @param {{label: string, onClick: () => void}} [action]   optional button, e.g. Undo
 */
function show(elementId, text, ms, action) {
  const el = document.getElementById(elementId);
  if (!el) return;
  const message = document.createElement("span");
  message.className = "toast__text";
  message.textContent = text;
  const parts = [svgIcon(ICONS[elementId] ?? "check-circle"), message];
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "toast__action";
    b.dataset.toastAction = "";
    b.textContent = action.label;
    b.addEventListener("click", () => {
      hide(el);
      action.onClick();
    });
    parts.push(b);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast__close";
  close.setAttribute("aria-label", "Dismiss message");
  close.append(svgIcon("x"));
  close.addEventListener("click", () => {
    // Dismissing removes the focused button: hand focus back to where the user was.
    const back = returnTo.get(el);
    hide(el);
    (back?.isConnected ? back : document.getElementById("main"))?.focus();
  });
  parts.push(close);
  el.replaceChildren(...parts);
  el.style.display = "flex";

  active.set(elementId, ms);
  wire(el);
  arm(elementId);
}

const active = new Map(); // toast id -> how long it stays once nothing holds it
const wired = new WeakSet();
const returnTo = new WeakMap(); // toast element -> the control that had focus before focus entered the toast
const arm = (id) => {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => hide(document.getElementById(id)), active.get(id)));
};
const hold = (id) => clearTimeout(timers.get(id));

/** Pointer or keyboard focus inside a toast keeps it on screen (set up once per toast element). */
function wire(el) {
  if (wired.has(el)) return;
  wired.add(el);
  el.addEventListener("mouseenter", () => hold(el.id));
  el.addEventListener("mouseleave", () => !el.contains(document.activeElement) && el.style.display !== "none" && arm(el.id));
  el.addEventListener("focusin", (e) => {
    hold(el.id);
    if (e.relatedTarget && !el.contains(e.relatedTarget)) returnTo.set(el, e.relatedTarget);
  });
  el.addEventListener("focusout", (e) => !el.contains(e.relatedTarget) && el.style.display !== "none" && arm(el.id));
}

/** Remove a toast right away (e.g. when its undo is no longer valid). */
export function hideToast(elementId) {
  const el = document.getElementById(elementId);
  if (el) hide(el);
}

export const showSuccess = (text, ms = 5000, action) => show("lblsuccess", text, action ? Math.max(ms, 8000) : ms, action);
export const showError = (text, ms = 6000) => show("lblerror", text, ms);

/** Show a loadState/import notice at an appropriate duration. */
export function showNotice({ level, text }) {
  if (level === "error" || level === "warn") showError(text, 10000);
  else showSuccess(text, 8000);
}
