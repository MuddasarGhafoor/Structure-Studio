import { estimateTokens, formatTokens } from "../lib/aiExport.js";
import { escapeHtml, icon, plural } from "./dom.js";
import { openModal } from "./modal.js";

/** Lets the parts of a large export be copied one after the other. */
export function showParts(parts, limit, copy) {
  const row = (part, i) => {
    const tokens = estimateTokens(part.text.length);
    const tooLarge = tokens > limit ? `. ${escapeHtml(part.files[0] || "The structure")} is larger than the limit` : "";
    return `
      <div class="part">
        <div>
          <strong>Part ${i + 1}</strong>
          <span class="muted">${plural(part.files.length, "file")}, about ${formatTokens(tokens)} tokens${tooLarge}</span>
        </div>
        <button type="button" class="btn" data-part="${i}">${icon("copy")} <span>Copy</span></button>
      </div>`;
  };
  return openModal({
    title: `Copy in ${parts.length} parts`,
    confirm: "Done",
    cancel: false,
    body: `
      <p class="muted">Paste each part as its own message, in this order. The AI is asked to wait for the last one.</p>
      <div class="rows parts">${parts.map(row).join("")}</div>`,
    setup: (el) => {
      const buttons = [...el.querySelectorAll("[data-part]")];
      const next = (i) => buttons.forEach((b, n) => b.classList.toggle("primary", n === i));
      next(0);
      buttons.forEach((button, i) =>
        button.addEventListener("click", async () => {
          if (!(await copy(parts[i].text))) return;
          button.innerHTML = `${icon("check")} <span>Copied</span>`;
          next(i + 1);
        })
      );
    },
    submit: () => true,
  });
}
