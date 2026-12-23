import logo from "./assets/logo.svg";
import { escapeHtml, icon } from "./ui/dom.js";

const FILE_COLORS = {
  js: "yellow", mjs: "yellow", cjs: "yellow", jsx: "cyan", tsx: "cyan", ts: "blue", vue: "green",
  html: "orange", css: "blue", scss: "pink", svg: "orange", json: "green", yaml: "green", yml: "green",
  toml: "green", md: "cyan", rs: "orange", py: "blue", go: "cyan", java: "red", kt: "pink",
  rb: "red", cs: "green", c: "blue", h: "blue", cpp: "blue", png: "pink", jpg: "pink", jpeg: "pink",
  gif: "pink", ico: "pink", webp: "pink",
};

const fileIcon = (name) => icon("file", FILE_COLORS[name.split(".").pop().toLowerCase()] || "");

export const shell = () => `
  <aside id="sidebar"></aside>
  <main>
    <header id="topbar"></header>
    <div id="workspace">
      <section class="panel tree-panel" aria-label="Files">
        <div class="panel-header search">
          ${icon("search")}
          <input type="text" id="search" placeholder="Search files and folders (Ctrl+F)" spellcheck="false" />
          <span class="count" id="search-count"></span>
        </div>
        <div id="tree"></div>
      </section>
      <section class="panel preview-panel" aria-label="Preview">
        <div class="panel-header" id="preview-tabs"></div>
        <pre id="preview"></pre>
      </section>
    </div>
    <div id="welcome">
      <img class="welcome-logo" src="${logo}" alt="" />
      <h2>Welcome to Structure Studio</h2>
      <p>Create a project, paste a structure from an AI chat, or drop a folder here to import it.</p>
      <div class="welcome-actions">
        <button class="btn primary" data-action="new-project">${icon("plus")} New project</button>
        <button class="btn" data-action="new-from-tree">${icon("paste")} Paste a tree</button>
        <button class="btn" data-action="new-from-github">${icon("github")} From GitHub</button>
        <button class="btn" data-action="import">${icon("import")} Import folder</button>
      </div>
    </div>
  </main>`;

export function sidebar(state, dark) {
  const items = state.projects
    .map((p) => {
      const id = escapeHtml(p.id);
      return `
        <div class="project ${p.id === state.projectId ? "active" : ""}">
          <button class="project-pick" data-action="select" data-id="${id}" title="${escapeHtml(p.path)}">
            ${icon(p.is_imported ? "link" : "folder")}
            <span>${escapeHtml(p.name)}</span>
          </button>
          <button class="icon-btn" data-action="rename-project" data-id="${id}" title="Rename">${icon("pencil")}</button>
          <button class="icon-btn danger" data-action="delete-project" data-id="${id}" title="${p.is_imported ? "Remove from list" : "Delete"}">${icon(p.is_imported ? "close" : "trash")}</button>
        </div>`;
    })
    .join("");
  return `
    <div class="brand">
      <img class="logo" src="${logo}" alt="" />
      <h1>Structure Studio</h1>
      <button class="icon-btn" data-action="theme" title="${dark ? "Light mode" : "Dark mode"}">${icon(dark ? "sun" : "moon")}</button>
    </div>
    <button class="btn quick" data-action="palette">${icon("search")}<span>Quick actions</span><kbd>Ctrl K</kbd></button>
    <div class="section-title">Projects <span class="count">${state.projects.length}</span></div>
    <nav>${items || `<p class="muted">No projects yet.</p>`}</nav>
    <div class="sidebar-footer">
      <button class="btn primary" data-action="new-project">${icon("plus")} New project</button>
      <button class="btn" data-action="import">${icon("import")} Import folder</button>
    </div>`;
}

