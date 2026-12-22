import { invoke } from "@tauri-apps/api/core";
import { open, save, ask, message } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";

// ─── Application State ─────────────────────────────────────────────

const state = {
  projects: [],
  currentProjectId: null,
  treeData: null,
  expandedNodes: new Set(),
  activeTab: "tree", // "tree" | "flat"
  asciiPreview: "",
  flatPreview: [],
  isLoading: false,
};

// ─── Default Skip Patterns ─────────────────────────────────────────

const DEFAULT_SKIP_PATTERNS = [
  "node_modules",
  ".next",
  ".git",
  "dist",
  "build",
  ".vscode",
  "coverage",
  ".turbo",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
  "target",
  ".DS_Store",
  "Thumbs.db",
  ".idea",
  ".gradle",
  ".mvn",
];

// ─── Utility Helpers ───────────────────────────────────────────────

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function getProjectById(id) {
  return state.projects.find((p) => p.id === id);
}

function getCurrentProject() {
  if (!state.currentProjectId) return null;
  return getProjectById(state.currentProjectId);
}

function showToast(msg, type = "info", duration = 3000) {
  const existing = document.querySelector(".toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  const icons = {
    success: "\u2713",
    error: "\u2717",
    info: "\u24d8",
    warning: "\u26a0",
  };
  toast.innerHTML = `<span>${icons[type] || ""}</span><span>${escapeHtml(msg)}</span>`;
  document.body.appendChild(toast);

  setTimeout(() => {
    toast.style.transition = "opacity 200ms";
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 200);
  }, duration);
}

function getFileExtensionIcon(name) {
  const ext = name.split(".").pop().toLowerCase();
  const iconMap = {
    js: "\u{1f4e6}", ts: "\u{1f4e6}", jsx: "\u269b\ufe0f", tsx: "\u269b\ufe0f",
    rs: "\u{1f5e8}\ufe0f", go: "\u{1f40d}", py: "\u{1f40d}", rb: "\u{1f48e}",
    java: "\u2615", cpp: "\u2699\ufe0f", c: "\u2699\ufe0f", h: "\u2699\ufe0f",
    html: "\u{1f310}", css: "\u{1f3a8}", scss: "\u{1f3a8}", less: "\u{1f3a8}",
    json: "\u{1f4c4}", yaml: "\u{1f4c4}", yml: "\u{1f4c4}", toml: "\u{1f4c4}",
    md: "\u{1f4dd}", txt: "\u{1f4c4}", svg: "\u{1f3a8}",
    png: "\u{1f5bc}\ufe0f", jpg: "\u{1f5bc}\ufe0f", gif: "\u{1f5bc}\ufe0f", ico: "\u{1f5bc}\ufe0f",
    lock: "\u{1f512}", env: "\u{1f4e6}",
  };
  return iconMap[ext] || "\u{1f4c4}";
}

// ─── Prompt Modal (Reusable) ───────────────────────────────────────

function showPrompt(title, defaultValue = "", placeholder = "") {
  return new Promise((resolve) => {
    let modal = document.getElementById("prompt-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "prompt-modal";
      document.body.appendChild(modal);
    }

    modal.className = "modal-overlay";
    modal.innerHTML = `
      <div class="modal" style="width: 400px;">
        <div class="modal-header">
          <h3>${escapeHtml(title)}</h3>
          <button class="modal-close" data-action="cancel">&times;</button>
        </div>
        <div class="modal-body">
          <input type="text" id="prompt-input" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}" autofocus />
        </div>
        <div class="modal-footer">
          <button class="modal-btn cancel" data-action="cancel">Cancel</button>
          <button class="modal-btn confirm" data-action="ok">OK</button>
        </div>
      </div>
    `;

    const input = modal.querySelector("#prompt-input");

    function cleanup() {
      modal.className = "modal-overlay hidden";
    }

    function onOk() {
      const val = input.value.trim();
      cleanup();
      resolve(val || null);
    }

    function onCancel() {
      cleanup();
      resolve(null);
    }

    modal.querySelector('[data-action="ok"]').addEventListener("click", onOk);
    modal.querySelector('[data-action="cancel"]').addEventListener("click", onCancel);
    modal.querySelector(".modal-close").addEventListener("click", onCancel);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") onOk();
      if (e.key === "Escape") onCancel();
    });

    setTimeout(() => input.focus(), 50);
  });
}

