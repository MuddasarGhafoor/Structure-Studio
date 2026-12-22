import { nameProblem } from "./treeParser.js";

/** Larger repositories have to be opened one folder at a time. */
export const MAX_ENTRIES = 10000;

/**
 * Understands "owner/repo", repository links, clone links and links to a folder.
 * @returns {{ owner: string, repo: string, rest: string[] } | null} `rest` is the branch followed by the folder
 */
export function parseRepoLink(text) {
  const link = text.trim().replace(/[?#].*$/, "");
  const match =
    link.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)(?:\/(.*))?$/i) ||
    link.match(/^git@github\.com:([\w.-]+)\/([\w.-]+)$/i) ||
    link.match(/^([\w-][\w.-]*)\/([\w.-]+)$/);
  if (!match) return null;
  const [kind, ...rest] = (match[3] || "").split("/").filter(Boolean);
  return {
    owner: match[1],
    repo: match[2].replace(/\.git$/i, ""),
    rest: kind === "tree" ? rest.map(decodeURIComponent) : [],
  };
}

async function fetchTree({ owner, repo }, ref) {
  let response;
  try {
    response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      { headers: { Accept: "application/vnd.github+json" } }
    );
  } catch {
    throw new Error("Could not reach GitHub. Check your internet connection.");
  }
  if (response.status === 404) return null;
  if (response.status === 409) throw new Error("This repository is empty.");
  if (response.status === 403 || response.status === 429) {
    throw new Error("GitHub's hourly limit for requests without an account was reached. Try again later.");
  }
  if (!response.ok) throw new Error(`GitHub answered with error ${response.status}.`);
  return response.json();
}

/**
 * Loads the folders and files of a public repository, without their contents.
 * @returns {Promise<{ name: string, entries: {path: string, is_dir: boolean}[], notes: string[] }>}
 */
export async function loadRepo(text) {
  const link = parseRepoLink(text);
  if (!link) throw new Error("Paste a link like https://github.com/owner/repo");

  // A branch name can contain "/", so the split between branch and folder has to be tried out
  let tree = null;
  let folder = "";
  if (link.rest.length) {
    for (let i = 1; i <= Math.min(link.rest.length, 3) && !tree; i++) {
      tree = await fetchTree(link, link.rest.slice(0, i).join("/"));
      folder = link.rest.slice(i).join("/");
    }
  } else {
    tree = await fetchTree(link, "HEAD");
  }
  if (!tree) throw new Error("Not found. The repository may be private, or the link may be wrong.");

  const prefix = folder ? `${folder}/` : "";
  const notes = [];
  if (tree.truncated) notes.push("GitHub sent only part of this large repository. Link to a folder inside it for the full list.");

  const all = tree.tree
    .filter((item) => item.path.startsWith(prefix))
    .map((item) => ({ path: item.path.slice(prefix.length), is_dir: item.type !== "blob" }));
  const entries = all.filter((entry) => !entry.path.split("/").some(nameProblem));
  if (entries.length < all.length) {
    notes.push(`${all.length - entries.length} left out because Windows does not allow their names.`);
  }
  if (!entries.length) throw new Error("There is nothing in this folder.");
  return { name: folder.split("/").pop() || link.repo, entries, notes };
}
