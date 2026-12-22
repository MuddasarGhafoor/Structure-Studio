// Turns pasted text into a list of folders and files. Understands box-drawing
// trees, "|--" and Windows `tree /f` output, indented lists and plain paths.

const LINE = /^((?:[\s│┃]|\|(?!-))*)((?:[├└┣┗╰][─━]*|[|+\\`]-{2,}|-{2,}|[-*•](?=\s))\s*)?(.*)$/u;
const ICONS = /^(?:\p{Extended_Pictographic}[\uFE0F\u200D]*\s*)+/u;
const NOISE = [
  /^```/,
  /^~~~/,
  /^\.{1,2}\/?$/,
  /^(?:\.{3,}|…)/,
  /^\d+ director(?:y|ies)\b/i,
  /^Folder PATH listing/i,
  /^Volume serial number/i,
  /^[A-Z]:(?:\.|\\.*)?$/i,
];
const FILES_WITHOUT_EXTENSION = new Set([
  "dockerfile", "makefile", "license", "licence", "readme", "changelog", "procfile",
  "gemfile", "rakefile", "vagrantfile", "jenkinsfile", "cname", "codeowners", "justfile",
  "notice", "authors", "gradlew", "podfile", "brewfile", "caddyfile", "_redirects", "_headers",
]);
const DOT_FOLDERS = new Set([
  ".git", ".github", ".gitlab", ".vscode", ".idea", ".husky", ".next", ".nuxt", ".storybook",
  ".circleci", ".devcontainer", ".cargo", ".claude", ".cursor", ".changeset", ".vercel",
  ".cache", ".turbo", ".venv", ".yarn", ".svelte-kit", ".config",
]);

export function looksLikeFile(name) {
  const lower = name.toLowerCase();
  if (FILES_WITHOUT_EXTENSION.has(lower)) return true;
  if (lower.startsWith(".")) return !DOT_FOLDERS.has(lower);
  return /\.[^.\s]+$/.test(name);
}

function cleanName(raw) {
  let name = raw.replace(ICONS, "").trim();
  name = name.replace(/\s+(?:#|\/\/|<-|←|→|=>).*$/u, "").trim();
  // "main.js - entry point" and "main.js (entry point)", but not "New folder (2)"
  name = name.replace(/^(\S*[./\\]\S*)\s+(?:[-–—:]\s.*|\(.*\))$/u, "$1");
  name = name.replace(/^(\*\*|`|"|')(.+)\1$/, "$2").replace(/^\*\*(.+?)\*\*/, "$1");
  return name.trim();
}

export function nameProblem(name) {
  if (/[<>:"|?*\u0000-\u001f]/.test(name)) return "has a character Windows does not allow";
  if (name === ".." || name.endsWith(".")) return "is not a valid name";
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return "is a reserved name on Windows";
  return null;
}

/**
 * @returns {{ entries: {path: string, is_dir: boolean}[], root: string|null, warnings: string[] }}
 * `root` is the single top folder that holds everything else, if there is one.
 */
export function parseTree(text) {
  const found = new Map(); // path -> is_dir
  const warnings = [];
  const stack = []; // open parents: { column, path }

  for (const line of text.replace(/\t/g, "    ").split(/\r?\n/)) {
    const [, indent, connector = "", rest] = line.match(LINE);
    if (!rest.trim() || NOISE.some((r) => r.test(rest.trim()))) continue;

    const column = indent.length + connector.length;
    while (stack.length && stack[stack.length - 1].column >= column) stack.pop();
    const parent = stack.length ? stack[stack.length - 1].path : "";

    const name = cleanName(rest);
    const parts = name.split(/[\\/]/).map((p) => p.trim()).filter((p) => p && p !== ".");
    if (!parts.length) continue;

    const bad = parts.find(nameProblem);
    if (bad) {
      warnings.push(`"${bad}" ${nameProblem(bad)}`);
      // Keep its children together by skipping them as well
      stack.push({ column, path: null });
      continue;
    }
    if (parent === null) continue;

    const path = [parent, ...parts].filter(Boolean).join("/");
    const windowsFolder = /^[+\\]-{3}/.test(connector);
    const isDir = /[\\/]$/.test(name) || windowsFolder || !looksLikeFile(parts[parts.length - 1]);

    // Anything with something below it is a folder
    const segments = path.split("/");
    for (let i = 1; i < segments.length; i++) found.set(segments.slice(0, i).join("/"), true);
    found.set(path, found.get(path) || isDir);
    stack.push({ column, path });
  }

  const entries = [...found].map(([path, is_dir]) => ({ path, is_dir }));
  const tops = entries.filter((e) => !e.path.includes("/"));
  const root = tops.length === 1 && tops[0].is_dir && entries.length > 1 ? tops[0].path : null;
  return { entries, root, warnings };
}

/** Removes the top folder from every path. */
export function withoutRoot(entries, root) {
  const prefix = `${root}/`;
  return entries
    .filter((e) => e.path.startsWith(prefix))
    .map((e) => ({ ...e, path: e.path.slice(prefix.length) }));
}

/** Plain text preview of a list of entries. */
export function entriesToText(entries) {
  const top = { children: new Map() };
  for (const entry of entries) {
    let node = top;
    for (const part of entry.path.split("/")) {
      if (!node.children.has(part)) node.children.set(part, { children: new Map(), is_dir: true });
      node = node.children.get(part);
    }
    node.is_dir = entry.is_dir;
  }
  const lines = [];
  const walk = (node, prefix) => {
    const items = [...node.children];
    items.forEach(([name, child], i) => {
      const last = i === items.length - 1;
      lines.push(`${prefix}${last ? "└── " : "├── "}${name}${child.is_dir ? "/" : ""}`);
      walk(child, prefix + (last ? "    " : "│   "));
    });
  };
  walk(top, "");
  return lines.join("\n");
}
