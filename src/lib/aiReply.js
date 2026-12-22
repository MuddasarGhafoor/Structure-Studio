import { looksLikeFile, nameProblem } from "./treeParser.js";

// Finds the files in an AI reply: code blocks that are named by the line above
// them, by the opening ``` line, or by a comment in their first line.

const FENCE = /^(\s*)(`{3,}|~{3,})\s*(.*)$/;
const COMMENT_NAME = /^\s*(?:\/\/|#|--|;|\/\*|<!--)\s*(?:file(?:name)?\s*:\s*)?([^\s*]+)\s*(?:\*\/|-->)?\s*$/i;
const SHELL = /^(?:bash|sh|zsh|shell|console|terminal|powershell|ps1|pwsh|cmd|bat|batch)\b/i;
const SHELL_FILE = /\.(?:sh|bash|zsh|ps1|cmd|bat)$|(?:^|\/)[^./]+$/i;
/** Comments that stand for code the AI left out. */
const SHORTENED = [
  /^\s*(?:\/\/|#|\/\*|<!--|\{\s*\/\*|--|;|\*)\s*(?:\.{3}|…)/m,
  /^\s*(?:\/\/|#|\/\*|<!--|\{\s*\/\*|--|;)[^\n]*\b(?:existing|remaining|previous|rest of|other)\b[^\n]*(?:\.{3}|…|\bunchanged\b|\bstays? the same\b|\bremains?\b|\bhere\b)/im,
  /^\s*(?:\.{3}|…)\s*$/m,
];

const cleanPath = (text) => text.trim().replaceAll("\\", "/").replace(/^\.?\//, "").replace(/\/+/g, "/");

function isPath(text) {
  const path = cleanPath(text);
  if (!path || path.length > 250 || /^[a-z]+:\/\//i.test(text) || path.endsWith("/")) return false;
  const parts = path.split("/");
  return !parts.some(nameProblem) && looksLikeFile(parts[parts.length - 1]);
}

/** The file named by a heading or sentence, or null. */
function pathInLine(line, known) {
  const quoted = [...line.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*/g)]
    .map((m) => (m[1] || m[2]).replace(/^`|[`:]+$/g, ""))
    .filter(isPath)
    .map(cleanPath);
  if (quoted.length) {
    return quoted.find((p) => known.has(p.toLowerCase())) || quoted.find((p) => p.includes("/")) || quoted[0];
  }
  const bare = line
    .replace(/^[\s#>*_-]*(?:\d+[.)]\s*)?/, "")
    .replace(/^(?:new |updated |modified |create |update )?(?:file(?:name)?|path)?\s*:?\s*/i, "")
    .replace(/\s*\((?:new|updated|modified|changed|new file|full file)[^)]*\)\s*$/i, "")
    .replace(/[\s:*_]+$/, "");
  return !/\s/.test(bare) && isPath(bare) ? cleanPath(bare) : null;
}

/** "js src/a.js", "js:src/a.js", 'js title="src/a.js"' or just "src/a.js". */
function pathInFence(info) {
  const attribute = info.match(/(?:title|file(?:name)?|path)\s*=\s*["']?([^"'\s}]+)/i);
  const candidates = attribute
    ? [attribute[1]]
    : [...info.split(/\s+/).slice(1), info.replace(/^[\w+#-]+:(?!\/\/)/, "").split(/\s+/)[0]];
  const found = candidates.find((c) => isPath(c) && /[./]/.test(c));
  return found ? cleanPath(found) : null;
}

function codeBlocks(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let before = [];
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(FENCE);
    if (!open || (open[2][0] === "`" && open[3].includes("`"))) {
      if (lines[i].trim()) before.push(lines[i]);
      continue;
    }
    const [, indent, fence, info] = open;
    const markdown = /^(?:md|markdown|mdx)\b|\.mdx?\b/i.test(info);
    const content = [];
    let depth = 0;
    let closed = false;
    for (i++; i < lines.length; i++) {
      const inner = lines[i].match(FENCE);
      if (inner && inner[2][0] === fence[0] && inner[2].length >= fence.length) {
        // AIs often put ``` blocks inside a Markdown file without a longer outer fence
        if (inner[3]) depth += markdown ? 1 : 0;
        else if (depth === 0) {
          closed = true;
          break;
        } else depth--;
      }
      content.push(lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i]);
    }
    blocks.push({ info: info.trim(), before: before.slice(-2).reverse(), content, closed });
    before = [];
  }
  return blocks;
}

