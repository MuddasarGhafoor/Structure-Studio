import { escapeHtml, icon } from "./dom.js";
import { openModal } from "./modal.js";

export const DEFAULT_SKIP_PATTERNS = [
  "node_modules", ".next", ".git", "dist", "build", ".vscode", "coverage", ".turbo", ".cache",
  "__pycache__", ".venv", "venv", "target", ".DS_Store", "Thumbs.db", ".idea", ".gradle", ".mvn",
];

const fields = (useGitignore) => `
  <label class="check">
    <input type="checkbox" name="gitignore" ${useGitignore ? "checked" : ""} />
    <span>Follow <code>.gitignore</code> files</span>
  </label>
  <div class="field-label">Hidden files and folders</div>
  <div class="chips"></div>
  <div class="row">
    <input type="text" name="pattern" class="mono" placeholder="e.g. logs or *.tmp" spellcheck="false" />
    <button type="button" class="btn" data-add>Add</button>
  </div>`;

function setupPatterns(el, patterns) {
  const chips = el.querySelector(".chips");
  const input = el.querySelector("[name=pattern]");
  const render = () => {
    chips.innerHTML = patterns.length
      ? patterns
          .map(
            (p, i) =>
              `<span class="chip">${escapeHtml(p)}<button type="button" data-remove="${i}" aria-label="Remove ${escapeHtml(p)}">${icon("close")}</button></span>`
          )
          .join("")
      : `<span class="muted">Nothing is hidden.</span>`;
  };
  const add = () => {
    const value = input.value.trim();
    if (value && !patterns.includes(value)) patterns.push(value);
    input.value = "";
    render();
  };
  chips.addEventListener("click", (e) => {
    const button = e.target.closest("[data-remove]");
    if (!button) return;
    patterns.splice(Number(button.dataset.remove), 1);
    render();
  });
  el.querySelector("[data-add]").addEventListener("click", add);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      add();
    }
  });
  render();
}

const readFilters = (el, patterns) => {
  // Include a pattern that was typed but not added yet
  const pending = el.querySelector("[name=pattern]").value.trim();
  return {
    skipPatterns: pending && !patterns.includes(pending) ? [...patterns, pending] : patterns,
    useGitignore: el.querySelector("[name=gitignore]").checked,
  };
};

export function showImport(folderPath) {
  const patterns = [...DEFAULT_SKIP_PATTERNS];
  const folderName = folderPath.split(/[\\/]/).filter(Boolean).pop() || "Imported project";
  return openModal({
    title: "Import folder",
    confirm: "Import",
    body: `
      <div class="field-label">Project name</div>
      <input type="text" name="name" value="${escapeHtml(folderName)}" spellcheck="false" autofocus />
      <div class="path">${escapeHtml(folderPath)}</div>
      ${fields(true)}`,
    setup: (el) => setupPatterns(el, patterns),
    submit: (el) => {
      const projectName = el.querySelector("[name=name]").value.trim();
      return projectName ? { projectName, ...readFilters(el, patterns) } : undefined;
    },
  });
}

export function showFilters(project) {
  const patterns = [...project.skip_patterns];
  return openModal({
    title: "Hidden files",
    confirm: "Save",
    body: fields(project.use_gitignore),
    setup: (el) => setupPatterns(el, patterns),
    submit: (el) => readFilters(el, patterns),
  });
}
