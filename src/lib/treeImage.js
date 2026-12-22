import { escapeHtml, iconPath } from "../ui/dom.js";

const THEMES = {
  light: { bg: "#ffffff", text: "#16181d", muted: "#626878", line: "#cdd1d8", folder: "#d99a1c", file: "#8b91a1" },
  dark: { bg: "#16191f", text: "#e8eaef", muted: "#9aa1b1", line: "#39404c", folder: "#e8b84a", file: "#8b91a1" },
};
const FONT = "'Segoe UI', system-ui, -apple-system, sans-serif";
const ROW = 26;
const INDENT = 22;
const PADDING = 24;
const ICON = 16;
/** Longer images are cut off, with a note in the last row. */
export const MAX_ROWS = 1200;
/** The largest side a browser canvas can have. */
const MAX_PIXELS = 16000;

const measure = (() => {
  let context;
  return (text, weight) => {
    context ||= document.createElement("canvas").getContext("2d");
    context.font = `${weight} 14px ${FONT}`;
    return context.measureText(text).width;
  };
})();

/** depth: how many levels to draw, or 0 for all of them. */
export function treeSvg(tree, { theme, depth, foldersOnly }) {
  const colors = THEMES[theme];
  const rows = [];
  const lines = [];
  let total = 0;

  const add = (node, level, parentRow) => {
    total++;
    if (rows.length >= MAX_ROWS) return;
    const index = rows.length;
    const children = foldersOnly ? node.children.filter((c) => c.is_dir) : node.children;
    const cut = depth > 0 && level >= depth && children.length > 0;
    rows.push({ node, level, note: cut ? `${children.length} more` : "" });

    if (parentRow !== null) {
      const x = PADDING + (level - 1) * INDENT + ICON / 2;
      const y = PADDING + index * ROW + ROW / 2;
      const top = PADDING + parentRow * ROW + ROW / 2 + ICON / 2 + 2;
      lines.push(`M${x} ${top}V${y}H${x + INDENT - ICON / 2 - 3}`);
    }
    if (!cut) children.forEach((child) => add(child, level + 1, index));
  };
  add(tree, 0, null);
  if (total > rows.length) rows.push({ level: 0, more: total - rows.length });

  let width = 240;
  const content = rows.map(({ node, level, note, more }, index) => {
    const x = PADDING + level * INDENT;
    const y = PADDING + index * ROW;
    const baseline = y + ROW / 2 + 5;
    if (more) return `<text x="${x}" y="${baseline}" fill="${colors.muted}">and ${more} more</text>`;

    const weight = node.is_dir ? 600 : 400;
    const nameWidth = measure(node.name, weight);
    const noteX = x + ICON + 8 + nameWidth + 10;
    width = Math.max(width, (note ? noteX + measure(note, 400) : noteX) + PADDING);
    const color = node.is_dir ? colors.folder : colors.file;
    return (
      `<g transform="translate(${x} ${y + (ROW - ICON) / 2}) scale(${ICON / 24})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${iconPath(node.is_dir ? "folder" : "file")}</g>` +
      `<text x="${x + ICON + 8}" y="${baseline}" font-weight="${weight}" fill="${colors.text}">${escapeHtml(node.name)}</text>` +
      (note ? `<text x="${noteX}" y="${baseline}" fill="${colors.muted}">${note}</text>` : "")
    );
  });

  width = Math.ceil(width);
  const height = rows.length * ROW + PADDING * 2;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}" font-size="14">` +
    `<rect width="100%" height="100%" rx="12" fill="${colors.bg}"/>` +
    `<path d="${lines.join("")}" fill="none" stroke="${colors.line}"/>` +
    `${content.join("")}</svg>\n`;
  return { svg, width, height };
}

export const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Draws the SVG at twice its size, or less when the canvas could not hold it. */
export async function svgToPng({ svg, width, height }) {
  const image = new Image();
  image.src = svgUrl(svg);
  await image.decode();
  const scale = Math.min(2, MAX_PIXELS / width, MAX_PIXELS / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(height * scale);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The image is too large. Show fewer levels.");
  return new Uint8Array(await blob.arrayBuffer());
}
