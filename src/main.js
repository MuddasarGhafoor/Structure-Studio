import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ask, open, save } from "@tauri-apps/plugin-dialog";

import { compareFile, parseReply } from "./lib/aiReply.js";
import { buildAiExport, estimateTokens, formatTokens } from "./lib/aiExport.js";
import { starters } from "./lib/starters.js";
import { svgToPng } from "./lib/treeImage.js";
import { LAST_EXPORT, showAiExport } from "./ui/aiExportModal.js";
import { showPasteReply, showReview } from "./ui/applyModal.js";
import { plural, toast } from "./ui/dom.js";
import { showFilters, showImport } from "./ui/filters.js";
import { fixFor, showHealth } from "./ui/healthModal.js";
import { showTreeImage } from "./ui/imageModal.js";
import { showParts } from "./ui/partsModal.js";
import { isModalOpen, showPrompt } from "./ui/modal.js";
import { openPalette } from "./ui/palette.js";
import { showNewProject, showPasteTree, showSaveTemplate } from "./ui/structureModals.js";
import { enableTreeDrag } from "./ui/treeDrag.js";
import * as views from "./views.js";

const state = {
  projects: [],
  projectId: null,
  view: null, // { tree, ascii, flat, undo_label }
  expanded: new Set(),
  search: "",
  tab: "tree",
};

const $ = (id) => document.getElementById(id);
const currentProject = () => state.projects.find((p) => p.id === state.projectId);
const isDark = () => document.documentElement.classList.contains("dark");

// ─── Rendering ─────────────────────────────────────────────────────

function renderSidebar() {
  const scroll = document.querySelector("#sidebar nav")?.scrollTop || 0;
  $("sidebar").innerHTML = views.sidebar(state, isDark());
  document.querySelector("#sidebar nav").scrollTop = scroll;
}

function renderTree() {
  const { html, matches } = views.treeRows(state.view.tree, state.expanded, state.search);
  $("tree").dataset.root = state.view.tree.path;
  $("tree").innerHTML = html;
  $("search-count").textContent = matches === null ? "" : `${matches} found`;
}

const previewText = () => (state.tab === "tree" ? state.view.ascii : `${state.view.flat.join("\n")}\n`);

function renderPreview() {
  $("preview-tabs").innerHTML = views.previewTabs(state.tab);
  $("preview").textContent = previewText();
}

function render() {
  const project = currentProject();
  const ready = Boolean(project && state.view);
  renderSidebar();
  $("topbar").hidden = !ready;
  $("workspace").hidden = !ready;
  $("welcome").hidden = Boolean(project);
  if (!ready) return;
  $("topbar").innerHTML = views.topbar(state, project);
  renderTree();
  renderPreview();
}

// ─── Helpers ───────────────────────────────────────────────────────

/** Runs an action and shows its error, if any, instead of failing silently. */
async function attempt(action) {
  try {
    return await action();
  } catch (e) {
    console.error(e);
    toast(String(e?.message || e), "error", 5000);
    return undefined;
  }
}

/** Calls an editing command that returns the refreshed project. */
function edit(command, args, done) {
  const projectId = state.projectId;
  return attempt(async () => {
    const view = await invoke(command, { projectId, ...args });
    if (state.projectId !== projectId) return;
    state.view = view;
    done?.();
    render();
  });
}

function selectProject(id) {
  state.projectId = id;
  state.view = null;
  state.search = "";
  state.expanded.clear();
  $("search").value = "";
  render();
  watchProject();
  return edit("get_project", {});
}

/** Without it, the list still refreshes when the window gets the focus. */
const watchProject = () =>
  invoke("watch_project", { projectId: state.projectId }).catch((e) => console.warn("Not watching the folder:", e));

let refreshing = false;
let refreshAgain = false;

