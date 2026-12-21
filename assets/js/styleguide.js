// Dev style guide behaviour: theme switcher, live token values, layout label.
import { QUERIES, layoutForWidth } from "./ui/breakpoints.js";
import { createThemeController } from "./ui/theme.js";

let storage = null;
try {
  storage = window.localStorage;
} catch {
  /* blocked */
}

const $ = (sel) => document.querySelector(sel);

function refreshTokenValues() {
  const style = getComputedStyle(document.documentElement);
  for (const el of document.querySelectorAll("[data-token]")) {
    el.textContent = style.getPropertyValue(el.dataset.token).trim();
  }
}

function refreshLayout() {
  $("#status-layout").textContent = layoutForWidth(window.innerWidth);
}

const theme = createThemeController({
  storage,
  onChange({ preference, resolved }) {
    $("#status-pref").textContent = preference;
    $("#status-resolved").textContent = resolved;
    const radio = document.getElementById(`theme-${preference}`);
    if (radio) radio.checked = true;
    refreshTokenValues();
  },
});

for (const radio of document.querySelectorAll('#theme-switcher input[name="theme"]')) {
  radio.addEventListener("change", () => {
    if (radio.checked) theme.setPreference(radio.value);
  });
}

window.addEventListener("resize", refreshLayout);
window.matchMedia?.(QUERIES.tabletUp).addEventListener?.("change", refreshLayout);
refreshLayout();
