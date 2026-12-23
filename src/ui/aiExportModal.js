import { estimateTokens, formatTokens, isBinary, mayHoldSecrets, selectedByDefault } from "../lib/aiExport.js";
import { filesBelow, inFolderTick, packSelection, unpackSelection } from "../lib/selections.js";
import { escapeHtml, icon, plural } from "./dom.js";
import { openModal } from "./modal.js";
import { selectField } from "./select.js";

/** This selection is saved by itself after every export. */
export const LAST_EXPORT = "Last export";

const PART_SIZES = [8000, 16000, 32000, 64000, 128000];

const formatSize = (bytes) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;

/**
 * `changed` resolves with the files changed since the last commit, or null without git.
 * `selections` are the saved ones, and `saveSelections(list)` resolves with true when it worked.
 * Resolves with { paths, selection, includeTree, instruction, hideSecrets, maxTokens, action: "copy" | "save" }.
 */
export function showAiExport(tree, { changed, selections, saveSelections, maxTokens }) {
  const files = filesBelow(tree);
  const selected = new Set(files.filter(selectedByDefault).map((f) => f.path));
  const open = new Set();
  let active = "suggested"; // "suggested", "changed", "saved:<name>", or null after a change by hand
  let lastSaved = "";
  let action = "copy";

  const row = (node, depth) => {
    const below = filesBelow(node).filter((f) => !isBinary(f.name));
    const chosen = below.filter((f) => selected.has(f.path)).length;
    const state = below.length === 0 ? "none" : chosen === 0 ? "off" : chosen === below.length ? "on" : "some";
    const expanded = open.has(node.path);
    const note = !node.is_dir && isBinary(node.name) ? "not text"
      : !node.is_dir && mayHoldSecrets(node.name) ? "may hold secrets"
      : node.is_dir ? "" : formatSize(node.size);
    return `
      <div class="pick-row" style="padding-left:${8 + depth * 18}px">
        ${node.is_dir
          ? `<button type="button" class="chevron ${expanded ? "expanded" : ""}" data-toggle="${escapeHtml(node.path)}" aria-label="Expand">${icon("chevron")}</button>`
          : `<span class="chevron"></span>`}
        <label>
          <input type="checkbox" data-pick="${escapeHtml(node.path)}" data-state="${state}" ${state === "on" ? "checked" : ""} ${state === "none" ? "disabled" : ""} />
          ${icon(node.is_dir ? "folder" : "file", node.is_dir ? "folder" : "")}
          <span>${escapeHtml(node.name)}</span>
        </label>
        <span class="pick-note ${note === "may hold secrets" ? "warn" : ""}">${note}</span>
      </div>
      ${expanded ? node.children.map((c) => row(c, depth + 1)).join("") : ""}`;
  };

  const find = (node, path) => {
    if (node.path === path) return node;
    for (const child of node.children) {
      const match = find(child, path);
      if (match) return match;
    }
    return null;
  };

  return openModal({
    title: "Export for AI",
    confirm: "Copy",
    wide: true,
    extra: `<button type="submit" class="btn" data-save>${icon("save")} Save as .md</button>`,
    body: `
      <label class="check">
        <input type="checkbox" name="tree" checked />
        <span>Include the project structure</span>
      </label>
      <label class="check">
        <input type="checkbox" name="instruction" checked />
        <span>Ask the AI to name each file, so you can paste its reply into Apply AI changes</span>
      </label>
      <label class="check">
        <input type="checkbox" name="hide" checked />
        <span>Hide keys and passwords inside the files. Apply AI changes puts them back</span>
      </label>
      <div class="field-label">Files</div>
      <div class="chips" data-presets></div>
      <div class="row" data-naming hidden>
        <input type="text" name="selection" placeholder="Name, such as frontend" spellcheck="false" maxlength="40" />
        <button type="button" class="btn" data-save-selection>Save</button>
      </div>
      <div class="notice" data-missing hidden></div>
      <div class="pick-head">
        <span data-total></span>
        <span>
          <button type="button" class="link" data-all>Select all</button>
          <button type="button" class="link" data-none>Clear</button>
        </span>
      </div>
      <div class="pick-list"></div>
      <div class="check">
        <span>Split into parts of about</span>
        ${selectField({
          name: "split", label: "Size of each part", value: maxTokens,
          options: [{ value: 0, label: "No split" }, ...PART_SIZES.map((n) => ({ value: n, label: `${n / 1000}k tokens` }))],
        })}
        <span class="muted" data-parts></span>
      </div>`,
    setup: (el) => {
      const list = el.querySelector(".pick-list");
      const presets = el.querySelector("[data-presets]");
      const naming = el.querySelector("[data-naming]");
      const nameInput = el.querySelector("[name=selection]");
      const split = el.querySelector("[name=split]");
      split.addEventListener("change", () => render());
      const missingBox = el.querySelector("[data-missing]");

      // Files that are usually left out, such as images and .env, stay left out
      let changedPaths = null;
      changed.then((list) => {
        if (!list) return;
        const inTree = unpackSelection(tree, list).selected;
        changedPaths = files.filter((f) => inTree.has(f.path) && inFolderTick(f)).map((f) => f.path);
        renderPresets();
      });

      const renderPresets = () => {
        const chip = (id, label, remove = "", disabled = "") => `
          <span class="chip preset ${id === active ? "active" : ""}">
            <button type="button" class="preset-pick" data-preset="${escapeHtml(id)}" aria-pressed="${id === active}" ${disabled}>${escapeHtml(label)}</button>${remove}
          </span>`;
        presets.innerHTML =
          chip("suggested", "Suggested") +
          (changedPaths ? chip("changed", `Changed since last commit (${changedPaths.length})`, "", changedPaths.length ? "" : "disabled") : "") +
          selections.map((s) => chip(`saved:${s.name}`, s.name,
            `<button type="button" data-remove-preset="${escapeHtml(s.name)}" title="Delete this selection">${icon("close")}</button>`)).join("") +
          `<button type="button" class="link" data-new-preset ${selected.size ? "" : "disabled"}>Save this selection</button>`;
      };
      const pick = (id) => {
        let missing = 0;
        selected.clear();
        if (id === "changed") {
          changedPaths.forEach((path) => selected.add(path));
        } else if (id === "suggested") {
          files.filter(selectedByDefault).forEach((f) => selected.add(f.path));
        } else {
          const saved = unpackSelection(tree, selections.find((s) => `saved:${s.name}` === id).paths);
          saved.selected.forEach((path) => selected.add(path));
          missing = saved.missing;
        }
        active = id;
        // Saving again after a change suggests the same name
        lastSaved = id.startsWith("saved:") && id !== `saved:${LAST_EXPORT}` ? id.slice(6) : "";
        missingBox.hidden = missing === 0;
        missingBox.textContent = `${plural(missing, "saved path")} no longer in this project or hidden by its filters.`;
        render();
      };
      const editedByHand = () => {
        active = null;
        missingBox.hidden = true;
        render();
      };
      const saveSelection = async () => {
        const name = nameInput.value.trim();
        if (!name) return nameInput.focus();
        const next = [...selections.filter((s) => s.name !== name), { name, paths: packSelection(tree, selected) }];
        if (!(await saveSelections(next))) return undefined;
        selections = next;
        active = `saved:${name}`;
        lastSaved = name;
        naming.hidden = true;
        return renderPresets();
      };
      presets.addEventListener("click", async (e) => {
        const button = e.target.closest("button");
        if (!button) return;
        const { preset, removePreset } = button.dataset;
        if (preset) {
          naming.hidden = true;
          pick(preset);
        } else if (removePreset) {
          const next = selections.filter((s) => s.name !== removePreset);
          if (!(await saveSelections(next))) return;
          selections = next;
          if (active === `saved:${removePreset}`) active = null;
          renderPresets();
        } else {
          naming.hidden = false;
          nameInput.value = lastSaved;
          nameInput.focus();
          nameInput.select();
        }
      });
      el.querySelector("[data-save-selection]").addEventListener("click", saveSelection);
      nameInput.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        saveSelection();
      });

      const render = () => {
        renderPresets();
        const scroll = list.scrollTop;
        list.innerHTML = tree.children.map((c) => row(c, 0)).join("") || `<span class="muted">This project is empty.</span>`;
        list.scrollTop = scroll;
        list.querySelectorAll("[data-state=some]").forEach((box) => (box.indeterminate = true));
        const size = files.filter((f) => selected.has(f.path)).reduce((sum, f) => sum + f.size, 0);
        const limit = Number(split.value);
        const parts = limit ? Math.ceil(estimateTokens(size) / limit) : 1;
        el.querySelector("[data-parts]").textContent = parts > 1 ? `About ${parts} parts. Files are never cut in half.` : "";
        el.querySelector("[data-total]").textContent =
          `${plural(selected.size, "file")}, about ${formatTokens(estimateTokens(size))} tokens`;
      };
      list.addEventListener("change", (e) => {
        const node = find(tree, e.target.dataset.pick);
        filesBelow(node)
          // Ticking a whole folder still leaves out likely secrets
          .filter((f) => !isBinary(f.name) && (!e.target.checked || !node.is_dir || inFolderTick(f)))
          .forEach((f) => (e.target.checked ? selected.add(f.path) : selected.delete(f.path)));
        editedByHand();
      });
      list.addEventListener("click", (e) => {
        const button = e.target.closest("[data-toggle]");
        if (!button) return;
        const { toggle } = button.dataset;
        if (!open.delete(toggle)) open.add(toggle);
        render();
      });
      el.querySelector("[data-all]").addEventListener("click", () => {
        files.filter(inFolderTick).forEach((f) => selected.add(f.path));
        editedByHand();
      });
      el.querySelector("[data-none]").addEventListener("click", () => {
        selected.clear();
        editedByHand();
      });
      el.querySelector("[data-save]").addEventListener("click", () => (action = "save"));
      el.querySelector("[data-confirm]").addEventListener("click", () => (action = "copy"));
      render();
    },
    submit: (el) => ({
      paths: files.filter((f) => selected.has(f.path)).map((f) => f.path),
      selection: packSelection(tree, selected),
      includeTree: el.querySelector("[name=tree]").checked,
      instruction: el.querySelector("[name=instruction]").checked,
      maxTokens: Number(el.querySelector("[name=split]").value),
      hideSecrets: el.querySelector("[name=hide]").checked,
      action,
    }),
  });
}
