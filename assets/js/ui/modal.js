// Promise-based confirmation dialogs over the markup in index.php.
// Listeners are attached per call and always removed (no stacking).
// Accessibility: focus moves into the dialog (to the SAFE button), Tab is
// trapped inside, Escape cancels, focus returns to whatever opened it.

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * @param {{box:string,msg:string,yes:string,no?:string,cancel:string,message:string}} cfg
 * @returns {Promise<boolean>} true when confirmed
 */
export function confirmDialog({ box, msg, yes, no, cancel, message }) {
  const boxEl = document.getElementById(box);
  const msgEl = document.getElementById(msg);
  const yesEl = document.getElementById(yes);
  const noEl = no ? document.getElementById(no) : null;
  const cancelEl = document.getElementById(cancel);
  const opener = document.activeElement;

  msgEl.textContent = message;

  return new Promise((resolve) => {
    const finish = (result) => {
      boxEl.hidden = true;
      boxEl.removeEventListener("keydown", onKey);
      yesEl.removeEventListener("click", onYes);
      noEl?.removeEventListener("click", onNo);
      cancelEl.removeEventListener("click", onNo);
      if (opener && typeof opener.focus === "function" && opener.isConnected) opener.focus();
      resolve(result);
    };
    const onYes = () => finish(true);
    const onNo = () => finish(false);
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      } else if (e.key === "Tab") {
        const items = [...boxEl.querySelectorAll(FOCUSABLE)].filter((n) => !n.hidden && n.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    yesEl.addEventListener("click", onYes);
    noEl?.addEventListener("click", onNo);
    cancelEl.addEventListener("click", onNo);
    boxEl.addEventListener("keydown", onKey);
    boxEl.hidden = false;
    // Destructive confirmations start on "No"; a plain alert starts on its only button.
    (noEl ?? yesEl).focus();
  });
}

export const confirmDelete = (message) =>
  confirmDialog({ box: "custom-confirm", msg: "confirm-msg", yes: "confirm-yes", no: "confirm-no", cancel: "confirm-cancel", message });

export const confirmDeleteAll = (message) =>
  confirmDialog({ box: "custom-confirm-all", msg: "confirm-msg-all", yes: "confirm-yes-all", no: "confirm-no-all", cancel: "confirm-cancel-all", message });

export const alertDialog = (message) =>
  confirmDialog({ box: "duplicate-task", msg: "duplicate-msg", yes: "duplicate-ok", cancel: "duplicate-cancel", message });
