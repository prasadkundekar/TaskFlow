// Cosmetic page chrome carried over from the previous version (preloader and
// typed header). Will be replaced by the Phase 2 UI.

export function initChrome() {
  setTimeout(() => {
    const pre = document.querySelector(".preloader");
    if (pre) pre.style.display = "none";
  }, 2000);

  const header = document.getElementById("todo-header");
  const text = "To-Do List Application";
  const type = (i) => {
    if (!header) return;
    header.textContent = text.slice(0, i);
    if (i < text.length) setTimeout(() => type(i + 1), 50);
  };
  type(0);
}