// ─── Import Modal ──────────────────────────────────────────────────

function showImportModal(folderPath) {
  return new Promise((resolve) => {
    const folderName = folderPath.split(/[\\/]/).pop() || "Imported Project";
    let patterns = [...DEFAULT_SKIP_PATTERNS];

    let modal = document.getElementById("import-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "import-modal";
      document.body.appendChild(modal);
    }

    function render() {
      modal.className = "modal-overlay";
      modal.innerHTML = `
        <div class="modal">
          <div class="modal-header">
            <h3>Import Folder</h3>
            <button class="modal-close" id="import-close">&times;</button>
          </div>
          <div class="modal-body">
            <label>Project Name</label>
            <input type="text" id="import-name" value="${escapeHtml(folderName)}" />
            <label>Folder Path</label>
            <div class="hint" style="margin-bottom: 12px; word-break: break-all; font-family: var(--font-mono); font-size: 12px; color: var(--text-secondary);">
              ${escapeHtml(folderPath)}
            </div>
            <label>Skip Patterns <span style="text-transform: none; font-weight: 400; letter-spacing: 0;">(folders/files to ignore)</span></label>
            <div class="skip-patterns-list" id="skip-chips">
              ${patterns.map((p, i) => `
                <span class="skip-chip" data-index="${i}">
                  ${escapeHtml(p)}
                  <span class="remove-chip" data-remove="${i}">&times;</span>
                </span>
              `).join("")}
            </div>
            <div class="add-pattern-row">
              <input type="text" id="new-pattern-input" placeholder="e.g. .env, logs" />
              <button class="add-pattern-btn" id="add-pattern-btn">+ Add</button>
            </div>
          </div>
          <div class="modal-footer">
            <button class="modal-btn cancel" id="import-cancel">Cancel</button>
            <button class="modal-btn confirm" id="import-ok">Import Project</button>
          </div>
        </div>
      `;

      // Bind events
      modal.querySelector("#import-close").addEventListener("click", () => {
        modal.className = "modal-overlay hidden";
        resolve(null);
      });

      modal.querySelector("#import-cancel").addEventListener("click", () => {
        modal.className = "modal-overlay hidden";
        resolve(null);
      });

      modal.querySelector("#import-ok").addEventListener("click", () => {
        const name = modal.querySelector("#import-name").value.trim();
        if (!name) {
          showToast("Project name is required", "warning");
          return;
        }
        modal.className = "modal-overlay hidden";
        resolve({ name, skip_patterns: patterns });
      });

      modal.querySelectorAll(".remove-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = parseInt(btn.getAttribute("data-remove"));
          patterns.splice(idx, 1);
          render();
        });
      });

      modal.querySelector("#add-pattern-btn").addEventListener("click", () => {
        const input = modal.querySelector("#new-pattern-input");
        const val = input.value.trim();
        if (val && !patterns.includes(val)) {
          patterns.push(val);
          render();
        }
      });

      modal.querySelector("#new-pattern-input").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          const val = e.target.value.trim();
          if (val && !patterns.includes(val)) {
            patterns.push(val);
            render();
          }
        }
      });
    }

    render();
  });
}

// ─── Project Management ────────────────────────────────────────────

async function loadProjects() {
  try {
    state.projects = await invoke("list_projects");
    render();
  } catch (e) {
    showToast("Failed to load projects", "error");
    console.error(e);
  }
}

async function handleCreateProject() {
  const name = await showPrompt("New Project", "", "My Awesome Project");
  if (!name) return;

  try {
    const project = await invoke("create_project", { projectName: name });
    state.projects.push(project);
    state.currentProjectId = project.id;
    await loadProjectTree();
    showToast(`Project "${project.name}" created`, "success");
  } catch (e) {
    showToast(e, "error");
  }
}

