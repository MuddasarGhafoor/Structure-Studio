// Templates hold placeholders for the project's name. A new project gets its own
// name in every spelling that code needs.

/** "My Shop", "my-shop" and "myShop" all give ["my", "shop"]. */
function words(name) {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z\d]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

const capital = (word) => word[0].toUpperCase() + word.slice(1);

function spellings(name) {
  const found = words(name);
  // Names in a script such as Arabic have no spelling that package names allow
  const list = found.length ? found : ["my", "app"];
  // Code names cannot start with a digit
  const code = /^\d/.test(list[0]) ? ["app", ...list] : list;
  const pascal = code.map(capital).join("");
  const plain = name.trim().replace(/[<>{}"`\\]/g, "");
  return {
    __PROJECT_TITLE__: /[\sA-Z]|[^\x00-\x7f]/.test(plain) || !found.length ? plain : list.map(capital).join(" "),
    __PROJECT_NAME__: list.join("-"),
    __PROJECT_SNAKE__: code.join("_"),
    __PROJECT_PASCAL__: pascal,
    __PROJECT_CAMEL__: pascal[0].toLowerCase() + pascal.slice(1),
  };
}

const PLACEHOLDER = /__PROJECT_(?:TITLE|NAME|SNAKE|PASCAL|CAMEL)__/g;

/** Puts the new project's name into the paths and contents of a template. */
export function fillName(entries, name) {
  const values = spellings(name);
  const fill = (text) => text.replace(PLACEHOLDER, (placeholder) => values[placeholder]);
  return entries.map((e) => ({ ...e, path: fill(e.path), ...(e.content ? { content: fill(e.content) } : {}) }));
}

// A single word such as "shop" is also an ordinary word in code, so it is only
// replaced in files that describe the project
const ABOUT_PROJECT = /(?:^|\/)(?:readme[^/]*|[^/]+\.(?:md|html?|toml|ya?ml)|package\.json|app\.json|tauri\.conf\.json|manifest\.json|composer\.json)$/i;
const LOCK_FILE = /(?:^|\/)(?:package-lock\.json|[^/]*[-.]lock(?:\.\w+)?|[^/]*\.lockb?)$/i;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Replaces a project's name with placeholders, to make a template from it.
 * @returns {{ entries: object[], places: { path: string, count: number }[] }} `places` lists what was replaced
 */
export function markName(entries, name) {
  const found = words(name);
  if (!found.length) return { entries, places: [] };
  const values = spellings(name);
  const single = found.length === 1;
  const byText = new Map();
  // The first spelling wins where two look the same
  const order = single
    ? ["__PROJECT_NAME__", "__PROJECT_TITLE__"]
    : ["__PROJECT_NAME__", "__PROJECT_SNAKE__", "__PROJECT_PASCAL__", "__PROJECT_CAMEL__", "__PROJECT_TITLE__"];
  for (const placeholder of order) {
    if (!byText.has(values[placeholder])) byText.set(values[placeholder], placeholder);
  }
  const edge = single ? "[\\p{L}\\p{N}_@/-]" : "[\\p{L}\\p{N}]";
  const pattern = new RegExp(
    `(?<!${edge})(?:${[...byText.keys()].sort((a, b) => b.length - a.length).map(escapeRegex).join("|")})(?!${edge})`,
    "gu"
  );

  const places = [];
  const marked = entries.map((entry) => {
    let count = 0;
    const mark = (text) => text.replace(pattern, (match) => (count++, byText.get(match)));
    const parts = single ? [entry.path] : entry.path.split("/").map(mark);
    // A folder's name counts for the folder, not again for everything inside it
    count = !single && parts.at(-1) !== entry.path.split("/").pop() ? 1 : 0;
    const path = parts.join("/");
    const replaceContent = entry.content && !LOCK_FILE.test(entry.path) && (!single || ABOUT_PROJECT.test(entry.path));
    const content = replaceContent ? mark(entry.content) : entry.content;
    if (count) places.push({ path: entry.path, count });
    return { ...entry, path, ...(content == null ? {} : { content }) };
  });
  return { entries: marked, places };
}
