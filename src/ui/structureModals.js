import { loadRepo, MAX_ENTRIES } from "../lib/github.js";
import { fillName, markName } from "../lib/projectName.js";
import { entriesToText, parseTree, withoutRoot } from "../lib/treeParser.js";
import { escapeHtml, icon, plural } from "./dom.js";
import { openModal } from "./modal.js";

const EXAMPLE = `my-app/
├── src/
│   ├── components/
│   └── main.js
├── package.json
└── README.md`;

const pasteFields = `
  <div class="split">
    <div>
      <div class="field-label">Paste a structure</div>
      <textarea name="tree" class="mono" spellcheck="false" placeholder="${escapeHtml(EXAMPLE)}"></textarea>
    </div>
    <div>
      <div class="field-label">Preview <span class="count" data-count></span></div>
      <pre class="tree-preview" data-preview></pre>
    </div>
  </div>
  <label class="check" data-root hidden>
    <input type="checkbox" name="root" />
    <span>Also create the top folder <code></code></span>
  </label>
  <div class="notice" data-warnings hidden></div>`;

/** Wires up the paste fields and returns a function that gives the entries to create. */
function setupPaste(el, { keepRoot, onChange }) {
  const input = el.querySelector("[name=tree]");
  const rootRow = el.querySelector("[data-root]");
  const rootBox = el.querySelector("[name=root]");
  const warningBox = el.querySelector("[data-warnings]");
  rootBox.checked = keepRoot;
  let entries = [];

  const update = () => {
    const parsed = parseTree(input.value);
    rootRow.hidden = !parsed.root;
    if (parsed.root) rootRow.querySelector("code").textContent = parsed.root;
    entries =
      parsed.root && !rootBox.checked ? withoutRoot(parsed.entries, parsed.root) : parsed.entries;

    const folders = entries.filter((e) => e.is_dir).length;
    el.querySelector("[data-preview]").textContent = entriesToText(entries);
    el.querySelector("[data-count]").textContent = entries.length
      ? `${plural(folders, "folder")}, ${plural(entries.length - folders, "file")}`
      : "";
    warningBox.hidden = parsed.warnings.length === 0;
    warningBox.textContent = `Left out: ${parsed.warnings.join("; ")}`;
    onChange?.(parsed, entries);
  };
  input.addEventListener("input", update);
  rootBox.addEventListener("change", update);
  update();
  return () => entries;
}

const countText = (entries) => {
  const folders = entries.filter((e) => e.is_dir).length;
  return `${plural(folders, "folder")}, ${plural(entries.length - folders, "file")}`;
};

const githubFields = `
  <div class="field-label">Link to a public repository, or a folder inside it</div>
  <div class="row">
    <input type="text" name="repo" placeholder="https://github.com/owner/repo" spellcheck="false" />
    <button type="button" class="btn" data-load>Load</button>
  </div>
  <pre class="tree-preview" data-repo-preview>The structure appears here. The files are created empty.</pre>
  <div class="notice" data-repo-notes hidden></div>
  <div class="row spread">
    <span class="count" data-repo-count></span>
    <button type="button" class="btn" data-repo-template disabled>${icon("template")} Save as template</button>
  </div>`;

/** Wires up the GitHub fields and returns a function that gives the loaded entries. */
function setupGithub(el, { onLoad, saveTemplate }) {
  const input = el.querySelector("[name=repo]");
  const load = el.querySelector("[data-load]");
  const preview = el.querySelector("[data-repo-preview]");
  const notes = el.querySelector("[data-repo-notes]");
  const template = el.querySelector("[data-repo-template]");
  let repo = null;

  const show = (text, noteList) => {
    preview.textContent = text;
    notes.hidden = noteList.length === 0;
    notes.textContent = noteList.join(" ");
    template.disabled = !repo;
    el.querySelector("[data-repo-count]").textContent = repo ? countText(repo.entries) : "";
  };
  const run = async () => {
    if (load.disabled) return;
    load.disabled = true;
    repo = null;
    show("Loading...", []);
    try {
      const result = await loadRepo(input.value);
      if (result.entries.length > MAX_ENTRIES) {
        throw new Error(`This has ${result.entries.length} items, which is too many. Link to a folder inside it.`);
      }
      repo = result;
      show(entriesToText(repo.entries), repo.notes);
      onLoad(repo);
    } catch (e) {
      show("", [e.message]);
    }
    load.disabled = false;
  };
  load.addEventListener("click", run);
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    run();
  });
  template.addEventListener("click", async () => {
    template.disabled = true;
    // Stays disabled once it is saved
    template.disabled = Boolean(await saveTemplate(repo.name, repo.entries));
  });
  return () => repo?.entries || [];
}

