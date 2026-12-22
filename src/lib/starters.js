// Each file in src/starters holds one starter: "# Name", then "=== path" followed
// by the content of that file. A path that ends with "/" is an empty folder.
const files = import.meta.glob("../starters/*.txt", { query: "?raw", import: "default", eager: true });

export function parseStarter(id, text) {
  const [title, ...sections] = text.replaceAll("\r\n", "\n").split(/^=== /m);
  return {
    id: `starter:${id}`,
    name: title.replace(/^#\s*/, "").trim(),
    builtIn: true,
    entries: withFolders(
      sections.map((section) => {
        const end = section.indexOf("\n");
        const path = section.slice(0, end).trim();
        return path.endsWith("/")
          ? { path: path.slice(0, -1), is_dir: true }
          : { path, is_dir: false, content: section.slice(end + 1) };
      })
    ),
  };
}

/** Adds the folders above each file, which the starter files leave out. */
function withFolders(entries) {
  const all = new Map();
  for (const entry of entries) {
    const parts = entry.path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (!all.has(folder)) all.set(folder, { path: folder, is_dir: true });
    }
    all.set(entry.path, entry);
  }
  return [...all.values()];
}

const ORDER = ["react-vite", "nextjs", "tauri-vite", "expo", "node-api", "python-package", "static-website"];

export const starters = Object.entries(files)
  .map(([path, text]) => parseStarter(path.split("/").pop().replace(".txt", ""), text))
  .sort((a, b) => ORDER.indexOf(a.id.slice(8)) - ORDER.indexOf(b.id.slice(8)));