/** Shows changes that other apps made in the open project. */
async function refresh() {
  if (!state.view) return;
  if (refreshing) {
    refreshAgain = true;
    return;
  }
  // Drawing the list again would end a drag
  if (document.body.classList.contains("dragging")) {
    setTimeout(refresh, 500);
    return;
  }
  refreshing = true;
  const { projectId, view: before } = state;
  const view = await attempt(() => invoke("get_project", { projectId }));
  refreshing = false;
  if (view && state.view === before && JSON.stringify(view) !== JSON.stringify(before)) {
    state.view = view;
    render();
  }
  if (refreshAgain) {
    refreshAgain = false;
    refresh();
  }
}

/** Keeps folders open after they, or a folder above them, were renamed or moved. */
function remapExpanded(from, to) {
  const separator = from.includes("\\") ? "\\" : "/";
  state.expanded = new Set(
    [...state.expanded].map((p) => (p === from || p.startsWith(from + separator) ? to + p.slice(from.length) : p))
  );
}

const joinPath = (folder, name) => `${folder}${folder.includes("\\") ? "\\" : "/"}${name}`;
const parentOf = (path) => path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));

// ─── Projects ──────────────────────────────────────────────────────

async function newProject(tab) {
  const saved = (await attempt(() => invoke("list_templates"))) || [];
  const defaultLocation = await attempt(() => invoke("default_location"));
  if (!defaultLocation) return;
  await showNewProject({
    tab,
    templates: [...saved, ...starters],
    defaultLocation,
    location: localStorage.getItem("location") || defaultLocation,
    pickLocation: (current) =>
      attempt(() => open({ directory: true, defaultPath: current, title: "Choose where to save the project" })),
    create: async ({ name, location, entries }) => {
      let project;
      try {
        project = await invoke("create_project", { projectName: name, location });
      } catch (e) {
        return String(e);
      }
      // Suggest the same folder next time
      if (location === defaultLocation) localStorage.removeItem("location");
      else localStorage.setItem("location", location);
      state.projects.push(project);
      await selectProject(project.id);
      if (entries.length) await createStructure(project.path, entries);
      else toast(`Created ${project.name}`, "success");
      return undefined;
    },
    saveTemplate: (name, entries) =>
      attempt(async () => {
        const template = await invoke("add_template", { name, entries });
        toast(`Saved the template ${template.name}`, "success");
        return template;
      }),
    removeTemplate: async (template) => {
      const sure = await ask(`Delete the template "${template.name}"?`, {
        title: "Delete template", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel",
      });
      if (!sure) return false;
      return (await attempt(async () => (await invoke("delete_template", { templateId: template.id }), true))) || false;
    },
  });
}

async function importFolder(path) {
  const folderPath = path || (await attempt(() => open({ directory: true, title: "Select a folder to import" })));
  if (!folderPath) return;
  const options = await showImport(folderPath);
  if (!options) return;
  await attempt(async () => {
    const project = await invoke("import_project", { folderPath, ...options });
    state.projects.push(project);
    await selectProject(project.id);
    toast(`Imported ${project.name}`, "success");
  });
}

async function renameProject(id) {
  const project = state.projects.find((p) => p.id === id);
  const newName = await showPrompt("Rename project", project.name, "", "Rename");
  if (!newName || newName === project.name) return;
  await attempt(async () => {
    const updated = await invoke("rename_project", { projectId: id, newName });
    state.projects = state.projects.map((p) => (p.id === id ? updated : p));
    if (id === state.projectId && updated.path !== project.path) {
      await selectProject(id);
    } else {
      render();
    }
    toast("Project renamed", "success");
  });
}

async function deleteProject(id) {
  const project = state.projects.find((p) => p.id === id);
  const sure = await attempt(() =>
    project.is_imported
      ? ask(`Remove "${project.name}" from Structure Studio?\nThe folder on your computer will not be deleted.`, {
          title: "Remove project", kind: "info", okLabel: "Remove", cancelLabel: "Cancel",
        })
      : ask(`Delete "${project.name}"?\nThis folder will be moved to the Recycle Bin:\n${project.path}`, {
          title: "Delete project", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel",
        })
  );
  if (!sure) return;
  await attempt(async () => {
    await invoke("delete_project", { projectId: id });
    state.projects = state.projects.filter((p) => p.id !== id);
    if (state.projectId === id) {
      state.projectId = null;
      state.view = null;
    }
    render();
    toast(project.is_imported ? `Removed ${project.name} from the list` : `Moved ${project.name} to the Recycle Bin`, "success");
  });
}