export function topbar(state, project) {
  const button = (action, iconName, label, title, extra = "") =>
    `<button class="btn" data-action="${action}" title="${escapeHtml(title)}" ${extra}>${icon(iconName)}<span>${label}</span></button>`;
  const undo = state.view?.undo_label;
  return `
    <h2 title="${escapeHtml(project.path)}">${escapeHtml(project.name)}</h2>
    <div class="actions">
      <button class="icon-btn" data-action="undo" title="${escapeHtml(undo ? `Undo ${undo} (Ctrl+Z)` : "Nothing to undo")}" ${undo ? "" : "disabled"}>${icon("undo")}</button>
      <button class="icon-btn" data-action="filters" title="Hidden files">${icon("filter")}</button>
      <button class="icon-btn" data-action="save-template" title="Save as template">${icon("template")}</button>
      <button class="icon-btn" data-action="open-vscode" title="Open in VS Code">${icon("code")}</button>
      <button class="icon-btn" data-action="open-terminal" title="Open in a terminal">${icon("terminal")}</button>
      <button class="icon-btn" data-action="health" title="Health check">${icon("health")}</button>
      <span class="divider"></span>
      ${button("add-folder", "folderPlus", "Folder", "New folder")}
      ${button("add-file", "filePlus", "File", "New file")}
      ${button("paste-tree", "paste", "Paste tree", "Create files from a pasted structure")}
      <span class="divider"></span>
      ${button("apply-ai", "apply", "Apply AI reply", "Paste an AI reply and review its changes")}
      ${button("zip", "archive", "ZIP", "Export as ZIP")}
      <button class="btn primary" data-action="ai-export" title="Copy the structure and code for an AI chat">${icon("sparkles")}<span>Export for AI</span></button>
    </div>`;
}

function highlight(name, query) {
  const at = query ? name.toLowerCase().indexOf(query) : -1;
  if (at < 0) return escapeHtml(name);
  const end = at + query.length;
  return `${escapeHtml(name.slice(0, at))}<mark>${escapeHtml(name.slice(at, end))}</mark>${escapeHtml(name.slice(end))}`;
}

/** Returns { html, matches } for the visible part of the tree. */
export function treeRows(root, expanded, search) {
  const query = search.trim().toLowerCase();
  let matches = 0;

  const row = (node, parent, depth) => {
    const hit = !query || node.name.toLowerCase().includes(query);
    if (query && hit) matches++;
    const open = query ? true : expanded.has(node.path);
    const children = node.is_dir && open ? node.children.map((c) => row(c, node.path, depth + 1)).join("") : "";
    // While searching, a folder stays visible when something inside it matches
    if (!hit && !children) return "";

    const path = escapeHtml(node.path);
    const name = escapeHtml(node.name);
    return `
      <div class="tree-row" data-action="toggle" data-path="${path}" data-name="${name}" data-parent="${escapeHtml(parent)}" data-dir="${node.is_dir}" style="--depth:${depth}">
        <span class="chevron ${open ? "expanded" : ""}">${node.is_dir ? icon("chevron") : ""}</span>
        ${node.is_dir ? icon("folder", "folder") : fileIcon(node.name)}
        <span class="name">${highlight(node.name, query)}</span>
        <span class="row-actions">
          ${node.is_dir ? `
            <button class="icon-btn" data-action="add-folder" data-path="${path}" title="New folder inside">${icon("folderPlus")}</button>
            <button class="icon-btn" data-action="add-file" data-path="${path}" title="New file inside">${icon("filePlus")}</button>` : ""}
          <button class="icon-btn" data-action="rename-entry" data-path="${path}" data-name="${name}" title="Rename">${icon("pencil")}</button>
          <button class="icon-btn danger" data-action="delete-entry" data-path="${path}" data-name="${name}" title="Move to Recycle Bin">${icon("trash")}</button>
        </span>
      </div>${children}`;
  };

  const rows = root.children.map((c) => row(c, root.path, 0)).join("");
  const empty = query
    ? `<p class="empty">Nothing matches your search.</p>`
    : `<div class="empty"><p>This project is empty.</p><button class="btn" data-action="paste-tree">${icon("paste")} Paste a tree</button></div>`;
  return { html: rows || empty, matches: query ? matches : null };
}

export const previewTabs = (tab) => `
  <div class="tabs" role="tablist">
    <button role="tab" class="${tab === "tree" ? "active" : ""}" aria-selected="${tab === "tree"}" data-action="tab" data-tab="tree">Tree</button>
    <button role="tab" class="${tab === "flat" ? "active" : ""}" aria-selected="${tab === "flat"}" data-action="tab" data-tab="flat">Paths</button>
  </div>
  <button class="icon-btn" data-action="copy" title="Copy">${icon("copy")}</button>
  <button class="icon-btn" data-action="save-text" title="Save as .txt or .md">${icon("save")}</button>
  <button class="icon-btn" data-action="save-image" title="Save as image">${icon("image")}</button>`;
