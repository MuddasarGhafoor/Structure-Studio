import { escapeHtml, icon } from "./dom.js";

const MAX_SHOWN = 50;

/**
 * Command menu. items: [{ label, icon, hint, run }]
 * Shows matches as you type. Enter runs the marked one.
 */
export function openPalette(items) {
  const previousFocus = document.activeElement;
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay palette-overlay";
  overlay.innerHTML = `
    <div class="palette" role="dialog" aria-modal="true" aria-label="Quick actions">
      <div class="search">${icon("search")}<input type="text" placeholder="Type an action, project or file" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="palette-list" /></div>
      <div id="palette-list" role="listbox"></div>
    </div>`;
  const input = overlay.querySelector("input");
  const list = overlay.querySelector("#palette-list");
  let shown = [];
  let current = 0;

  const mark = () => {
    list.querySelectorAll("[data-index]").forEach((el, i) => el.setAttribute("aria-selected", i === current));
    list.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  };
  const render = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = [];
    for (const item of items) {
      // Files only show up once something is typed
      if (!words.length && item.onlyWhenSearching) continue;
      const text = `${item.label} ${item.hint || ""}`.toLowerCase();
      if (words.every((w) => text.includes(w))) shown.push(item);
      if (shown.length === MAX_SHOWN) break;
    }
    current = 0;
    list.innerHTML =
      shown
        .map(
          (item, i) => `
            <button type="button" role="option" data-index="${i}">
              ${icon(item.icon)}<span>${escapeHtml(item.label)}</span><small>${escapeHtml(item.hint || "")}</small>
            </button>`
        )
        .join("") || `<p class="empty">Nothing found.</p>`;
    mark();
  };
  const close = () => {
    overlay.remove();
    previousFocus?.focus?.();
  };
  const run = (index) => {
    const item = shown[index];
    if (!item) return;
    close();
    item.run();
  };

  input.addEventListener("input", render);
  overlay.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && shown.length) {
      current = (current + step + shown.length) % shown.length;
      mark();
    } else if (e.key === "Enter") {
      run(current);
    } else if (e.key === "Escape" || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) {
      close();
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  });
  list.addEventListener("click", (e) => {
    const button = e.target.closest("[data-index]");
    if (button) run(Number(button.dataset.index));
  });
  overlay.addEventListener("pointerdown", (e) => {
    if (e.target === overlay) close();
  });
  document.body.appendChild(overlay);
  render();
  input.focus();
}
