import { isBinary, mayHoldSecrets } from "./aiExport.js";

/** Selections store paths relative to the project, with "/" separators. */
export const relativePath = (root, path) => path.slice(root.path.length + 1).replaceAll("\\", "/");

export const filesBelow = (node) => (node.is_dir ? node.children.flatMap(filesBelow) : [node]);

/** What ticking a whole folder selects. */
export const inFolderTick = (file) => !isBinary(file.name) && !mayHoldSecrets(file.name);

/**
 * Turns the selected files into a short list for saving. A fully selected folder is
 * saved as "folder/", so files that are added to it later are included.
 */
export function packSelection(root, selected) {
  const paths = [];
  const visit = (node) => {
    if (!node.is_dir) {
      if (selected.has(node.path)) paths.push(relativePath(root, node.path));
      return;
    }
    const files = filesBelow(node);
    const ticked = files.filter(inFolderTick);
    if (ticked.length && ticked.every((f) => selected.has(f.path))) {
      paths.push(`${relativePath(root, node.path)}/`);
      files.filter((f) => !inFolderTick(f) && selected.has(f.path)).forEach(visit);
    } else {
      node.children.forEach(visit);
    }
  };
  root.children.forEach(visit);
  return paths;
}

/** @returns {{ selected: Set<string>, missing: number }} `missing` counts saved paths that are gone */
export function unpackSelection(root, paths) {
  const selected = new Set();
  const byPath = new Map();
  const index = (node) => {
    byPath.set(`${relativePath(root, node.path)}${node.is_dir ? "/" : ""}`, node);
    node.children.forEach(index);
  };
  root.children.forEach(index);

  let missing = 0;
  for (const path of paths) {
    const node = byPath.get(path);
    if (!node) missing++;
    else if (node.is_dir) filesBelow(node).filter(inFolderTick).forEach((f) => selected.add(f.path));
    else selected.add(node.path);
  }
  return { selected, missing };
}