async function changeFilters() {
  const project = currentProject();
  const filters = await showFilters(project);
  if (!filters) return;
  await attempt(async () => {
    const updated = await invoke("update_filters", { projectId: project.id, ...filters });
    state.projects = state.projects.map((p) => (p.id === updated.id ? updated : p));
    await edit("get_project", {});
    watchProject();
  });
}

async function saveTemplate() {
  const { id, name } = currentProject();
  const chosen = await showSaveTemplate(name, (includeContents) =>
    attempt(() => invoke("template_entries", { projectId: id, includeContents }))
  );
  if (!chosen) return;
  await attempt(async () => {
    const template = await invoke("add_template", chosen);
    toast(`Saved the template ${template.name}`, "success");
  });
}

// ─── Editing ───────────────────────────────────────────────────────

async function addEntry(parentPath, isDir) {
  const name = await showPrompt(isDir ? "New folder" : "New file", "", isDir ? "components" : "index.js", "Create");
  if (!name) return;
  await edit("create_entry", { parentPath, name, isDir }, () => state.expanded.add(parentPath));
}

async function renameEntry(oldPath, name) {
  const newName = await showPrompt("Rename", name, "", "Rename");
  if (!newName || newName === name) return;
  await edit("rename_entry", { oldPath, newName }, () => remapExpanded(oldPath, joinPath(parentOf(oldPath), newName)));
}

// No question first: the item goes to the Recycle Bin and can be undone
const deleteEntry = (entryPath, name) =>
  edit("delete_entry", { entryPath }, () => toast(`Moved ${name} to the Recycle Bin. Ctrl+Z brings it back.`, "success", 5000));

const moveEntry = (entryPath, targetFolder) =>
  edit("move_entry", { entryPath, targetFolder }, () => {
    const name = entryPath.slice(parentOf(entryPath).length + 1);
    remapExpanded(entryPath, joinPath(targetFolder, name));
    state.expanded.add(targetFolder);
  });

function undo() {
  const label = state.view?.undo_label;
  if (!label) return undefined;
  return edit("undo_last", {}, () => toast(`Undid: ${label}`, "success"));
}

async function createStructure(parentPath, entries) {
  const projectId = state.projectId;
  await attempt(async () => {
    const result = await invoke("create_structure", { projectId, parentPath, entries });
    if (state.projectId !== projectId) return;
    state.view = result.view;
    // Open the first level so the result is visible
    state.view.tree.children.filter((c) => c.is_dir).forEach((c) => state.expanded.add(c.path));
    render();
    const skipped = result.skipped ? `, kept ${result.skipped} that already existed` : "";
    toast(`Created ${plural(result.created, "item")}${skipped}`, "success");
  });
}

async function pasteTree() {
  const entries = await showPasteTree();
  if (entries) await createStructure(currentProject().path, entries);
}

// ─── Health check ──────────────────────────────────────────────────

/** Opens the folders above an item, scrolls to it and marks it for a moment. */
function reveal(path) {
  state.search = "";
  $("search").value = "";
  const root = state.view.tree.path;
  for (let p = parentOf(path); p.length > root.length; p = parentOf(p)) state.expanded.add(p);
  renderTree();
  const row = [...document.querySelectorAll(".tree-row")].find((r) => r.dataset.path === path);
  if (!row) {
    toast("This item is hidden by the project's filters.", "info");
    return;
  }
  row.scrollIntoView({ block: "center" });
  row.classList.add("flash");
  setTimeout(() => row.classList.remove("flash"), 1600);
}

