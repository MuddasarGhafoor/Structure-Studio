import { escapeHtml, icon } from "./dom.js";

/**
 * A dropdown in the app's own style. The value is in a hidden input with the given name,
 * which sends a "change" event like a normal field. options: [{ value, label }]
 */
export function selectField({ name, label, value, options }) {
  const current = options.find((o) => String(o.value) === String(value)) || options[0];
  return `
    <span class="select" data-options="${escapeHtml(JSON.stringify(options))}">
      <input type="hidden" name="${name}" value="${escapeHtml(current.value)}" />
      <button type="button" class="select-button" role="combobox" aria-label="${escapeHtml(label)}" aria-haspopup="listbox" aria-expanded="false">
        <span>${escapeHtml(current.label)}</span>${icon("chevron")}
      </button>
    </span>`;
}

let closeOpen = null;

function openList(field) {
  const button = field.querySelector("button");
  const input = field.querySelector("input");
  const options = JSON.parse(field.dataset.options);
  let current = options.findIndex((o) => String(o.value) === input.value);

  // Outside the dialog, whose edges would cut it off
  const list = document.createElement("div");
  list.className = "select-list";
  list.setAttribute("role", "listbox");
  list.innerHTML = options
    .map((o, i) => `<div role="option" id="select-option-${i}" data-index="${i}" aria-selected="${i === current}">${escapeHtml(o.label)}${icon("tick")}</div>`)
    .join("");
  document.body.appendChild(list);

  const box = button.getBoundingClientRect();
  list.style.minWidth = `${box.width}px`;
  list.style.left = `${Math.min(box.left, innerWidth - list.offsetWidth - 8)}px`;
  const below = innerHeight - box.bottom >= list.offsetHeight + 12 || box.top < list.offsetHeight + 12;
  list.style.top = `${below ? box.bottom + 4 : box.top - list.offsetHeight - 4}px`;

  const mark = (index) => {
    current = index;
    [...list.children].forEach((el, i) => el.classList.toggle("current", i === index));
    list.children[index].scrollIntoView({ block: "nearest" });
    button.setAttribute("aria-activedescendant", `select-option-${index}`);
  };
  const close = () => {
    list.remove();
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-activedescendant");
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    closeOpen = null;
  };
  const pick = (index) => {
    close();
    const option = options[index];
    if (String(option.value) === input.value) return;
    input.value = option.value;
    button.querySelector("span").textContent = option.label;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  // On the window, so that Escape closes the list and not the dialog around it
  const onKey = (e) => {
    const last = options.length - 1;
    const target = { ArrowDown: Math.min(current + 1, last), ArrowUp: Math.max(current - 1, 0), Home: 0, End: last }[e.key];
    if (target !== undefined) mark(target);
    else if (e.key === "Enter" || e.key === " ") pick(current);
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") return close();
    else return undefined;
    e.preventDefault();
    e.stopPropagation();
    return undefined;
  };
  const onPointer = (e) => {
    if (!list.contains(e.target) && !button.contains(e.target)) close();
  };
  list.addEventListener("click", (e) => {
    const option = e.target.closest("[data-index]");
    if (option) pick(Number(option.dataset.index));
  });
  list.addEventListener("pointermove", (e) => {
    const option = e.target.closest("[data-index]");
    if (option && Number(option.dataset.index) !== current) mark(Number(option.dataset.index));
  });
  // Keeps the focus on the button
  list.addEventListener("pointerdown", (e) => e.preventDefault());
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  button.setAttribute("aria-expanded", "true");
  mark(Math.max(current, 0));
  closeOpen = close;
}

/** Makes every dropdown inside the element work. */
export function setupSelects(el) {
  el.querySelectorAll(".select").forEach((field) => {
    const button = field.querySelector("button");
    button.addEventListener("click", () => {
      if (closeOpen) closeOpen();
      else openList(field);
    });
    button.addEventListener("keydown", (e) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || closeOpen) return;
      e.preventDefault();
      openList(field);
    });
  });
}
