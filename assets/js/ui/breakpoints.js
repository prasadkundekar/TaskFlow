// Responsive breakpoints. Single JS source of truth; the same two numbers are
// used in assets/css/layout.css (a test fails if the CSS and this file drift).

export const BREAKPOINTS = Object.freeze({ tablet: 720, desktop: 1100 });

export const QUERIES = Object.freeze({
  phone: `(max-width: ${BREAKPOINTS.tablet - 0.02}px)`,
  tablet: `(min-width: ${BREAKPOINTS.tablet}px) and (max-width: ${BREAKPOINTS.desktop - 0.02}px)`,
  tabletUp: `(min-width: ${BREAKPOINTS.tablet}px)`,
  desktop: `(min-width: ${BREAKPOINTS.desktop}px)`,
  touch: "(pointer: coarse)",
  reducedMotion: "(prefers-reduced-motion: reduce)",
  darkScheme: "(prefers-color-scheme: dark)",
});

/** Which layout class a viewport width falls in. Pure; used for tests and JS layout decisions. */
export function layoutForWidth(widthPx) {
  if (widthPx >= BREAKPOINTS.desktop) return "desktop";
  if (widthPx >= BREAKPOINTS.tablet) return "tablet";
  return "phone";
}