async function healthCheck() {
  const project = currentProject();
  const issues = await attempt(() => invoke("check_health", { projectId: project.id }));
  if (!issues || state.projectId !== project.id) return;
  const picked = await showHealth(issues, project.path);
  if (picked?.reveal) reveal(picked.reveal);
  if (picked?.fix) {
    await createStructure(project.path, [fixFor(picked.fix, project.name)]);
    await healthCheck();
  }
}

// ─── Apply AI changes ──────────────────────────────────────────────

const treePaths = (node, prefix = "") =>
  node.children.flatMap((c) => (c.is_dir ? treePaths(c, `${prefix}${c.name}/`) : [`${prefix}${c.name}`]));

async function applyAiReply() {
  const project = currentProject();
  const { tree } = state.view;
  let note = "";
  const files = await showPasteReply(async (text) => {
    const { files: found, unnamed, patches } = parseReply(text, treePaths(tree), tree.name);
    const left = [];
    if (unnamed) left.push(`${plural(unnamed, "code block")} without a file name`);
    if (patches) left.push(`${plural(patches, "patch", "patches")}, because only complete files can be applied`);
    if (!found.length) {
      throw new Error(
        left.length
          ? `No files to apply. Found ${left.join(" and ")}. Ask the AI to send complete files and write each path above its code block.`
          : "No code blocks found. Copy the whole reply, including the ``` lines."
      );
    }
    note = left.length ? `Left out ${left.join(" and ")}.` : "";
    const current = await invoke("read_for_apply", { projectId: project.id, paths: found.map((f) => f.path) });
    // Keys that the export replaced come from the current file again
    const hidden = found.map((file, i) => ({ ...file, current: current[i].content })).filter((f) => f.content.includes("HIDDEN_SECRET_"));
    const restored = hidden.length ? await invoke("restore_secrets", { files: hidden.map(({ path, content, current }) => ({ path, content, current })) }) : [];
    hidden.forEach((file, i) => {
      const target = found.find((f) => f.path === file.path);
      target.content = restored[i].content.replaceAll("\r\n", "\n");
      if (restored[i].unknown) {
        target.warnings.push("Has a hidden key or password that this file did not have before. Fill it in yourself.");
      }
    });
    return found.map((file, i) =>
      current[i].problem
        ? { ...file, status: "blocked", reason: current[i].problem }
        : compareFile(file, current[i].content)
    );
  });
  if (!files) return;
  const chosen = await showReview(files, note);
  if (!chosen || state.projectId !== project.id) return;
  await edit(
    "apply_files",
    { files: chosen.map(({ path, content, current }) => ({ path, content, expected: current })) },
    () => toast(`Applied ${plural(chosen.length, "file")}. Ctrl+Z undoes it.`, "success", 5000)
  );
}

// ─── Quick actions ─────────────────────────────────────────────────

const openIn = (app) => attempt(() => invoke("open_project_in", { projectId: state.projectId, app }));

function showPalette() {
  const items = [];
  const add = (action, iconName, label, hint = "") =>
    items.push({ icon: iconName, label, hint, run: () => actions[action]({}) });

  if (state.view) {
    add("open-vscode", "code", "Open in VS Code");
    add("open-terminal", "terminal", "Open in a terminal");
    add("open-folder", "folder", "Open in File Explorer");
    add("add-file", "filePlus", "New file");
    add("add-folder", "folderPlus", "New folder");
    add("paste-tree", "paste", "Paste a tree into this project");
    add("ai-export", "sparkles", "Export for AI");
    add("apply-ai", "apply", "Apply AI changes");
    add("health", "health", "Health check");
    add("copy", "copy", "Copy the structure");
    add("save-text", "save", "Save the structure as .txt or .md");
    add("save-image", "image", "Save the structure as an image");
    add("zip", "archive", "Export as ZIP");
    add("save-template", "template", "Save as template");
    add("filters", "filter", "Hidden files");
    if (state.view.undo_label) add("undo", "undo", `Undo ${state.view.undo_label}`, "Ctrl+Z");
  }
  add("new-project", "plus", "New project");
  add("new-from-tree", "paste", "New project from a pasted tree");
  add("new-from-github", "github", "New project from GitHub");
  add("import", "import", "Import folder");
  add("theme", isDark() ? "sun" : "moon", isDark() ? "Light mode" : "Dark mode");

  for (const project of state.projects) {
    if (project.id === state.projectId) continue;
    items.push({ icon: "folder", label: project.name, hint: "Project", run: () => selectProject(project.id) });
  }
  const addFiles = (node) => {
    for (const child of node.children) {
      const hint = child.path.slice(state.view.tree.path.length + 1);
      items.push({
        icon: child.is_dir ? "folder" : "file", label: child.name, hint, onlyWhenSearching: true,
        run: () => reveal(child.path),
      });
      addFiles(child);
    }
  };
  if (state.view) addFiles(state.view.tree);
  openPalette(items);
}