async function handleRenameProject(projectId) {
  const project = getProjectById(projectId);
  if (!project) return;

  const newName = await showPrompt("Rename Project", project.name);
  if (!newName || newName === project.name) return;

  try {
    const updated = await invoke("rename_project", { projectId, newName });
    const idx = state.projects.findIndex((p) => p.id === projectId);
    if (idx !== -1) state.projects[idx] = updated;
    if (state.currentProjectId === projectId) {
      await loadProjectTree();
    }
    render();
    showToast("Project renamed", "success");
  } catch (e) {
    showToast(e, "error");
  }
}

async function handleDeleteProject(projectId) {
  const project = getProjectById(projectId);
  if (!project) return;

  const confirmed = await ask(
    `Delete the project "${project.name}"?\nThis will permanently remove all its files and folders.`,
    { title: "Delete Project", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel" }
  );

  if (!confirmed) return;

  try {
    await invoke("delete_project", { projectId });
    state.projects = state.projects.filter((p) => p.id !== projectId);
    if (state.currentProjectId === projectId) {
      state.currentProjectId = null;
      state.treeData = null;
      state.asciiPreview = "";
      state.flatPreview = [];
    }
    render();
    showToast(`Project "${project.name}" deleted`, "success");
  } catch (e) {
    showToast(e, "error");
  }
}

async function handleImportProject() {
  try {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Select a folder to import",
    });

    if (!selected) return;

    const result = await showImportModal(selected);

    if (!result) return;

    const project = await invoke("import_project", {
      folderPath: selected,
      skipPatterns: result.skip_patterns,
      projectName: result.name,
    });

    state.projects.push(project);
    state.currentProjectId = project.id;
    await loadProjectTree();
    showToast(`Imported "${project.name}"`, "success");
  } catch (e) {
    showToast(e, "error");
  }
}

// ─── Tree Operations ───────────────────────────────────────────────

async function loadProjectTree() {
  if (!state.currentProjectId) return;
  state.isLoading = true;
  render();

  try {
    state.treeData = await invoke("get_project_tree", { projectId: state.currentProjectId });
    // Auto-expand root
    state.expandedNodes.clear();
    if (state.treeData) {
      state.expandedNodes.add(state.treeData.path);
    }
    await updatePreview();
  } catch (e) {
    showToast("Failed to load tree", "error");
    console.error(e);
  }

  state.isLoading = false;
  render();
}

async function handleCreateFolder(parentPath) {
  const name = await showPrompt("New Folder", "", "folder-name");
  if (!name) return;

  try {
    state.treeData = await invoke("create_folder", {
      projectId: state.currentProjectId,
      parentPath,
      folderName: name,
    });
    // Expand parent
    state.expandedNodes.add(parentPath);
    await updatePreview();
    showToast(`Folder "${name}" created`, "success");
  } catch (e) {
    showToast(e, "error");
  }
}

async function handleCreateFile(parentPath) {
  const name = await showPrompt("New File", "", "index.js");
  if (!name) return;

  try {
    state.treeData = await invoke("create_file", {
      projectId: state.currentProjectId,
      parentPath,
      fileName: name,
    });
    state.expandedNodes.add(parentPath);
    await updatePreview();
    showToast(`File "${name}" created`, "success");
  } catch (e) {
    showToast(e, "error");
  }
}

