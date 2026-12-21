// SVG sprite helper. Icons live in assets/icons/sprite.svg (self-hosted).

export const ICON_SPRITE_URL = "assets/icons/sprite.svg";

/** Every icon in the sprite. A test fails if this list and the sprite differ. */
export const ICON_NAMES = Object.freeze([
  "layout-dashboard", "sun", "moon", "monitor", "calendar", "list-checks", "check-circle", "circle",
  "check", "plus", "search", "pencil", "trash", "x", "chevron-down", "chevron-right", "chevron-left",
  "menu", "panel-left", "download", "upload", "flag", "clock", "alert-triangle", "alert-circle",
  "undo", "filter", "more-horizontal", "info", "arrow-up-down", "inbox", "bar-chart", "trending-up",
]);

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Build an <svg class="icon"> referencing the sprite.
 * Decorative by default (aria-hidden). Pass `label` when the icon alone carries
 * meaning; prefer visible text or an aria-label on the parent button instead.
 *
 * @param {string} name   one of ICON_NAMES
 * @param {{size?: 'sm'|'lg', label?: string, className?: string, doc?: Document, spriteUrl?: string}} [opts]
 */
export function icon(name, { size, label, className, doc = globalThis.document, spriteUrl = ICON_SPRITE_URL } = {}) {
  if (!ICON_NAMES.includes(name)) throw new RangeError(`Unknown icon "${name}"`);
  const svg = doc.createElementNS(SVG_NS, "svg");
  const classes = ["icon"];
  if (size) classes.push(`icon--${size}`);
  if (className) classes.push(className);
  svg.setAttribute("class", classes.join(" "));
  svg.setAttribute("focusable", "false");
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  const use = doc.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `${spriteUrl}#i-${name}`);
  svg.append(use);
  return svg;
}
