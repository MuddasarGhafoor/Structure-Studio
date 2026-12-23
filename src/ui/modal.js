import { escapeHtml, icon } from "./dom.js";
import { setupSelects } from "./select.js";

export const isModalOpen = () => Boolean(document.querySelector(".modal-overlay"));

/**
 * Opens a dialog and resolves with the value `submit` returns, or null when it is
 * cancelled. `submit` can return undefined to keep the dialog open.
 */
export function openModal({ title, body, confirm = "OK", cancel = true, extra = "", wide = false, size = "", setup, submit }) {
  return new Promise((resolve) => {
    // An old message would cover the buttons of the dialog
    document.querySelector(".toast")?.remove();
    const previousFocus = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <form class="modal ${wide ? "wide" : size}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-header">
          <h3>${escapeHtml(title)}</h3>
          <button type="button" class="icon-btn" data-close aria-label="Close">${icon("close")}</button>
        </div>
        <div class="modal-body">${body}</div>
        <div class="modal-footer">
          <div class="modal-extra">${extra}</div>
          ${cancel ? `<button type="button" class="btn" data-close>Cancel</button>` : ""}
          <button type="submit" class="btn primary" data-confirm>${escapeHtml(confirm)}</button>
        </div>
      </form>`;

    const close = (value) => {
      overlay.remove();
      document.removeEventListener("keydown", onKey, true);
      previousFocus?.focus?.();
      resolve(value);
    };
    const onKey = (e) => {
      // Only the dialog on top reacts
      if (e.key === "Escape" && overlay === [...document.querySelectorAll(".modal-overlay")].pop()) {
        e.stopPropagation();
        close(null);
      }
    };

    overlay.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => close(null)));
    overlay.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const button = overlay.querySelector("[data-confirm]");
      if (button.disabled) return;
      button.disabled = true;
      const value = await submit(overlay);
      button.disabled = false;
      if (value !== undefined) close(value);
    });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(overlay);
    setupSelects(overlay);
    setup?.(overlay, close);
    (overlay.querySelector("[autofocus]") || overlay.querySelector("[data-confirm]")).focus();
  });
}

/** Resolves with true when the action was confirmed. */
export async function showConfirm({ title, text, detail = "", confirm, danger = false }) {
  const sure = await openModal({
    title,
    confirm,
    body: `<p>${escapeHtml(text)}</p>${detail ? `<div class="path">${escapeHtml(detail)}</div>` : ""}`,
    // Enter does not delete anything by accident
    setup: (el) => {
      if (!danger) return;
      el.querySelector("[data-confirm]").classList.add("danger");
      el.querySelector(".modal-footer [data-close]").setAttribute("autofocus", "");
    },
    submit: () => true,
  });
  return Boolean(sure);
}

export function showPrompt(title, value = "", placeholder = "", confirm = "OK") {
  return openModal({
    title,
    confirm,
    body: `<input type="text" name="value" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" spellcheck="false" autofocus />`,
    setup: (el) => {
      const input = el.querySelector("input");
      // Select the name without its extension, like File Explorer does
      const dot = value.lastIndexOf(".");
      setTimeout(() => input.setSelectionRange(0, dot > 0 ? dot : value.length));
    },
    submit: (el) => el.querySelector("input").value.trim() || undefined,
  });
}