/**
 * @param {string[]} existing paths in the project, with "/" separators
 * @param {string} projectName
 * @returns {{ files: { path: string, content: string, warnings: string[] }[], unnamed: number, patches: number }}
 * Files with warnings should not be applied without a look.
 */
export function parseReply(text, existing, projectName) {
  const known = new Map(existing.map((p) => [p.toLowerCase(), p]));
  const files = new Map();
  let unnamed = 0;
  let patches = 0;

  for (const block of codeBlocks(text)) {
    let { content } = block;
    let path = pathInFence(block.info);
    let sentence = false;
    for (const line of block.before) {
      if (path) break;
      path = pathInLine(line, known);
      // "In `a.js`, change the import:" can be followed by just a few lines of the file
      sentence = Boolean(path) && line.replace(/`[^`]*`|\*\*[^*]*\*\*/g, "").trim().split(/\s+/).length > 3;
    }
    if (!path) {
      const comment = content[0]?.match(COMMENT_NAME);
      if (comment && isPath(comment[1]) && /[./]/.test(comment[1])) {
        path = cleanPath(comment[1]);
        content = content.slice(content[1]?.trim() === "" ? 2 : 1);
      }
    }
    const isPatch = /^(?:diff|patch)\b/i.test(block.info) || content.some((l) => /^@@ -\d+.* \+\d+.* @@/.test(l));
    if (isPatch) {
      patches++;
      continue;
    }
    // "In `package.json` run:" is followed by a command, not by the file
    if (!path || (SHELL.test(block.info) && !SHELL_FILE.test(path))) {
      unnamed++;
      continue;
    }

    const warnings = [];
    // "shop/src/main.js" means "src/main.js" when the project itself is called shop
    const [top, ...rest] = path.split("/");
    if (rest.length && top.toLowerCase() === projectName.toLowerCase() && !existing.some((p) => p.startsWith(`${top}/`))) {
      path = rest.join("/");
    }
    if (known.has(path.toLowerCase())) {
      path = known.get(path.toLowerCase());
    } else if (!path.includes("/")) {
      const matches = existing.filter((p) => p.toLowerCase().endsWith(`/${path.toLowerCase()}`));
      if (matches.length > 1) {
        warnings.push(`The project has ${matches.length} files called "${path}". This would create a new one in the top folder.`);
      } else if (matches.length === 1) {
        warnings.push(`The reply only says "${path}". Check that this is the right file.`);
        [path] = matches;
      }
    }

    const body = content.join("\n").replace(/\s+$/, "");
    if (!block.closed) warnings.push("The reply ends in the middle of this file.");
    if (!body) warnings.push("The new version is empty.");
    if (SHORTENED.some((r) => r.test(body))) warnings.push("The AI seems to have left code out.");
    if (files.has(path)) warnings.push("The reply has this file more than once. This is the last version.");
    files.set(path, { path, content: body ? `${body}\n` : "", warnings, sentence });
  }
  return { files: [...files.values()], unnamed, patches };
}

/** Compares a file from the reply with the one on disk (null when it is new). */
export function compareFile(file, current) {
  if (current === null) return { ...file, status: "new", current };
  const plain = (text) => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\s+$/, "");
  if (plain(current) === plain(file.content)) return { ...file, status: "same", current };

  const warnings = [...file.warnings];
  const oldLines = plain(current).split("\n").length;
  const newLines = plain(file.content).split("\n").length;
  if (file.sentence ? newLines < oldLines * 0.8 : oldLines >= 20 && newLines < oldLines / 2) {
    warnings.push(`Shrinks from ${oldLines} to ${newLines} lines. This may be only a part of the file.`);
  }
  // Keep the line endings and byte order mark the file already has
  let { content } = file;
  if (current.includes("\r\n")) content = content.replace(/\n/g, "\r\n");
  if (current.startsWith("\uFEFF")) content = `\uFEFF${content}`;
  return { ...file, content, warnings, status: "changed", current };
}