export function showPasteTree() {
  let getEntries;
  return openModal({
    title: "Paste a structure",
    confirm: "Create",
    wide: true,
    body: pasteFields,
    setup: (el) => {
      const button = el.querySelector("[data-confirm]");
      getEntries = setupPaste(el, {
        keepRoot: true,
        onChange: (_, entries) => (button.disabled = entries.length === 0),
      });
      el.querySelector("textarea").focus();
    },
    submit: () => getEntries(),
  });
}

/**
 * New project dialog with four starting points.
 * `create({ name, location, entries })` returns an error message, or nothing when it worked.
 * `pickLocation()` resolves with a folder, or null when it is cancelled.
 */
export function showNewProject({ templates, tab = "blank", location, defaultLocation, pickLocation, create, removeTemplate, saveTemplate }) {
  let mode = tab;
  let getEntries;
  let getRepoEntries;
  let selected = templates[0]?.id;
  let nameEdited = false;

  const templateList = () =>
    templates
      .map((t) => {
        const files = t.entries.filter((e) => !e.is_dir).length;
        return `
          <div class="template ${t.id === selected ? "selected" : ""}">
            <button type="button" class="template-pick" data-template="${escapeHtml(t.id)}" aria-pressed="${t.id === selected}">
              <strong>${escapeHtml(t.name)}</strong>
              <span>${t.builtIn ? "Starter" : "Yours"}, ${plural(files, "file")}${t.entries.some((e) => e.content) ? " with code" : ", all empty"}</span>
            </button>
            ${t.builtIn ? "" : `<button type="button" class="icon-btn danger" data-remove-template="${escapeHtml(t.id)}" title="Delete template">${icon("trash")}</button>`}
          </div>`;
      })
      .join("");

  return openModal({
    title: "New project",
    confirm: "Create project",
    wide: true,
    body: `
      <div class="field-label">Project name</div>
      <input type="text" name="name" placeholder="my-app" spellcheck="false" autofocus />
      <div class="location">
        <span class="path" data-location></span>
        <button type="button" class="link" data-default-location>Use default</button>
        <button type="button" class="link" data-change-location>Change folder</button>
      </div>
      <div class="tabs" role="tablist">
        <button type="button" role="tab" data-mode="blank">Blank</button>
        <button type="button" role="tab" data-mode="paste">Paste a tree</button>
        <button type="button" role="tab" data-mode="template">Template</button>
        <button type="button" role="tab" data-mode="github">GitHub</button>
      </div>
      <div data-panel="blank" class="panel-note">Starts with an empty folder.</div>
      <div data-panel="paste">${pasteFields}</div>
      <div data-panel="template" class="split">
        <div class="template-list"></div>
        <pre class="tree-preview" data-template-preview></pre>
      </div>
      <div data-panel="github" class="stack">${githubFields}</div>
      <div class="notice error" data-error hidden></div>`,
    setup: (el) => {
      const name = el.querySelector("[name=name]");
      const showMode = () => {
        el.querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== mode));
        el.querySelectorAll("[data-mode]").forEach((b) => {
          b.classList.toggle("active", b.dataset.mode === mode);
          b.setAttribute("aria-selected", b.dataset.mode === mode);
        });
      };
      const showTemplates = () => {
        el.querySelector(".template-list").innerHTML = templateList();
        const current = templates.find((t) => t.id === selected);
        const entries = current ? fillName(current.entries, name.value.trim() || "my-app") : [];
        el.querySelector("[data-template-preview]").textContent = entriesToText(entries);
      };

      const showLocation = () => {
        const separator = location.includes("\\") ? "\\" : "/";
        const folder = location.endsWith(separator) ? location : location + separator;
        el.querySelector("[data-location]").textContent = `Saved in ${folder}${name.value.trim()}`;
        el.querySelector("[data-default-location]").hidden = location === defaultLocation;
      };
      el.querySelector("[data-change-location]").addEventListener("click", async () => {
        location = (await pickLocation(location)) || location;
        showLocation();
      });
      el.querySelector("[data-default-location]").addEventListener("click", () => {
        location = defaultLocation;
        showLocation();
      });

      name.addEventListener("input", () => {
        nameEdited = name.value !== "";
        showLocation();
        showTemplates();
      });
      getEntries = setupPaste(el, {
        keepRoot: false,
        onChange: ({ root }) => {
          if (!nameEdited) name.value = root || "";
          showLocation();
        },
      });
      getRepoEntries = setupGithub(el, {
        saveTemplate,
        onLoad: (repo) => {
          if (!nameEdited) name.value = repo.name;
          showLocation();
        },
      });
      el.querySelector(".tabs").addEventListener("click", (e) => {
        const button = e.target.closest("[data-mode]");
        if (!button) return;
        mode = button.dataset.mode;
        showMode();
      });
      el.querySelector(".template-list").addEventListener("click", async (e) => {
        const remove = e.target.closest("[data-remove-template]");
        const pick = e.target.closest("[data-template]");
        if (remove) {
          const id = remove.dataset.removeTemplate;
          if (!(await removeTemplate(templates.find((t) => t.id === id)))) return;
          templates = templates.filter((t) => t.id !== id);
          if (selected === id) selected = templates[0]?.id;
        } else if (pick) {
          selected = pick.dataset.template;
        }
        showTemplates();
      });
      showMode();
      showTemplates();
    },
    submit: async (el) => {
      const name = el.querySelector("[name=name]").value.trim();
      const errorBox = el.querySelector("[data-error]");
      const entries =
        mode === "paste" ? getEntries()
        : mode === "template" ? fillName(templates.find((t) => t.id === selected)?.entries || [], name)
        : mode === "github" ? getRepoEntries()
        : [];
      const error = !name ? "Enter a project name."
        : mode === "paste" && !entries.length ? "Paste a structure first."
        : mode === "github" && !entries.length ? "Load a repository first."
        : await create({ name, location, entries });
      errorBox.hidden = !error;
      errorBox.textContent = error || "";
      return error ? undefined : true;
    },
  });
}