// ─── Exports ───────────────────────────────────────────────────────

async function copyPreview() {
  await attempt(async () => {
    await writeText(previewText());
    toast("Copied", "success");
  });
}

async function savePreview() {
  const { name } = currentProject();
  await attempt(async () => {
    const savePath = await save({
      defaultPath: `${name}-structure.txt`,
      filters: [{ name: "Text", extensions: ["txt"] }, { name: "Markdown", extensions: ["md"] }],
    });
    if (!savePath) return;
    const markdown = /\.md$/i.test(savePath);
    const content = markdown ? `# ${name}\n\n\`\`\`text\n${previewText()}\`\`\`\n` : previewText();
    await invoke("save_text_file", { savePath, content });
    toast(`Saved to ${savePath}`, "success", 5000);
  });
}

async function saveImage() {
  const { name } = currentProject();
  const choice = await showTreeImage(state.view.tree, isDark());
  if (!choice) return;
  const { image, format } = choice;
  await attempt(async () => {
    const savePath = await save({
      defaultPath: `${name}-structure.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    if (!savePath) return;
    if (format === "svg") await invoke("save_text_file", { savePath, content: image.svg });
    else await invoke("save_binary_file", { savePath, bytes: Array.from(await svgToPng(image)) });
    toast(`Saved to ${savePath}`, "success", 5000);
  });
}

async function exportZip() {
  await attempt(async () => {
    const savePath = await save({
      defaultPath: `${currentProject().name}.zip`,
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    });
    if (!savePath) return;
    await invoke("export_as_zip", { projectId: state.projectId, savePath });
    toast(`Saved to ${savePath}`, "success", 5000);
  });
}

async function exportForAi() {
  const project = currentProject();
  const { tree, ascii } = state.view;
  const saveSelections = (selections) =>
    attempt(async () => {
      const updated = await invoke("save_selections", { projectId: project.id, selections });
      state.projects = state.projects.map((p) => (p.id === updated.id ? updated : p));
      return true;
    });
  const choice = await showAiExport(tree, {
    changed: attempt(() => invoke("changed_files", { projectId: project.id })),
    selections: project.selections,
    saveSelections,
    maxTokens: Number(localStorage.getItem("maxTokens")) || 0,
  });
  if (!choice) return;
  localStorage.setItem("maxTokens", choice.maxTokens);
  await attempt(async () => {
    const files = await invoke("read_files", {
      projectId: project.id, paths: choice.paths, hideSecrets: choice.hideSecrets,
    });
    const parts = buildAiExport({
      name: project.name,
      tree: choice.includeTree ? ascii : null,
      instruction: choice.instruction,
      maxTokens: choice.maxTokens,
      files: files.map((f) => ({ ...f, path: f.path.slice(tree.path.length + 1).replaceAll("\\", "/") })),
    });
    if (choice.action === "save") {
      const savePath = await save({
        defaultPath: `${project.name}-for-ai.md`,
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (!savePath) return;
      if (parts.length === 1) await invoke("save_text_file", { savePath, content: parts[0].text });
      else await invoke("save_parts", { savePath, parts: parts.map((p) => p.text) });
    } else if (parts.length === 1) {
      await writeText(parts[0].text);
    } else {
      await showParts(parts, choice.maxTokens, (text) => attempt(() => writeText(text).then(() => true)));
    }
    const saved = state.projects.find((p) => p.id === project.id)?.selections || [];
    if (choice.selection.length) {
      await saveSelections([
        { name: LAST_EXPORT, paths: choice.selection },
        ...saved.filter((s) => s.name !== LAST_EXPORT),
      ]);
    }
    const skipped = files.filter((f) => f.skipped).length;
    const hidden = files.reduce((sum, f) => sum + f.hidden, 0);
    const length = parts.reduce((sum, p) => sum + p.text.length, 0);
    toast(
      `${choice.action === "save" ? "Saved" : parts.length > 1 ? "Exported" : "Copied"} about ${formatTokens(estimateTokens(length))} tokens` +
        (parts.length > 1 ? ` in ${parts.length} parts` : "") +
        (hidden ? `, hid ${plural(hidden, "key or password", "keys and passwords")}` : "") +
        (skipped ? `, left out ${plural(skipped, "file")} (too large or not text)` : ""),
      "success",
      5000
    );
  });
}

// ─── Theme ─────────────────────────────────────────────────────────

function toggleTheme() {
  const dark = !isDark();
  document.documentElement.classList.toggle("dark", dark);
  localStorage.setItem("theme", dark ? "dark" : "light");
  renderSidebar();
}

// ─── Events ────────────────────────────────────────────────────────

const actions = {
  "new-project": () => newProject("blank"),
  "new-from-tree": () => newProject("paste"),
  "new-from-github": () => newProject("github"),
  import: () => importFolder(),
  select: ({ id }) => id !== state.projectId && selectProject(id),
  "rename-project": ({ id }) => renameProject(id),
  "delete-project": ({ id }) => deleteProject(id),
  theme: toggleTheme,
  filters: changeFilters,
  "save-template": saveTemplate,
  "add-folder": ({ path }) => addEntry(path || currentProject().path, true),
  "add-file": ({ path }) => addEntry(path || currentProject().path, false),
  "rename-entry": ({ path, name }) => renameEntry(path, name),
  "delete-entry": ({ path, name }) => deleteEntry(path, name),
  undo,
  "paste-tree": pasteTree,
  health: healthCheck,
  palette: showPalette,
  "open-vscode": () => openIn("vscode"),
  "open-terminal": () => openIn("terminal"),
  "open-folder": () => openIn("explorer"),
  zip: exportZip,
  "ai-export": exportForAi,
  "apply-ai": applyAiReply,
  copy: copyPreview,
  "save-text": savePreview,
  "save-image": saveImage,
  tab: ({ tab }) => {
    state.tab = tab;
    renderPreview();
  },
  toggle: ({ path, dir }) => {
    if (dir !== "true" || state.search.trim()) return;
    if (!state.expanded.delete(path)) state.expanded.add(path);
    renderTree();
  },
};

function start() {
  $("app").innerHTML = views.shell();

  $("app").addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (el) actions[el.dataset.action](el.dataset);
  });
  $("search").addEventListener("input", (e) => {
    state.search = e.target.value;
    renderTree();
  });
  document.addEventListener("keydown", (e) => {
    if (isModalOpen() || !(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === "k") {
      e.preventDefault();
      showPalette();
    }
    if (!state.view) return;
    if (key === "f") {
      e.preventDefault();
      $("search").select();
    } else if (key === "z" && !e.shiftKey && !e.target.closest("input, textarea")) {
      e.preventDefault();
      undo();
    }
  });
  enableTreeDrag($("tree"), moveEntry);

  // Folders dropped from File Explorer
  attempt(() =>
    getCurrentWebview().onDragDropEvent(({ payload }) => {
      document.body.classList.toggle("file-drop", payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop" && payload.paths.length && !isModalOpen()) importFolder(payload.paths[0]);
    })
  );

  attempt(() => listen("project-changed", ({ payload }) => payload === state.projectId && refresh()));
  window.addEventListener("focus", refresh);

  render();
  attempt(async () => {
    state.projects = await invoke("list_projects");
    render();
  });
}

start();
