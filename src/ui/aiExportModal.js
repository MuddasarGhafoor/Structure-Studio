import { estimateTokens, formatTokens, isBinary, mayHoldSecrets, selectedByDefault } from "../lib/aiExport.js";
import { escapeHtml, icon, plural } from "./dom.js";
import { openModal } from "./modal.js";

const formatSize = (bytes) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;

const filesBelow = (node) => (node.is_dir ? node.children.flatMap(filesBelow) : [node]);

/** Resolves with { paths, includeTree, instruction, action: "copy" | "save" }. */
export function showAiExport(tree) {
  const files = filesBelow(tree);
  const selected = new Set(files.filter(selectedByDefault).map((f) => f.path));
  const open = new Set();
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
      <div class="pick-row" style="padding-left:${depth * 18}px">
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
      <div class="pick-head">
        <span data-total></span>
        <span>
          <button type="button" class="link" data-all>Select all</button>
          <button type="button" class="link" data-none>Clear</button>
        </span>
      </div>
      <div class="pick-list"></div>`,
    setup: (el) => {
      const list = el.querySelector(".pick-list");
      const render = () => {
        const scroll = list.scrollTop;
        list.innerHTML = tree.children.map((c) => row(c, 0)).join("") || `<span class="muted">This project is empty.</span>`;
        list.scrollTop = scroll;
        list.querySelectorAll("[data-state=some]").forEach((box) => (box.indeterminate = true));
        const size = files.filter((f) => selected.has(f.path)).reduce((sum, f) => sum + f.size, 0);
        el.querySelector("[data-total]").textContent =
          `${plural(selected.size, "file")}, about ${formatTokens(estimateTokens(size))} tokens`;
      };
      list.addEventListener("change", (e) => {
        const node = find(tree, e.target.dataset.pick);
        filesBelow(node)
          // Ticking a whole folder still leaves out likely secrets
          .filter((f) => !isBinary(f.name) && (!e.target.checked || !node.is_dir || !mayHoldSecrets(f.name)))
          .forEach((f) => (e.target.checked ? selected.add(f.path) : selected.delete(f.path)));
        render();
      });
      list.addEventListener("click", (e) => {
        const button = e.target.closest("[data-toggle]");
        if (!button) return;
        const { toggle } = button.dataset;
        if (!open.delete(toggle)) open.add(toggle);
        render();
      });
      el.querySelector("[data-all]").addEventListener("click", () => {
        files.filter((f) => !isBinary(f.name) && !mayHoldSecrets(f.name)).forEach((f) => selected.add(f.path));
        render();
      });
      el.querySelector("[data-none]").addEventListener("click", () => {
        selected.clear();
        render();
      });
      el.querySelector("[data-save]").addEventListener("click", () => (action = "save"));
      el.querySelector("[data-confirm]").addEventListener("click", () => (action = "copy"));
      render();
    },
    submit: (el) => ({
      paths: files.filter((f) => selected.has(f.path)).map((f) => f.path),
      includeTree: el.querySelector("[name=tree]").checked,
      instruction: el.querySelector("[name=instruction]").checked,
      action,
    }),
  });
}