/**
 * `load(includeContents)` resolves with the project's entries, or undefined when it fails.
 * Resolves with { name, entries }.
 */
export function showSaveTemplate(projectName, load) {
  const loaded = {};
  const getEntries = async (el) => {
    const contents = el.querySelector("[name=contents]").checked;
    loaded[contents] ||= await load(contents);
    if (!loaded[contents]) return null;
    return el.querySelector("[name=rename]").checked
      ? markName(loaded[contents], projectName)
      : { entries: loaded[contents], places: [] };
  };

  return openModal({
    title: "Save as template",
    confirm: "Save",
    body: `
      <div class="field-label">Template name</div>
      <input type="text" name="name" value="${escapeHtml(projectName)}" spellcheck="false" autofocus />
      <label class="check">
        <input type="checkbox" name="contents" />
        <span>Include file contents (text files up to 100 KB)</span>
      </label>
      <label class="check">
        <input type="checkbox" name="rename" checked />
        <span>Replace "${escapeHtml(projectName)}" with the name of each new project</span>
      </label>
      <div class="rows places" data-places></div>
      <div class="notice">The contents of .env and key files are never saved. Check that no other file holds passwords.</div>`,
    setup: (el) => {
      const box = el.querySelector("[data-places]");
      let latest = 0;
      const show = async () => {
        const run = ++latest;
        const result = await getEntries(el);
        if (run !== latest || !result) return;
        const { places } = result;
        box.hidden = !el.querySelector("[name=rename]").checked;
        box.innerHTML = places.length
          ? places.map((p) => `<div><span>${escapeHtml(p.path)}</span><span class="muted">${plural(p.count, "place")}</span></div>`).join("")
          : `<div class="muted">The name was not found${el.querySelector("[name=contents]").checked ? "" : " in the file names. Include the contents to look there too"}.</div>`;
      };
      el.querySelectorAll("[type=checkbox]").forEach((box) => box.addEventListener("change", show));
      show();
    },
    submit: async (el) => {
      const name = el.querySelector("[name=name]").value.trim();
      const result = name && (await getEntries(el));
      return result ? { name, entries: result.entries } : undefined;
    },
  });
}