async function handleDeleteEntry(entryPath) {
  const confirmed = await ask(
    "Are you sure you want to delete this?",
    { title: "Confirm Delete", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel" }
  );

  if (!confirmed) return;

  try {
    state.treeData = await invoke("delete_entry", {
      projectId: state.currentProjectId,
      entryPath,
    });
    await updatePreview();
    showToast("Deleted successfully", "success");
  } catch (e) {
    showToast(e, "error");
  }
}

async function handleRenameEntry(oldPath, currentName) {
  const newName = await showPrompt("Rename", currentName);
  if (!newName || newName === currentName) return;

  try {
    state.treeData = await invoke("rename_entry", {
      projectId: state.currentProjectId,
      oldPath,
      newName,
    });
    await updatePreview();
    showToast("Renamed successfully", "success");
  } catch (e) {
    showToast(e, "error");
  }
}

function toggleNode(path) {
  if (state.expandedNodes.has(path)) {
    state.expandedNodes.delete(path);
  } else {
    state.expandedNodes.add(path);
  }
  render();
}

// ─── Preview ───────────────────────────────────────────────────────

async function updatePreview() {
  if (!state.currentProjectId) {
    state.asciiPreview = "";
    state.flatPreview = [];
    return;
  }

  try {
    state.asciiPreview = await invoke("get_ascii_tree", { projectId: state.currentProjectId });
    state.flatPreview = await invoke("get_flat_paths", { projectId: state.currentProjectId });
  } catch (e) {
    console.error("Preview update failed:", e);
  }
}

function setActiveTab(tab) {
  state.activeTab = tab;
  render();
}

async function handleCopyToClipboard() {
  const text =
    state.activeTab === "tree"
      ? state.asciiPreview
      : state.flatPreview.join("\n");

  if (!text) {
    showToast("Nothing to copy", "warning");
    return;
  }

  try {
    await writeText(text);
    showToast("Copied to clipboard", "success");
  } catch (e) {
    showToast("Failed to copy", "error");
  }
}

async function handleDownloadTxt() {
  const project = getCurrentProject();
  if (!project) return;

  const text =
    state.activeTab === "tree"
      ? state.asciiPreview
      : state.flatPreview.join("\n");

  if (!text) {
    showToast("Nothing to download", "warning");
    return;
  }

  try {
    const ext = state.activeTab === "tree" ? "tree" : "paths";
    const fileName = `${project.name}-structure.${ext}.txt`;

    const savePath = await save({
      defaultPath: fileName,
      filters: [{ name: "Text Files", extensions: ["txt"] }],
    });

    if (!savePath) return;

    showToast("Use clipboard copy or export as ZIP for file export", "info");
  } catch (e) {
    showToast("Download cancelled or failed", "error");
  }
}

async function handleExportZip() {
  const project = getCurrentProject();
  if (!project) return;

  try {
    const savePath = await save({
      defaultPath: `${project.name}.zip`,
      filters: [{ name: "ZIP Files", extensions: ["zip"] }],
    });

    if (!savePath) return;

    const result = await invoke("export_as_zip", {
      projectId: state.currentProjectId,
      savePath,
    });

    showToast(`ZIP saved to: ${result}`, "success", 5000);
  } catch (e) {
    showToast(`Export failed: ${e}`, "error");
  }
}

// ─── Rendering ─────────────────────────────────────────────────────

function render() {
  const app = document.getElementById("app");
  const project = getCurrentProject();

  app.innerHTML = `
    <div class="app-layout">
      ${renderSidebar()}
      <div class="main-content">
        ${project ? renderTopBar(project) : ""}
        ${project
          ? `<div class="content-area">
              ${renderTreePanel()}
              ${renderPreviewPanel()}
            </div>`
          : renderWelcome()}
      </div>
    </div>
  `;

  bindEvents();
}

function renderSidebar() {
  return `
    <div class="sidebar">
      <div class="sidebar-header">
        <div class="sidebar-logo">
          <div class="logo-icon">\u{1f3d7}\ufe0f</div>
          <h1>Structure Studio</h1>
        </div>
      </div>
      <div class="sidebar-section-title">Projects (${state.projects.length})</div>
      <div class="sidebar-projects">
        ${state.projects.length === 0
          ? `<div style="padding: 20px 12px; text-align: center; color: var(--sidebar-text-dim); font-size: 12px;">
              No projects yet.<br>Create one to get started.
            </div>`
          : state.projects
              .map((p) => {
                const isActive = p.id === state.currentProjectId;
                return `
                  <div class="project-item ${isActive ? "active" : ""}" data-project-id="${p.id}" data-action="select-project">
                    <span class="project-icon">${p.is_imported ? "\u{1f517}" : "\u{1f4c1}"}</span>
                    <span class="project-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>
                    ${p.is_imported ? '<span class="project-badge">Imported</span>' : ""}
                    <div class="project-actions">
                      <button class="project-action-btn" data-action="rename-project" data-project-id="${p.id}" title="Rename">\u270e</button>
                      <button class="project-action-btn danger" data-action="delete-project" data-project-id="${p.id}" title="Delete">\u{1f5d1}</button>
                    </div>
                  </div>
                `;
              })
              .join("")}
      </div>
      <div class="sidebar-footer">
        <button class="btn-new-project" data-action="create-project">
          <span>+</span> New Project
        </button>
        <button class="btn-import-project" data-action="import-project">
          <span>\u{1f4c2}</span> Import Existing Folder
        </button>
      </div>
    </div>
  `;
}

function renderTopBar(project) {
  return `
    <div class="top-bar">
      <span class="top-bar-project-name">\u{1f4c1} ${escapeHtml(project.name)}</span>
      <div class="top-bar-separator"></div>
      <div class="top-bar-actions">
        <button class="toolbar-btn primary" data-action="add-root-folder">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>
          Folder
        </button>
        <button class="toolbar-btn secondary" data-action="add-root-file">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>
          File
        </button>
        <button class="toolbar-btn export-zip" data-action="export-zip">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          Export as ZIP
        </button>
      </div>
    </div>
  `;
}

function renderTreePanel() {
  if (state.isLoading) {
    return `
      <div class="tree-panel">
        <div class="panel-header">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
          Explorer
        </div>
        <div class="loading"><div class="spinner"></div> Loading...</div>
      </div>
    `;
  }

  if (!state.treeData || state.treeData.children.length === 0) {
    return `
      <div class="tree-panel">
        <div class="panel-header">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
          Explorer
        </div>
        <div class="tree-empty">
          <div class="empty-icon">\u{1f4c1}</div>
          <div class="empty-text">This project is empty</div>
          <div class="empty-hint">Use the toolbar buttons to add folders and files</div>
        </div>
      </div>
    `;
  }

  return `
    <div class="tree-panel">
      <div class="panel-header">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
        Explorer
      </div>
      <div class="tree-container">
        ${renderTreeNode(state.treeData, 0, true)}
      </div>
    </div>
  `;
}

function renderTreeNode(node, depth, isLast) {
  const isExpanded = state.expandedNodes.has(node.path);
  const hasChildren = node.children && node.children.length > 0;

  let html = `<div class="tree-node">`;

  // Only render root node's children inline; for the root itself, show as expandable
  if (depth === 0) {
    // Root: just render children
    if (isExpanded && hasChildren) {
      html += `<div class="tree-children">`;
      node.children.forEach((child, i) => {
        html += renderTreeNode(child, 1, i === node.children.length - 1);
      });
      html += `</div>`;
    }
  } else {
    // Regular node
    html += `
      <div class="tree-node-row" data-path="${escapeHtml(node.path)}" data-is-dir="${node.is_dir}" data-name="${escapeHtml(node.name)}">
        ${node.is_dir
          ? `<span class="chevron ${isExpanded ? "expanded" : ""}" data-action="toggle" data-path="${escapeHtml(node.path)}">\u25b6</span>`
          : `<span class="chevron invisible">\u25b6</span>`
        }
        <span class="node-icon">${node.is_dir ? (isExpanded ? "\u{1f4c2}" : "\u{1f4c1}") : getFileExtensionIcon(node.name)}</span>
        <span class="node-name ${node.is_dir ? "folder" : ""}">${escapeHtml(node.name)}</span>
        <div class="node-actions">
          ${node.is_dir ? `
            <button class="node-action-btn" data-action="add-folder" data-path="${escapeHtml(node.path)}" title="Add Folder">+F</button>
            <button class="node-action-btn" data-action="add-file" data-path="${escapeHtml(node.path)}" title="Add File">+f</button>
          ` : ""}
          <button class="node-action-btn" data-action="rename" data-path="${escapeHtml(node.path)}" data-name="${escapeHtml(node.name)}" title="Rename">\u270e</button>
          <button class="node-action-btn danger" data-action="delete" data-path="${escapeHtml(node.path)}" title="Delete">\u{1f5d1}</button>
        </div>
      </div>
    `;

    if (node.is_dir && isExpanded && hasChildren) {
      html += `<div class="tree-children">`;
      node.children.forEach((child, i) => {
        html += renderTreeNode(child, depth + 1, i === node.children.length - 1);
      });
      html += `</div>`;
    }
  }

  html += `</div>`;
  return html;
}

function renderPreviewPanel() {
  const isTree = state.activeTab === "tree";
  const content = isTree ? state.asciiPreview : state.flatPreview.join("\n");

  return `
    <div class="preview-panel">
      <div class="preview-tabs">
        <button class="preview-tab ${isTree ? "active" : ""}" data-action="tab-tree">Tree View</button>
        <button class="preview-tab ${!isTree ? "active" : ""}" data-action="tab-flat">Flat Paths</button>
      </div>
      <div class="preview-actions">
        <button class="preview-action-btn" data-action="copy-clipboard">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
          Copy to Clipboard
        </button>
      </div>
      <div class="preview-content">
        <div class="preview-text">${escapeHtml(content) || '<span style="color: var(--text-secondary);">No content to preview</span>'}</div>
      </div>
    </div>
  `;
}

function renderWelcome() {
  return `
    <div class="welcome-state">
      <div class="welcome-icon">\u{1f3d7}\ufe0f</div>
      <div class="welcome-title">Welcome to Structure Studio</div>
      <div class="welcome-desc">
        Create a new project or import an existing folder to visualize and manage its file structure.
      </div>
      <div class="welcome-actions">
        <button class="welcome-btn primary" data-action="create-project">
          <span>+</span> New Project
        </button>
        <button class="welcome-btn outline" data-action="import-project">
          <span>\u{1f4c2}</span> Import Folder
        </button>
      </div>
    </div>
  `;
}

// ─── Event Binding ─────────────────────────────────────────────────

function bindEvents() {
  // Project sidebar
  document.querySelectorAll('[data-action="select-project"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest('[data-action="rename-project"]') || e.target.closest('[data-action="delete-project"]')) return;
      const id = el.getAttribute("data-project-id");
      state.currentProjectId = id;
      state.expandedNodes.clear();
      loadProjectTree();
    });
  });

  document.querySelectorAll('[data-action="rename-project"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      handleRenameProject(el.getAttribute("data-project-id"));
    });
  });

  document.querySelectorAll('[data-action="delete-project"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      handleDeleteProject(el.getAttribute("data-project-id"));
    });
  });

  document.querySelectorAll('[data-action="create-project"]').forEach((el) => {
    el.addEventListener("click", handleCreateProject);
  });

  document.querySelectorAll('[data-action="import-project"]').forEach((el) => {
    el.addEventListener("click", handleImportProject);
  });

  // Top bar
  document.querySelectorAll('[data-action="add-root-folder"]').forEach((el) => {
    el.addEventListener("click", () => {
      const project = getCurrentProject();
      if (project) handleCreateFolder(project.path);
    });
  });

  document.querySelectorAll('[data-action="add-root-file"]').forEach((el) => {
    el.addEventListener("click", () => {
      const project = getCurrentProject();
      if (project) handleCreateFile(project.path);
    });
  });

  document.querySelectorAll('[data-action="export-zip"]').forEach((el) => {
    el.addEventListener("click", handleExportZip);
  });

  // Tree node interactions
  document.querySelectorAll('[data-action="toggle"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleNode(el.getAttribute("data-path"));
    });
  });

  // Click on folder name to toggle
  document.querySelectorAll(".tree-node-row[data-is-dir='true']").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest(".node-action-btn")) return;
      toggleNode(el.getAttribute("data-path"));
    });
  });

  // Tree node actions
  document.querySelectorAll('[data-action="add-folder"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      handleCreateFolder(el.getAttribute("data-path"));
    });
  });

  document.querySelectorAll('[data-action="add-file"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      handleCreateFile(el.getAttribute("data-path"));
    });
  });

  document.querySelectorAll('[data-action="rename"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      handleRenameEntry(el.getAttribute("data-path"), el.getAttribute("data-name"));
    });
  });

  document.querySelectorAll('[data-action="delete"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      handleDeleteEntry(el.getAttribute("data-path"));
    });
  });

  // Preview tabs
  document.querySelectorAll('[data-action="tab-tree"]').forEach((el) => {
    el.addEventListener("click", () => setActiveTab("tree"));
  });

  document.querySelectorAll('[data-action="tab-flat"]').forEach((el) => {
    el.addEventListener("click", () => setActiveTab("flat"));
  });

  document.querySelectorAll('[data-action="copy-clipboard"]').forEach((el) => {
    el.addEventListener("click", handleCopyToClipboard);
  });
}

// ─── Initialize ────────────────────────────────────────────────────

async function init() {
  await loadProjects();
}

init();