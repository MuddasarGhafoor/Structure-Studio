import { escapeHtml, icon, plural } from "./dom.js";
import { openModal } from "./modal.js";

const GITIGNORE = `node_modules/
dist/
build/
target/
.venv/
__pycache__/

.env
.env.*
!.env.example

*.log
.DS_Store
Thumbs.db
`;

const GROUPS = [
  { kind: "secret", title: "Possible secrets", tone: "danger" },
  { kind: "large_file", title: "Large files", tone: "warn" },
  { kind: "missing_readme", title: "No README", tone: "warn", fix: "Create README.md" },
  { kind: "missing_gitignore", title: "No .gitignore", tone: "warn", fix: "Create .gitignore" },
  { kind: "empty_folder", title: "Empty folders", tone: "" },
];

/** The file that fixes a missing README or .gitignore. */
export const fixFor = (kind, projectName) =>
  kind === "missing_readme"
    ? { path: "README.md", is_dir: false, content: `# ${projectName}\n` }
    : { path: ".gitignore", is_dir: false, content: GITIGNORE };

/** Resolves with { reveal: path } or { fix: kind } when one was picked, otherwise null. */
export function showHealth(issues, rootPath) {
  const relative = (path) => path.slice(rootPath.length + 1).replaceAll("\\", "/");
  const group = ({ kind, title, tone, fix }) => {
    const found = issues.filter((i) => i.kind === kind);
    if (!found.length) return "";
    const rows = fix
      ? `<div class="issue"><span>${escapeHtml(found[0].detail)}</span><button type="button" class="btn" data-fix="${kind}">${fix}</button></div>`
      : found
          .map(
            (i) => `
              <button type="button" class="issue" data-reveal="${escapeHtml(i.path)}" title="Show in the tree">
                <span class="mono">${escapeHtml(relative(i.path))}</span>
                <span class="muted">${escapeHtml(i.detail)}</span>
              </button>`
          )
          .join("");
    return `
      <section class="issue-group">
        <h4 class="${tone}">${title}${fix ? "" : ` <span class="count">${found.length}</span>`}</h4>
        <div class="rows">${rows}</div>
      </section>`;
  };

  return openModal({
    title: "Health check",
    confirm: "Done",
    cancel: false,
    wide: issues.length > 0,
    body: issues.length
      ? `<p class="muted">${plural(issues.length, "thing")} to look at. Files hidden by .gitignore are not checked.</p>
         <div class="issues">${GROUPS.map(group).join("")}</div>`
      : `<div class="empty">${icon("check", "big")}<p>No problems found.</p></div>`,
    setup: (el, close) => {
      el.addEventListener("click", (e) => {
        const reveal = e.target.closest("[data-reveal]");
        const fix = e.target.closest("[data-fix]");
        if (reveal) close({ reveal: reveal.dataset.reveal });
        else if (fix) close({ fix: fix.dataset.fix });
      });
    },
    submit: () => null,
  });
}
