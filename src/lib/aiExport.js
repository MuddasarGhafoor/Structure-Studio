const LANGUAGES = {
  js: "javascript", mjs: "javascript", cjs: "javascript", ts: "typescript", py: "python",
  rs: "rust", rb: "ruby", kt: "kotlin", cs: "csharp", yml: "yaml", md: "markdown",
  sh: "bash", ps1: "powershell", h: "c",
};
const BINARY = new Set((
  "png jpg jpeg gif ico icns webp avif bmp psd pdf zip gz tar 7z rar exe msi dll so dylib lib bin " +
  "woff woff2 ttf otf eot mp3 mp4 wav mov avi webm db sqlite sqlite3 jar apk class pyc wasm keystore"
).split(" "));
const LOCK_FILES = new Set([
  "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock", "cargo.lock",
  "poetry.lock", "composer.lock", "gemfile.lock", "uv.lock",
]);
const SECRET = /^\.env(?!\.example$|\.sample$|\.template$)|\.(?:pem|key|pfx|p12|keystore|jks)$|^id_(?:rsa|ed25519)$|^\.npmrc$|credentials|secret/i;

const extension = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");

export const isBinary = (name) => BINARY.has(extension(name));
export const mayHoldSecrets = (name) => SECRET.test(name);

/** Files worth sending by default: text, reasonably small, no lock files or likely secrets. */
export function selectedByDefault(node) {
  return (
    !isBinary(node.name) &&
    !LOCK_FILES.has(node.name.toLowerCase()) &&
    !mayHoldSecrets(node.name) &&
    node.size > 0 &&
    node.size <= 100 * 1024
  );
}

/** Rough rule of thumb: about four characters per token. */
export const estimateTokens = (characters) => Math.ceil(characters / 4);

export function formatTokens(n) {
  return n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
}

function codeBlock(content, language) {
  // The fence has to be longer than any fence inside the file
  const longest = Math.max(2, ...(content.match(/`{3,}/g) || []).map((f) => f.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${content.replace(/\s+$/, "")}\n${fence}`;
}

/** Asks for replies that "Apply AI changes" can read. */
const INSTRUCTION = `## How to answer

When you add or change a file, write its path as a heading, such as "### src/main.js", and put the complete new file in one code block below it. Do not shorten the code or send patches.`;

const HIDDEN_NOTE = "Values such as HIDDEN_SECRET_1 stand for keys and passwords. Keep them exactly as they are.";

/** Room for the title and the headings of a part, in characters. */
const PART_OVERHEAD = 300;

/**
 * Builds the text for the AI, in several parts when it is longer than `maxTokens`.
 * A file is never cut, so one that is larger than the limit gets a part of its own.
 * files: [{ path, content, skipped, hidden }] with paths relative to the project.
 * @returns {{ text: string, files: string[] }[]}
 */
export function buildAiExport({ name, tree, files, instruction, maxTokens = 0 }) {
  const blocks = [];
  if (tree) blocks.push({ text: `## Project structure\n\n${codeBlock(tree, "")}` });
  for (const file of files.filter((f) => f.content !== null)) {
    const ext = extension(file.path.split("/").pop());
    blocks.push({ path: file.path, text: `### ${file.path}\n\n${codeBlock(file.content, LANGUAGES[ext] || ext)}` });
  }
  const notes = [files.some((f) => f.hidden) && HIDDEN_NOTE, instruction && INSTRUCTION].filter(Boolean);
  if (notes.length) blocks.push({ text: notes.join("\n\n") });

  const limit = maxTokens ? maxTokens * 4 - PART_OVERHEAD : Infinity;
  const groups = [[]];
  let size = 0;
  for (const block of blocks) {
    if (size && size + block.text.length > limit) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1).push(block);
    size += block.text.length + 2;
  }

  return groups.map((group, i) => {
    const many = groups.length > 1;
    const sections = [many ? `# ${name} (part ${i + 1} of ${groups.length})` : `# ${name}`];
    if (many && i < groups.length - 1) {
      sections.push(`This project comes in ${groups.length} parts. Answer only "OK" until you have part ${groups.length}.`);
    }
    const firstFile = group.findIndex((b) => b.path);
    group.forEach((block, n) => {
      if (n === firstFile) sections.push("## Files");
      sections.push(block.text);
    });
    return { text: `${sections.join("\n\n")}\n`, files: group.filter((b) => b.path).map((b) => b.path) };
  });
}
