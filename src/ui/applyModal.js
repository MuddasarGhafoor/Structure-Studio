import { collapse, diffRows } from "../lib/diff.js";
import { escapeHtml, plural } from "./dom.js";
import { openModal } from "./modal.js";

/** `review(text)` resolves with the files to look at, or throws when there are none. */
export function showPasteReply(review) {
  return openModal({
    title: "Apply AI changes",
    confirm: "Review changes",
    wide: true,
    body: `
      <p class="muted">Paste the whole reply. Nothing is saved until you have looked at the changes.</p>
      <textarea name="reply" class="mono reply" spellcheck="false" placeholder="### src/main.js&#10;&#10;\`\`\`js&#10;...&#10;\`\`\`" autofocus></textarea>
      <div class="notice error" data-error hidden></div>`,
    submit: async (el) => {
      const error = el.querySelector("[data-error]");
      try {
        return await review(el.querySelector("[name=reply]").value);
      } catch (e) {
        error.hidden = false;
        error.textContent = String(e?.message || e);
        return undefined;
      }
    },
  });
}

const STATUS = { new: "New", changed: "Changed", same: "No change", blocked: "Can't apply" };

function diffHtml(file) {
  if (file.status === "blocked") return `<p class="empty">${escapeHtml(file.reason)}</p>`;
  if (file.status === "same") return `<p class="empty">This file is already up to date.</p>`;
  const cell = (side, kind) =>
    side
      ? `<td class="num">${side.number}</td><td class="code ${kind}">${escapeHtml(side.text)}</td>`
      : `<td class="num"></td><td class="code none"></td>`;
  const rows = collapse(diffRows(file.current || "", file.content)).map((row) =>
    row.skipped
      ? `<tr class="skipped"><td colspan="4">${plural(row.skipped, "unchanged line")}</td></tr>`
      : `<tr>${cell(row.left, row.same ? "" : "removed")}${cell(row.right, row.same ? "" : "added")}</tr>`
  );
  return `
    <table class="diff">
      <colgroup><col class="num" /><col /><col class="num" /><col /></colgroup>
      <thead><tr><th colspan="2">Current</th><th colspan="2">From the AI</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table>`;
}

/** Resolves with the ticked files. `note` is shown above the list. */
export function showReview(files, note) {
  const usable = (f) => f.status === "new" || f.status === "changed";
  const ticked = new Set(files.filter((f) => usable(f) && !f.warnings.length).map((f) => f.path));
  let current = files.find(usable) || files[0];

  return openModal({
    title: "Review changes",
    confirm: "Apply",
    size: "full",
    body: `
      ${note ? `<div class="notice">${escapeHtml(note)}</div>` : ""}
      <div class="review">
        <div class="review-files"></div>
        <div class="review-diff">
          <div class="notice" data-warnings hidden></div>
          <div data-diff></div>
        </div>
      </div>`,
    setup: (el) => {
      const list = el.querySelector(".review-files");
      const button = el.querySelector("[data-confirm]");
      const renderList = () => {
        list.innerHTML = files
          .map(
            (f, i) => `
              <div class="review-file ${f === current ? "active" : ""}">
                <input type="checkbox" data-tick="${i}" aria-label="Apply ${escapeHtml(f.path)}" ${ticked.has(f.path) ? "checked" : ""} ${usable(f) ? "" : "disabled"} />
                <button type="button" data-show="${i}" title="${escapeHtml(f.path)}">
                  <span><bdi>${escapeHtml(f.path)}</bdi></span>
                  <small class="${f.status}">${STATUS[f.status]}${f.warnings.length && usable(f) ? `, <b>check this</b>` : ""}</small>
                </button>
              </div>`
          )
          .join("");
        button.disabled = ticked.size === 0;
        button.textContent = ticked.size ? `Apply ${plural(ticked.size, "file")}` : "Apply";
      };
      const renderDiff = () => {
        const warnings = el.querySelector("[data-warnings]");
        warnings.hidden = !usable(current) || !current.warnings.length;
        warnings.textContent = current.warnings.join(" ");
        el.querySelector("[data-diff]").innerHTML = diffHtml(current);
        el.querySelector(".review-diff").scrollTop = 0;
      };
      list.addEventListener("click", (e) => {
        const show = e.target.closest("[data-show]");
        if (!show) return;
        current = files[Number(show.dataset.show)];
        renderList();
        renderDiff();
      });
      list.addEventListener("change", (e) => {
        const { path } = files[Number(e.target.dataset.tick)];
        if (e.target.checked) ticked.add(path);
        else ticked.delete(path);
        renderList();
      });
      renderList();
      renderDiff();
    },
    submit: () => files.filter((f) => ticked.has(f.path)),
  });
}
