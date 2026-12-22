// Moves tree items with the mouse. This uses pointer events instead of HTML drag
// and drop, so folders can still be dropped on the window from File Explorer.
const THRESHOLD = 5;

export function enableTreeDrag(container, onMove) {
  let drag = null;

  const targetFolder = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el || !container.contains(el)) return null;
    const row = el.closest(".tree-row");
    const path = row ? (row.dataset.dir === "true" ? row.dataset.path : row.dataset.parent) : container.dataset.root;
    const invalid = path === drag.parent || path === drag.path || path.startsWith(drag.path + drag.separator);
    return invalid ? null : path;
  };

  const mark = (path) => {
    container.querySelectorAll(".drop-target").forEach((el) => el.classList.remove("drop-target"));
    container.classList.toggle("drop-root", path !== null && path === container.dataset.root);
    if (path === null) return;
    [...container.querySelectorAll(".tree-row[data-dir=true]")]
      .find((r) => r.dataset.path === path)
      ?.classList.add("drop-target");
  };

  const stop = () => {
    if (!drag) return;
    drag.ghost?.remove();
    mark(null);
    document.body.classList.remove("dragging");
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointercancel", stop);
    document.removeEventListener("keydown", onKey, true);
    drag = null;
  };

  const onPointerMove = (e) => {
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < THRESHOLD) return;
      drag.ghost = document.createElement("div");
      drag.ghost.className = "drag-ghost";
      drag.ghost.textContent = drag.name;
      document.body.append(drag.ghost);
      document.body.classList.add("dragging");
    }
    drag.ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 8}px)`;
    drag.target = targetFolder(e.clientX, e.clientY);
    mark(drag.target);
  };

  const onPointerUp = () => {
    const { ghost, target, path } = drag;
    stop();
    if (!ghost) return;
    // The click that follows a drag must not open or close a folder
    const swallow = (e) => e.stopPropagation();
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
    if (target) onMove(path, target);
  };

  const onKey = (e) => {
    if (e.key === "Escape") stop();
  };

  container.addEventListener("pointerdown", (e) => {
    const row = e.target.closest(".tree-row");
    if (e.button !== 0 || !row || e.target.closest("button")) return;
    const { path, parent, name } = row.dataset;
    drag = {
      path, parent, name, x: e.clientX, y: e.clientY, target: null, ghost: null,
      separator: path.includes("\\") ? "\\" : "/",
    };
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", stop);
    document.addEventListener("keydown", onKey, true);
  });
}
